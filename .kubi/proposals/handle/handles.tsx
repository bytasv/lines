import { useEffect, useRef, useState, type ComponentType, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ActionIcon, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconFolders, IconMessage2, IconSettings, IconSun } from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { BrandMark } from '../../../web/src/components/BrandMark';
import { PillSwitch } from '../../../web/src/components/PillSwitch';
import { sessionRowMeta } from '../../../web/src/lib/format';
import { MOD } from '../../../web/src/lib/platform';
import { ASK_ANSWERED_SESSION, ASK_PENDING_SESSION } from '../../asks';
import './handles.css';

/*
 * The one handle, drawn nine ways (design only).
 *
 * Today's folded tab follows the pointer up and down its edge. With two buttons
 * in it that no longer works: the handle runs from the pointer that wants the
 * other button. Each version has its own way out: it comes to the pointer and
 * then holds still (tab, menu, dashes), it gives each panel a stretch of its own
 * to follow in (edges, halves), or it never moves (names, pill, corner, rail).
 *
 * In all but the last the machine rail hides with the projects panel. There it
 * stays, and the handle is its foot.
 */

export type Part = 'projects' | 'chat';
export type Shown = Record<Part, boolean>;
export type HandleKind = 'tab' | 'menu' | 'edges' | 'dashes' | 'halves' | 'names' | 'pill' | 'corner' | 'rail';

export const HANDLES: { kind: HandleKind; name: string; idea: string; follow: string }[] = [
  {
    kind: 'tab',
    name: 'Tab',
    idea: 'The one you tried.',
    follow: 'Comes to your pointer, then holds still so you can pick. Push past an end and it moves along.',
  },
  {
    kind: 'menu',
    name: 'Menu',
    idea: 'Today’s small tab. It opens into names, with chat already under your pointer.',
    follow: 'Comes to your pointer, then holds still.',
  },
  {
    kind: 'edges',
    name: 'Edges',
    idea: 'Each hidden panel leaves its edge in sight, like sheets under the card.',
    follow: 'Follows all the way. Up and down is free, left or right picks the panel.',
  },
  {
    kind: 'dashes',
    name: 'Dashes',
    idea: 'Two short bars in the gap. Nothing over the canvas until you come near.',
    follow: 'Come to your pointer, then hold still.',
  },
  {
    kind: 'halves',
    name: 'Halves',
    idea: 'A tab each: projects on the top half of the edge, chat on the bottom half.',
    follow: 'Each follows all the way in its own half.',
  },
  {
    kind: 'names',
    name: 'Names',
    idea: 'Written out, so there are no icons to learn.',
    follow: 'Stays put.',
  },
  {
    kind: 'pill',
    name: 'Pill',
    idea: 'Off the edge, in the corner of the canvas.',
    follow: 'Stays put.',
  },
  {
    kind: 'corner',
    name: 'Corner',
    idea: 'Before the tabs, where Mac apps keep the sidebar button. Nothing on the edge or the canvas.',
    follow: 'Stays put.',
  },
  {
    kind: 'rail',
    name: 'Rail tab',
    idea: 'The rail stays, and its foot wraps the buttons of whatever is closed, like a tab grown out of it.',
    follow: 'Stays put, in line with your avatar.',
  },
];

export interface HandlePart {
  id: Part;
  name: string;
  keys?: string;
  icon: ComponentType<{ size?: number; stroke?: number }>;
  /** On screen now: its button hides it (only when the handle is kept). */
  on: boolean;
  /** How it is doing while out of sight: a palette colour and a word for it. */
  tone?: string;
  note?: string;
  /** It needs the user: said out loud, not only as a dot. */
  asks: boolean;
}

export function partsOf(session: SessionMeta, shown: Shown, keep: boolean): HandlePart[] {
  const status = sessionRowMeta(session);
  const quiet = shown.chat || session.status === 'idle';
  const all: HandlePart[] = [
    { id: 'projects', name: 'Projects', keys: `${MOD}B`, icon: IconFolders, on: shown.projects, asks: false },
    {
      id: 'chat',
      name: 'Chat',
      icon: IconMessage2,
      on: shown.chat,
      asks: !quiet && status.actionable,
      ...(quiet ? {} : { tone: status.color, note: status.label.charAt(0).toUpperCase() + status.label.slice(1) }),
    },
  ];
  return keep ? all : all.filter((p) => !p.on);
}

