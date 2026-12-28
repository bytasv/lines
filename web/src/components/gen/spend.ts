import { AMOUNT_HEIGHT, APPEAR_MS, crumbledAt, dustFrom, DUST_MS, grainAt, liftAt, riseOf, startTop } from '../../lib/genDust';
import { useGenStore } from '../../lib/gen';
import composer from '../Composer.module.css';

/*
 * A press that costs money: its button springs, a ring bursts off it, and the amount comes
 * off it as dust. Drawn over the app in a layer of its own, since the press may take the
 * button away and no card should clip it.
 */

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Room around the amount for its dust, which goes up and to the right. */
const DRIFT = 32;
/** The amount is read as ink this much finer than CSS pixels, or thin strokes would be missed. */
const INK_DENSITY = 2;
const GRAIN = 1.2;

/** Runs `act`, and shows `amount` going if that started a run. */
export function spend(button: HTMLElement | null, amount: string, act: () => void): void {
  if (!button || still()) return act();
  // Before the press: on an agent's card it takes the button away. Its layout size, as it may still be pressed in.
  const box = button.getBoundingClientRect();
  const [width, height] = [button.offsetWidth, button.offsetHeight];
  const place = { left: box.left + box.width / 2 - width / 2, top: box.top + box.height / 2 - height / 2, width, height };
  const edge = button.closest(`.${composer.card}`)?.getBoundingClientRect().top ?? place.top;
  const { fontFamily, borderRadius } = getComputedStyle(button);
  const { color } = getComputedStyle(document.body);

  const { presses } = useGenStore.getState();
  act();
  // Blocked, already on its way, or not connected: nothing was started.
  if (useGenStore.getState().presses === presses) return;

  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.dataset.testid = 'gen-spend';
  Object.assign(layer.style, { position: 'fixed', inset: '0', zIndex: '300', overflow: 'hidden', pointerEvents: 'none' });
  document.body.append(layer);

  button.animate([{ transform: 'none' }, { transform: 'scale(0.88)', offset: 0.25 }, { transform: 'scale(1.07)', offset: 0.6 }, { transform: 'none' }], { duration: 420, easing: 'ease-out' });
  const ring = document.createElement('div');
  Object.assign(ring.style, {
    position: 'absolute',
    boxSizing: 'border-box',
    left: `${place.left}px`,
    top: `${place.top}px`,
    width: `${width}px`,
    height: `${height}px`,
    border: `1.5px solid ${color}`,
    borderRadius,
  });
  layer.append(ring);
  ring.animate([{ opacity: 0.55, transform: 'none' }, { opacity: 0, transform: 'scale(1.35, 1.7)' }], { delay: 60, duration: 460, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' });

  crumble(layer, amount, { x: place.left + width / 2, top: startTop(place), rise: riseOf(place, edge), font: `600 13px ${fontFamily}`, color }, () => layer.remove());
}

/** The amount and its dust, on one canvas: a hundred-odd grains. */
function crumble(layer: HTMLElement, amount: string, at: { x: number; top: number; rise: number; font: string; color: string }, done: () => void): void {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!pen || !ctx) return done();
  const write = (to: CanvasRenderingContext2D) => {
    to.font = at.font;
    to.fillStyle = at.color;
    to.textBaseline = 'middle';
    to.fillText(amount, 0, AMOUNT_HEIGHT / 2 + 1);
  };
  pen.font = at.font;
  const width = Math.ceil(pen.measureText(amount).width) + 2;
  pen.canvas.width = width * INK_DENSITY;
  pen.canvas.height = AMOUNT_HEIGHT * INK_DENSITY;
  pen.scale(INK_DENSITY, INK_DENSITY);
  write(pen);
  const grains = dustFrom(pen.getImageData(0, 0, pen.canvas.width, pen.canvas.height).data, width, AMOUNT_HEIGHT, INK_DENSITY);

  const ratio = window.devicePixelRatio || 1;
  // On whole pixels of the screen, or the digits would be soft.
  const snap = (n: number) => Math.round(n * ratio) / ratio;
  const size = { width: width + DRIFT, height: DRIFT + at.rise + AMOUNT_HEIGHT };
  canvas.width = Math.ceil(size.width * ratio);
  canvas.height = Math.ceil(size.height * ratio);
  Object.assign(canvas.style, {
    position: 'absolute',
    left: `${snap(at.x - width / 2)}px`,
    top: `${snap(at.top - at.rise - DRIFT)}px`,
    width: `${canvas.width / ratio}px`,
    height: `${canvas.height / ratio}px`,
  });
  layer.append(canvas);

  let began: number | undefined;
  const draw = (now: number) => {
    // From the first frame: drawing the new run's card may hold that one up.
    began ??= now;
    const ms = now - began;
    if (ms >= DUST_MS) return done();
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width + 1, size.height + 1);
    ctx.translate(0, DRIFT + at.rise + liftAt(at.rise, ms));
    const crumbled = crumbledAt(ms);
    if (crumbled < 1) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(width * crumbled, 0, width, AMOUNT_HEIGHT);
      ctx.clip();
      ctx.globalAlpha = Math.min(1, ms / APPEAR_MS);
      write(ctx);
      ctx.restore();
    }
    ctx.fillStyle = at.color;
    for (const grain of grains) {
      const g = grainAt(grain, ms);
      if (!g) continue;
      ctx.globalAlpha = g.opacity;
      ctx.beginPath();
      ctx.arc(g.x + GRAIN / 2, g.y + GRAIN / 2, (GRAIN / 2) * g.scale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}
