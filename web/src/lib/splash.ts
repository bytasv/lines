import { useLayoutEffect, useSyncExternalStore } from 'react';
import { createLine, type Line } from './splashLine';
import { stepsFor, type StepId } from './splashSteps';

/**
 * The boot splash: `#lines-splash` in index.html. The HTML paints it before any
 * script runs, and it stays that same element until something the user has to
 * see takes over. React never re-renders it, so the loop that starts at first
 * paint runs straight through every boot step. Only the steps under the mark move
 * on: a line with a segment per step, a caption and a count (lib/splashLine.ts).
 *
 * A screen holds the splash with `useSplash` while it waits, and names the step it
 * waits for. The line follows the newest claim, a moment behind where a step is
 * still playing out, and the caption follows the line. The app waits for neither,
 * until the hand-over. Once nothing holds
 * it, the mark finishes drawing and the splash fades out over whatever rendered
 * beneath: the landing page, or a gate that needs input.
 *
 * The app is handed over differently (`awaitApp`). Rendering it is the heaviest
 * thing boot does, and doing that under the running loop stalled both the loop
 * and the fade. So the app mounts only once the mark has finished and stands
 * still, kept out of sight; the splash fades once the app has painted, and the
 * app fades in the moment the splash is gone. A start that really finished fills
 * the line and draws it in; anything else that takes over fades the steps, so it
 * never looks like one.
 *
 * The hand-over can be held (`holdApp`): the "What's new" card shows in the
 * splash's slot over the finished mark, with the app mounted unseen beneath it,
 * and the fade waits until the card is closed.
 *
 * A later claim (switching machines from inside the app) brings the splash back.
 */

const root = document.getElementById('lines-splash');
const steps = document.getElementById('lines-splash-steps');
const slot = document.getElementById('lines-splash-slot');
const hero = root?.querySelector<HTMLElement>('.lines-splash-hero') ?? null;
const appRoot = document.getElementById('root');

/**
 * index.html hid the splash before first paint: a landing route, or a visitor
 * with no signed-in Clerk cookie. Read at module load, before any claim can
 * change it.
 */
export const splashSkippedAtBoot = root?.dataset.state === 'hidden';

/**
 * `finishing`: the mark is settling onto the finished logo. `finished`: it has,
 * and the splash is waiting for the app to mount under it.
 */
export type SplashState = 'shown' | 'finishing' | 'finished' | 'leaving' | 'hidden';

/** What a screen holding the splash is waiting for. */
export interface SplashClaim {
  step: StepId;
  /** The step's caption, or why it is stuck. */
  text: string;
  /** Nothing is coming until the user, or the machine, does something. */
  stuck?: boolean;
}

/** Live claims in mount order. The newest one is shown. */
const claims = new Map<symbol, SplashClaim>();
let line: Line | null = null;
/** The steps the line has a segment for. */
let order: readonly StepId[] = [];
/** The line's way out, which the hand-over waits for. */
let lineGone: Promise<unknown> = Promise.resolve();
let settleFrame = 0;
let hideTimer = 0;
let appTimer = 0;
/** Bumped whenever a leave starts or the splash is shown again, so a stale step knows to stop. */
let leaveRun = 0;
/** The mark's settle onto the finished logo, while a leave is running it. */
let settling: Animation[] = [];
/** The app ready to take over and not yet mounted, by token; 0 for none. */
let appExpected = 0;
let appTokens = 0;
/** That app comes at the end of a start, rather than because the wait for one ran out. */
let appComplete = false;
/** The fade under way ends by fading the app in. */
let revealOnHide = false;
/** Something is showing over the finished mark, and the app's hand-over waits for it. */
let held = false;
/** The slot's last height, where the mark last rested in a window how tall, and the glide between two such places. */
let slotWatch: ResizeObserver | null = null;
let slotHeight = 0;
let rootHeight = 0;
let heroTop = 0;
let gliding: Animation[] = [];
const listeners = new Set<() => void>();