/** The window's height, and how far the card stays from its top and bottom. */
export interface Box {
  height: number;
  top: number;
  bottom: number;
}

/** Holds the pointer somewhere for a still. */
interface Pose {
  x: number;
  y: number;
  hot: Part;
}

export interface HandleProps {
  parts: HandlePart[];
  /** The edge before the card: the window's, or the projects panel's. */
  at: number;
  /** How much of the gap the panel's own edge keeps, to resize it by. */
  inset?: number;
  /** The edge is the open projects panel's. */
  panel?: boolean;
  /** Where the canvas starts: after the gap, and the chat when it is open. */
  canvas: number;
  box: Box;
  pose?: Pose;
  onToggle: (part: Part) => void;
}

/** Leaving the handle for a moment (over a gap, to what stands beside it) does not close it. */
const LEAVE_MS = 140;

/**
 * Where a handle `size` tall stands. It comes to the pointer with its likeliest
 * button (`aim`) under it, then holds, so the pointer can move over the buttons;
 * pushed past an end, it goes along. A size of 0 is today's follow.
 *
 * A pointer that arrives on the resting handle itself was aimed at a button, so
 * the handle stays (`seen`: its buttons show at rest).
 */
function usePlace(box: Box, size: number, aim: number, held?: number, seen = true) {
  const rest = Math.round((box.height - size) / 2);
  const [at, setAt] = useState<{ y: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stay = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stay, []);
  const within = (top: number) => Math.max(box.top, Math.min(box.height - box.bottom - size, top));
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    stay();
    const frame = e.currentTarget.getBoundingClientRect();
    // The canvas may be zoomed.
    const y = (e.clientY - frame.top) / (frame.height / e.currentTarget.offsetHeight || 1);
    setAt((was) => {
      const from = was?.top ?? (seen && y >= rest && y <= rest + size ? rest : null);
      const top = from === null ? y - aim : y < from ? y : y > from + size ? y - size : from;
      return { y, top: within(top) };
    });
  };
  const leave = () => {
    stay();
    timer.current = setTimeout(() => setAt(null), LEAVE_MS);
  };
  const now = held === undefined ? at : { y: held, top: within(held - aim) };
  return {
    over: now !== null,
    y: now?.y ?? null,
    top: now?.top ?? rest,
    on: { onPointerEnter: move, onPointerMove: move, onPointerLeave: leave },
  };
}

function useHot(pose?: Pose) {
  const [hot, setHot] = useState<Part | null>(null);
  return {
    hot: pose ? pose.hot : hot,
    on: (id: Part) => ({
      onPointerEnter: () => setHot(id),
      onPointerLeave: () => setHot((was) => (was === id ? null : was)),
    }),
  };
}

const toneOf = (part: HandlePart) =>
  (part.tone
    ? { '--hx-dot': `var(--mantine-color-${part.tone}-6)`, '--hx-tone': `var(--mantine-color-${part.tone}-4)` }
    : {}) as CSSProperties;

/** Chat, when it is one of them: while designing, the panel you go back to. */
const likeliest = (parts: HandlePart[]) => Math.max(0, parts.findIndex((p) => p.id === 'chat'));

const buttonOf = (part: HandlePart, hot: boolean, onToggle: (part: Part) => void) => ({
  'aria-label': `${part.on ? 'Hide' : 'Show'} ${part.name.toLowerCase()}${part.asks ? `: ${part.note}` : ''}`,
  'data-hot': hot || undefined,
  'data-on': part.on || undefined,
  'data-asks': part.asks || undefined,
  'data-tone': part.tone ? true : undefined,
  onClick: () => onToggle(part.id),
});

/** The strip along the edge where the pointer is noticed, and what stands on it. */
function Edge({ at, inset = 0, place, children }: { at: number; inset?: number; place: ReturnType<typeof usePlace>; children: ReactNode }) {
  return (
    <div className="hx" data-over={place.over || undefined} {...place.on}>
      <div className="hx-zone" style={{ left: at + inset }} />
      {children}
    </div>
  );
}

