/**
 * The last thing said in a session, for the inbox and the phone's open ones.
 *
 * Pure on purpose, like `pointer.ts`: the server's node:test runner exercises it.
 */
import { saidIn, type TranscriptEvent } from '@lines/shared';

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
  if (kind === 'user' || kind === 'interject') return saidIn(data as { text?: unknown }) || null;
  if (kind !== 'sdk' || said.parent_tool_use_id) return null;
  if (said.type === 'result') return said.is_error && typeof said.result === 'string' ? said.result : null;
  if (said.type !== 'assistant' || !Array.isArray(said.message?.content)) return null;
  const texts = (said.message.content as { type?: string; text?: string }[]).filter((b) => b.type === 'text' && b.text?.trim());
  return texts.at(-1)?.text ?? null;
}

/** A row of a table as its cells. The one under its heads has none. */
const cells = (row: string) => (/[^\s|:-]/.test(row) ? row.split('|').map((c) => c.trim()).filter(Boolean).join(' · ') : '');

/** Markdown as its words, without the marks around them or any code: on one line, or on its own `lines`, lists included. */
function plain(markdown: string, lines: boolean): string {
  const words = markdown
    .replace(/```[\s\S]*?(?:```|$)/g, '\n')
    .replace(/^\s*\|.*\|[^\S\n]*$/gm, (row) => `\n${cells(row)}`)
    .replace(/^\s*(?:#{1,6}|>)\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, lines ? '\n• ' : '')
    .replace(/^\s*\d+[.)]\s+/gm, lines ? '$&' : '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/(^|[\s(])\*(\S[^*\n]*)\*(?!\w)/gm, '$1$2')
    .trim();
  return lines ? words.replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n') : words.replace(/\s+/g, ' ');
}

/** The agent's last words, why its turn failed, or the prompt still waiting for a reply. Null when none is loaded. */
export function lastSaid(events: readonly TranscriptEvent[], { max = MAX_CHARS, lines = false } = {}): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const words = plain(textOf(events[i]) ?? '', lines);
    if (words) return words.slice(0, max);
  }
  return null;
}
