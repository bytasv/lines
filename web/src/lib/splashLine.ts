import { fillEdge, isFilling, nextMove, segmentEnd, turnsBack, type LineState, type Shape, type Want } from './splashSteps';

/*
 * The steps under the boot splash's mark (`.lines-splash-steps` in index.html,
 * loader.css): a line with a segment per step, a caption, and "Step 3 of 5".
 *
 * The line is one bar, cut into segments by gaps that slide. Nothing in it changes
 * size, only place, so every move is a transform: smooth between pixels, and kept
 * up by the browser while the page is busy starting the app.
 *
 * A step that ends is played out before the next one begins. Its light runs on to
 * the end of the segment with the fill right behind it, and only then does the
 * wide segment pass on, and the words with it. Which move comes next is decided in
 * lib/splashSteps.ts.
 */

/** The rounding of a segment's ends, which the gaps cut. */
const CAP = 1.5;

/** One pass of the light while a step is under way. As in loader.css, which starts the first. */
const PASS_MS = 1500;
/** The line comes in with the splash; its light waits for that. As in loader.css. */
const ENTER_MS = 320;
/** What is left of a pass when its step ends is run out in this much time, at least and at most. */
const OUT_MIN_MS = 380;
const OUT_MAX_MS = 520;
/** A step that ends before its light set off only fills. */
const FILL_MS = 420;
const MOVE_MS = 620;
/** How far into a move the next thing may start: all but the last hair of it is done. */
const SETTLED_MS = 430;
/** The same for a fill, as a share of its time. Waiting out the rest would read as a pause. */
const FILLED = 0.82;
/** A fill turned back, or a stuck segment let go. */
const BACK_MS = 460;
const BACK_SETTLED_MS = 320;
/** Words this new have not come into sight yet. */
const UNSEEN_MS = 260;
/** Words on their way out are gone by now (loader.css). */
const LEFT_MS = 700;
/** The steps fading without having finished. */
const FADE_MS = 240;

type Curve = [number, number, number, number];
/** As in loader.css. */
const PASS: Curve = [0.45, 0, 0.55, 1];
const LEAVE: Curve = [0.4, 0, 0.7, 0.8];
const FILL: Curve = [0.45, 0, 0.2, 1];
const MOVE: Curve = [0.45, 0, 0.1, 1];

const css = ([x1, y1, x2, y2]: Curve) => `cubic-bezier(${x1}, ${y1.toFixed(3)}, ${x2}, ${y2})`;

/** The curve, bent at its start to set off at the speed (px per ms) the thing already has. */
function from(speed: number, [x1, y1, x2, y2]: Curve, distance: number, ms: number): Curve {
  const slope = distance ? (speed * ms) / distance : 0;
  return [x1, slope ? Math.max(-0.4, Math.min(1.2, slope * x1)) : y1, x2, y2];
}