/** Beside a handle: the name of what is under the pointer, or what Claude waits for. */
function Beside({
  part,
  hot,
  x,
  y,
  below,
  onToggle,
}: {
  part: HandlePart;
  hot: boolean;
  x: number;
  y: number;
  below?: boolean;
  onToggle: (part: Part) => void;
}) {
  if (part.asks) {
    return (
      <UnstyledButton className="hx-beside" data-asks style={{ left: x, top: y, ...toneOf(part) }} onClick={() => onToggle(part.id)}>
        <i className="hx-dot" />
        {part.note}
      </UnstyledButton>
    );
  }
  if (!hot) return null;
  return (
    <span className="hx-beside" data-below={below || undefined} style={{ left: x, top: y }}>
      {part.on ? `Hide ${part.name.toLowerCase()}` : part.name}
      <span className="hx-dim">{part.note ?? part.keys}</span>
    </span>
  );
}

const TAB = 30;

function TabHandle({ parts, at, inset, box, pose, onToggle }: HandleProps) {
  const middle = (i: number) => 3 + i * TAB + TAB / 2;
  const place = usePlace(box, parts.length * TAB + 6, middle(likeliest(parts)), pose?.y);
  const { hot, on } = useHot(pose);
  return (
    <Edge at={at} inset={inset} place={place}>
      <div className="hx-tab hx-grown hx-moves" style={{ left: at, top: place.top }}>
        {parts.map((p) => (
          <UnstyledButton key={p.id} className="hx-tab-button" style={toneOf(p)} {...buttonOf(p, hot === p.id, onToggle)} {...on(p.id)}>
            <p.icon size={15} stroke={1.8} />
            {p.tone && <i className="hx-dot" />}
          </UnstyledButton>
        ))}
      </div>
      {parts.map((p, i) => (
        <Beside key={p.id} part={p} hot={hot === p.id} x={at + 36} y={place.top + middle(i)} onToggle={onToggle} />
      ))}
    </Edge>
  );
}

const ROW = 32;

function MenuHandle({ parts, at, inset, box, pose, onToggle }: HandleProps) {
  const place = usePlace(box, parts.length * ROW + 8, 4 + likeliest(parts) * ROW + ROW / 2, pose?.y, false);
  const { hot, on } = useHot(pose);
  const asks = parts.find((p) => p.asks);
  const doing = parts.find((p) => p.tone);
  const first = asks ?? parts[likeliest(parts)];
  return (
    <Edge at={at} inset={inset} place={place}>
      {place.over ? (
        <div className="hx-menu hx-grown" style={{ left: at, top: place.top }}>
          {parts.map((p) => (
            <UnstyledButton key={p.id} className="hx-menu-row" style={toneOf(p)} {...buttonOf(p, hot === p.id, onToggle)} {...on(p.id)}>
              <p.icon size={15} stroke={1.8} />
              {p.on ? `Hide ${p.name.toLowerCase()}` : p.name}
              <span className="hx-menu-end">
                {p.tone && <i className="hx-dot" />}
                {p.note ?? p.keys}
              </span>
            </UnstyledButton>
          ))}
        </div>
      ) : (
        <UnstyledButton
          className="hx-slim hx-grown hx-moves"
          style={{ left: at, top: (box.height - (asks ? 30 : 44)) / 2, ...(doing ? toneOf(doing) : {}) }}
          {...buttonOf(first, false, onToggle)}
        >
          {asks ? (
            <>
              <i className="hx-dot" />
              {asks.note}
            </>
          ) : (
            <>
              <IconChevronRight size={12} stroke={2.4} />
              {doing && <i className="hx-dot" />}
            </>
          )}
        </UnstyledButton>
      )}
    </Edge>
  );
}

const SLIM = 6;
const WIDE = 30;

