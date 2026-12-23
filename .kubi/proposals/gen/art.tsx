import { useId, useMemo, type CSSProperties } from 'react';

/*
 * Gen AI proposal (design only): drawn stand-ins for generated pictures, clips
 * and sound, so results, references and the library have content that follows
 * the prompt. An edit or a video keeps its source's scene, as a real one would.
 */

export type SceneId = 'desk' | 'road' | 'hills' | 'sea' | 'city' | 'studio';
export type PaletteId = 'morning' | 'sunset' | 'night' | 'mist' | 'marble';
export interface Art {
  scene: SceneId;
  palette: PaletteId;
  seed: number;
}

interface Palette {
  sky: [string, string, string];
  sun: string;
  far: string;
  near: string;
  ground: string;
  surface: string;
  accent: string;
}

const PALETTES: Record<PaletteId, Palette> = {
  morning: { sky: ['#c9d3d6', '#e9dcc6', '#f3e6cf'], sun: '#fff3d6', far: '#b3b9b0', near: '#5d6a5f', ground: '#6e6250', surface: '#7a5a3e', accent: '#d9b27c' },
  sunset: { sky: ['#41345a', '#b9624f', '#efb06a'], sun: '#ffdf9e', far: '#8a4d55', near: '#2f2231', ground: '#5b3331', surface: '#5a3a2c', accent: '#f0a45e' },
  night: { sky: ['#0b1220', '#17263d', '#2c4460'], sun: '#dfe8f2', far: '#1d2f47', near: '#0a111c', ground: '#101a28', surface: '#2a2420', accent: '#7fb0d8' },
  mist: { sky: ['#8fa3a8', '#b8c4c3', '#d8dcd6'], sun: '#f2f1e8', far: '#9fafae', near: '#3d5150', ground: '#5c6d69', surface: '#6b6557', accent: '#a8c0b4' },
  marble: { sky: ['#dfe1e2', '#edeceb', '#f6f4f1'], sun: '#ffffff', far: '#cfd1d2', near: '#8f9496', ground: '#b9b7b3', surface: '#e4e1dc', accent: '#b9a98e' },
};

function random(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) => {
  const [x, y] = [hex(a), hex(b)];
  return `rgb(${x.map((v, i) => Math.round(v + (y[i] - v) * t)).join(',')})`;
};

/** One rolling ridge across the frame, closed at the bottom. */
function ridge(rand: () => number, base: number, amp: number) {
  const [f1, f2, p1, p2] = [0.02 + rand() * 0.025, 0.06 + rand() * 0.05, rand() * 6, rand() * 6];
  const points: string[] = [];
  for (let x = -4; x <= 164; x += 4) {
    const y = base - amp * (0.65 * Math.sin(x * f1 + p1) + 0.35 * Math.sin(x * f2 + p2));
    points.push(`${x},${y.toFixed(1)}`);
  }
  return `M-4,90 L${points.join(' L')} L164,90 Z`;
}

export function Scene({ art, style, moving }: { art: Art; style?: CSSProperties; moving?: boolean }) {
  const id = useId().replace(/:/g, '');
  const p = PALETTES[art.palette];
  const body = useMemo(() => draw(art, p, id), [art, p, id]);
  return (
    <svg
      viewBox="0 0 160 90"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
      style={{
        display: 'block',
        width: '100%',
        height: '100%',
        animation: moving ? 'gx-dolly 9s ease-in-out infinite alternate' : undefined,
        transformOrigin: '50% 60%',
        ...style,
      }}
    >
      <defs>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={p.sky[0]} />
          <stop offset="0.55" stopColor={p.sky[1]} />
          <stop offset="1" stopColor={p.sky[2]} />
        </linearGradient>
        <radialGradient id={`${id}g`}>
          <stop offset="0" stopColor={p.sun} stopOpacity="0.85" />
          <stop offset="0.4" stopColor={p.sun} stopOpacity="0.28" />
          <stop offset="1" stopColor={p.sun} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}v`} cx="0.5" cy="0.45" r="0.75">
          <stop offset="0.55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.34" />
        </radialGradient>
        <filter id={`${id}b`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>
      {body}
      <rect width="160" height="90" fill={`url(#${id}v)`} />
    </svg>
  );
}