/** How long each part of the mark takes to settle, and the step between parts in reading order. */
const MARK_SETTLE_MS = 400;
const MARK_STAGGER_MS = 25;
/** The finished mark, held still for a beat before it fades. */
const MARK_HOLD_MS = 120;
/** Upper bound on the fade in loader.css (550ms), for when `transitionend` never fires. */
const LEAVE_FALLBACK_MS = 1000;
/** How long the finished mark waits for an app that said it was coming. */
const APP_MOUNT_FALLBACK_MS = 4000;
/** The app's own fade-in, once the splash has gone. */
const APP_FADE_MS = 500;
/** The mark and what hangs under it gliding to their new places when the slot changes size. */
const GLIDE_MS = 650;

function setState(state: SplashState) {
  if (!root || root.dataset.state === state) return;
  root.dataset.state = state;
  for (const listener of listeners) listener();
}

function show(claim: SplashClaim) {
  cancelAnimationFrame(settleFrame);
  settleFrame = 0;
  clearTimeout(hideTimer);
  clearTimeout(appTimer);
  if (!root) return;
  const back = root.dataset.state !== 'shown';
  if (back) {
    leaveRun++;
    unwatchSlot();
    restartMark();
    revealOnHide = false;
    appRoot?.style.removeProperty('opacity');
  }
  setState('shown');
  watchSlot();
  follow(claim, back);
}

/** Send the line to the claim's step. `anew` when the splash comes up again, for a start of its own. */
function follow({ step, text, stuck = false }: SplashClaim, anew: boolean) {
  if (!steps) return;
  if (!line || anew) {
    const set = stepsFor(step);
    order = set.steps;
    const count = order.length;
    // At boot the page has painted the line already, on its first step.
    const painted = !anew && Number(steps.dataset.steps) === count;
    line?.stop();
    line = createLine(steps, painted ? { count } : { count, at: set.at, text });
  }
  line?.follow({ at: Math.max(0, order.indexOf(step)), stuck, text });
}

/** What the properties the loop animates are right now, for one part of the mark. */
function pose(el: Element): Keyframe {
  const style = getComputedStyle(el);
  return { opacity: style.opacity, transform: style.transform, strokeDashoffset: style.strokeDashoffset };
}

/**
 * Bring the mark from wherever its loop is onto the finished logo: every bracket
 * drawn, every line typed, the comet gone. The loop has no end of its own, and
 * fading it out as it was cut it off mid-stroke.
 *
 * The finished logo is each part's resting style, which is what stopping its
 * loop leaves behind, so this only animates from the pose the loop was in.
 */
function completeMark(): Promise<unknown> {
  if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
  const parts = Array.from(root.querySelectorAll<SVGElement>('.lines-loader-anim'));
  // Every part read mid-loop before any is stopped: a stopped part reads its rest.
  const from = parts.map(pose);
  for (const el of parts) el.style.animation = 'none';
  settling = parts.map((el, n) =>
    el.animate(
      // The comet fades where it is, rather than sliding back to its start.
      [from[n], el.classList.contains('lines-loader-comet') ? { ...from[n], opacity: '0' } : pose(el)],
      {
        duration: MARK_SETTLE_MS,
        delay: (Number(el.style.getPropertyValue('--i')) || 0) * MARK_STAGGER_MS,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        // Both: a part still waiting its turn would rest on the finished logo,
        // then vanish and be drawn again.
        fill: 'both',
      },
    ),
  );
  return Promise.all(settling.map((animation) => animation.finished));
}

/** Undo completeMark: back to the loop, from its start. */
function restartMark() {
  for (const animation of settling) animation.cancel();
  settling = [];
  root?.querySelectorAll<SVGElement>('.lines-loader-anim').forEach((el) => el.style.removeProperty('animation'));
}

function fadeIn(el: HTMLElement) {
  el.style.removeProperty('opacity');
  // Eases out: it picks up where the splash's ease-in fade left off (loader.css).
  el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: APP_FADE_MS, easing: 'cubic-bezier(0, 0, 0.2, 1)' });
}