function EdgesHandle({ parts: all, at, inset = 0, box, pose, onToggle }: HandleProps) {
  const parts = all.filter((p) => !p.on);
  const place = usePlace(box, 0, 0, pose?.y);
  const { hot, on } = useHot(pose);
  const tall = box.height - box.top - box.bottom;
  const mark = Math.max(box.top + 22, Math.min(box.height - box.bottom - 22, place.y ?? box.top + tall / 2));
  const from = at + inset;
  const speaks = parts.find((p) => p.id === hot) ?? parts.find((p) => p.asks);
  return (
    <Edge at={at} inset={inset} place={place}>
      {parts.map((p, i) => {
        const deep = parts.length - i;
        const tuck = place.over ? 0 : deep * 5;
        return (
          <UnstyledButton
            key={p.id}
            className="hx-sheet"
            data-part={p.id}
            style={{
              left: place.over ? from + i * WIDE : at + 12 - deep * SLIM,
              // At rest it runs on under the card.
              width: place.over ? WIDE : deep * SLIM + 14,
              top: box.top + tuck,
              height: tall - 2 * tuck,
              ...toneOf(p),
            }}
            {...buttonOf(p, hot === p.id, onToggle)}
            {...on(p.id)}
          >
            <span className="hx-sheet-mark" style={{ top: mark - box.top - tuck, width: place.over ? WIDE : SLIM }}>
              {place.over ? (
                <>
                  <p.icon size={16} stroke={1.7} />
                  {p.tone && <i className="hx-dot" />}
                </>
              ) : (
                p.tone && <i className="hx-sheet-tone" />
              )}
            </span>
          </UnstyledButton>
        );
      })}
      {speaks && (
        <Beside
          key={speaks.id}
          part={speaks}
          hot={hot === speaks.id}
          x={place.over ? from + parts.length * WIDE + 8 : at + 20}
          y={mark}
          onToggle={onToggle}
        />
      )}
    </Edge>
  );
}

const DASH = 40;

function DashesHandle({ parts, at, inset, box, pose, onToggle }: HandleProps) {
  const place = usePlace(box, parts.length * DASH, likeliest(parts) * DASH + DASH / 2, pose?.y);
  const { hot, on } = useHot(pose);
  return (
    <Edge at={at} inset={inset} place={place}>
      {parts.map((p, i) => (
        <UnstyledButton
          key={p.id}
          className="hx-dash hx-moves"
          style={{ left: at, top: place.top + i * DASH, height: DASH, ...toneOf(p) }}
          {...buttonOf(p, hot === p.id, onToggle)}
          {...on(p.id)}
        >
          <i />
        </UnstyledButton>
      ))}
      {parts.map((p, i) => (
        <Beside key={p.id} part={p} hot={hot === p.id} x={at + 18} y={place.top + i * DASH + DASH / 2} onToggle={onToggle} />
      ))}
    </Edge>
  );
}

const HALF = 44;

function HalvesHandle({ parts, at, inset, box, pose, onToggle }: HandleProps) {
  const place = usePlace(box, 0, 0, pose?.y);
  const span = (box.height - box.top - box.bottom) / parts.length;
  const mine = place.y === null ? -1 : Math.max(0, Math.min(parts.length - 1, Math.floor((place.y - box.top) / span)));
  const middle = (i: number) => {
    const start = box.top + i * span;
    if (mine !== i || place.y === null) return start + span / 2;
    return Math.max(start + HALF / 2, Math.min(start + span - HALF / 2, place.y));
  };
  return (
    <Edge at={at} inset={inset} place={place}>
      {parts.map((p, i) => (
        <UnstyledButton
          key={p.id}
          className="hx-half hx-grown hx-moves"
          style={{ left: at, top: middle(i) - HALF / 2, ...toneOf(p) }}
          {...buttonOf(p, mine === i, onToggle)}
        >
          <p.icon size={14} stroke={1.8} />
          {p.tone && <i className="hx-dot" />}
        </UnstyledButton>
      ))}
      {parts.map((p, i) => (
        <Beside key={p.id} part={p} hot={mine === i} x={at + 36} y={middle(i)} onToggle={onToggle} />
      ))}
    </Edge>
  );
}

function NamesHandle({ parts, at, pose, onToggle }: HandleProps) {
  const { hot, on } = useHot(pose);
  return (
    <div className="hx">
      <div className="hx-names hx-moves" style={{ left: at }}>
        {parts.map((p) => (
          <UnstyledButton key={p.id} className="hx-name hx-grown" style={toneOf(p)} {...buttonOf(p, hot === p.id, onToggle)} {...on(p.id)}>
            {p.tone && <i className="hx-dot" />}
            <span>{p.asks ? p.note : p.name}</span>
          </UnstyledButton>
        ))}
      </div>
    </div>
  );
}

