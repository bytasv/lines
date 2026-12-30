import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ActionIcon, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCircle, IconLine, IconPencil, IconScribble, IconX } from '@tabler/icons-react';
import { ANNOTATIONS_MAX, awayFrom, boxOf, ellipse, simplify, type AnnotationPoint, type MarkKind, type PictureMark } from '@lines/shared';
import { fitSize, isZoomed, keptIn, settledAt, turnOf, turnZoom, zoomedAt, type Place, type Point, type Size, type Turn } from '../../lib/pictureZoom';
import type { PictureMarks } from '../../lib/pictureMarks';
import composer from '../Composer.module.css';
import { MarkStroke, NumberTile } from './NumberTile';
import styles from './annotate.module.css';

/** Shorter than this, a drag was a click. */
const CLICK_PX = 5;
/** This near a line is on it. */
const NEAR_PX = 7;
/** Under the picture, for its bar. */
const BAR_PX = 62;
const CLEAR_PX = 14;
/** Points of a stroke that are this near each other are one. */
const STEP_PX = 3;

const Key = ({ children }: { children: string }) => <kbd className={styles.key}>{children}</kbd>;
const typing = (e: Event) => {
  const at = e.composedPath()[0];
  return at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement || (at instanceof HTMLElement && at.isContentEditable);
};

/** The room over the message box, down to the title of the chat: the box stays in view, since the comments are written in it. */
function useRoomOver(box: HTMLElement | null): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!box) return;
    // The chat itself, whatever strips stand between it and the message box.
    let chat: Element | null = null;
    for (let el = box.previousElementSibling; el; el = el.previousElementSibling) if (!chat || el.clientHeight > chat.clientHeight) chat = el;
    const measure = () => setHeight(Math.max(180, box.getBoundingClientRect().top - (chat ?? box.parentElement ?? box).getBoundingClientRect().top - 8));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    if (chat) watch.observe(chat);
    return () => watch.disconnect();
  }, [box]);
  return height;
}

/**
 * An attached picture, open over the chat, and drawing on it. A wheel and a pinch zoom it and a drag
 * moves it, until Annotate is pressed: then a drag draws and a click drops a number. A click on what
 * is drawn picks it, drawing or not; Delete takes the picked one off, Enter goes to its comment.
 */
