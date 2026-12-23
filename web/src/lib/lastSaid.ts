/**
 * The last thing said in a session, for the phone's list of the open ones.
 *
 * Pure on purpose, like `pointer.ts`: the server's node:test runner exercises it.
 */
import type { TranscriptEvent } from '@lines/shared';

/** As much as could ever fit on a line. */
const MAX_CHARS = 200;

interface Said {
  type?: string;
  text?: unknown;
  is_error?: boolean;
  result?: unknown;
  /** Set on a subagent's own messages: what it says is not said to the user. */
  parent_tool_use_id?: string | null;
  message?: { content?: unknown };
}

function textOf({ kind, data }: TranscriptEvent): string | null {
  const said = data as Said;
  if (kind === 'user' || kind === 'interject') return typeof said.text === 'string' ? said.text : null;
  if (kind !== 'sdk' || said.parent_tool_use_id) return null;
  if (said.type === 'result') return said.is_error && typeof said.result === 'string' ? said.result : null;
  if (said.type !== 'assistant' || !Array.isArray(said.message?.content)) return null;
  const texts = (said.message.content as { type?: string; text?: string }[]).filter((b) => b.type === 'text' && b.text?.trim());
  return texts.at(-1)?.text ?? null;
}

/** Markdown on one line: its words, without the marks around them or any code. */
function plain(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHARS);
}

/** The agent's last words, why its turn failed, or the prompt still waiting for a reply. Null when none is loaded. */
export function lastSaid(events: readonly TranscriptEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const line = plain(textOf(events[i]) ?? '');
    if (line) return line;
  }
  return null;
}