function PillHandle({ parts, canvas, box, pose, onToggle }: HandleProps) {
  const { hot, on } = useHot(pose);
  return (
    <div className="hx">
      <div className="hx-pill hx-moves" style={{ left: canvas + 14, bottom: box.bottom + 14 }}>
        {parts.map((p) => (
          <UnstyledButton key={p.id} className="hx-pill-button" style={toneOf(p)} {...buttonOf(p, hot === p.id, onToggle)} {...on(p.id)}>
            <p.icon size={14} stroke={1.8} />
            {p.asks ? p.note : p.name}
            {p.tone && <i className="hx-dot" />}
          </UnstyledButton>
        ))}
      </div>
    </div>
  );
}

const CORNER = 26;
const CORNER_ASKS = 120;
const cornerWidth = (part: HandlePart) => (part.asks ? CORNER_ASKS : CORNER);

/** What the corner's buttons take from the tab strip. */
export const cornerRoom = (parts: HandlePart[]) => parts.reduce((sum, p) => sum + cornerWidth(p) + 2, parts.length ? 8 : 0);

function CornerHandle({ parts, at, box, pose, onToggle }: HandleProps) {
  const { hot, on } = useHot(pose);
  const start = (i: number) => at + 12 + parts.slice(0, i).reduce((sum, p) => sum + cornerWidth(p) + 2, 0);
  return (
    <div className="hx">
      {parts.map((p, i) => (
        <UnstyledButton
          key={p.id}
          className="hx-corner hx-moves"
          style={{ left: start(i), top: box.top - 32, width: cornerWidth(p), ...toneOf(p) }}
          {...buttonOf(p, hot === p.id, onToggle)}
          {...on(p.id)}
        >
          <p.icon size={16} stroke={1.7} />
          {p.asks ? p.note : p.tone && <i className="hx-dot" />}
        </UnstyledButton>
      ))}
      {parts.map((p, i) => (p.asks ? null : <Beside key={p.id} part={p} hot={hot === p.id} x={start(i)} y={box.top - 1} below onToggle={onToggle} />))}
    </div>
  );
}

/** The rail's width, the gutter before the projects panel's content, and the gap before the card. */
export const RAIL = 68;
export const GUTTER = 8;
const GAP = 12;

/**
 * One grid for the rail and the window's bottom row (the rail's own part of it is
 * in handles.css). Everything you can press is a box as large as a machine's,
 * with a 20px icon in it: 14px from every edge, 6px from the next. So the row is
 * as tall as the rail is wide, the corner they share is a square, and an icon in
 * the tab has the same space on all four sides.
 */
const BOX = 40;
const ICON = 20;
const EDGE = (RAIL - BOX) / 2;
const BETWEEN = 6;
const ROW_TALL = RAIL;
/** How far in the projects panel's rows end, and its switch with them. */
const ROWS_IN = 6;
/** What shows between the message box and the card's sides. */
const MESSAGE_IN = 16;
/**
 * How far up the message box goes to stand as far over the tab, which would be in
 * its way. Its box is 24px off the window's bottom, and its edge reads 2px inside.
 */
export const LIFT = ROW_TALL + MESSAGE_IN - 2 - 24;

/** Where the tab's boxes stand, and where it starts and ends. */
function layOut(parts: HandlePart[], at: number, panel: boolean, says: number) {
  const from = panel ? at + GAP : at;
  let x = panel ? at - ROWS_IN + EDGE : at - EDGE + BETWEEN;
  const boxes = parts.map((p) => {
    const box = { left: x, width: p.asks ? BOX + 8 + says : BOX };
    x += box.width + BETWEEN;
    return box;
  });
  return { boxes, from, to: parts.length ? x - BETWEEN + EDGE : from };
}

