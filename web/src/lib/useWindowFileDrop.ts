import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  dropZone,
  isFileDrag,
  leftWindow,
  nextDragDepth,
  shouldTakeDrop,
  summarizeDragItems,
  type DragFiles,
  type DropZone,
} from './fileDrag';

/**
 * Highlighted but no `dragover` for this long: the drag ended without a
 * `dragleave` or `drop` reaching us (Escape in some browsers, drift in the
 * enter/leave count). Browsers repeat `dragover` while the pointer rests, so
 * this only fires once the drag is really gone.
 */
const DRAG_IDLE_MS = 2500;
/** How long the target keeps its "landed" glow after a drop attaches. */
const LANDED_MS = 450;

export interface WindowFileDrop {
  zone: DropZone;
  files: DragFiles | null;
  /** A drop just attached files to the target. */
  landed: boolean;
}

type DropView = Pick<WindowFileDrop, 'zone' | 'files'>;

const OFF: DropView = { zone: 'off', files: null };

function sameView(a: DropView, b: DropView): boolean {
  return a.zone === b.zone && a.files?.count === b.files?.count && a.files?.images === b.files?.images;
}

/**
 * Inside a dialog, or with a modal open over the app. Hidden `keepMounted`
 * drawers stay in the DOM with `aria-modal`, so only a rendered one counts.
 */
export function inDialog(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest('[role="dialog"]')) return true;
  return Array.from(document.querySelectorAll('[aria-modal="true"]')).some((el) => el.getClientRects().length > 0);
}

function fileDrag(e: DragEvent): DataTransfer | null {
  return e.dataTransfer && isFileDrag(Array.from(e.dataTransfer.types)) ? e.dataTransfer : null;
}

/**
 * Window-wide OS file drop onto one target (the composer). Every file drag is
 * cancelled so the browser never opens the file; the drop attaches unless it
 * lands in a dialog, another dropzone took it, or `canAttach` is false. Reports
 * where the drag is so the target can highlight: `window` anywhere it would
 * attach, `target` over `targetRef` itself.
 */
export function useWindowFileDrop(opts: {
  targetRef: RefObject<HTMLElement | null>;
  canAttach: boolean;
  onFiles: (files: FileList) => void;
  /** Re-subscribes, clearing the highlight, when it changes (the session id). */
  resetKey?: unknown;
}): WindowFileDrop {
  const [view, setView] = useState<DropView>(OFF);
  const [landed, setLanded] = useState(false);
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    let depth = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let landedTimer: ReturnType<typeof setTimeout> | undefined;
    const show = (next: DropView) => setView((prev) => (sameView(prev, next) ? prev : next));
    const end = () => {
      depth = nextDragDepth(depth, 'drop');
      clearTimeout(idle);
      show(OFF);
    };
    const viewport = () => ({ width: window.innerWidth, height: window.innerHeight });

    const onEnter = (e: DragEvent) => {
      if (!fileDrag(e)) return;
      depth = nextDragDepth(depth, 'enter');
      // Cancelled enter makes the element under the pointer the drop target, so
      // `dragover` reports it rather than <body>.
      if (!e.defaultPrevented) e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!fileDrag(e)) return;
      if (leftWindow(e, viewport())) return end();
      depth = nextDragDepth(depth, 'leave');
      if (depth === 0) end();
    };
    const onOver = (e: DragEvent) => {
      const dt = fileDrag(e);
      if (!dt) return;
      clearTimeout(idle);
      idle = setTimeout(end, DRAG_IDLE_MS);
      // Mounted mid-drag, or back after the idle reset: a dragover is proof enough.
      if (depth === 0) depth = 1;
      const { targetRef, canAttach } = latest.current;
      const target = targetRef.current;
      const zone = dropZone({
        defaultPrevented: e.defaultPrevented,
        inDialog: inDialog(e.target),
        canAttach,
        overTarget: !!target && e.target instanceof Node && target.contains(e.target),
      });
      if (!e.defaultPrevented) {
        e.preventDefault();
        dt.dropEffect = zone === 'off' ? 'none' : 'copy';
      }
      show(zone === 'off' ? OFF : { zone, files: summarizeDragItems(Array.from(dt.items)) });
    };
    const onDrop = (e: DragEvent) => {
      const dt = fileDrag(e);
      if (!dt) return;
      const defaultPrevented = e.defaultPrevented;
      e.preventDefault();
      end();
      const { canAttach, onFiles } = latest.current;
      if (!shouldTakeDrop({ defaultPrevented, inDialog: inDialog(e.target), canAttach })) return;
      if (!dt.files.length) return;
      onFiles(dt.files);
      setLanded(true);
      clearTimeout(landedTimer);
      landedTimer = setTimeout(() => setLanded(false), LANDED_MS);
    };

    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      clearTimeout(idle);
      clearTimeout(landedTimer);
      setView(OFF);
      setLanded(false);
    };
  }, [opts.resetKey]);

  return { ...view, landed };
}
