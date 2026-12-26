/**
 * Wakes the coordinator once every session it watches has come to rest.
 *
 * A session looks finished for a moment in several places where it is not: a queued
 * message about to start, a result before the workflow or the goal has decided what
 * follows, a background task before its report, a codex plan before its card. So
 * nothing is decided when a session changes: that only sets a check some seconds
 * later, and SessionManager.restState has the last word.
 *
 * The watches themselves are on the coordinator's own record and outlive a restart.
 */
import { isLinesSession, isSessionActive, LINES_WAKES_MAX, type LinesEventData, type LinesWatch, type ServerMessage, type SessionMeta } from '@lines/shared';
import type { SessionManager } from './sessions.ts';
import { sessionLink } from './parallelSessions.ts';

/** How long a session has to have been still. */
export const LINES_WATCH_DELAY_MS = 8_000;

const ENDINGS = {
  finished: 'finished its turn',
  parked: 'finished a workflow step, which waits for the user to approve it',
  failed: 'failed',
  stopped: 'was stopped before it was done',
  gone: 'was deleted',
} as const;

export class LinesWatcher {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private sessions: SessionManager,
    private delayMs = LINES_WATCH_DELAY_MS,
  ) {
    // Whatever was watched when the last bridge stopped.
    if (this.watching()) this.schedule();
  }

  /** Fed with every broadcast. */
  observe(msg: ServerMessage) {
    const id = msg.type === 'sessionUpsert' ? msg.session.id : msg.type === 'sessionDeleted' ? msg.sessionId : null;
    const lines = id && this.watching();
    if (!lines) return;
    if (id === lines.id || lines.lines!.watches.some((w) => w.sessionIds.includes(id))) this.schedule();
  }

  private watching(): SessionMeta | undefined {
    const lines = this.sessions.list().find(isLinesSession);
    return lines?.lines?.watches.length ? lines : undefined;
  }

  private schedule() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        this.check();
      } catch (err) {
        console.error('[lines] watch check failed', err);
      }
    }, this.delayMs);
    this.timer.unref?.();
  }

  private check() {
    const lines = this.watching();
    if (!lines) return;
    const { watches, wakes, paused } = lines.lines!;
    // Told already that it waits for the user, whose next message has this looked at again.
    if (paused) return;
    const done = watches.filter((w) => w.sessionIds.every((id) => this.sessions.restState(id) !== null));
    if (!done.length || this.sessions.restState(lines.id) === null) {
      // What still holds it may end without a word (a goal's judge, a stop landing), so
      // it is looked at again. A turn that runs says so itself.
      const quiet = (id: string) => !isSessionActive(this.sessions.get(id)?.status ?? 'idle');
      if (quiet(lines.id) && watches.some((w) => w.sessionIds.every(quiet))) this.schedule();
      return;
    }
    if (wakes >= LINES_WAKES_MAX) {
      this.sessions.setLinesState(lines.id, { paused: true });
      this.sessions.emitEvent(lines.id, 'lines', { type: 'paused' } satisfies LinesEventData);
      // As a finished turn, so that the inbox has it.
      this.sessions.setStatus(lines.id, 'done');
      return;
    }
    // Off the record first: a watch wakes it once.
    this.sessions.setLinesState(lines.id, { watches: watches.filter((w) => !done.includes(w)), wakes: wakes + 1 });
    this.sessions.wakeLines(
      lines.id,
      this.wakeText(done),
      [...new Set(done.flatMap((w) => w.sessionIds))],
      new Set(done.filter((w) => w.asked).flatMap((w) => w.sessionIds)),
    );
  }

  private wakeText(done: LinesWatch[]): string {
    return done
      .map((watch) => {
        const rows = watch.sessionIds.map((id) => {
          const name = this.sessions.get(id)?.name ?? 'A session';
          return `- [${name.replace(/[[\]\s]+/g, ' ')}](${sessionLink(id)}) (id ${id}) ${ENDINGS[this.sessions.restState(id) ?? 'finished']}`;
        });
        return `The sessions you were watching are done:\n${rows.join('\n')}\n\nYour note to yourself: ${watch.note}`;
      })
      .join('\n\n');
  }
}
