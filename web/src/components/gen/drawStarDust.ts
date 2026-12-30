import { clockMs, CORNER, dropDust, FASTER, grainAt, middleOf, pressDust, SWELL, within, type Box, type Dust, type Point } from '../../lib/starDust';

/*
 * A drop into the library, and a star that is pressed, in one movement. Dust leaves in the
 * shape of the star it was let go on, flows into the place held open for the picture, brings
 * the picture up as it comes in, and is the star in its corner. A star that is pressed sends
 * its dust to where the starred ones are. Drawn over the app in a layer of its own, as an
 * amount spent is (spend.ts). The times are the dust's (lib/starDust.ts).
 */

const SVG = 'http://www.w3.org/2000/svg';
/** The app's own stars, filled and in outline, in a box of 24. */
const FILLED =
  'M8.243 7.34l-6.38 .925l-.113 .023a1 1 0 0 0 -.44 1.684l4.622 4.499l-1.09 6.355l-.013 .11a1 1 0 0 0 1.464 .944l5.706 -3l5.693 3l.1 .046a1 1 0 0 0 1.352 -1.1l-1.091 -6.355l4.624 -4.5l.078 -.085a1 1 0 0 0 -.633 -1.62l-6.38 -.926l-2.852 -5.78a1 1 0 0 0 -1.794 0l-2.853 5.78z';
const OUTLINE = 'M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z';
/** What is chosen: it stands out by contrast alone. As `--lines-mini-ink` in assets.css. */
const INK = 'light-dark(#171717, #f0f0f0)';

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const px = (n: number) => `${n}px`;
const placed = (b: Box): Partial<CSSStyleDeclaration> => ({ left: px(b.x), top: px(b.y), width: px(b.w), height: px(b.h) });
const seen = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

/** Where something is laid out in `root`, on the screen: not where an animation has it at the moment. */
function laidOut(root: HTMLElement, el: HTMLElement): Box {
  const base = root.getBoundingClientRect();
  let [x, y] = [base.left + root.clientLeft, base.top + root.clientTop];
  for (let n: HTMLElement | null = el; n && n !== root; ) {
    x += n.offsetLeft;
    y += n.offsetTop;
    const up = n.offsetParent as HTMLElement | null;
    if (up && up !== root) {
      x += up.clientLeft - up.scrollLeft;
      y += up.clientTop - up.scrollTop;
    }
    n = up;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

function part(parent: HTMLElement, style: Partial<CSSStyleDeclaration>, text = ''): HTMLElement {
  const node = document.createElement('div');
  Object.assign(node.style, { position: 'absolute', boxSizing: 'border-box' }, style);
  node.textContent = text;
  parent.append(node);
  return node;
}
function glyph(parent: HTMLElement, d: string, size: number, paint: Partial<CSSStyleDeclaration>): SVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  Object.assign(svg.style, { display: 'block', flex: 'none', width: px(size), height: px(size) }, paint);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  parent.append(svg);
  return svg;
}

/** The parts of one animation: started together, and cleared together. */
function scene() {
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.testid = 'star-dust';
  Object.assign(layer.style, { position: 'fixed', inset: '0', zIndex: '300', overflow: 'hidden', pointerEvents: 'none' });
  document.body.append(layer);
  const parts: Animation[] = [];
  const ends: (() => void)[] = [];
  let dust: { until: number; draw: (t: number) => void } | null = null;
  let frame = 0;
  let over = false;
  const run = (node: Element, frames: Keyframe[], delay: number, duration: number, easing: string, fill: FillMode) => {
    const a = node.animate(frames, { delay, duration, easing, fill });
    a.playbackRate = FASTER;
    // Held at its first moment until all of it starts.
    a.pause();
    a.currentTime = 0;
    parts.push(a);
  };
  const stop = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    for (const a of parts) a.cancel();
    for (const end of ends) end();
    layer.remove();
  };
  return {
    layer,
    /** Something of the animation's own: as its first frame until then, as its last from then on. */
    move: (node: Element, frames: Keyframe[], delay: number, duration: number, easing = 'ease-out') => run(node, frames, delay, duration, easing, 'both'),
    /** The same, left as it is until then: out of sight (`opacity: '0'`). */
    later: (node: Element, frames: Keyframe[], delay: number, duration: number, easing = 'ease-out') => run(node, frames, delay, duration, easing, 'forwards'),
    /** Something of the app's: its own until then, and again after. */
    app: (node: Element | null | undefined, frames: Keyframe[], delay: number, duration: number, easing = 'ease-out') => node && run(node, frames, delay, duration, easing, 'none'),
    /** The same, as its first frame until then: not to be seen yet. */
    hold: (node: Element | null | undefined, frames: Keyframe[], delay: number, duration: number, easing = 'ease-out') => node && run(node, frames, delay, duration, easing, 'backwards'),
    dust: (until: number, draw: (t: number) => void) => {
      dust = { until, draw };
    },
    after: (end: () => void) => ends.push(end),
    start: () => {
      dust?.draw(0);
      let began: number | undefined;
      const next = (now: number) => {
        if (began === undefined) {
          began = now;
          for (const a of parts) a.play();
        }
        const t = (now - began) * FASTER;
        dust?.draw(t);
        if (dust && t < dust.until) frame = requestAnimationFrame(next);
      };
      // What the drop changes in the app is drawn first, and may take a moment: the star is on the
      // button meanwhile, and its dust leaves without a stutter.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(next);
      });
      void Promise.all(parts.map((a) => a.finished)).then(stop, () => {});
      return stop;
    },
  };
}
type Scene = ReturnType<typeof scene>;