function draw(art: Art, p: Palette, id: string) {
  const rand = random(art.seed + 1);
  const sunX = 34 + rand() * 92;
  const sky = <rect width="160" height="90" fill={`url(#${id}s)`} />;
  const sun = (y: number, r = 5) => (
    <>
      <circle cx={sunX} cy={y} r={r * 7} fill={`url(#${id}g)`} />
      <circle cx={sunX} cy={y} r={r} fill={p.sun} />
    </>
  );

  if (art.scene === 'hills') {
    return (
      <>
        {sky}
        {sun(26 + rand() * 14)}
        {[0, 1, 2, 3, 4].map((i) => (
          <path key={i} d={ridge(rand, 48 + i * 8, 8 - i)} fill={mix(p.far, p.near, i / 4)} opacity={0.86 + i * 0.035} />
        ))}
      </>
    );
  }

  if (art.scene === 'sea') {
    const horizon = 50 + rand() * 6;
    const boat = 30 + rand() * 100;
    return (
      <>
        {sky}
        {sun(horizon - 9 - rand() * 8)}
        <path d={ridge(rand, horizon - 1, 4)} fill={p.far} opacity="0.7" />
        <rect y={horizon} width="160" height={90 - horizon} fill={mix(p.far, p.near, 0.55)} />
        {Array.from({ length: 16 }, (_, i) => {
          const y = horizon + 1.5 + i * 2.4;
          const w = 5 + i * 1.6 + rand() * 8;
          return <rect key={i} x={sunX - w / 2 + (rand() - 0.5) * 5} y={y} width={w} height="0.7" rx="0.35" fill={p.sun} opacity={0.6 - i * 0.03} />;
        })}
        <path d={`M${boat},${horizon + 7} l9,0 l-1.6,2.2 l-5.8,0 Z M${boat + 4.4},${horizon + 6.4} l0,-9 l4,8 Z`} fill={p.near} />
      </>
    );
  }

  if (art.scene === 'road') {
    const horizon = 52;
    const vx = 66 + rand() * 28;
    return (
      <>
        {sky}
        {sun(horizon - 6 - rand() * 8, 6)}
        {[0, 1, 2].map((i) => {
          const x = i * 58 - 12 + rand() * 24;
          const w = 26 + rand() * 26;
          const h = 8 + rand() * 11;
          return <path key={i} d={`M${x},${horizon} l4,${-h} l${w - 10},${-1 + rand() * 2} l7,${h + 1} Z`} fill={p.far} opacity="0.8" />;
        })}
        <rect y={horizon} width="160" height="40" fill={p.ground} />
        <path d={ridge(rand, horizon + 7, 3)} fill={mix(p.ground, p.near, 0.35)} />
        <path d={`M${vx - 0.8},${horizon} L${vx + 0.8},${horizon} L${vx + 44},90 L${vx - 44},90 Z`} fill={p.near} />
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const t = (i / 6) ** 2;
          const t2 = ((i + 0.45) / 6) ** 2;
          const [y1, y2] = [horizon + t * 38 + 1, horizon + t2 * 38 + 1];
          return <path key={i} d={`M${vx - 0.15 - t},${y1} L${vx + 0.15 + t},${y1} L${vx + 0.15 + t2},${y2} L${vx - 0.15 - t2},${y2} Z`} fill={p.sun} opacity="0.75" />;
        })}
        <circle cx={vx + 3.4} cy={horizon + 7.2} r="5" fill={`url(#${id}g)`} />
        <rect x={vx + 1.8} y={horizon + 5.4} width="5" height="2.6" rx="0.8" fill={p.near} stroke={p.accent} strokeWidth="0.2" />
        <circle cx={vx + 2.8} cy={horizon + 7} r="0.55" fill="#fff" />
        <circle cx={vx + 5.8} cy={horizon + 7} r="0.55" fill="#fff" />
      </>
    );
  }

  if (art.scene === 'city') {
    return (
      <>
        {sky}
        {sun(18 + rand() * 10, 4)}
        {[0, 1, 2].map((layer) => {
          const blocks = [];
          for (let x = -4 - rand() * 6; x < 164; ) {
            const w = 8 + rand() * 9;
            const h = 14 + layer * 6 + rand() * 24;
            const top = 90 - h;
            blocks.push(
              <g key={x}>
                <rect x={x} y={top} width={w} height={h} fill={mix(p.far, p.near, layer / 2)} />
                {layer > 0 &&
                  Array.from({ length: Math.floor((w - 2) / 2.4) * Math.floor((h - 3) / 3.4) }, (_, i) => {
                    if (rand() > 0.34) return null;
                    const cols = Math.floor((w - 2) / 2.4);
                    return <rect key={i} x={x + 1.4 + (i % cols) * 2.4} y={top + 2 + Math.floor(i / cols) * 3.4} width="1.1" height="1.5" fill={p.accent} opacity={0.5 + rand() * 0.5} />;
                  })}
              </g>,
            );
            x += w + rand() * 2;
          }
          return <g key={layer}>{blocks}</g>;
        })}
      </>
    );
  }

  if (art.scene === 'studio') {
    const cx = 66 + rand() * 28;
    return (
      <>
        <rect width="160" height="90" fill={mix(p.sky[1], p.surface, 0.18)} />
        <rect y="60" width="160" height="30" fill={mix(p.sky[1], p.surface, 0.42)} />
        <circle cx={cx - 26} cy="24" r="46" fill={`url(#${id}g)`} opacity="0.7" />
        <ellipse cx={cx + 10} cy="77" rx="38" ry="5" fill="#000" opacity="0.28" filter={`url(#${id}b)`} />
        <rect x={cx - 24} y="60" width="48" height="16" fill={mix(p.surface, p.near, 0.25)} />
        <ellipse cx={cx} cy="76" rx="24" ry="4.6" fill={mix(p.surface, p.near, 0.25)} />
        <ellipse cx={cx} cy="60" rx="24" ry="4.6" fill={mix(p.surface, '#ffffff', 0.12)} />
        <circle cx={cx} cy={43} r="17" fill={p.accent} />
        <circle cx={cx + 4} cy={46} r="14" fill={p.near} opacity="0.32" filter={`url(#${id}b)`} />
        <circle cx={cx - 6} cy={36} r="4.6" fill="#fff" opacity="0.55" filter={`url(#${id}b)`} />
      </>
    );
  }

  // desk: a laptop with the app on it, by a window. The seed picks the framing,
  // so a set of options differs the way a real one would.
  const night = art.palette === 'night';
  const framing = art.seed % 4;
  const lx = [54, 96, 74, 24][framing] + (rand() - 0.5) * 6;
  const slant = 10 + rand() * 12;
  const wall = mix(p.sky[1], p.near, night ? 0.45 : 0.22);
  const mug = (x: number) => (
    <g key="mug">
      <rect x={x} y="62" width="8.4" height="9" rx="1.6" fill={night ? mix(p.accent, p.near, 0.5) : p.accent} />
      <ellipse cx={x + 4.2} cy="62.4" rx="4.2" ry="1.1" fill="#3a2a1e" />
      <path d={`M${x + 8},64.4 a2.6,2.6 0 0 1 0,4.6`} fill="none" stroke={night ? mix(p.accent, p.near, 0.5) : p.accent} strokeWidth="1.1" />
    </g>
  );
  const plant = (x: number) => (
    <g key="plant">
      <rect x={x} y="58" width="9" height="11" rx="1.4" fill={mix(p.surface, '#ffffff', night ? 0.12 : 0.4)} />
      {[-34, -14, 8, 28].map((a) => (
        <path key={a} d={`M${x + 4.5},58 q${a * 0.16},-10 ${a * 0.42},-17 q${3 - a * 0.1},9 ${-a * 0.42},17`} fill={mix(p.near, '#4f6b4a', night ? 0.3 : 0.6)} />
      ))}
    </g>
  );
  const lamp = (x: number) => (
    <g key="lamp">
      {night && <circle cx={x + 9} cy="38" r="30" fill="#ffcf8a" opacity="0.13" filter={`url(#${id}b)`} />}
      <path d={`M${x},69 L${x + 3},69 L${x + 1.8},48 L${x + 12},33`} fill="none" stroke="#1b1c1e" strokeWidth="1" />
      <ellipse cx={x + 1.5} cy="69.4" rx="5.4" ry="1.2" fill="#1b1c1e" />
      <path d={`M${x + 8},29 l9,5.4 l-3.4,5 l-10,-4 Z`} fill="#232528" />
      <ellipse cx={x + 9.6} cy="37.6" rx="4.6" ry="1.5" fill={night ? '#ffd9a0' : p.sun} opacity={night ? 1 : 0.7} transform={`rotate(24 ${x + 9.6} 37.6)`} />
    </g>
  );
  const books = (x: number) => (
    <g key="books">
      <rect x={x} y="66.4" width="22" height="2.8" rx="0.5" fill={mix(p.near, p.accent, 0.35)} />
      <rect x={x + 2} y="63.8" width="18" height="2.6" rx="0.5" fill={mix(p.surface, '#ffffff', night ? 0.15 : 0.5)} />
    </g>
  );
  const around = [
    [plant(lx - 26), mug(lx + 62)],
    [mug(lx - 19), books(lx - 58)],
    [lamp(lx - 32), mug(lx + 58)],
    [plant(lx + 72), books(lx + 92), lamp(lx + 118)],
  ][framing];
  return (
    <g transform={framing === 2 ? 'translate(-46 -34) scale(1.42)' : undefined}>
      <rect x="-20" width="200" height="90" fill={wall} />
      {!night &&
        [0, 1].map((i) => (
          <path key={i} d={`M${(framing === 3 ? 60 : 96) + i * 25},0 l20,0 l${-slant * 3.2},58 l-20,0 Z`} fill={p.sun} opacity="0.34" filter={`url(#${id}b)`} />
        ))}
      <rect x="-20" y="58" width="200" height="40" fill={night ? mix(p.surface, '#000000', 0.35) : p.surface} />
      <rect x="-20" y="58" width="200" height="1" fill={mix(p.surface, '#ffffff', night ? 0.06 : 0.25)} />
      {[64, 70, 77, 84].map((y, i) => (
        <rect key={y} x="-20" y={y + rand()} width="200" height="0.35" fill="#000" opacity={0.1 + i * 0.02} />
      ))}
      {!night && <path d="M92,58 l34,0 l-30,32 l-46,0 Z" fill={p.sun} opacity="0.16" filter={`url(#${id}b)`} />}
      <ellipse cx={lx + 23} cy="74" rx="33" ry="3" fill="#000" opacity="0.4" filter={`url(#${id}b)`} />
      {night && (
        <>
          <ellipse cx={lx + 23} cy="50" rx="58" ry="34" fill={`url(#${id}g)`} opacity="0.5" />
          <ellipse cx={lx + 23} cy="77" rx="40" ry="7" fill="#bcd6ea" opacity="0.2" filter={`url(#${id}b)`} />
        </>
      )}
      {around}
      <rect x={lx} y="36" width="46" height="30" rx="1.8" fill="#17181a" />
      <rect x={lx + 1.4} y="37.4" width="43.2" height="27.2" rx="0.8" fill={night ? '#2b2f34' : '#1f2022'} />
      <rect x={lx + 1.4} y="37.4" width="10" height="27.2" fill={night ? '#22262a' : '#161719'} />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={lx + 3} y={41 + i * 3.2} width={4 + rand() * 3} height="0.9" rx="0.4" fill={night ? '#8a9198' : '#5b5e63'} />
      ))}
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={lx + 14} y={42 + i * 3} width={12 + rand() * 14} height="0.9" rx="0.4" fill={night ? '#e4e9ee' : '#8b8f95'} opacity={0.9 - i * 0.12} />
      ))}
      <rect x={lx + 14} y="57" width="28" height="5" rx="1" fill={night ? '#3a4046' : '#2b2d30'} />
      <rect x={lx + 38} y="58.6" width="2.6" height="1.8" rx="0.9" fill="#d7d9dc" />
      <path d={`M${lx - 5},69.6 L${lx + 51},69.6 L${lx + 47},66 L${lx - 1},66 Z`} fill={night ? '#5b6169' : '#b9bcc0'} />
      <rect x={lx - 5} y="69.4" width="56" height="1.5" rx="0.7" fill={night ? '#3d4248' : '#8d9095'} />
    </g>
  );
}