function hide() {
  if (root?.dataset.state !== 'leaving') return;
  unwatchSlot();
  setState('hidden');
  if (revealOnHide && appRoot) fadeIn(appRoot);
  revealOnHide = false;
}

function fadeOut(revealApp: boolean) {
  clearTimeout(appTimer);
  if (root?.dataset.state !== 'finishing' && root?.dataset.state !== 'finished') return;
  revealOnHide = revealApp;
  setState('leaving');
  hideTimer = window.setTimeout(hide, LEAVE_FALLBACK_MS);
}

function leave() {
  if (!root || root.dataset.state !== 'shown') return;
  const run = ++leaveRun;
  setState('finishing');
  // Held, the steps have made way for the card already.
  lineGone = (!held && (appExpected && appComplete ? line?.finish() : line?.fade())) || Promise.resolve();
  void completeMark()
    // Cancelled because the splash was shown again; `run` below says so.
    .catch(() => undefined)
    .then(() => {
      if (run !== leaveRun) return;
      if (appExpected) {
        // The app mounts under the finished mark, out of sight until the splash
        // has gone; appMounted() starts the fade.
        appRoot?.style.setProperty('opacity', '0');
        setState('finished');
        // Not while held: the fallback would fade an open card away.
        if (!held) appTimer = window.setTimeout(() => fadeOut(true), APP_MOUNT_FALLBACK_MS);
        return;
      }
      setTimeout(() => {
        if (run === leaveRun) fadeOut(false);
      }, MARK_HOLD_MS);
    });
}

root?.addEventListener('transitionend', (event) => {
  if (event.target === root && event.propertyName === 'opacity') hide();
});

function settle() {
  const newest = Array.from(claims.values()).pop();
  if (newest !== undefined) {
    show(newest);
    return;
  }
  if (settleFrame) return;
  // Two frames before letting go. One step handing over to the next releases and
  // re-claims within a single commit, and whatever rendered beneath should have
  // painted before the fade starts revealing it.
  settleFrame = requestAnimationFrame(() => {
    settleFrame = requestAnimationFrame(() => {
      settleFrame = 0;
      if (claims.size === 0) leave();
    });
  });
}

/**
 * Called once after the first commit. It lets the splash go when no screen
 * claimed it: the landing page, /welcome, /join.
 */
export function settleSplash() {
  settle();
}

/**
 * Holds the splash up on the claim's step while mounted. `null` holds nothing.
 * Returns the slot under the steps, for a portal, while claiming.
 *
 * A layout effect, not a passive one: the claim has to land in the same commit
 * that unmounts the previous step, or the splash starts leaving in between.
 */
export function useSplash(claim: SplashClaim | null): HTMLElement | null {
  const { step, text = '', stuck = false } = claim ?? {};
  useLayoutEffect(() => {
    if (!step) return;
    const key = Symbol(step);
    claims.set(key, { step, text, stuck });
    settle();
    return () => {
      claims.delete(key);
      settle();
    };
  }, [step, text, stuck]);
  return claim === null ? null : slot;
}

/** A boot step with nothing to show but itself. */
export function SplashStep(claim: SplashClaim) {
  useSplash(claim);
  return null;
}

/**
 * An app is ready to take over. Called in the same commit that releases its
 * claim, so the leave that follows knows to stop at `finished` and wait for
 * `appMounted` instead of fading over an empty page. The disposer withdraws an
 * app that unmounts before it ever rendered, and the splash then leaves as it
 * would for any other screen.
 *
 * `complete` says whether every step of the start is behind it. Without, the app
 * comes up because the wait for a machine ran out, and the line does not fill.
 */
export function awaitApp(complete: boolean): () => void {
  const token = ++appTokens;
  appExpected = token;
  appComplete = complete;
  return () => {
    if (appExpected !== token) return;
    appExpected = 0;
    if (root?.dataset.state === 'finished') {
      appRoot?.style.removeProperty('opacity');
      fadeOut(false);
    }
  };
}