/** The dust on one canvas, as large as where it goes. Gone at `until`. */
function stream(s: Scene, { grains, bend }: Dust, until: number): void {
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  if (!pen) return;
  const xs = [...bend, ...grains.map((g) => g.to)].map((p) => p.x);
  const ys = [...bend, ...grains.map((g) => g.to)].map((p) => p.y);
  const area = { x: Math.min(...xs) - 40, y: Math.min(...ys) - 40, w: 0, h: 0 };
  area.w = Math.max(...xs) + 40 - area.x;
  area.h = Math.max(...ys) + 40 - area.y;
  const ratio = Math.min(2, window.devicePixelRatio || 1) * (area.w * area.h > 500_000 ? 1 : 1.25);
  canvas.width = Math.ceil(area.w * ratio);
  canvas.height = Math.ceil(area.h * ratio);
  // The colour as the page has it: a canvas knows no themes.
  Object.assign(canvas.style, { position: 'absolute', color: INK, ...placed(area) });
  s.layer.append(canvas);
  const ink = getComputedStyle(canvas).color;
  const line = (from: Point, to: Point, width: number, colour: string, alpha: number) => {
    pen.globalAlpha = alpha;
    pen.strokeStyle = colour;
    pen.lineWidth = width;
    pen.beginPath();
    pen.moveTo(from.x, from.y);
    // A dot, where it stands still.
    pen.lineTo(to.x + 0.01, to.y);
    pen.stroke();
  };
  s.dust(until, (t) => {
    pen.setTransform(ratio, 0, 0, ratio, -area.x * ratio, -area.y * ratio);
    pen.clearRect(area.x, area.y, area.w, area.h);
    if (t >= until) return;
    pen.lineCap = 'round';
    for (const g of grains) {
      const at = grainAt(bend, g, t);
      if (!at) continue;
      // On a picture it is the badge's own white, with an edge to be seen by; on the menu it is the menu's ink.
      const over = at.p > 0.8;
      if (over) line(at.before, at.now, g.r * 2 + 1.5, '#000', 0.24 * at.opacity);
      line(at.before, at.now, g.r * 2, over ? '#f4f4f4' : ink, at.opacity * (at.p > 0 && at.p < 0.8 ? 0.92 : 1));
    }
    pen.globalAlpha = 1;
  });
}

const BUMP: Keyframe[] = [{ transform: 'none' }, { transform: 'scale(1.45) rotate(-10deg)', offset: 0.32 }, { transform: 'scale(0.93) rotate(2deg)', offset: 0.66 }, { transform: 'none' }];