/** Bars for a piece of audio; `played` (0–1) is the part already heard. */
export function Waveform({ seed, played = 0, bars = 88, height = 36 }: { seed: number; played?: number; bars?: number; height?: number }) {
  const heights = useMemo(() => {
    const rand = random(seed + 7);
    const [a, b] = [0.06 + rand() * 0.07, 0.21 + rand() * 0.2];
    return Array.from({ length: bars }, (_, i) => {
      const swell = 0.55 + 0.45 * Math.sin(i * a + seed) * Math.sin(i * b);
      return Math.max(0.1, Math.min(1, swell * (0.55 + rand() * 0.6)));
    });
  }, [seed, bars]);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 2, height, flex: 1, minWidth: 0 }} aria-hidden>
      {heights.map((h, i) => (
        <span
          key={i}
          style={{
            flex: 1,
            height: `${Math.round(h * 100)}%`,
            borderRadius: 2,
            background: i / bars < played ? 'var(--mantine-color-text)' : 'light-dark(rgba(0,0,0,0.2), rgba(255,255,255,0.2))',
            transition: 'background 120ms linear',
          }}
        />
      ))}
    </div>
  );
}

const PALETTE_WORDS: [RegExp, PaletteId][] = [
  [/night|midnight|dark|moon|neon|evening/i, 'night'],
  [/sunset|dusk|golden|warm|desert|orange/i, 'sunset'],
  [/marble|white|clean|minimal|bright|studio light/i, 'marble'],
  [/mist|fog|rain|cold|cool|forest|overcast|grey|gray/i, 'mist'],
  [/morning|soft|dawn|window|day/i, 'morning'],
];
const SCENE_WORDS: [RegExp, SceneId][] = [
  [/desk|laptop|app\b|screen|office|workspace|flat-lay|hero/i, 'desk'],
  [/road|desert|car\b|drive|highway/i, 'road'],
  [/sea|ocean|beach|boat|lake|water/i, 'sea'],
  [/city|skyline|street|building|tokyo|urban/i, 'city'],
  [/product|bottle|sphere|pedestal|logo|object|packshot/i, 'studio'],
  [/hill|mountain|forest|landscape|valley|field/i, 'hills'],
];
const SCENES: SceneId[] = ['hills', 'sea', 'studio', 'city', 'road', 'desk'];

/** The stand-in for a prompt; a source picture (an edit, a start frame) keeps its scene. */
export function artFor(prompt: string, seed: number, source?: Art): Art {
  const palette = PALETTE_WORDS.find(([re]) => re.test(prompt))?.[1];
  if (source) return { ...source, palette: palette ?? source.palette };
  const scene = SCENE_WORDS.find(([re]) => re.test(prompt))?.[1] ?? SCENES[seed % SCENES.length];
  return { scene, palette: palette ?? (['morning', 'sunset', 'mist', 'night'] as PaletteId[])[seed % 4], seed };
}

export const ratioOf = (aspect: string | undefined): number => {
  const [w, h] = (aspect ?? '').split(':').map(Number);
  return w && h ? w / h : 16 / 9;
};
