import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { SplashState, Step, View } from './script';

/** Inline style that may carry custom properties. */
export const vars = (values: Record<string, string | number>) => values as CSSProperties;

export type StepState = 'next' | 'now' | 'done' | 'warn';

export function stateOf(view: View, i: number): StepState {
  if (i < view.at) return 'done';
  if (i > view.at) return 'next';
  return view.trouble === 'offline' ? 'warn' : 'now';
}

// --- the mark ---

const BRACKETS = [
  'M 8 6.5 V 84.5 A 35.5 35.5 0 0 0 43.5 120 H 117',
  'M 22 6.5 V 84.5 A 21.5 21.5 0 0 0 43.5 106 H 117',
  'M 35.5 6.5 V 84.5 A 8 8 0 0 0 43.5 92.5 H 117',
];

const ROWS: { dot?: { i: number; y: number }; bars: { i: number; x: number; y: number; w: number }[] }[] = [
  { dot: { i: 0, y: 32.5 }, bars: [{ i: 1, x: 58, y: 30.25, w: 24 }] },
  { bars: [{ i: 2, x: 58, y: 42.75, w: 15 }, { i: 3, x: 78, y: 42.75, w: 18 }] },
  { bars: [{ i: 4, x: 58, y: 55.75, w: 59 }] },
  { dot: { i: 5, y: 71 }, bars: [{ i: 6, x: 58, y: 68.75, w: 15 }, { i: 7, x: 78, y: 68.75, w: 20 }] },
];

/** The splash's animated mark: web/index.html's drawing, moved by web/src/loader.css. */
export function Mark() {
  return (
    <div className="lines-loader-stage">
      <svg className="lines-loader" width="88" height="92.33" viewBox="0 0 122 128" role="img" aria-label="Lines">
        <g className="lines-loader-anim lines-loader-body">
          {BRACKETS.map((d, i) => (
            <path key={d} className="lines-loader-anim lines-loader-bracket" style={vars({ '--i': i })} pathLength={1} d={d} />
          ))}
          {BRACKETS.map((d, i) => (
            <path key={d} className="lines-loader-anim lines-loader-comet" style={vars({ '--i': i })} pathLength={1} d={d} />
          ))}
          {ROWS.map((row, r) => (
            <g key={r} className="lines-loader-anim lines-loader-row" style={vars({ '--i': r })}>
              {row.dot && (
                <circle className="lines-loader-anim lines-loader-dot" style={vars({ '--i': row.dot.i })} cx="50.5" cy={row.dot.y} r="2.5" />
              )}
              {row.bars.map((bar) => (
                <rect
                  key={bar.i}
                  className="lines-loader-anim lines-loader-bar"
                  style={vars({ '--i': bar.i })}
                  x={bar.x}
                  y={bar.y}
                  width={bar.w}
                  height="4.5"
                  rx="2.25"
                />
              ))}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function pose(el: Element): Keyframe {
  const style = getComputedStyle(el);
  return { opacity: style.opacity, transform: style.transform, strokeDashoffset: style.strokeDashoffset };
}

/** The mark runs from wherever its loop is onto the finished logo: `completeMark` in web/src/lib/splash.ts. */
export function useMarkSettle(root: RefObject<HTMLElement | null>, splash: SplashState) {
  const over = splash !== 'shown';
  useEffect(() => {
    if (!over || !root.current || still()) return;
    const parts = Array.from(root.current.querySelectorAll<SVGElement>('.lines-loader-anim'));
    const from = parts.map(pose);
    for (const el of parts) el.style.animation = 'none';
    parts.forEach((el, n) =>
      el.animate(
        [from[n], el.classList.contains('lines-loader-comet') ? { ...from[n], opacity: '0' } : pose(el)],
        {
          duration: 400,
          delay: (Number(el.style.getPropertyValue('--i')) || 0) * 25,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'both',
        },
      ),
    );
  }, [over, root]);
}

/**
 * The mark and what hangs under it glide to where a change of layout puts them,
 * instead of jumping there: `glide` in web/src/lib/splash.ts. `change` is
 * whatever moves them: the help opening and closing.
 */
export function useGlide(content: RefObject<HTMLElement | null>, change: unknown) {
  const rest = useRef<number | null>(null);
  const run = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = content.current;
    const hero = el?.querySelector<HTMLElement>('.lines-splash-hero');
    if (!el || !hero) return;
    const under = getComputedStyle(el).transform;
    const moved = under && under !== 'none' ? new DOMMatrixReadOnly(under).m42 : 0;
    run.current?.cancel();
    run.current = null;
    const top = hero.offsetTop;
    const from = rest.current === null ? 0 : rest.current + moved - top;
    rest.current = top;
    if (Math.abs(from) < 1 || still()) return;
    run.current = el.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], {
      duration: 650,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    });
  }, [content, change]);
}

// --- words ---

const TENSES = ['next', 'now', 'done'] as const;

/**
 * A step's label, which changes tense in place: only the ending rolls over
 * (Connect, Connecting, Connected) and the rest of the line slides to meet it.
 */
export function Tense({ step, state }: { step: Step; state: StepState }) {
  const form = state === 'done' ? 'done' : state === 'next' ? 'next' : 'now';
  const ending = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const on = ending.current?.querySelector<HTMLElement>('[data-on]');
    if (on && ending.current) ending.current.style.width = getComputedStyle(on).width;
  }, [form, step]);
  return (
    <span className="sp-tense">
      {step.stem}
      <span className="sp-ending" ref={ending}>
        {TENSES.map((t) => (
          <span key={t} data-on={t === form || undefined} aria-hidden={t !== form || undefined}>
            {step[t]}
          </span>
        ))}
      </span>
      {step.rest}
      <span className="sp-more" data-on={form === 'now' || undefined}>
        …
      </span>
    </span>
  );
}

