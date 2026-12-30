/**
 * Pictures of a session's Kubi designs, for a phone, which has no Design pane.
 *
 * A phone asks (`kubiPreview`) once a turn that drew designs has ended, or when it
 * opens the session later. The bridge relays a `preview` to the desktop app's
 * hidden Design worker (kubiDesignRelay.ts, web KubiPane's `runPreview`), which has
 * Kubi play the frames one at a time and, for each, says which part of its page to
 * photograph (`kubiPreviewShot`). The shell takes the picture (updates.ts,
 * desktop/src/kubiCamera.ts), the worker is told so and moves on to the next.
 *
 * The pictures wait on disk like captures do (kubiCapture.ts) and the phone reads
 * them in chunks by id. They can show anything the user designs, so they are the
 * owner's alone and are deleted after a while: the next look takes them again.
 */
import {
  KUBI_PREVIEW_VIEW,
  narrowPreviewResult,
  narrowPreviewShot,
  previewLayers,
  type KubiPicture,
  type KubiPictures,
  type KubiPreviewProblem,
  type KubiPreviewShot,
  type ServerMessage,
} from '@lines/shared';
import { dropCapture, hasCapture, holdCapture } from './kubiCapture.ts';
import { NO_PANE_ERROR, type KubiDesignRelay } from './kubiDesignRelay.ts';
import type { KubiShotOutcome } from './updates.ts';

/** A picture is deleted this long after it was taken. */
export const KUBI_PICTURE_TTL_MS = 60 * 60_000;
/** A transcript's tool-call id, as a phone names the last design call. */
const DRAWN_MAX = 200;

/** What a phone asked for, checked. */
interface Ask {
  drawn: string;
  layers: string[];
  all: boolean;
  refresh: boolean;
}

type Shot = { png: string; thumb: string };

interface Run {
  ask: Ask;
  /** What the last progress said, for a phone that joins meanwhile. */
  done: number;
  total: number;
  /** Pictures of this run by frame, held already. */
  taken: Map<string, Shot>;
  /** Asked while this ran, and more than it covers: taken right after. */
  next: Ask | null;
}

export interface KubiPreviewDeps {
  /** To the owner's sockets (mayReceive keeps these from guests). */
  broadcast: (msg: ServerMessage) => void;
  relay: Pick<KubiDesignRelay, 'request' | 'runsPreview'>;
  /** Open the desktop app's Design worker, or keep it open; false where there is none. */
  wakeWorker: (sessionId: string) => boolean;
  /** Size the worker's window and photograph it. */
  shoot: (shot: KubiPreviewShot) => Promise<KubiShotOutcome>;
  /** The document the session links now, or null. */
  projectOf: (sessionId: string) => string | null;
  /** The Design worker's window; a test has its own. */
  window?: typeof WORKER_WINDOW;
  now?: () => number;
  ttlMs?: number;
}

/** The Design worker's window, of which the machine has one: pictures and looks (kubiLooks.ts) take turns with it. */
export const WORKER_WINDOW: { turn: Promise<unknown> } = { turn: Promise.resolve() };

/** A design call's error, for a person: the sentences after the first tell the agent what to do about it. */
function forPhone(error: string): string {
  if (error === NO_PANE_ERROR) return 'The design window on your Mac did not start.';
  return error.split(/(?<=\.)\s/, 1)[0];
}

/** Whether pictures taken for `a` answer `b` too. */
function covers(a: Ask, b: Ask): boolean {
  return a.drawn === b.drawn && (a.all || (!b.all && b.layers.every((l) => a.layers.includes(l))));
}

export class KubiPreviews {
  private readonly held = new Map<string, KubiPictures & { projectId: string; layers: string[] }>();
  private readonly runs = new Map<string, Run>();

  constructor(private readonly deps: KubiPreviewDeps) {}

