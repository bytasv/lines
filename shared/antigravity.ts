import { foundNothing } from './codex.ts';
import { KUBI_AGENT_NAME } from './kubiDesign.ts';

/**
 * What `agy acp` sends, in the shapes the rest of the app reads: each call under the name
 * and with the input Claude's has, each message as an assistant message. Seen on 1.6.7 with
 * server/scripts/spike-agy-acp.ts. Pure, like ./codex.ts.
 */

const ENGINE = { _engine: 'antigravity' } as const;

/** Text arrives in pieces, and the assistant message that follows is the durable record. */
export function agyTextDelta(text: string) {
  return {
    type: 'stream_event',
    parent_tool_use_id: null,
    ...ENGINE,
    event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
  };
}

export function agyThoughtDelta(thinking: string) {
  return {
    type: 'stream_event',
    parent_tool_use_id: null,
    ...ENGINE,
    event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking } },
  };
}

export interface AgyTokens {
  inputTokens?: number;
  outputTokens?: number;
  cachedReadTokens?: number;
  cachedWriteTokens?: number;
}

/** The CLI's input leaves the cached part out, and its output includes the thinking, as the SDK's do. */
export function agyUsage(usage?: AgyTokens) {
  return {
    input_tokens: usage?.inputTokens ?? 0,
    output_tokens: usage?.outputTokens ?? 0,
    cache_read_input_tokens: usage?.cachedReadTokens ?? 0,
    cache_creation_input_tokens: usage?.cachedWriteTokens ?? 0,
  };
}

export type AgyUsage = ReturnType<typeof agyUsage>;

export function addAgyUsage(a: AgyUsage | undefined, b: AgyUsage): AgyUsage {
  if (!a) return b;
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cache_read_input_tokens: a.cache_read_input_tokens + b.cache_read_input_tokens,
    cache_creation_input_tokens: a.cache_creation_input_tokens + b.cache_creation_input_tokens,
  };
}

/** One message of the agent's, whole. */
export function agyMessage(block: Record<string, unknown>, model: string, uuid: string, parent: string | null = null) {
  return {
    type: 'assistant',
    uuid,
    parent_tool_use_id: parent,
    ...ENGINE,
    message: { id: uuid, type: 'message', role: 'assistant', model, content: [block] },
  };
}

export interface AgyCall {
  name: string;
  input: Record<string, unknown>;
}

