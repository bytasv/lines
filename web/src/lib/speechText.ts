/**
 * Conversation mode: Markdown as it should sound. What the eye skims (code,
 * tables, links, paths, emphasis, emoji) is either dropped or replaced with a
 * short pointer to the screen, where the full text stays.
 *
 * Pure, so the rules are unit-tested (server/src/speechText.test.ts).
 */
import { SPOKEN_MARK } from '@lines/shared';

/** Inline code longer than this is not read out; shorter is read as words. */
const INLINE_CODE_MAX = 24;

/** A path-like token: has a slash or a dotted file extension, no spaces. */
const PATH = /(?:~|\.{1,2})?(?:\/?[\w@.+-]+\/)+[\w@.+-]+|\b[\w-]+\.(?:tsx?|jsx?|mjs|cjs|json|md|css|scss|html|py|rs|go|rb|java|kt|swift|ya?ml|toml|sh|sql|txt|lock)\b/g;

function fileName(path: string): string {
  const last = path.split('/').filter(Boolean).pop() ?? path;
  return last.replace(/:\d+(?::\d+)?$/, '');
}

/**
 * Markdown to plain speech text. Block rules run first (fences, tables), then
 * inline ones; the result is one line with single spaces.
 */
export function speechText(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, '\n');

  // Fenced code blocks: a pointer, once per block.
  text = text.replace(/(^|\n)\s*(```|~~~)[^\n]*\n[\s\S]*?(?:\n\s*\2[^\n]*(?=\n|$)|$)/g, "$1There's code on screen.\n");

  // Tables: a header row followed by a |---| separator row, and its body.
  text = text.replace(/(^|\n)\|?[^\n]*\|[^\n]*\n\s*\|?\s*:?-{2,}[^\n]*(?:\n[^\n]*\|[^\n]*)*/g, "$1There's a table on screen.\n");

  const lines = text.split('\n').map((line) =>
    line
      // Headings, quotes, list bullets, numbered items, task boxes.
      .replace(/^\s{0,3}#{1,6}\s+/, '')
      .replace(/^\s*(?:>\s?)+/, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
      // Horizontal rules.
      .replace(/^\s*(?:[-*_]\s*){3,}$/, ''),
  );
  text = lines.join('\n');

  // Images, then links: keep a link's words, drop its target.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => (alt ? alt : ''));
  text = text.replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, (_, label: string) => (/^https?:\/\//.test(label) ? 'a link' : label));
  // Bare URLs.
  text = text.replace(/<?\bhttps?:\/\/[^\s<>)]+>?/g, 'a link');

  // Inline code: short is read as words, long is dropped.
  text = text.replace(/`([^`\n]+)`/g, (_, code: string) => {
    const bare = code.trim().replace(/:\d+(?::\d+)?$/, '');
    if (new RegExp(`^(?:${PATH.source})$`).test(bare)) return fileName(bare);
    return code.length > INLINE_CODE_MAX ? '' : code;
  });

  // File paths down to the file name.
  text = text.replace(PATH, (match) => (match.includes('/') ? fileName(match) : match));

  // Emphasis, strike-through, HTML tags.
  text = text
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])([*_])(\S(?:.*?\S)?)\2(?=[\s.,;:!?)]|$)/g, '$1$3')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '');

  // Emoji and pictographs, the spoken marker included; arrows read as nothing.
  text = text
    .split(SPOKEN_MARK)
    .join('')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s*(?:→|->|=>|←|⇒)\s*/g, ', ');

  // One paragraph: a line break reads as a sentence end when nothing ends it.
  text = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (/[.!?:;,…]$/.test(l) ? l : `${l}.`))
    .join(' ');

  return text
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([.!?])\.+/g, '$1')
    .replace(/,\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Sentences of already-cleaned speech text, for streaming one at a time. */
export function speechSentences(text: string): string[] {
  return (text.match(/[^.!?…]+(?:[.!?…]+["')\]]*|$)/g) ?? []).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
}

/** The first `n` sentences of Markdown, cleaned. */
export function firstSentences(markdown: string, n: number): string {
  return speechSentences(speechText(markdown)).slice(0, n).join(' ');
}