function RailHandle({ parts, at, panel = false, box, pose, onToggle }: HandleProps) {
  const { hot, on } = useHot(pose);
  // How long the words are, once they are drawn.
  const [says, setSays] = useState(76);
  const { boxes, from, to } = layOut(parts, at, panel, says);
  return (
    <div className="hx" data-panel={panel || undefined}>
      <div
        className="hx-foot"
        data-empty={parts.length === 0 || undefined}
        // Out of the rail it has a line along its top, which is the row's; out of the panel it is a cut in the card.
        style={{ left: from, width: to - from, bottom: panel ? box.bottom : 0, height: panel ? ROW_TALL - box.bottom : ROW_TALL - 1 }}
      />
      {parts.map((p, i) => (
        <UnstyledButton
          key={p.id}
          className="hx-foot-button"
          // It takes clicks over the row's whole height, and half of the space to its neighbour.
          style={{ left: boxes[i].left - BETWEEN / 2, width: boxes[i].width + BETWEEN, height: ROW_TALL, ...toneOf(p) }}
          {...buttonOf(p, hot === p.id, onToggle)}
          {...on(p.id)}
        >
          <span className="hx-foot-face">
            <span className="hx-foot-icon">
              <p.icon size={ICON} stroke={1.75} />
              {p.tone && !p.asks && <i className="hx-dot" />}
            </span>
            {p.asks && (
              <span
                ref={(el) => {
                  if (el && el.offsetWidth !== says) setSays(el.offsetWidth);
                }}
              >
                {p.note}
              </span>
            )}
          </span>
        </UnstyledButton>
      ))}
      {parts.map((p, i) =>
        p.asks ? null : (
          <Beside key={p.id} part={p} hot={hot === p.id} x={boxes[i].left} y={box.height - ROW_TALL - 36} below onToggle={onToggle} />
        ),
      )}
    </div>
  );
}

/** A distance to measure, across from `x` or up from `y`, which counts from the window's bottom. */
interface Gap {
  x: number;
  y: number;
  size: number;
  up?: boolean;
}

/** What to measure in the corner: the space around the tab's icon, the avatar, and the switch or the message box. */
function gapsOf(open: Shown, at: number): Gap[] {
  const middle = ROW_TALL / 2;
  /** On all sides of a box, but where its neighbour is measured. */
  const around = (left: number, wide = BOX, before = true): Gap[] => [
    ...(before ? [{ x: left - EDGE, y: middle, size: EDGE }] : []),
    { x: left + wide, y: middle, size: EDGE },
    { x: left + wide / 2, y: 0, size: EDGE, up: true },
    { x: left + wide / 2, y: middle + BOX / 2, size: EDGE, up: true },
  ];
  if (open.projects) {
    const start = RAIL + EDGE;
    const wide = at - ROWS_IN - start;
    return [...around(start, wide), ...around(at - ROWS_IN + EDGE, BOX, false)];
  }
  const next = RAIL - EDGE + BETWEEN;
  const corner: Gap[] = [
    { x: 0, y: middle, size: EDGE },
    { x: RAIL / 2, y: 0, size: EDGE, up: true },
    { x: RAIL / 2, y: ROW_TALL - EDGE, size: BETWEEN, up: true },
    { x: next - BETWEEN, y: middle, size: BETWEEN },
  ];
  if (!open.chat) {
    return [...corner, { x: next + BOX, y: middle, size: BETWEEN }, ...around(next + BOX + BETWEEN, BOX, false)];
  }
  return [
    ...corner,
    ...around(next, BOX, false),
    { x: RAIL + GAP, y: ROW_TALL + MESSAGE_IN + 28, size: MESSAGE_IN },
    { x: RAIL + GAP + 12, y: ROW_TALL, size: MESSAGE_IN, up: true },
  ];
}

/**
 * The bottom row's top line, drawn over a window, with everything's box (they
 * are the parts' own outlines, handles.css). Without `gaps` to measure it draws
 * the row's middle too.
 */
export function Guides({ gaps }: { gaps?: Gap[] }) {
  return (
    <div className="hx-guides" aria-hidden>
      <i style={{ bottom: ROW_TALL - 1 }} />
      {!gaps && <i style={{ bottom: ROW_TALL / 2 - 0.5 }} />}
      {gaps?.map(({ x, y, size, up }) => (
        <b key={`${x} ${y}`} data-up={up || undefined} style={up ? { left: x, bottom: y, height: size } : { left: x, bottom: y, width: size }}>
          <span>{size}</span>
        </b>
      ))}
    </div>
  );
}

const VIEWS: Record<HandleKind, ComponentType<HandleProps>> = {
  tab: TabHandle,
  menu: MenuHandle,
  edges: EdgesHandle,
  dashes: DashesHandle,
  halves: HalvesHandle,
  names: NamesHandle,
  pill: PillHandle,
  corner: CornerHandle,
  rail: RailHandle,
};