export const offlineText = (machine: string) => `${machine} is not connected`;

/** A step's label, or why it is stuck. Sized by its longest wording, so nothing around it shifts. */
export function Line({ step, state, machine }: { step: Step; state: StepState; machine: string }) {
  const stuck = state === 'warn';
  return (
    <span className="sp-line">
      <span className="sp-ghost" aria-hidden>
        {`${step.stem}${step.now}${step.rest}…`}
      </span>
      <span className="sp-say" data-on={!stuck || undefined}>
        <Tense step={step} state={state} />
      </span>
      {step.id === 'connect' && (
        <span className="sp-say" data-on={stuck || undefined} aria-hidden={!stuck || undefined}>
          {offlineText(machine)}
        </span>
      )}
    </span>
  );
}

/** Lines stacked in one place. The active one shows; the ones before it left upwards, the rest wait below. */
export function Roll({ items, active, className }: { items: { key: string; text: ReactNode; warn?: boolean }[]; active: number; className?: string }) {
  return (
    <span className={`sp-roll ${className ?? ''}`}>
      {items.map((item, i) => (
        <span
          key={item.key}
          data-place={i < active ? 'past' : i > active ? 'ahead' : 'now'}
          data-warn={item.warn || undefined}
          aria-hidden={i !== active || undefined}
        >
          {item.text}
        </span>
      ))}
    </span>
  );
}

/** What is happening now, one line at a time. */
export function Caption({ view, className = '' }: { view: View; className?: string }) {
  const items = view.steps.flatMap((step) => {
    const line = { key: step.id as string, text: `${step.stem}${step.now}${step.rest}…` };
    if (step.id !== 'connect') return [line];
    return [line, { key: 'offline', text: offlineText(view.machine), warn: true }];
  });
  const key = view.trouble === 'offline' ? 'offline' : view.steps[view.at]?.id;
  const active = key ? items.findIndex((item) => item.key === key) : items.length;
  return <Roll className={`sp-caption ${className}`} items={items} active={active} />;
}

// --- marks for a step ---

const RING = 'M8 1.75a6.25 6.25 0 1 1 0 12.5a6.25 6.25 0 1 1 0 -12.5';

/**
 * A step's icon: a dot, a spinner that closes into a ring, a check that draws
 * itself, or an alert. The thread down to the next step is part of the drawing,
 * so the two stay in line wherever the list lands between pixels.
 */
export function StepIcon() {
  return (
    <svg className="sp-icon" viewBox="0 0 16 16" aria-hidden>
      <g className="sp-thread">
        <path className="sp-track" d="M8 19.25v9.5" />
        <path className="sp-pull" d="M8 19.25v9.5" pathLength={1} />
      </g>
      <circle className="sp-dot" cx="8" cy="8" r="2" />
      <g className="sp-halo">
        <path className="sp-track" d={RING} />
        <g className="sp-spin">
          <path className="sp-arc" d={RING} pathLength={1} />
        </g>
      </g>
      <path className="sp-check" d="M4.3 8.4l2.7 2.7l4.9 -5.6" pathLength={1} />
      <path className="sp-bang" d="M8 4.9v3.5M8 10.9v.01" />
    </svg>
  );
}

/** The check alone, for a line whose spinner would crowd it. */
export function Tick() {
  return (
    <svg className="sp-icon sp-tick" viewBox="0 0 16 16" aria-hidden>
      <path className="sp-check" d="M4.3 8.4l2.7 2.7l4.9 -5.6" pathLength={1} />
    </svg>
  );
}
