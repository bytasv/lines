/**
 * The flat face of Kubi's working marks (utils/working/dots.ts and timeline.ts).
 * All dimensions are CSS pixels. A tile owns its grid, a frame only moves its dots.
 */
const STEPS = 8;
const TURN = Math.PI / 12;
const SPREAD_MS = 800;
const RIPPLE_MS = 200;
const RIPPLES = [1, 0.6, 0.35];
export const GEN_DOTS_INTRO_MS = SPREAD_MS + (RIPPLES.length - 1) * RIPPLE_MS;
const AHEAD = 0.08;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const spread = (ms: number) => 1 - (1 - clamp(ms / SPREAD_MS, 0, 1)) ** 3;
const strength = (a: number, b: number) => ((0.6 * Math.sin(a) + 0.4 * Math.sin(b) + 1) / 2) ** 1.4;

/** The rising side of the wave leans toward the running status colour. */
function ink(dark: boolean, step: number, rise: number) {
  const mix = (a: number, b: number) => a + (b - a) * step / STEPS;
  const grey = [mix(196, 127), mix(199, 133), mix(204, 141)];
  const rgb = [102, 157, 213].map((blue, i) => {
    const base = dark ? 255 : grey[i];
    return Math.round(base + (blue - base) * rise / 4);
  });
  return `rgba(${rgb.join(',')},${(dark ? mix(0.18, 0.95) : mix(0.5, 1)).toFixed(3)})`;
}

export function makeGenDots(width: number, height: number, dark: boolean) {
  const short = Math.min(width, height);
  const gap = clamp(short / 12, 4.5, 9);
  const scale = clamp(short / 200, 0.35, 1);
  const cx = width / 2;
  const cy = height / 2;
  const far = Math.hypot(cx, cy);
  const edge = Math.max(24, far / 4);
  const margin = 35 * scale + gap * 0.34;
  const count = Math.ceil(Math.hypot(cx + margin, cy + margin) / gap);
  const cos = Math.cos(TURN) * gap;
  const sin = Math.sin(TURN) * gap;
  const dots: { x: number; y: number; a: number; b: number }[] = [];
  for (let i = -count; i <= count; i++) {
    for (let j = -count; j <= count; j++) {
      const x = cx + i * cos - j * sin;
      const y = cy + i * sin + j * cos;
      if (x < -margin || x > width + margin || y < -margin || y > height + margin) continue;
      dots.push({ x, y, a: (x / 54 + y / 90) / scale, b: (y / 40 - x / 120) / scale });
    }
  }

  // Draw all dots of a given size and ink together.
  const groups = Array.from({ length: (STEPS + 1) * 3 }, (_, index) => {
    const step = Math.floor(index / 3);
    return { radius: gap * (0.08 + 0.18 * step / STEPS), ink: ink(dark, step, index % 3), points: [] as number[] };
  });

  /** Time drives the wave. Age drives only the entrance. A still tile uses Kubi's one-second pose. */
  function frame(time: number | null, age = Infinity) {
    const t = time ?? 1;
    const rings = time !== null && age < GEN_DOTS_INTRO_MS
      ? RIPPLES.flatMap((weight, i) => {
          const p = spread(age - i * RIPPLE_MS);
          return p > 0 && p < 1 ? [{ at: p * (far + edge), weight: weight * (1 - p) }] : [];
        })
      : [];
    for (const group of groups) group.points.length = 0;
    for (const dot of dots) {
      const a = dot.a + 1.5 * t;
      const b = dot.b - 1.1 * t;
      const dx = 0.6 * Math.cos(a);
      const dy = 0.4 * Math.cos(b);
      const x = dot.x - 1600 * scale * (dx / 54 - dy / 120);
      const y = dot.y - 1600 * scale * (dx / 90 + dy / 40);
      if (x < -gap || x > width + gap || y < -gap || y > height + gap) continue;

      const own = strength(a, b);
      const ahead = strength(a + 1.5 * AHEAD, b - 1.1 * AHEAD);
      const rise = clamp((ahead - own) / AHEAD / 1.5, 0, 1);
      let light = own;
      if (rings.length) {
        const distance = Math.hypot(x - cx, y - cy);
        for (const ring of rings) light += ring.weight * Math.exp(-(((distance - ring.at + edge / 2) / (edge / 2)) ** 2));
      }
      const step = Math.round(Math.min(1, light) * STEPS);
      groups[step * 3 + Math.round(rise * 2)].points.push(x, y);
    }
    const reveal = time !== null && age < SPREAD_MS ? spread(age) * (far + edge) : null;
    return { groups, reveal, edge };
  }
  return { frame, gap, width, height };
}