  /** A phone wants pictures: answered with the ones held when they still hold true, else taken. */
  request(sessionId: string, raw: { drawn?: unknown; layers?: unknown; all?: unknown; refresh?: unknown }): void {
    if (typeof raw.drawn !== 'string' || raw.drawn.length > DRAWN_MAX) return;
    const ask: Ask = { drawn: raw.drawn, layers: previewLayers(raw.layers), all: raw.all === true, refresh: raw.refresh === true };
    if (!ask.all && !ask.layers.length) return;
    if (!this.deps.projectOf(sessionId)) {
      this.answer(sessionId, 'noDocument');
      return;
    }
    const running = this.runs.get(sessionId);
    if (running) {
      // Joins it. What it does not cover is taken right after, once for everybody who asked.
      if (!covers(running.ask, ask)) running.next = running.next && covers(running.next, ask) ? running.next : ask;
      this.progress(sessionId, running);
      return;
    }
    const held = this.current(sessionId);
    if (!ask.refresh && held && covers({ ...held, refresh: false }, ask)) {
      this.answer(sessionId);
      return;
    }
    this.start(sessionId, ask);
  }

  /**
   * The Design worker wants a photograph. Taken only for the tab that is running a
   * `preview` for this session right now; anyone else is not even answered.
   */
  async shot(msg: { sessionId: string; requestId: string; tabId: unknown; shotId: unknown; shot: unknown }): Promise<void> {
    const { sessionId, requestId, shotId } = msg;
    const run = this.runs.get(sessionId);
    if (!run || typeof shotId !== 'string' || !this.deps.relay.runsPreview(sessionId, requestId, msg.tabId)) return;
    const done = (ok: boolean, error?: string) =>
      this.deps.broadcast({ type: 'kubiPreviewShotDone', sessionId, requestId, shotId, ok, ...(error ? { error } : {}) });
    const shot = narrowPreviewShot(msg.shot);
    if (!shot) {
      done(false, 'That is not a part of the page.');
      return;
    }
    if (shot.take && (shot.take.index !== run.done || shot.take.total !== run.total)) {
      run.done = shot.take.index;
      run.total = shot.take.total;
      this.progress(sessionId, run);
    }
    const outcome = await this.deps.shoot(shot);
    // Over meanwhile (the worker went quiet, or was closed): nobody is waiting for this one.
    if (this.runs.get(sessionId) !== run) return;
    if (outcome.ok && outcome.picture && shot.take) this.keep(run, shot.take.frame.id, outcome.picture);
    done(outcome.ok, outcome.ok ? undefined : outcome.error);
  }

  /** The session is gone: so are its pictures. */
  forget(sessionId: string): void {
    this.drop(this.held.get(sessionId)?.pictures ?? []);
    this.held.delete(sessionId);
  }

  private start(sessionId: string, ask: Ask): void {
    const run: Run = { ask, done: 0, total: 0, taken: new Map(), next: null };
    this.runs.set(sessionId, run);
    this.progress(sessionId, run);
    const window = this.deps.window ?? WORKER_WINDOW;
    window.turn = window.turn
      .then(() => this.take(sessionId, run))
      .catch((err: unknown) => {
        console.error('[kubi] design pictures failed:', err);
        return { problem: 'failed' as const, error: err instanceof Error ? err.message : String(err) };
      })
      .then((failed) => {
        this.runs.delete(sessionId);
        // Not used: the run stopped before its frame was in an answer.
        this.drop([...run.taken.values()].map((t) => ({ captureId: t.png, thumbId: t.thumb })));
        this.answer(sessionId, failed?.problem, failed?.error);
        if (run.next && !failed) this.start(sessionId, run.next);
      });
  }