/** Something that slides sideways, and can be sent elsewhere part way without losing its speed. */
function slider(el: HTMLElement, calm: boolean) {
  let start = 0;
  let goal = 0;
  let run: Animation | null = null;
  let pass = 0;
  const at = (x: number) => `translateX(${x.toFixed(2)}px)`;

  const x = () => {
    if (run?.playState !== 'running') return goal;
    return start + (run.effect?.getComputedTiming().progress ?? 1) * (goal - start);
  };

  /** In px per ms. Moves the animation about to find out, so only for one about to be replaced. */
  const speed = () => {
    if (run?.playState !== 'running') return 0;
    const moving = run;
    const time = Number(moving.currentTime ?? 0);
    const share = (ms: number) => {
      moving.currentTime = ms;
      return moving.effect?.getComputedTiming().progress ?? 0;
    };
    // Negative where a pass starts over, and there the light is out of sight and at rest.
    return (Math.max(0, share(time + 4) - share(Math.max(0, time - 4))) / 8) * (goal - start);
  };

  const set = (to: number) => {
    run?.cancel();
    run = null;
    pass = 0;
    goal = to;
    el.style.transform = at(to);
  };

  return {
    set,
    x,
    send(to: number, ms: number, curve: Curve, keepSpeed = true) {
      const here = x();
      const going = keepSpeed ? speed() : 0;
      set(to);
      if (calm || Math.abs(to - here) < 0.05) return;
      start = here;
      run = el.animate([{ transform: at(here) }, { transform: at(to) }], {
        duration: ms,
        easing: css(from(going, curve, to - here, ms)),
      });
      // Left to itself an animation holds still for a frame or two first, which shows
      // on something already moving. Something at rest is better left to it: after a
      // long task, a start time of now would swallow the first part of the move.
      if (going) run.startTime = document.timeline.currentTime;
    },
    /** Over and over from one place to another; `since` puts it at the point of a pass begun then. */
    loop(a: number, b: number, since: Animation['startTime'] = null, delay = 0) {
      set(b);
      if (calm) return;
      start = a;
      pass = PASS_MS;
      run = el.animate([{ transform: at(a) }, { transform: at(b) }], {
        duration: PASS_MS,
        delay,
        easing: css(PASS),
        iterations: Infinity,
        fill: 'backwards',
      });
      if (since !== null) run.startTime = since;
    },
    looping: () => pass > 0,
    /** What is left of this pass, in ms; null before the first. */
    rest() {
      const delay = run?.effect?.getTiming().delay ?? 0;
      const spent = pass && run ? Number(run.currentTime ?? 0) - delay : 0;
      return spent > 0 ? pass - (spent % pass) : null;
    },
  };
}

/** Words that change by turning: the old leave upwards as the new come from below, or the other way round. */
function roller(el: HTMLElement) {
  const item = (text: string, warn: boolean, place: string) => {
    const span = document.createElement('span');
    span.textContent = text;
    span.dataset.place = place;
    span.toggleAttribute('data-warn', warn);
    return span;
  };
  return {
    set: (text: string, warn = false) => el.replaceChildren(item(text, warn, 'now')),
    /** Says whether there was anything to change. */
    turn(text: string, warn: boolean, back: boolean) {
      const old = el.querySelector<HTMLElement>(`[data-place='now']`);
      if (old?.textContent === text && old.hasAttribute('data-warn') === warn) return false;
      const next = item(text, warn, back ? 'past' : 'ahead');
      el.append(next);
      // Laid out where it comes from, or it would appear in place.
      void next.offsetWidth;
      next.dataset.place = 'now';
      if (old) {
        old.dataset.place = back ? 'ahead' : 'past';
        setTimeout(() => old.remove(), LEFT_MS);
      }
      return true;
    },
  };
}

export interface LineStart {
  /** How many steps. */
  count: number;
  /** The step it comes up on, the ones before it filled, and its caption. Without, it takes over the line the page painted. */
  at?: number;
  text?: string;
  /** Do not move until told to: the light rests half way. */
  still?: boolean;
}

export interface Line {
  /** Follow the app to a step. The line may take a moment longer to get there, and the words follow the line. */
  follow: (want: Want & { text: string }) => void;
  /** Every step is done: fill up, close into one line, and draw in to the middle. Settles once it is gone. */
  finish: () => Promise<unknown>;
  /** Out of the way without having finished. */
  fade: () => Promise<unknown>;
  /** Drop everything under way; the line can then be made anew. */
  stop: () => void;
}