/**
 * The app has committed under the finished mark. Two frames for its first paint
 * and whatever its mount set off, then the splash fades, and the app fades in the
 * moment the splash is gone.
 */
export function appMounted() {
  appExpected = 0;
  if (!root || root.dataset.state === 'hidden') {
    if (appRoot) fadeIn(appRoot);
    return;
  }
  if (held || root.dataset.state !== 'finished') return;
  handOver();
}

/**
 * Two frames for the app's first paint, and whatever is left of the line's way
 * out, then the splash fades and the app fades in after it.
 */
function handOver() {
  const run = leaveRun;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      void lineGone.then(() => {
        if (run === leaveRun) fadeOut(true);
      });
    }),
  );
}

/**
 * Hold the app's hand-over at the finished mark while something shows in the
 * splash's slot (`splashSlot`). Called in the same commit as `awaitApp`. The
 * app still mounts beneath, out of sight; the release starts the usual fade
 * once it has. The steps are hidden meanwhile (`data-held`, loader.css): what the
 * slot shows has its own heading.
 *
 * Null when there is no splash up to hold (skipped at boot, or already gone).
 */
export function holdApp(): (() => void) | null {
  if (!root || root.dataset.state === 'hidden' || root.dataset.state === 'leaving') return null;
  held = true;
  clearTimeout(appTimer);
  root.dataset.held = '';
  return () => {
    if (!held) return;
    held = false;
    // An app still to mount fades the splash itself, from appMounted().
    if (appExpected || root.dataset.state !== 'finished') return;
    handOver();
  };
}

/**
 * Help taller than the room under the steps pushes the mark up, and while held the
 * mark and the slot are centred as one group (`data-held`, loader.css). When the
 * slot changes height they glide to their new place rather than jumping there: a
 * ResizeObserver reports after layout and before paint, so the move can be played
 * back from where the mark was.
 */
function watchSlot() {
  if (slotWatch || !root || !slot || !hero || typeof ResizeObserver === 'undefined') return;
  heroTop = hero.offsetTop;
  slotHeight = slot.offsetHeight;
  rootHeight = root.offsetHeight;
  slotWatch = new ResizeObserver(() => {
    if (slot.offsetHeight !== slotHeight) {
      slotHeight = slot.offsetHeight;
      glide();
    } else if (root.offsetHeight !== rootHeight) {
      // The window changed, not what is in it: nothing to glide from.
      heroTop = hero.offsetTop;
    }
    rootHeight = root.offsetHeight;
  });
  slotWatch.observe(slot);
  slotWatch.observe(root);
}

function glide() {
  if (!hero || !steps || !slot) return;
  // Where the mark shows right now: where it last rested, plus a glide still under way.
  const transform = getComputedStyle(hero).transform;
  const offset = transform && transform !== 'none' ? new DOMMatrixReadOnly(transform).m42 : 0;
  stopGlide();
  const top = hero.offsetTop;
  const from = heroTop + offset - top;
  heroTop = top;
  if (Math.abs(from) < 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Not the content as a whole: the account menu in the help is `position: fixed`
  // and would move with it. The help itself comes in by its own animation.
  gliding = [hero, held ? slot : steps].map((el) =>
    el.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], {
      duration: GLIDE_MS,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    }),
  );
}

function stopGlide() {
  for (const animation of gliding) animation.cancel();
  gliding = [];
}

function unwatchSlot() {
  slotWatch?.disconnect();
  slotWatch = null;
  stopGlide();
  if (root) delete root.dataset.held;
}

/** The slot under the steps, for a portal that is not a claim (`useSplash(null)` returns none). */
export function splashSlot(): HTMLElement | null {
  return slot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function currentState(): SplashState {
  return (root?.dataset.state as SplashState | undefined) ?? 'hidden';
}

/** Where the splash is in its hand-over; `hidden` when there is no splash at all. */
export function useSplashState(): SplashState {
  return useSyncExternalStore(subscribe, currentState);
}
