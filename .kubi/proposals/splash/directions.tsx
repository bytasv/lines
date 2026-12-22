import { useLayoutEffect, useRef, type ComponentType } from 'react';
import { IconDeviceLaptop, IconMessage, IconUser } from '@tabler/icons-react';
import { createLine, type Line as SegmentLine } from '../../../web/src/lib/splashLine';
import { Caption, Line, offlineText, Roll, StepIcon, stateOf, Tick, vars, type StepState } from './parts';
import type { StepId, View } from './script';

export type Direction = 'checklist' | 'segments' | 'rolling' | 'route';

const ROW = 32;
const ROW_GAP = 10;

/** A. Every step in sight. The one under way spins, closes, and hands over down the thread. */
function Checklist({ view }: { view: View }) {
  // Stuck: the steps after it step aside, so the help sits right under what it is about.
  const shown = view.trouble ? view.at + 1 : view.steps.length;
  return (
    <div className="sp-list-room" style={{ height: shown * ROW - ROW_GAP }}>
      <ol className="sp-list">
        {view.steps.map((step, i) => {
          const state = stateOf(view, i);
          return (
            <li
              key={step.id}
              className="sp-row"
              data-state={state}
              data-away={i >= shown || undefined}
              data-last={i === shown - 1 || undefined}
              style={vars({ '--n': i })}
              aria-current={state === 'now' ? 'step' : undefined}
            >
              <StepIcon />
              <Line step={step} state={state} machine={view.machine} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * B, as shipped: the markup is web/index.html's, styled by web/src/loader.css and
 * run by web/src/lib/splashLine.ts, which writes the words itself. The one under
 * way is wide and lit; done, it fills to its end before the next one opens.
 */
function Segments({ view }: { view: View }) {
  const count = view.steps.length;
  const root = useRef<HTMLDivElement>(null);
  const line = useRef<SegmentLine | null>(null);
  const stuck = view.trouble === 'offline';
  const step = view.steps[Math.min(view.at, count - 1)];
  const text = stuck ? offlineText(view.machine) : `${step.stem}${step.now}${step.rest}…`;
  // In this order: the line, then where to.
  useLayoutEffect(() => {
    if (!root.current) return;
    const at = Math.min(view.at, count - 1);
    const made = createLine(root.current, { count, at, text, still: view.still });
    line.current = made;
    return () => made?.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, view.still]);
  useLayoutEffect(() => {
    if (view.still) return;
    if (view.splash === 'shown') line.current?.follow({ at: view.at, stuck, text });
    else void line.current?.finish();
  }, [view.still, view.splash, view.at, stuck, text]);
  return (
    <div className="lines-splash-steps" data-steps={count} ref={root}>
      <div className="lines-splash-line" data-part="track">
        <i className="lines-splash-bar lines-splash-ahead" data-part="ahead" />
        <i className="lines-splash-bar lines-splash-warn" data-part="warn" />
        <i className="lines-splash-bar lines-splash-fill" data-part="fill">
          <i className="lines-splash-head" />
          <i className="lines-splash-bright" data-part="bright" />
        </i>
        <i className="lines-splash-box" data-part="box">
          <i className="lines-splash-light" data-part="light" />
        </i>
        {[0, 1, 2, 3].map((i) => (
          <i key={i} className="lines-splash-gap" data-part="gap" style={vars({ '--i': i })}>
            <svg width="9" height="5" viewBox="0 0 9 5" aria-hidden>
              <path d="M0 0H9V1A1.5 1.5 0 0 0 9 4V5H0V4A1.5 1.5 0 0 0 0 1Z" />
            </svg>
          </i>
        ))}
      </div>
      <div className="lines-splash-words" data-part="words">
        <span className="lines-splash-roll lines-splash-said" data-part="caption" />
        <span className="lines-splash-count">
          Step <span className="lines-splash-roll lines-splash-digit" data-part="digit" /> of <span data-part="total" />
        </span>
      </div>
    </div>
  );
}

/** C. A wheel of steps. Each one done turns it by a row: the next grows into the middle. */
function Rolling({ view }: { view: View }) {
  return (
    <div className="sp-wheel" data-stuck={!!view.trouble || undefined}>
      {view.steps.map((step, i) => {
        const state = stateOf(view, i);
        const offset = i - view.at;
        return (
          <span
            key={step.id}
            className="sp-spoke"
            data-state={state}
            data-near={Math.abs(offset) === 1 && !(view.trouble && offset > 0) ? '' : undefined}
            style={vars({ '--o': Math.max(-3, Math.min(3, offset)) })}
          >
            <Tick />
            <Line step={step} state={state} machine={view.machine} />
            <i className="sp-sheen" />
          </span>
        );
      })}
    </div>
  );
}

const NODE_RING = 'M20 3a17 17 0 1 1 0 34a17 17 0 1 1 0 -34';

function Stop({
  n,
  state,
  Icon,
  children,
}: {
  n: number;
  state: StepState;
  Icon: ComponentType<{ size?: number; stroke?: number; className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <span className="sp-stop" data-state={state} style={vars({ '--n': n })}>
      <span className="sp-node">
        <svg className="sp-node-art" viewBox="0 0 40 40" aria-hidden>
          <path className="sp-ripple" d={NODE_RING} />
          <path className="sp-track" d={NODE_RING} />
          <circle className="sp-flood" cx="20" cy="20" r="17.75" />
          <g className="sp-spin">
            <path className="sp-arc" d={NODE_RING} pathLength={1} />
          </g>
          <path className="sp-check" d="M13.4 20.7l4.5 4.5l9 -10" pathLength={1} />
        </svg>
        <Icon size={17} stroke={1.6} className="sp-node-icon" />
      </span>
      <span className="sp-stop-label">{children}</span>
    </span>
  );
}

function Wire({ n, state }: { n: number; state: StepState | 'cut' }) {
  return (
    <span className="sp-wire" data-state={state} style={vars({ '--n': n })}>
      <i className="sp-half" data-side="left">
        <i />
      </i>
      <i className="sp-half" data-side="right">
        <i />
      </i>
      <i className="sp-pulses">
        <i />
        <i />
      </i>
      <i className="sp-spark" />
    </span>
  );
}

/** D. Account, machine, session, and the wires between them: each step lights the next part. */
function Route({ view }: { view: View }) {
  // Switching machines starts past the first two steps, so they count as done.
  const of = (id: StepId): StepState => {
    const i = view.steps.findIndex((step) => step.id === id);
    return i < 0 ? 'done' : stateOf(view, i);
  };
  const offline = view.trouble === 'offline';
  return (
    <div className="sp-route-room">
      <div className="sp-route">
        <Stop n={0} state={of('signin')} Icon={IconUser}>
          Account
        </Stop>
        <Wire n={1} state={offline ? 'cut' : of('machines')} />
        <Stop n={2} state={of('connect')} Icon={IconDeviceLaptop}>
          <Roll
            items={[
              { key: 'unknown', text: 'Machine' },
              { key: 'found', text: view.machine },
            ]}
            active={of('machines') === 'done' ? 1 : 0}
          />
        </Stop>
        <Wire n={3} state={of('load')} />
        <Stop n={4} state={of('open')} Icon={IconMessage}>
          Session
        </Stop>
      </div>
      <Caption view={view} />
    </div>
  );
}

export const DIRECTIONS: Record<Direction, { title: string; Draw: ComponentType<{ view: View }> }> = {
  checklist: { title: 'A. Checklist', Draw: Checklist },
  segments: { title: 'B. Segmented line', Draw: Segments },
  rolling: { title: 'C. Rolling list', Draw: Rolling },
  route: { title: 'D. Route to your machine', Draw: Route },
};
