/**
 * Live dictation's pure decisions, apart from the hook so node tests can import
 * them (`useVoiceDictation.ts` pulls in the store and the socket).
 */

/** A field's text with a transcript appended, a space between when it has some. */
export function appendTranscript(current: string, text: string): string {
  return current.trim() ? `${current.trimEnd()} ${text}` : text;
}

/** Two transcript pieces in order, either possibly empty. */
export function joinTranscript(first: string, second: string): string {
  return first && second ? appendTranscript(first, second) : first || second;
}

/**
 * What a finished commit does with its range. `advance`: the range is done, its
 * text (possibly none) joins the committed text and the open tail starts at the
 * cut. `retry`: the range stays open and folds into the next chunk or Finish's
 * tail — for an empty commit over audio the preview showed words for, since
 * advancing would drop those words from the screen and from the final text.
 * An empty commit with an empty preview is real silence and advances, so it is
 * not transcribed again.
 */
export function commitOutcome({ text, previewText }: { text: string; previewText: string }): 'advance' | 'retry' {
  return !text.trim() && previewText.trim() ? 'retry' : 'advance';
}