export function HandleView({ kind, ...props }: HandleProps & { kind: HandleKind }) {
  const View = VIEWS[kind];
  // The rail's foot draws itself back in when nothing is closed.
  return props.parts.length || kind === 'rail' ? <View {...props} /> : null;
}

/* ── One version on a card: at rest, with the pointer on it, and when Claude asks ── */

const MINI: Box = { height: 264, top: 40, bottom: 8 };
/** The rail tab's pictures have the header as tall as it is: the mark and its line go by it. */
const MINI_RAIL: Box = { ...MINI, top: 54 };
const NOTHING: Shown = { projects: false, chat: false };

/** Where the pointer is held in the middle picture. */
const POSES: Record<HandleKind, Pose> = {
  tab: { x: 10, y: 190, hot: 'chat' },
  menu: { x: 8, y: 190, hot: 'chat' },
  edges: { x: 48, y: 176, hot: 'chat' },
  dashes: { x: 6, y: 172, hot: 'chat' },
  halves: { x: 10, y: 92, hot: 'projects' },
  names: { x: 13, y: 104, hot: 'projects' },
  pill: { x: 74, y: 222, hot: 'projects' },
  corner: { x: 26, y: 20, hot: 'projects' },
  rail: { x: 82, y: 230, hot: 'projects' },
};

/** The rail's two ends: the mark over its line, and the app's own controls over the avatar. */
function RailEnds() {
  return (
    <div className="lines-rail hx-grid hx-mini-rail">
      <BrandMark height={26} />
      <span className="lines-rail-divider" />
      <span style={{ flex: 1 }} />
      <div className="hx-mini-controls">
        <ActionIcon component="span" variant="subtle" color="gray">
          <IconSun />
        </ActionIcon>
        <ActionIcon component="span" variant="subtle" color="gray">
          <IconSettings />
        </ActionIcon>
        <span className="hx-mini-avatar">
          <span>SO</span>
        </span>
      </div>
    </div>
  );
}

/** The projects panel, much narrower than it is, with its own switch at the bottom. */
function PanelEnds({ width }: { width: number }) {
  return (
    <div className="hx-mini-panel" style={{ left: RAIL + GUTTER, width }}>
      {[0.7, 0.9, 0.58, 0.8, 0.66].map((part, i) => (
        <i key={i} style={{ width: (width - 28) * part }} />
      ))}
      <div className="hx-mini-bar">
        <PillSwitch
          size="lg"
          fullWidth
          aria-label="Sidebar view"
          value="sessions"
          onChange={() => {}}
          items={[
            { value: 'sessions', label: 'Sessions' },
            { value: 'files', label: 'Files' },
          ]}
        />
      </div>
    </div>
  );
}

interface MiniProps {
  kind: HandleKind;
  caption: string;
  asks?: boolean;
  posed?: boolean;
  /** What is not closed (only the rail's foot is drawn with something open). */
  open?: Shown;
  width?: number;
  /** The projects panel's width in it. */
  panel?: number;
  /** Only this much of its bottom, twice as large, measured. */
  close?: number;
  /** A button drawn as under the pointer, with no pointer over it. */
  hot?: Part;
}