/** A row on the left counts what came in. `was`: what its number was; null leaves it alone. */
function count(s: Scene, root: HTMLElement, row: HTMLElement, was: string | null, when: number, starred: boolean): void {
  const b = laidOut(root, row);
  // Scrolled out of sight in its list: there is nothing to count it on.
  const list = row.parentElement && laidOut(root, row.parentElement);
  if (list && (b.y < list.y - 4 || b.y + b.h > list.y + list.h)) return;
  const wash = part(s.layer, { ...placed(b), borderRadius: '6px', background: INK, opacity: '0' });
  s.later(wash, [{ opacity: 0.24 }, { opacity: 0 }], when, 700);

  const number = row.querySelector<HTMLElement>('em');
  if (number && was !== null) {
    const n = laidOut(root, number);
    const { color, fontSize, fontFamily, lineHeight } = getComputedStyle(number);
    const old = part(s.layer, { left: px(n.x + n.w - 40), top: px(n.y), width: '40px', height: px(n.h), textAlign: 'right', fontVariantNumeric: 'tabular-nums', color, fontSize, fontFamily, lineHeight }, was);
    s.move(old, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-10px)' }], when, 200, 'ease-in');
    s.hold(number, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'translateY(-2px)', offset: 0.6 }, { opacity: 1, transform: 'none' }], when + 80, 320);
  }
  const icon = row.querySelector('svg');
  s.app(icon, BUMP, when, 480);
  if (starred && icon) {
    // Filled for a moment, over the row's own outline.
    const full = glyph(part(s.layer, { left: px(b.x + 8), top: px(b.y + (b.h - 15) / 2), width: '15px', height: '15px' }), FILLED, 15, { fill: INK });
    s.move(full, BUMP, when, 480);
    s.move(full, [{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], when, 1000, 'linear');
  }
}

/** The mini library's row for a place, and the tile of an asset in the place that shows. */
const rowOf = (menu: HTMLElement, place: string) => menu.querySelector<HTMLElement>(`[data-place="${CSS.escape(place)}"]`);
const signOf = (b: Box): Point => ({ x: b.x + 15.5, y: b.y + b.h / 2 });
/** The rail's button, unless the library covers it while the machine is off. */
const railButton = () => (document.querySelector('.lines-gen-offline') ? null : document.querySelector<HTMLElement>('.lines-gen-rail > button'));

export interface Landing {
  /** The one its place was held open for. */
  id: string;
  place: string;
  /** Where it was let go. */
  at: Point;
  /** Width over height of the picture. */
  ratio: number;
  /** A picture of it the page has already. */
  thumb?: string;
  /** What the place's number was; null where it stays what it was. */
  was: string | null;
}

/** How long a landing takes at most, in ms: the menu is not to close before. */
export const LANDING_MS = Math.ceil(clockMs(250 + 640 * 1.06 + 700)) + 80;