/** Runs the steps in `root`. Null when a part of them is missing: the splash does without. */
export function createLine(root: HTMLElement, { count, at, text, still = false }: LineStart): Line | null {
  const part = (name: string) => root.querySelector<HTMLElement>(`[data-part='${name}']`);
  const [track, box, beam, aheadEl, warnEl, fillEl, bright, words, caption, digit, total] = [
    'track', 'box', 'light', 'ahead', 'warn', 'fill', 'bright', 'words', 'caption', 'digit', 'total',
  ].map(part);
  const gapEls = Array.from(root.querySelectorAll<HTMLElement>(`[data-part='gap']`)).slice(0, count - 1);
  if (!track || !box || !beam || !aheadEl || !warnEl || !fillEl || !bright) return null;
  if (!words || !caption || !digit || !total || gapEls.length < count - 1) return null;
  const status = root.querySelector<HTMLElement>('[role="status"]');

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const painted = at === undefined;
  root.dataset.steps = String(count);

  const style = getComputedStyle(root);
  const px = (name: string) => parseFloat(style.getPropertyValue(`--line-${name}`)) || 0;
  const shape: Shape = { length: px('length'), gap: px('gap'), narrow: px('narrow'), wide: px('wide') };
  const beamWidth = px('light');

  // Read before the light's own animation is switched off, just below.
  const running = painted ? beam.getAnimations?.()[0] : undefined;
  const since = running?.playState === 'running' ? running.startTime : null;
  const spent = since === null ? 0 : Number(running?.currentTime ?? 0);
  beam.style.animation = 'none';

  const [ahead, warn, fill, light] = [aheadEl, warnEl, fillEl, beam].map((el) => slider(el, calm));
  const gaps = gapEls.map((el) => slider(el, calm));
  const say = { caption: roller(caption), digit: roller(digit) };

  let state: LineState = { focus: at ?? 0, filled: at ?? 0, stuck: false };
  let want: Want & { text: string } = { at: state.focus, stuck: false, text: '' };
  let said = state.focus;
  let turned = 0;
  let busy = false;
  let over = false;
  let timer = 0;
  let ending: Animation[] = [];

  const flag = (name: string, on: boolean) => root.toggleAttribute(`data-${name}`, on);
  const edge = (i: number) => fillEdge(shape, count, state.focus, i) - shape.length;

  /** Everything to its place for this state, as one piece: the fill's edge stays under its gap all the way. */
  const lay = (ms: number) => {
    const put = (it: ReturnType<typeof slider>, x: number) => (ms ? it.send(x, ms, MOVE, false) : it.set(x));
    gaps.forEach((gap, i) => put(gap, segmentEnd(shape, state.focus, i) - CAP));
    put(ahead, edge(state.focus));
    put(fill, edge(state.filled - 1));
    put(warn, edge(state.focus - 1));
  };

  /** The light's box over the segment under way. */
  const place = () => {
    const left = state.focus ? segmentEnd(shape, state.focus, state.focus - 1) + shape.gap : 0;
    box.style.left = `${left}px`;
    box.style.width = `${shape.wide}px`;
  };

  /** Let the light run on to the end of its segment. Says how long the fill behind it has. */
  const runOut = (most: number) => {
    const rest = light.rest();
    if (rest === null) {
      if (light.looping()) light.set(-beamWidth);
      return Math.min(FILL_MS, most);
    }
    const ms = Math.min(most, Math.max(OUT_MIN_MS, rest));
    light.send(shape.wide, Math.max(160, Math.min(rest, ms)), LEAVE);
    return ms;
  };

  const hold = (ms: number) => {
    busy = true;
    clearTimeout(timer);
    timer = window.setTimeout(next, ms);
  };

  /** The words for where the line is, once that is where the app is too. */
  const tell = () => {
    if (isFilling(state) || state.focus !== want.at || state.stuck !== want.stuck) return;
    const back = want.at < said;
    said = want.at;
    say.digit.turn(String(want.at + 1), false, back);
    if (!say.caption.turn(want.text, want.stuck, back)) return;
    turned = performance.now();
    if (status) status.textContent = want.text;
  };

  /** One thing at a time, each to its end, until the line is where the app is. */
  function next() {
    busy = false;
    if (over) return;
    const move = nextMove(state, want);
    if (!move) {
      tell();
      if (!state.stuck && !light.looping()) {
        place();
        light.loop(-beamWidth, shape.wide);
      }
      return;
    }
    state = move.line;
    flag('filling', isFilling(state));
    flag('stuck', state.stuck);
    if (move.kind === 'fill') {
      const ms = runOut(OUT_MAX_MS);
      fill.send(edge(state.focus), ms, FILL);
      hold(ms * FILLED);
    } else if (move.kind === 'unfill') {
      fill.send(edge(state.focus - 1), BACK_MS, MOVE, false);
      hold(BACK_SETTLED_MS);
    } else if (move.kind === 'go') {
      if (light.looping()) runOut(OUT_MAX_MS);
      lay(MOVE_MS);
      hold(SETTLED_MS);
    } else if (move.kind === 'stick') {
      const ms = runOut(OUT_MAX_MS);
      warn.send(edge(state.focus), ms, FILL);
      hold(ms);
    } else {
      warn.send(edge(state.focus - 1), BACK_MS, MOVE);
      hold(BACK_SETTLED_MS);
    }
    tell();
  }

  const fade = () => {
    over = true;
    clearTimeout(timer);
    const gone = root.animate({ opacity: 0 }, { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' });
    ending.push(gone);
    return gone.finished.catch(() => undefined);
  };

  lay(0);
  place();
  light.set(-beamWidth);
  if (at !== undefined) {
    for (const name of ['filling', 'stuck', 'away']) flag(name, false);
    say.caption.set(text ?? '');
    say.digit.set(String(at + 1));
    total.textContent = String(count);
    if (status) status.textContent = text ?? '';
    // Come in again, also when the splash never went away.
    root.style.animation = 'none';
    void root.offsetWidth;
    root.style.removeProperty('animation');
  }
  if (still) {
    light.set((shape.wide - beamWidth) / 2);
  } else {
    light.loop(-beamWidth, shape.wide, since, ENTER_MS);
    if (spent < ENTER_MS) hold(ENTER_MS - spent);
  }

  return {
    follow(to) {
      if (over) return;
      want = to;
      // At once, not with the line: the help opening under the steps takes the room.
      flag('away', to.stuck);
      if (!busy || turnsBack(state, want)) next();
      else tell();
    },
    fade,
    finish() {
      if (over) return Promise.resolve();
      if (calm) {
        fill.set(0);
        return fade();
      }
      over = true;
      clearTimeout(timer);
      const ms = 300 + 0.35 * -fill.x();
      runOut(ms);
      flag('filling', true);
      fill.send(0, ms, FILL);

      // The rest is handed to the browser now, each part holding still until its turn:
      // a timer would wait for the app, which is about to mount.
      const end = ms + 430;
      const play = (el: Element, start: number, stop: number, a: Keyframe, b: Keyframe, easing: string) =>
        el.animate(
          [
            { ...a, offset: 0 },
            { ...a, offset: start / end, easing },
            { ...b, offset: stop / end },
            { ...b, offset: 1 },
          ],
          { duration: end, fill: 'both' },
        );
      const [seen, unseen] = [{ opacity: 1 }, { opacity: 0 }];
      const [full, none] = [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }];
      const closing = ms - 50;
      // Better never shown than shown for a blink.
      const leave = performance.now() - turned < UNSEEN_MS ? 0 : closing;
      ending = [
        ...gapEls.map((gap) => play(gap.firstElementChild ?? gap, closing, ms + 150, full, none, 'cubic-bezier(0.4, 0, 0.2, 1)')),
        play(bright, closing, ms + 150, unseen, seen, 'ease-out'),
        play(words, leave, leave + 200, seen, unseen, 'ease-in'),
        play(track, ms + 290, end, seen, unseen, 'ease-in'),
        play(track, ms + 90, end, full, none, 'cubic-bezier(0.65, 0, 0.65, 0.55)'),
      ];
      return Promise.all(ending.map((animation) => animation.finished)).catch(() => undefined);
    },
    stop() {
      over = true;
      clearTimeout(timer);
      for (const animation of ending) animation.cancel();
      ending = [];
      for (const it of [ahead, warn, fill, light, ...gaps]) it.set(it.x());
    },
  };
}
