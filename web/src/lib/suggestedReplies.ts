import type { ReplySuggestionsData, TranscriptEvent } from '@lines/shared';
import { subagentParentId } from '@lines/shared';

/** What is offered under the agent's last message, if anything still is. */
export function currentSuggestions(events: readonly TranscriptEvent[]): ReplySuggestionsData | null {
  let offered: ReplySuggestionsData | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.kind === 'user' || event.kind === 'interject') return null;
    if (event.kind === 'reply-suggestions') {
      offered ??= event.data as ReplySuggestionsData;
      continue;
    }
    if (event.kind !== 'sdk') continue;
    const type = (event.data as { type?: string } | null)?.type;
    // A background agent still talking is not the agent moving on.
    if (type === 'assistant' && !subagentParentId(event.data)) return null;
    if (type === 'result') return offered?.resultSeq === event.seq ? offered : null;
  }
  return null;
}

/**
 * What the person said first after `resultSeq`: the row a picked reply becomes,
 * when its text is that reply.
 */
export function firstSaidAfter(
  events: readonly TranscriptEvent[],
  resultSeq: number,
): { seq: number; text: string } | null {
  let found: { seq: number; text: string } | null = null;
  for (let i = events.length - 1; i >= 0 && events[i].seq > resultSeq; i--) {
    const event = events[i];
    if (event.kind !== 'user' && event.kind !== 'interject') continue;
    found = { seq: event.seq, text: (event.data as { text?: string }).text ?? '' };
  }
  return found;
}