/** Plays a drop into the mini library, once what it changed is drawn. Gives back what ends it early. */
export function starLanding(menu: HTMLElement, { id, place, at, ratio, thumb, was }: Landing): () => void {
  const tile = menu.querySelector<HTMLElement>(`.lines-mini-page[data-top] [data-asset="${CSS.escape(id)}"]`);
  if (!tile) return () => {};
  const face = tile.querySelector('.lines-gen-face, .lines-gen-thumb-sound, .lines-gen-gone');
  if (calm()) {
    const shown = face?.animate([{ opacity: 0.42 }, { opacity: 1 }], { duration: 220 });
    return () => shown?.cancel();
  }
  const s = scene();
  const starred = place === 'starred';
  const square = laidOut(menu, tile);
  const [w, h] = ratio > 1 ? [square.w, square.w / ratio] : [square.h * ratio, square.h];
  const picture: Box = { x: square.x + (square.w - w) / 2, y: square.y + (square.h - h) / 2, w, h };
  // The middle of the star, which is there with the pointer on the picture as well (TileStar.tsx).
  const corner = starred ? { x: square.x + square.w - 18, y: square.y + 18 } : null;

  // From the button it was let go on, or the row, or the pointer over the pictures.
  const button = railButton();
  const onButton = button && within(seen(button), at) ? button : null;
  const row = rowOf(menu, place);
  const b = row && laidOut(menu, row);
  const from = onButton ? { ...middleOf(seen(onButton)), size: 19 } : b && within(b, at) ? { ...signOf(b), size: 16 } : { ...at, size: 19 };
  const dust = dropDust(from, picture, corner);
  const { comes, whole } = dust;

  // The place held open is as it was, until the dust comes in.
  tile.dataset.landing = '';
  s.after(() => delete tile.dataset.landing);
  const held = part(s.layer, { ...placed(square), borderRadius: '8px', border: '1.5px dashed light-dark(rgba(0, 0, 0, 0.42), rgba(255, 255, 255, 0.5))' });
  s.move(held, [{ opacity: 1 }, { opacity: 0 }], comes, 280, 'linear');
  s.hold(tile.querySelector('.lines-gen-tile-badge'), [{ opacity: 0 }, { opacity: 1 }], comes + 120, 200);
  if (thumb) {
    // The picture comes up from the left with it.
    s.hold(face, [{ opacity: 0.42 }, { opacity: 0.42 }], 0, whole, 'linear');
    const up = document.createElement('img');
    up.src = thumb;
    up.decoding = 'sync';
    Object.assign(up.style, { position: 'absolute', maxWidth: 'none', objectFit: 'cover', borderRadius: ratio > 1.02 || ratio < 0.98 ? '0' : '8px', ...placed(picture) });
    Object.assign(up.style, { maskImage: 'linear-gradient(100deg, #000 38%, transparent 62%)', maskSize: '260% 100%', maskRepeat: 'no-repeat' });
    s.layer.append(up);
    s.move(up, [{ maskPosition: '100% 0' }, { maskPosition: '0% 0' }], comes, whole - comes - 30, 'ease-in-out');
  } else s.hold(face, [{ opacity: 0.42 }, { opacity: 1 }], comes, whole - comes);

  const star = tile.querySelector<HTMLElement>('.lines-gen-tile-star[data-on]');
  if (corner) {
    // The outline that stood there swells to take it, and is the app's own star once it is full.
    const plate = part(s.layer, { left: px(corner.x - 9), top: px(corner.y - 9), width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '5px', background: 'rgba(20, 20, 20, 0.62)' });
    glyph(plate, OUTLINE, CORNER, { fill: 'none', stroke: '#f0f0f0', strokeWidth: '2', strokeLinejoin: 'round' });
    s.move(plate, [{ transform: 'none' }, { transform: `scale(${SWELL})` }], comes - 60, 260, 'cubic-bezier(0.3, 1.3, 0.6, 1)');
    s.move(plate, [{ opacity: 1 }, { opacity: 0 }], whole, 40, 'linear');
    s.hold(star, [{ opacity: 0, transform: `scale(${SWELL})` }, { opacity: 1, transform: `scale(${SWELL})`, offset: 0.08 }, { opacity: 1, transform: 'scale(0.92)', offset: 0.56 }, { opacity: 1, transform: 'none' }], whole, 380, 'ease-in-out');
  } else s.hold(star, [{ opacity: 0 }, { opacity: 1 }], comes, 240);

  if (onButton) {
    s.app(onButton, [{ transform: 'scale(1.06)' }, { transform: 'scale(0.86)', offset: 0.3 }, { transform: 'scale(1.05)', offset: 0.65 }, { transform: 'none' }], 0, 420);
    // Its own sign is back once the star that was there has gone.
    s.hold(onButton.querySelector('svg'), [{ opacity: 0, transform: 'scale(0.7)' }, { opacity: 1, transform: 'none' }], 250, 220);
  }
  stream(s, dust, whole + 40);
  if (row) count(s, menu, row, was, whole - 20, starred);
  return s.start();
}

/** One starred where it is: the star is there at once, and some of it goes to where the starred ones are. Called before it is. */
export function starPressed(star: HTMLElement): void {
  if (calm()) return;
  const menu = star.closest<HTMLElement>('.lines-mini');
  const row = menu && rowOf(menu, 'starred');
  const button = railButton();
  if (!row && !button) return;
  const from = middleOf(seen(star));
  const was = row?.querySelector('em')?.textContent ?? '';
  // The pressed one is drawn filled by then.
  requestAnimationFrame(() => {
    if (!(row ?? button)!.isConnected) return;
    const s = scene();
    const place = row && menu ? laidOut(menu, row) : seen(button!);
    const to = row ? { ...signOf(place), size: 15 } : { ...middleOf(place), size: 19 };
    s.app(star.querySelector('svg'), [{ transform: 'scale(0.5)' }, { transform: 'scale(1.5)', offset: 0.4 }, { transform: 'scale(0.92)', offset: 0.7 }, { transform: 'none' }], 0, 420);
    const dust = pressDust(from, to, row ? 90 : 130);
    const { whole } = dust;
    stream(s, dust, whole + 40);
    if (row && menu) count(s, menu, row, was, whole - 10, true);
    else {
      // The button is the star for a moment.
      s.app(button!.querySelector('svg'), [{ opacity: 1 }, { opacity: 0, offset: 0.12 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], whole - 160, 1000, 'linear');
      const full = glyph(part(s.layer, { left: px(to.x - 9.5), top: px(to.y - 9.5), width: '19px', height: '19px' }), FILLED, 19, { fill: INK });
      s.move(full, BUMP, whole, 480);
      s.move(full, [{ opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], whole - 10, 760, 'linear');
    }
    s.start();
  });
}
