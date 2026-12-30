/**
 * A sent prompt back as a draft: the words that were typed, with their pills, and what the user had
 * pointed at on the canvas as annotations. What is sent has all of it in its text (shared/promptText.ts).
 * Pure, tested in server/src/promptText.test.ts.
 */
import { annotationsInWords, isPictureMarks, referencesOf, saidOf, type Annotation, type MentionRange, type MentionValue, type PromptMention } from '@lines/shared';

/** The layers a `kubi` mention spells out (kubiSelection.ts), as an annotation without a comment. */
function layersOf(block: string): Annotation | null {
  const page = /\(page ([^)\s]+)\)/.exec(block)?.[1];
  const layers = [...block.matchAll(/^ {2}- #(\S+) "(.*)"(?: (\d+)×(\d+))?$/gm)].map(([, id, name, w, h]) => ({
    id,
    name,
    width: w ? Number(w) : null,
    height: h ? Number(h) : null,
  }));
  return page && layers.length ? { id: crypto.randomUUID(), kind: 'layer', pageId: page, anchor: { space: 'layer' }, pts: [], layers, comment: '' } : null;
}

export interface PromptDraft extends MentionValue {
  annotations: Annotation[];
}

export function draftOf(sent: { text: string; mentions?: PromptMention[]; annotations?: Annotation[] }): PromptDraft {
  const text = saidOf(sent.text);
  const words = annotationsInWords(sent.annotations ?? []);
  const blocks = referencesOf(sent.text).filter((b) => b !== words && !isPictureMarks(b));
  const ranges: MentionRange[] = [];
  const layers: Annotation[] = [];
  // One block for each mention, in their order. Where that does not add up nothing can be told apart.
  if (blocks.length === (sent.mentions?.length ?? 0)) {
    sent.mentions?.forEach((m, i) => {
      const token = `@${m.label}`;
      const start = text.indexOf(token);
      const taken = ranges.some((r) => start < r.end && r.start < start + token.length);
      if (m.kind === 'kubi') layers.push(...[layersOf(blocks[i]) ?? []].flat());
      else if (start >= 0 && !taken) ranges.push({ ...m, expansion: blocks[i], start, end: start + token.length });
    });
  }
  return { text, ranges: ranges.sort((a, b) => a.start - b.start), annotations: [...(sent.annotations ?? []), ...layers] };
}

/** Text put before a draft, the draft's pills moved along. */
export function joinDrafts(first: MentionValue, second: MentionValue): MentionValue {
  if (!first.text) return second;
  if (!second.text) return first;
  const by = first.text.length + 2;
  return { text: `${first.text}\n\n${second.text}`, ranges: [...first.ranges, ...second.ranges.map((r) => ({ ...r, start: r.start + by, end: r.end + by }))] };
}