export function PictureAnnotator({
  id,
  src,
  name,
  box,
  held,
  drawing,
  onDrawing,
  onClose,
}: {
  /** The picture's, among the ones attached. */
  id: string;
  src: string;
  name: string;
  /** The message box it opens over. */
  box: HTMLElement | null;
  held: PictureMarks;
  drawing: boolean;
  onDrawing: (on: boolean) => void;
  onClose: () => void;
}) {
  const label = held.pictures.find((p) => p.id === id)?.label ?? '';
  const marks = held.pictures.find((p) => p.id === id)?.marks ?? [];
  const height = useRoomOver(box);
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  const [real, setReal] = useState<Size | null>(null);
  const [view, setView] = useState<Place>({ zoom: 1, x: 0, y: 0 });
  const [tool, setTool] = useState<MarkKind>('circle');
  const [draft, setDraft] = useState<{ kind: MarkKind; from: AnnotationPoint; pts: AnnotationPoint[] } | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const rest = fitSize(real ?? { width: 1, height: 1 }, { width: Math.max(1, room.width - 2 * CLEAR_PX), height: Math.max(1, room.height - 2 * CLEAR_PX) });
  const max = Math.max(4, (2 * (real?.width ?? 1)) / rest.width);
  const place = settledAt(view, max, rest, room, { x: 0, y: 0 });
  const size = { width: rest.width * place.zoom, height: rest.height * place.zoom };
  const left = room.width / 2 + place.x - size.width / 2;
  const top = room.height / 2 + place.y - size.height / 2;

  /** Where the pointer is on the picture, 0 to 1. A picture ends at its edges. */
  const on = (e: { clientX: number; clientY: number }): AnnotationPoint => {
    const b = stage.current!.getBoundingClientRect();
    const in01 = (v: number) => Math.min(1, Math.max(0, v));
    return [in01((e.clientX - b.left - left) / size.width), in01((e.clientY - b.top - top) / size.height)];
  };
  const inPx = (pts: readonly AnnotationPoint[]) => pts.map(([x, y]) => [x * size.width, y * size.height]);
  const under = (p: AnnotationPoint): string | null => [...marks].reverse().find((m) => awayFrom(inPx([p])[0], inPx(m.pts)) < NEAR_PX)?.id ?? null;
  const point = (next: string | null) => {
    if (next === over) return;
    setOver(next);
    held.setHot(next);
  };

  const turn = useRef<Turn | null>(null);
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const now = (turn.current = turnOf(turn.current, e, place, rest, room));
    const b = stage.current!.getBoundingClientRect();
    const at: Point = { x: e.clientX - b.left - b.width / 2, y: e.clientY - b.top - b.height / 2 };
    setView(now.zooms ? settledAt(zoomedAt(place, place.zoom * turnZoom(now, e), at), max, rest, room, at) : keptIn({ ...place, x: place.x - e.deltaX, y: place.y - e.deltaY }, rest, room));
  };
  const hear = useRef(onWheel);
  hear.current = onWheel;
  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    // Native, since React's are passive: the chat would scroll under it.
    const wheel = (e: WheelEvent) => hear.current(e);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      watch.disconnect();
      el.removeEventListener('wheel', wheel);
    };
  }, []);

  const now = useRef({ held, drawing, onDrawing, onClose, marks });
  now.current = { held, drawing, onDrawing, onClose, marks };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // In a comment or the prompt, a key is only a letter. A menu or a dialog over this has its own.
      if (e.defaultPrevented || typing(e) || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      const { held: h, drawing: drawn, marks: mine } = now.current;
      const picked = mine.some((m) => m.id === h.picked) ? h.picked : null;
      const does = (act: () => void) => {
        e.preventDefault();
        e.stopPropagation();
        act();
      };
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') return does(h.undo);
      if (mod || e.altKey) return;
      if (picked && (e.key === 'Delete' || e.key === 'Backspace')) return does(() => h.remove(picked));
      if (picked && e.key === 'Enter') return does(() => h.edit(picked));
      if (e.key === 'Escape') return does(() => (picked ? h.pick(null) : drawn ? now.current.onDrawing(false) : now.current.onClose()));
      if (e.key.toLowerCase() === 'c' && !drawn) does(() => now.current.onDrawing(true));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const press = useRef<{ at: Point; view: Place; pans: boolean } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // The keyboard is the picture's from here on.
    e.currentTarget.focus({ preventScroll: true });
    const p = on(e);
    held.pick(e.button === 0 && !drawing ? under(p) : null);
    if (drawing && e.button === 0) setDraft({ kind: tool, from: p, pts: [p] });
    else press.current = { at: { x: e.clientX, y: e.clientY }, view: place, pans: isZoomed(place) };
  };
  const move = (e: PointerEvent) => {
    const from = press.current;
    if (from) {
      if (from.pans) setView(keptIn({ ...from.view, x: from.view.x + e.clientX - from.at.x, y: from.view.y + e.clientY - from.at.y }, rest, room));
      return;
    }
    const p = on(e);
    if (!draft) return point(under(p));
    if (draft.kind === 'number') return;
    if (draft.kind === 'draw') {
      const [a, b] = inPx([draft.pts[draft.pts.length - 1], p]);
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= STEP_PX) setDraft({ ...draft, pts: [...draft.pts, p] });
    } else setDraft({ ...draft, pts: draft.kind === 'line' ? [draft.from, p] : ellipse(draft.from, p) });
  };
  const up = (cancelled = false) => {
    press.current = null;
    if (!draft) return;
    setDraft(null);
    if (cancelled) return;
    const b = boxOf(inPx(draft.pts));
    const clicked = Math.hypot(b.w, b.h) < CLICK_PX || draft.pts.length < 2;
    // A click on a line that is there is about that one, not a new number on it.
    const there = clicked && under(draft.from);
    if (there) return held.pick(there);
    const mark: PictureMark = { id: crypto.randomUUID(), kind: clicked ? 'number' : draft.kind, pts: clicked ? [draft.from] : simplify(draft.pts), comment: '' };
    held.add(id, mark);
  };

  const carried = useRef<{ mark: PictureMark; from: AnnotationPoint; at: Point; moved: boolean } | null>(null);
  const tileMove = (e: PointerEvent) => {
    const it = carried.current;
    if (!it) return;
    if (!it.moved && Math.hypot(e.clientX - it.at.x, e.clientY - it.at.y) < CLICK_PX) return;
    it.moved = true;
    const to = on(e);
    const b = boxOf(it.mark.pts);
    // All of it stays on the picture.
    const by = (d: number, low: number, long: number) => Math.min(1 - low - long, Math.max(-low, d));
    const [dx, dy] = [by(to[0] - it.from[0], b.x, b.w), by(to[1] - it.from[1], b.y, b.h)];
    held.move(it.mark.id, it.mark.pts.map(([x, y]) => [x + dx, y + dy]));
  };

  const full = marks.length >= ANNOTATIONS_MAX;
  const tools: [MarkKind, string, ReactNode][] = [
    ['number', `Drop number ${marks.length + 1}`, <NumberTile n={marks.length + 1} size={17} quiet />],
    ['line', 'Line', <IconLine size={17} />],
    ['circle', 'Circle', <IconCircle size={17} />],
    ['draw', 'Draw by hand', <IconScribble size={17} />],
  ];
  const dim = (m: PictureMark) => !!held.hot && held.hot !== m.id && marks.some((x) => x.id === held.hot);
  const said = !draft && over ? marks.find((m) => m.id === over && m.comment.trim()) : undefined;
  const saidAt = said && boxOf(inPx(said.pts));

  return (
    <div className={`${composer.palette} ${styles.opened}`} style={{ height }} data-testid="picture-annotator" data-drawing={drawing || undefined}>
      <div
        ref={stage}
        data-picture-stage
        className={styles.stage}
        style={{ bottom: BAR_PX }}
        tabIndex={-1}
        data-over={(!!over && !draft) || undefined}
        data-pans={(!drawing && isZoomed(place)) || undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => up()}
        onPointerCancel={() => up(true)}
        onPointerLeave={() => point(null)}
        onDoubleClick={() => held.picked && held.edit(held.picked)}
      >
        <div className={styles.picture} style={{ ...size, transform: `translate(${left}px, ${top}px)`, visibility: real && room.width ? 'visible' : 'hidden' }}>
          <img src={src} alt={name} draggable={false} onLoad={(e) => setReal({ width: e.currentTarget.naturalWidth || 1, height: e.currentTarget.naturalHeight || 1 })} />
          <svg width={size.width} height={size.height} aria-hidden>
            {marks.map((m) => (
              <MarkStroke key={m.id} kind={m.kind} pts={inPx(m.pts)} ink={m.id === held.picked ? 3.6 : 2.6} off={dim(m)} />
            ))}
            {draft && <MarkStroke kind={draft.kind} pts={inPx(draft.pts)} />}
          </svg>
          {marks.map((m, i) => {
            const [x, y] = inPx([m.pts[0]])[0];
            return (
              <UnstyledButton
                key={m.id}
                className={styles.handle}
                data-new={m.id === held.editing || undefined}
                style={{ left: x, top: y }}
                aria-label={`Annotation ${i + 1}${m.comment ? `: ${m.comment}` : ''}`}
                aria-pressed={m.id === held.picked}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  carried.current = { mark: m, from: on(e), at: { x: e.clientX, y: e.clientY }, moved: false };
                  held.pick(m.id);
                }}
                onPointerMove={(e) => {
                  e.stopPropagation();
                  tileMove(e);
                }}
                onPointerUp={() => (carried.current = null)}
                onPointerCancel={() => (carried.current = null)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  held.edit(m.id);
                }}
                onPointerEnter={() => point(m.id)}
                onPointerLeave={() => point(null)}
              >
                <NumberTile n={i + 1} size={22} off={dim(m)} picked={m.id === held.picked} />
              </UnstyledButton>
            );
          })}
          {said && saidAt && (
            <div className={styles.said} style={{ left: Math.max(0, Math.min(saidAt.x, size.width - 264)), top: saidAt.y + saidAt.h + 12 }}>
              {said.comment}
            </div>
          )}
        </div>
      </div>
      <span className={styles.file}>
        {label} <span>{name}</span>
      </span>
      <div className={styles.dock} data-drawing={drawing || undefined} role="toolbar" aria-label="Annotate">
        {drawing ? (
          <>
            {tools.map(([kind, word, icon]) => (
              <Tooltip key={kind} label={full ? `${ANNOTATIONS_MAX} at most on one picture` : word} withArrow>
                <UnstyledButton className={styles.tool} aria-label={word} aria-pressed={tool === kind} onClick={() => setTool(kind)}>
                  {icon}
                </UnstyledButton>
              </Tooltip>
            ))}
            <Tooltip
              withArrow
              label={
                <>
                  Stop annotating, what you drew stays <Key>Esc</Key>
                </>
              }
            >
              <UnstyledButton className={styles.done} onClick={() => onDrawing(false)}>
                Done
              </UnstyledButton>
            </Tooltip>
          </>
        ) : (
          <Tooltip
            withArrow
            label={
              <>
                Draw and comment on it <Key>C</Key>
              </>
            }
          >
            <UnstyledButton className={styles.enter} onClick={() => onDrawing(true)}>
              <IconPencil size={16} />
              Annotate
            </UnstyledButton>
          </Tooltip>
        )}
      </div>
      <ActionIcon className={styles.close} variant="subtle" color="gray" aria-label="Close the picture" onClick={onClose}>
        <IconX size={16} />
      </ActionIcon>
    </div>
  );
}