const str = (v: unknown): v is string => typeof v === 'string';
/** Keys the CLI adds to any call, which say nothing about what it does. */
const ALWAYS = ['toolSummary', 'toolAction'];
/** `raw` has no key but these: an unknown one could mean something the card would not show. */
const only = (raw: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(raw).every((k) => keys.includes(k) || ALWAYS.includes(k));

/** The CLI's own tools that change nothing and need nobody's yes. */
const HARMLESS = new Set(['update_steps', 'ask_question']);

/** Whether this is a tool Lines has no name for, so that only the user can say whether it may run. */
export const isUnknownAgyTool = (name: string): boolean =>
  name === 'AntigravityTool' || (/^[a-z][a-z0-9_]*$/.test(name) && !name.startsWith('mcp__') && !HARMLESS.has(name));

/**
 * One call under Claude's name, with Claude's input. A tool Lines does not know, or a known
 * one with an argument it does not, keeps the CLI's own name and input: nothing of it is hidden.
 */
export function agyCall(
  tool: string,
  raw: Record<string, unknown>,
  /** A path from the project's folder on, made whole. */
  absolute: (file: string) => string = (f) => f,
  /** The file as it is, for a write that adds to its end. */
  read: (file: string) => string = () => '',
): AgyCall {
  const asItIs = { name: tool, input: raw };
  const file = str(raw.Path) && raw.Path ? absolute(raw.Path) : undefined;
  switch (tool) {
    case 'read_file': {
      if (!file || !only(raw, 'Path', 'StartLine', 'EndLine')) return asItIs;
      const from = typeof raw.StartLine === 'number' ? raw.StartLine : undefined;
      const to = typeof raw.EndLine === 'number' ? raw.EndLine : undefined;
      return {
        name: 'Read',
        input: {
          file_path: file,
          ...(from !== undefined ? { offset: from } : {}),
          ...(to !== undefined ? { limit: to - (from ?? 1) + 1 } : {}),
        },
      };
    }
    case 'run_command': {
      const known = ['CommandLine', 'WaitMsBeforeAsync', 'IsDaemon', 'NotificationTimeoutSeconds'];
      if (!str(raw.CommandLine) || !raw.CommandLine.trim() || !only(raw, ...known)) return asItIs;
      return {
        name: 'Bash',
        input: {
          command: raw.CommandLine,
          ...(str(raw.toolSummary) && raw.toolSummary ? { description: raw.toolSummary } : {}),
          ...(raw.IsDaemon === true ? { run_in_background: true } : {}),
        },
      };
    }
    case 'write_file': {
      if (!file || !str(raw.Content) || !only(raw, 'Path', 'Content', 'Overwrite', 'Append')) return asItIs;
      return { name: 'Write', input: { file_path: file, content: raw.Append === true ? read(file) + raw.Content : raw.Content } };
    }
    case 'edit_file': {
      if (!file) return asItIs;
      // The CLI replaces every occurrence.
      const edit = (e: { Target?: unknown; Replacement?: unknown } | null) =>
        str(e?.Target) && str(e.Replacement) ? { old_string: e.Target, new_string: e.Replacement, replace_all: true } : null;
      if (Array.isArray(raw.Edits)) {
        const edits = raw.Edits.map(edit);
        if (!edits.length || edits.includes(null) || !only(raw, 'Path', 'Edits')) return asItIs;
        return { name: 'MultiEdit', input: { file_path: file, edits } };
      }
      const one = edit(raw);
      return one && only(raw, 'Path', 'Target', 'Replacement') ? { name: 'Edit', input: { file_path: file, ...one } } : asItIs;
    }
    case 'search_web':
      return str(raw.query) ? { name: 'WebSearch', input: { query: raw.query } } : asItIs;
    case 'call_mcp_tool': {
      const args = raw.Arguments ?? {};
      if (!str(raw.ServerName) || !str(raw.ToolName) || !/^[\w.-]+$/.test(raw.ToolName)) return asItIs;
      if (typeof args !== 'object' || Array.isArray(args) || !only(raw, 'ServerName', 'ToolName', 'Arguments')) return asItIs;
      return { name: `mcp__${raw.ServerName}__${raw.ToolName}`, input: args as Record<string, unknown> };
    }
    case 'ask_question': {
      const questions = Array.isArray(raw.questions) ? raw.questions : [];
      return {
        name: 'AskUserQuestion',
        input: {
          questions: questions.map((q: { question?: unknown; options?: unknown; is_multi_select?: unknown } | null) => ({
            question: String(q?.question ?? ''),
            header: '',
            multiSelect: q?.is_multi_select === true,
            options: (Array.isArray(q?.options) ? q.options : []).map((label) => ({ label: String(label) })),
          })),
        },
      };
    }
    default:
      return asItIs;
  }
}

/** The call that starts a Kubi job, as the card of the helper it starts. */
export function kubiJobCall(input: Record<string, unknown>): AgyCall {
  return {
    name: 'Task',
    input: {
      subagent_type: KUBI_AGENT_NAME,
      description: String(input.title ?? 'Work in Kubi'),
      prompt: String(input.brief ?? ''),
      run_in_background: true,
    },
  };
}

export interface AgyUpdate {
  sessionUpdate: string;
  toolCallId: string;
  name?: string;
  title?: string;
  kind?: string;
  status?: string;
  rawInput?: Record<string, unknown> | null;
  rawOutput?: unknown;
  content?: unknown;
}

export const agyToolUseId = (toolCallId: string) => `agy_${toolCallId}`;

/** The start of a call, as the message that makes it. */
export function agyCallMessage(toolCallId: string, call: AgyCall, model: string, uuid: string, parent: string | null = null) {
  return agyMessage({ type: 'tool_use', id: agyToolUseId(toolCallId), name: call.name, input: call.input }, model, uuid, parent);
}

/** What a finished call gave: its text, and its pictures as pictures. */
function outputOf(update: AgyUpdate): string | Record<string, unknown>[] {
  const blocks = (Array.isArray(update.content) ? update.content : []).flatMap((raw): Record<string, unknown>[] => {
    const inner = (raw as { type?: string; content?: { type?: string; text?: string; data?: string; mimeType?: string } } | null)?.content;
    if (inner?.type === 'text' && str(inner.text)) return [{ type: 'text', text: inner.text }];
    if (inner?.type === 'image' && str(inner.data)) {
      return [{ type: 'image', source: { type: 'base64', media_type: inner.mimeType ?? 'image/png', data: inner.data } }];
    }
    return [];
  });
  if (blocks.some((b) => b.type === 'image')) return blocks;
  const raw = update.rawOutput as { output?: unknown } | string | null | undefined;
  if (str(raw)) return raw;
  if (raw && str(raw.output)) return raw.output;
  if (blocks.length) return blocks.map((b) => b.text).join('\n');
  return raw && Object.keys(raw).length ? JSON.stringify(raw) : '';
}

/** The end of a call, or nothing while it is still going. */
export function agyResultMessage(update: AgyUpdate, call: AgyCall | undefined, uuid: string, parent: string | null = null) {
  if (update.status !== 'completed' && update.status !== 'failed') return undefined;
  const content = outputOf(update);
  const code = (update.rawOutput as { exit_code?: unknown } | null)?.exit_code;
  const command = call?.name === 'Bash' ? String(call.input.command) : undefined;
  const badExit = typeof code === 'number' && code !== 0 && !(code === 1 && command && str(content) && foundNothing(command, content));
  return {
    type: 'user',
    uuid,
    parent_tool_use_id: parent,
    ...ENGINE,
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: agyToolUseId(update.toolCallId),
          content,
          ...(update.status === 'failed' || badExit ? { is_error: true } : {}),
        },
      ],
    },
  };
}

