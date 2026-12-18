import type { TranscriptItem } from './transcript.ts';

const pitches = ['A', 'B', 'C'] as const;

/** Only explicit A/B/C headings in the latest answer can name the choices.
 * The bridge always receives the letter, never text from the agent. */
export function studioConcepts(items: readonly TranscriptItem[]) {
  const fallback = pitches.map((value) => ({ value, label: `Concept ${value}`, description: '' }));
  let last: Extract<TranscriptItem, { kind: 'assistant' }> | undefined;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === 'user') break;
    if (item.kind === 'assistant') {
      last = item;
      break;
    }
  }
  if (!last) return fallback;
  const lines = last.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n')
    .split(/\r?\n/);
  const choices: typeof fallback = [];
  for (const line of lines) {
    const heading = line.trim().replace(/^(?:#{1,6}|[-*+])\s+/, '').replace(/\*\*|__|`/g, '');
    const match = /^(?:(?:concept|pitch|option)\s+)?([ABC])\s*[.):–—-]\s*(.+)$/i.exec(heading);
    if (!match) continue;
    const value = pitches[choices.length];
    if (!value || match[1].toUpperCase() !== value) return fallback;
    // The full pitches stay in the transcript. Repeat just the title when
    // there is one, with a short excerpt for older, untitled pitches.
    const [title] = match[2].split(/\s+[—–-]\s+/, 1);
    if (title.length <= 60) {
      choices.push({ value, label: `${value}. ${title}`, description: '' });
    } else {
      const description = match[2].length > 120 ? match[2].slice(0, 119) + '…' : match[2];
      choices.push({ value, label: `Concept ${value}`, description });
    }
  }
  return choices.length === pitches.length ? choices : fallback;
}