function Mini({ kind, caption, asks, posed, open = NOTHING, width = 228, panel = 152, close, hot }: MiniProps) {
  const parts = partsOf(asks ? ASK_PENDING_SESSION : ASK_ANSWERED_SESSION, open, false);
  const pose = posed ? POSES[kind] : hot && { x: 0, y: 0, hot };
  const corner = kind === 'corner';
  const rail = kind === 'rail';
  const box = rail ? MINI_RAIL : MINI;
  const at = (rail ? RAIL : 0) + (open.projects ? GUTTER + panel : 0);
  const card = at + GAP;
  return (
    <figure className="hx-figure">
      <div className={close ? 'hx-close' : undefined} style={close ? { height: close } : undefined}>
      <div className="hx-mini" data-rail={rail || undefined} data-guides={close ? true : undefined} style={{ width, height: box.height }}>
        {open.projects && <PanelEnds width={panel} />}
        {rail && <RailEnds />}
        <div className="hx-mini-tab" style={{ left: card + (corner ? cornerRoom(parts) : 0) }}>
          Fix speech model install
        </div>
        <div className="hx-mini-card" data-corner={corner || undefined} style={{ left: card }}>
          <div className="hx-mini-head">
            {open.chat ? (
              'Fix speech model install'
            ) : (
              <>
                Onboarding <span className="hx-dim">/ Home</span>
              </>
            )}
          </div>
          {open.chat ? (
            <div className="hx-mini-chat">
              {[150, 128].map((width, i) => (
                <i key={i} style={{ width }} />
              ))}
              <div className="hx-mini-composer" style={{ left: MESSAGE_IN, bottom: ROW_TALL + MESSAGE_IN - box.bottom }}>
                Message Claude…
              </div>
            </div>
          ) : (
            <div className="hx-mini-canvas">
              <div className="hx-mini-board" />
            </div>
          )}
        </div>
        <HandleView kind={kind} parts={parts} at={at} panel={open.projects} canvas={card} box={box} pose={pose} onToggle={() => {}} />
        {posed && pose && (
          <svg className="hx-pointer" style={{ left: pose.x, top: pose.y + 3 }} width="13" height="19" viewBox="0 0 13 19" aria-hidden>
            <path d="M1 1v14.2l3.7-3.5 2.4 5.6 2.4-1-2.4-5.5h4.9z" fill="#ffffff" stroke="#000000" strokeWidth="1" strokeLinejoin="round" />
          </svg>
        )}
        {close && <Guides gaps={gapsOf(open, at)} />}
      </div>
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export function VersionCard({ kind }: { kind: HandleKind }) {
  const n = HANDLES.findIndex((h) => h.kind === kind);
  const { name, idea, follow } = HANDLES[n];
  return (
    <div className="hx-version">
      <div className="hx-version-text">
        <b>
          {n + 1} · {name}
        </b>
        <span>{idea}</span>
        <span className="hx-dim">Pointer: {follow.charAt(0).toLowerCase() + follow.slice(1)}</span>
      </div>
      <div className="hx-version-row">
        {/* The rail tab with words in it is wider than the others' pictures. */}
        <Mini kind={kind} caption="At rest" width={kind === 'rail' ? 186 : 228} />
        <Mini kind={kind} caption="Pointer on it" posed width={kind === 'rail' ? 186 : 228} />
        <Mini kind={kind} caption="Claude needs you" asks width={kind === 'rail' ? 312 : 228} />
      </div>
    </div>
  );
}

const CHAT_OPEN: Shown = { projects: false, chat: true };
const PROJECTS_OPEN: Shown = { projects: true, chat: false };

/** The rail's foot with one panel open and the other closed. */
export function RailStates() {
  return (
    <div className="hx-version">
      <div className="hx-version-text">
        <b>9 · Rail tab, one button</b>
        <span>With the chat open the message box stands above the tab, with the margin it has at its sides.</span>
        <span className="hx-dim">With projects open it is cut into the card beside that panel instead, in the panel’s colour.</span>
      </div>
      <div className="hx-version-row">
        <Mini kind="rail" caption="Projects closed, chat open" open={CHAT_OPEN} width={250} />
        <Mini kind="rail" caption="Chat closed, Claude needs you" open={PROJECTS_OPEN} width={448} asks />
      </div>
    </div>
  );
}

/** The corner close up, measured, in each of the tab's three states. */
export function RailCorner() {
  return (
    <div className="hx-version hx-wide">
      <div className="hx-version-text">
        <b>9 · Rail tab, the corner close up</b>
        <span>
          Everything you can press is a 40px box, as the machines are, with a 20px icon: 14px from every edge, 6px from the next. So the row is as tall as the rail is wide.
        </span>
        <span className="hx-dim">Sessions / Files is 40px tall too, and as wide as the rows above it. The message box keeps its own 16px, over the tab too.</span>
      </div>
      <div className="hx-version-row">
        <Mini kind="rail" caption="Both closed" width={192} close={160} />
        <Mini kind="rail" caption="Projects closed, chat open" open={CHAT_OPEN} width={186} close={160} />
        <Mini kind="rail" caption="Chat closed, projects open, pointer on chat" open={PROJECTS_OPEN} width={348} panel={144} close={160} hot="chat" />
      </div>
    </div>
  );
}
