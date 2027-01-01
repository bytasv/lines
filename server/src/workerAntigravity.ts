import { planModeVerdict } from './autoGuard.ts';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { agyTextDelta, agyUsage, agyToolEvent } from '../../shared/antigravity.ts';
import { acp, acpServers } from './antigravityAcp.ts';
import { agyStatus } from './antigravityCli.ts';

type Hooks = {
  event: (id: string, message: Record<string, unknown> & { type: string }) => void;
  ended: (id: string, error?: string) => void;
  approve: (id: string, name: string, input: Record<string, unknown>) => Promise<{ behavior?: string }>;
};
export const agyTurns = new Map<string, () => void>();

export async function pushAntigravity(
  id: string,
  options: Record<string, unknown>,
  message: unknown,
  hooks: Hooks
) {
  if (agyTurns.has(id)) {
    hooks.ended(id, 'An Antigravity turn is already running.');
    return;
  }
  const { cwd, model, effort, resume } = options;
  const input = message as { text: string; images?: string[] };
  let text = '';
  let plan = '';
  let denied = false;
  let failed = false;
  let replied = false;
  // A plan artifact looks like an ordinary edit until ACP asks permission.
  const pendingEdits = new Map<string, NonNullable<ReturnType<typeof agyToolEvent>>>();
  const captured = new Set<string>();
  function showEdit(id: string) {
    const start = pendingEdits.get(id);
    if (start) emit(start);
    pendingEdits.delete(id);
  }
  const planning = options.planning === true;
  const designing = planning && options.designing === true;
  let sessionId = '';
  let cancelled = false;
  let client: ReturnType<typeof acp> | undefined;
  let timer: NodeJS.Timeout | undefined;
  const emit = (value: Record<string, unknown> & { type: string }) => hooks.event(id, value);
  const quotaNotice = () => /^\s*⚠️?\s*(?:Individual|Weekly|Daily) quota (?:reached|exhausted)\b/i.test(text);
  /** The streamed text as its durable record: deltas alone are not kept. */
  const emitReply = (usage?: ReturnType<typeof agyUsage>) => {
    emit({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } });
    emit({
      type: 'assistant',
      uuid: randomUUID(),
      parent_tool_use_id: null,
      _engine: 'antigravity',
      message: {
        type: 'message',
        id: randomUUID(),
        role: 'assistant',
        model,
        ...(usage ? { usage } : {}),
        content: [{ type: 'text', text }],
      },
    });
  };
  try {
    if (typeof model !== 'string' || !model.startsWith('agy:'))
      throw Error('Invalid Antigravity configuration');
    const { path, reason } = agyStatus();
    if (reason) throw Error(reason);
    if (!path || typeof cwd !== 'string') throw Error('Invalid Antigravity configuration');
    client = acp(
      path,
      cwd,
      (u) => {
        if (u.toolCallId) {
          const event = agyToolEvent(u, model, randomUUID());
          if (captured.has(u.toolCallId)) return;
          if (event && planning && u.sessionUpdate === 'tool_call' && u.kind === 'edit') {
            pendingEdits.set(u.toolCallId, event);
            return;
          }
          if (event) {
            showEdit(u.toolCallId);
            if (u.status === 'failed') failed = true;
            emit(event);
          }
        }
        if (u.sessionUpdate === 'agent_message_chunk' && typeof u.content?.text === 'string') {
          if (!text)
            emit({
              type: 'stream_event',
              event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            });
          text += u.content.text;
          emit(agyTextDelta(u.content.text));
        }
      },
      async (tool) => {
        if (
          cancelled ||
          options.helper ||
          !['read', 'edit', 'execute', 'search', 'fetch', 'delete', 'move', 'other'].includes(tool.kind)
        )
          return false;
        const raw = tool.rawInput ?? {};
        // Capture the proposed plan without authorizing the artifact write.
        if (
          planning &&
          !designing &&
          tool.kind === 'edit' &&
          raw.ArtifactMetadata?.RequestFeedback === true &&
          typeof raw.Path === 'string' &&
          raw.Path.endsWith('/implementation_plan.md') &&
          typeof raw.Content === 'string' &&
          raw.Content.trim()
        ) {
          plan = raw.Content;
          captured.add(tool.toolCallId);
          pendingEdits.delete(tool.toolCallId);
          return false;
        }
        // Keep the CLI in strict mode. Only recognized actions enter Lines' usual guard.
        showEdit(tool.toolCallId);
        const request = mapAgyTool(tool.kind, raw);
        if (
          designing &&
          request &&
          typeof request.input.file_path === 'string' &&
          !request.input.file_path.startsWith('/')
        ) {
          request.input.file_path = join(cwd, request.input.file_path);
        }
        // agy reads the tool schema before requesting an MCP call. This is
        // specific to the Lines-owned server, never an arbitrary MCP directory.
        if (
          request?.name === 'Read' &&
          options.mcpServers &&
          Object.hasOwn(options.mcpServers as object, 'lines') &&
          isLinesSchema(raw.Path)
        )
          return true;
        // Design stays in Lines Plan mode. Only the bridge can authorize a
        // proposal file, after checking the real project root and its contents.
        if (designing && (request?.name === 'Write' || request?.name === 'Edit')) {
          const result = await hooks.approve(id, 'AntigravityDesignFile', {
            tool: request.name,
            input: request.input,
          });
          if (result.behavior !== 'allow') denied = true;
          return !cancelled && result.behavior === 'allow';
        }
        if (
          tool.kind === 'execute' &&
          raw.ServerName === 'lines' &&
          typeof raw.ToolName === 'string' &&
          /^[a-z0-9_]+$/.test(raw.ToolName) &&
          raw.Arguments &&
          typeof raw.Arguments === 'object' &&
          !Array.isArray(raw.Arguments) &&
          Object.keys(raw).every((key) =>
            ['ServerName', 'ToolName', 'Arguments', 'toolSummary'].includes(key)
          )
        ) {
          const result = await hooks.approve(id, 'AntigravityLinesTool', {
            tool: raw.ToolName,
            input: raw.Arguments,
          });
          if (result.behavior !== 'allow') denied = true;
          return !cancelled && result.behavior === 'allow';
        }
        if (planning && !agyPlanRead(request)) {
          denied = true;
          return false;
        }
        const answer = request
          ? await hooks.approve(id, request.name, request.input)
          : await hooks.approve(id, 'AntigravityTool', {
              action: tool.title,
              kind: tool.kind,
              input: tool.rawInput,
            });
        if (answer.behavior !== 'allow') denied = true;
        return !cancelled && answer.behavior === 'allow';
      }
    );
    agyTurns.set(id, () => {
      cancelled = true;
      if (sessionId) client?.send({ method: 'session/cancel', params: { sessionId } });
      client?.close();
    });
    timer = setTimeout(() => client?.close(new Error('Antigravity startup timed out')), 30000);
    const init = await client.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
    if (init.protocolVersion !== 1) throw Error('Unsupported Antigravity protocol');
    const session = await client.request(resume ? 'session/resume' : 'session/new', {
      cwd,
      mcpServers: acpServers((options.mcpServers as Record<string, unknown>) ?? {}),
      ...(resume ? { sessionId: resume } : {}),
    });
    sessionId = resume || session.sessionId;
    if (!sessionId) throw Error('No Antigravity session');
    for (const [configId, value] of [
      // Keep the read-only guard above during discussion without asking ACP for another artifact.
      ['mode', planning && !designing && !options.discussing ? 'plan' : 'default'],
      ['model', model.slice(4)],
      ['thought_level', effort ?? 'high'],
    ]) {
      await client.request('session/set_config_option', { sessionId, configId, value });
    }
    clearTimeout(timer);
    emit({ type: 'agy_session', sessionId });
    const prompt = [
      { type: 'text', text: [options.instructions, input.text].filter(Boolean).join('\n\n') },
      ...(input.images ?? []).map((file) => ({
        type: 'image',
        data: readFileSync(file).toString('base64'),
        mimeType: /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg',
      })),
    ];
    const result = await client.request('session/prompt', { sessionId, prompt });
    // agy can stream a quota notice as a normal end_turn with no RPC error.
    if (quotaNotice()) {
      throw Error('Antigravity quota exhausted. Retry later or switch models.');
    }
    if (result.stopReason !== 'end_turn') throw Error('Antigravity stopped: ' + result.stopReason);
    for (const id of pendingEdits.keys()) showEdit(id);
    if (!cancelled && !(plan.trim() && !designing) && !text.trim()) {
      if (denied) throw Error('A tool request was denied. Antigravity stopped without replying.');
      if (failed) throw Error('An Antigravity tool failed and the agent stopped without replying.');
      throw Error('Antigravity ended without a plan or reply. Retry the turn.');
    }
    const usage = agyUsage(result.usage);
    if (text) emitReply(usage);
    replied = true;
    agyTurns.delete(id);
    emit({ type: 'result', subtype: 'success', is_error: false, usage, _engine: 'antigravity' });
    // Ordinary answers and clarification questions never become approval cards.
    const proposal = plan || text.match(/<proposed_plan>\s*([\s\S]+?)\s*<\/proposed_plan>\s*$/)?.[1];
    if (planning && !options.designing && !cancelled && proposal?.trim()) {
      emit({ type: 'agy_plan', plan: proposal });
    }
  } catch (e) {
    agyTurns.delete(id);
    // A stopped or failed turn keeps what it had already said.
    if (!replied && text.trim() && !quotaNotice()) emitReply();
    const reason = e instanceof Error ? e.message : 'Antigravity failed';
    hooks.ended(
      id,
      cancelled
        ? undefined
        : /quota|resource_exhausted|429/i.test(reason)
        ? 'Antigravity quota exhausted. Retry later or switch models.'
        : reason
    );
  } finally {
    clearTimeout(timer);
    client?.close();
  }
}