  /** One run, start to end; what stopped it, if something did. */
  private async take(sessionId: string, run: Run): Promise<{ problem: KubiPreviewProblem; error?: string } | null> {
    if (!this.deps.wakeWorker(sessionId)) return { problem: 'noShell' };
    const { ask } = run;
    const before = this.current(sessionId);
    const fresh = ask.refresh ? [] : (before?.pictures ?? []).filter((p) => p.drawn === ask.drawn);
    let outcome;
    try {
      outcome = await this.deps.relay.request(sessionId, {
        op: 'preview',
        input: { layers: ask.layers, ...(ask.all ? { all: true } : {}), ...(fresh.length ? { have: fresh.map((p) => p.frameId) } : {}) },
      });
    } finally {
      // The agent draws in the same window: give it back the page it had.
      void this.deps.shoot({ view: KUBI_PREVIEW_VIEW });
    }
    if (!outcome.ok) {
      return { problem: 'failed', error: forPhone(outcome.error) };
    }
    const result = narrowPreviewResult(outcome.data);
    if (!result) return { problem: 'failed', error: 'The Design worker sent back an answer Lines could not read.' };
    if ('problem' in result) return { problem: result.problem };

    const now = (this.deps.now ?? Date.now)();
    const old = new Map((before && before.projectId === result.projectId ? before.pictures : []).map((p) => [p.frameId, p]));
    const warnings = [...result.warnings];
    const pictures: KubiPicture[] = [];
    for (const frame of result.frames) {
      const shot = run.taken.get(frame.id);
      const kept = old.get(frame.id);
      if (frame.error) warnings.push(`“${frame.name}” could not be photographed: ${frame.error}`);
      if (!shot && !kept) continue;
      run.taken.delete(frame.id);
      const layers = [...new Set([...frame.layers, ...(kept?.layers ?? [])])];
      pictures.push(
        shot
          ? {
              frameId: frame.id,
              name: frame.name,
              width: frame.width,
              height: frame.height,
              captureId: shot.png,
              thumbId: shot.thumb,
              layers,
              drawn: ask.drawn,
              takenAt: now,
              failed: frame.failed,
            }
          : { ...kept!, name: frame.name, layers },
      );
    }
    // Not one of them: that is a failure to tell, not an empty page.
    if (!pictures.length && result.frames.length) {
      return { problem: 'failed', error: result.frames.find((f) => f.error)?.error };
    }
    // Only a look at the whole page says which frames are gone. After any other, the rest stay as they were.
    const seen = new Set(pictures.map((p) => p.frameId));
    const all = ask.all ? pictures : [...[...old.values()].filter((p) => !seen.has(p.frameId)), ...pictures];
    const keeps = new Set(all.map((p) => p.captureId));
    this.drop((before?.pictures ?? []).filter((p) => !keeps.has(p.captureId)));
    this.held.set(sessionId, {
      projectId: result.projectId,
      documentName: result.documentName,
      pageId: result.pageId,
      pageName: result.pageName,
      pictures: all,
      drawn: ask.drawn,
      all: ask.all,
      layers: ask.layers,
      more: result.more,
      warnings,
    });
    return null;
  }

  /** Hold a picture the shell took. A frame taken twice in a run keeps the last. */
  private keep(run: Run, frameId: string, picture: { png: Buffer; thumb: Buffer }): void {
    const previous = run.taken.get(frameId);
    if (previous) this.drop([{ captureId: previous.png, thumbId: previous.thumb }]);
    const ttl = this.deps.ttlMs ?? KUBI_PICTURE_TTL_MS;
    run.taken.set(frameId, { png: holdCapture(picture.png, 'image/png', ttl), thumb: holdCapture(picture.thumb, 'image/png', ttl) });
  }

  /** The session's pictures as far as they are still on disk and of the document it links; undefined for none. */
  private current(sessionId: string) {
    const held = this.held.get(sessionId);
    if (!held) return undefined;
    const pictures = held.pictures.filter((p) => hasCapture(p.captureId) && hasCapture(p.thumbId));
    if (pictures.length < held.pictures.length || held.projectId !== this.deps.projectOf(sessionId)) {
      // Some are gone, so none of it is worth keeping: the next look takes all of them again.
      this.forget(sessionId);
      return undefined;
    }
    return held;
  }

  private drop(pictures: Pick<KubiPicture, 'captureId' | 'thumbId'>[]): void {
    for (const p of pictures) {
      dropCapture(p.captureId);
      dropCapture(p.thumbId);
    }
  }

  private progress(sessionId: string, run: Run): void {
    this.deps.broadcast({ type: 'kubiPreviewProgress', sessionId, done: run.done, total: run.total });
  }

  private answer(sessionId: string, problem?: KubiPreviewProblem, error?: string): void {
    const held = this.current(sessionId);
    const pictures: KubiPictures | null = held
      ? {
          documentName: held.documentName,
          pageId: held.pageId,
          pageName: held.pageName,
          pictures: held.pictures,
          drawn: held.drawn,
          all: held.all,
          more: held.more,
          warnings: held.warnings,
        }
      : null;
    this.deps.broadcast({
      type: 'kubiPreviewResult',
      sessionId,
      pictures,
      ...(problem ? { problem } : {}),
      ...(error ? { error } : {}),
    });
  }
}
