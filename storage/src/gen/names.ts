/** Names for assets and folders: as they are typed, or from what was asked for. */

/** On one line, and nothing in it but text. Empty when nothing is left. */
export const tidy = (raw: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex
  typeof raw === 'string' ? raw.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '';

const STOP = new Set('a an the of in on at with and for to its it is from by as into over under very just some this that slow wide keep make please image picture photo video clip'.split(' '));

/** A name from what was asked for: its first words that say anything. */
export function nameFrom(prompt: string, fallback: string): string {
  const words = prompt
    // What it was made from is no name for it.
    .replace(/@(image|video|audio) ?\d+/gi, ' ')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/[\s-]+/)
    .filter((w) => w && !STOP.has(w));
  return words.slice(0, 3).join('-').slice(0, 60) || fallback;
}