// --- questions -----------------------------------------------------------------

interface FormField {
  type?: string;
  title?: string;
  description?: string;
  oneOf?: { const?: unknown; title?: unknown }[];
  enum?: unknown[];
  items?: { anyOf?: { const?: unknown; title?: unknown }[]; oneOf?: { const?: unknown; title?: unknown }[]; enum?: unknown[] };
}

const choicesOf = (f: FormField): { value: unknown; label: string }[] => {
  const named = f.oneOf ?? f.items?.anyOf ?? f.items?.oneOf;
  if (named) return named.map((o) => ({ value: o.const, label: String(o.title ?? o.const ?? '') }));
  return (f.enum ?? f.items?.enum ?? []).map((v) => ({ value: v, label: String(v) }));
};

const questionsOf = (form: unknown): [string, FormField][] =>
  Object.entries((form as { properties?: Record<string, FormField> } | null)?.properties ?? {}).filter(([key]) => !key.endsWith('_other'));

/** A question form as the `AskUserQuestion` card's input. */
export function agyQuestions(form: unknown): Record<string, unknown> {
  return {
    questions: questionsOf(form).map(([key, f]) => ({
      question: f.title ?? f.description ?? key,
      header: '',
      multiSelect: f.type === 'array',
      options: choicesOf(f).map(({ label }) => ({ label })),
    })),
  };
}

/** The card's answers (question text to chosen labels) in the form's own fields. */
export function agyAnswers(form: unknown, answers: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, f] of questionsOf(form)) {
    let rest = answers[f.title ?? f.description ?? key];
    if (!rest) continue;
    const choices = choicesOf(f);
    const exact = choices.find((c) => c.label === rest);
    const picked: unknown[] = [];
    if (exact) {
      picked.push(exact.value);
      rest = '';
    } else if (f.type === 'array') {
      // Longest first: a label can hold a comma of its own, or another label.
      for (const c of [...choices].sort((a, b) => b.label.length - a.label.length)) {
        const at = c.label ? rest.indexOf(c.label) : -1;
        if (at < 0) continue;
        picked.push(c.value);
        rest = rest.slice(0, at) + rest.slice(at + c.label.length);
      }
      rest = rest.replace(/^[,\s]+|[,\s]+$/g, '');
    }
    if (picked.length) out[key] = f.type === 'array' ? picked : picked[0];
    if (rest) out[choices.length ? `${key}_other` : key] = rest;
  }
  return out;
}
