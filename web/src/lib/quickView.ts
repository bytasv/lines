/**
 * Quick view's transcript: each reply that has a short version becomes one row, with the
 * work that led to it behind "Full reply". Pure, tested in server/src/quickView.test.ts.
 */
import { compactsMidTurn, hasText, isTurnBoundary, type QuickTurnItem, type TranscriptItem } from './transcript.ts';
import { isPassthrough } from './turnSteps.ts';

const isEnd = (item: TranscriptItem) => item.kind === 'result' && !item.recovering;

/** The reply's own Markdown, whichever row holds it. */
export function replyText(items: readonly TranscriptItem[]): string {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === 'streaming') return item.text;
    if (item.kind === 'assistant' && hasText(item)) {
      return item.blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
    }
  }
  return '';
}

/**
 * Run on the flat list, before `foldAgentTurns`. A stretch of work is what lies between
 * two boundary rows, or up to a turn's end. It is wrapped when its last reply has a short
 * version; never folded away with it are permission requests put to the user and
 * compactions in the middle of it, and
 * a turn that failed or was stopped stays as it is. Questions, plans, generated media and
 * workflow markers are boundaries themselves.
 *
 * While the turn runs (`live`) only its last reply is wrapped: the work under way shows
 * as always, and the long text never flashes by.
 */
export function quickTurns(
  items: TranscriptItem[],
  { live, enabled = true }: { live: boolean; enabled?: boolean },
): TranscriptItem[] {
  if (!enabled) return items;
  if (!items.some((i) => (i.kind === 'assistant' || i.kind === 'streaming') && i.quick)) return items;
  const out: TranscriptItem[] = [];
  let work: TranscriptItem[] = [];
  /** The row the stretch began under: it names the wrapped row, before and after the turn ends. */
  let above = '';
  const flush = (next: TranscriptItem | undefined) => {
    let at = work.length - 1;
    while (at >= 0) {
      const item = work[at]!;
      if (item.kind === 'streaming' || (item.kind === 'assistant' && hasText(item))) break;
      at--;
    }
    const reply = work[at] as Extract<TranscriptItem, { kind: 'assistant' | 'streaming' }> | undefined;
    const failed = work.some((i) => i.kind === 'result' && (i.isError || i.stopped));
    if (!reply?.quick || failed) {
      out.push(...work);
    } else {
      const running = live && !next && !work.some(isEnd);
      const stays = (item: TranscriptItem) =>
        item !== reply && (running || (item.kind !== 'result' && isPassthrough(item)));
      const plan =
        next?.kind === 'permission' && next.data.toolName === 'ExitPlanMode' && next.data.quick?.facts ? next : undefined;
      out.push(
        ...work.slice(0, at).filter(stays),
        {
          kind: 'quick-turn',
          key: `q${above || work[0]!.key}`,
          quick: reply.quick,
          items: work.filter((i) => !stays(i)),
          ...(plan ? { plan: plan.resolution ? 'answered' : 'open' } : {}),
        } satisfies QuickTurnItem,
        ...work.slice(at + 1).filter(stays),
      );
    }
    work = [];
  };
  items.forEach((item, i) => {
    if (isTurnBoundary(item) && !compactsMidTurn(item, work)) {
      flush(item);
      out.push(item);
      above = item.key;
      return;
    }
    work.push(item);
    if (isEnd(item)) {
      flush(items[i + 1]);
      above = item.key;
    }
  });
  flush(undefined);
  return out;
}