export function mapAgyTool(
  kind: string,
  raw: Record<string, unknown>
): { name: string; input: Record<string, unknown> } | undefined {
  const file = raw.Path;
  if (kind === 'read' && typeof file === 'string' && file)
    return { name: 'Read', input: { file_path: file } };
  if (
    kind === 'execute' &&
    typeof raw.CommandLine === 'string' &&
    raw.CommandLine.trim() &&
    Object.keys(raw).every((key) => ['CommandLine', 'WaitMsBeforeAsync', 'toolSummary'].includes(key))
  ) {
    return { name: 'Bash', input: { command: raw.CommandLine } };
  }
  if (kind !== 'edit' || typeof file !== 'string' || !file) return;
  if (
    typeof raw.Target === 'string' &&
    typeof raw.Replacement === 'string' &&
    Object.keys(raw).every((key) => ['Path', 'Target', 'Replacement', 'toolSummary'].includes(key))
  ) {
    return { name: 'Edit', input: { file_path: file, old_string: raw.Target, new_string: raw.Replacement } };
  }
  if (
    typeof raw.Content === 'string' &&
    (raw.Overwrite === undefined || typeof raw.Overwrite === 'boolean') &&
    Object.keys(raw).every((key) => ['Path', 'Content', 'Overwrite', 'toolSummary'].includes(key))
  ) {
    return { name: 'Write', input: { file_path: file, content: raw.Content } };
  }
}

export function agyPlanRead(request: ReturnType<typeof mapAgyTool>): boolean {
  return (
    request?.name === 'Read' ||
    (request?.name === 'Bash' && planModeVerdict('Bash', request.input, []).kind === 'read')
  );
}

function isLinesSchema(file: unknown): boolean {
  const prefix = join(homedir(), '.gemini', 'lines-agy', 'mcp', 'lines') + '/';
  if (
    typeof file !== 'string' ||
    !file.startsWith(prefix) ||
    !/^[a-z0-9_]+\.json$/.test(file.slice(prefix.length))
  )
    return false;
  try {
    return realpathSync(file) === file;
  } catch {
    return false;
  }
}
