/**
 * A prompt as it is sent: what the user typed, then the block that spells out what they pointed
 * at (@mentions, annotations). The agent reads both; everything that shows a message to a person
 * shows the first alone.
 */

/** The line the block opens with. Old transcripts hold it as it is, so it does not change. */
const MARKER = 'Referenced by the user via @mentions (docs may be stale; source is authoritative):';
const RULE = '---\n';

/** `text` with the block behind it, or as it is when nothing was pointed at. */
export function withReferences(text: string, blocks: readonly string[]): string {
  const body = blocks.filter(Boolean).join('\n\n');
  return body ? `${text}\n\n${RULE}${MARKER}\n\n${body}` : text;
}

/** Where the block starts in a sent text, the empty lines before it included; its length when there is none. */
function blockAt(text: string): number {
  // The last one: a message may quote another.
  const at = text.lastIndexOf(`${RULE}${MARKER}`);
  if (at < 0) return text.length;
  // A message of annotations alone starts with it, trimmed or not.
  if (!text.slice(0, at).trim()) return 0;
  return text.startsWith('\n\n', at - 2) ? at - 2 : text.length;
}

/** What the user typed: a sent text without the block at its end. */
export const saidOf = (text: string): string => text.slice(0, blockAt(text));

/** The block at the end of a sent text, with the empty lines before it; empty when there is none. */
export const tailOf = (text: string): string => text.slice(blockAt(text));

/** The same of a `'user'` or `'interject'` event. A step's opening prompt keeps its instructions, which follow what was typed. */
export function saidIn(data: { text?: unknown; step?: { userText?: string } } | null | undefined): string {
  const text = typeof data?.text === 'string' ? data.text : '';
  if (!data?.step) return saidOf(text);
  const tail = tailOf(data.step.userText ?? '');
  return tail ? text.replace(tail, () => '') : text;
}

/** What the block spells out, one by one, as `withReferences` was given it. */
export const referencesOf = (text: string): string[] =>
  tailOf(text)
    .trimStart()
    .split('\n\n')
    .slice(1)
    .filter(Boolean);
