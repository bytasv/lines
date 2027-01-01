import { memo, useEffect, useRef } from 'react';
import { useComputedColorScheme } from '@mantine/core';
import { useDocumentVisibility, useElementSize, useIntersection, useMergedRef, useReducedMotion } from '@mantine/hooks';
import { GEN_DOTS_INTRO_MS, makeGenDots } from '../../lib/genDots';
import { usePageFocused } from '../../lib/pageFocus';
import { useStore } from '../../store';

type Grid = ReturnType<typeof makeGenDots>;
type Tile = {
  context: CanvasRenderingContext2D;
  grid: Grid;
  key: string;
  started: { current: number | null };
};

function paint(context: CanvasRenderingContext2D, grid: Grid, time: number | null, age?: number) {
  const { width, height } = grid;
  const { groups, reveal, edge } = grid.frame(time, age);
  context.clearRect(0, 0, width, height);
  context.lineCap = 'round';
  for (const { points, radius, ink } of groups) {
    if (!points.length) continue;
    context.beginPath();
    context.lineWidth = 2 * radius;
    context.strokeStyle = ink;
    for (let i = 0; i < points.length; i += 2) {
      context.moveTo(points[i], points[i + 1]);
      context.lineTo(points[i] + 0.001, points[i + 1]);
    }
    context.stroke();
  }
  if (reveal !== null) {
    const radius = Math.max(0.01, reveal);
    const fade = context.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, radius);
    fade.addColorStop(Math.max(0, 1 - edge / radius), '#000');
    fade.addColorStop(1, 'transparent');
    context.globalCompositeOperation = 'destination-in';
    context.fillStyle = fade;
    context.fillRect(0, 0, width, height);
    context.globalCompositeOperation = 'source-over';
  }
}

// One clock for the transcript and every Assets view. Equal tiles share the first
// canvas painted this frame, including a batch of pictures starting together.
const moving = new Set<Tile>();
let frame: number | undefined;
let last = -Infinity;
function tick(now: number) {
  if (now - last >= 1000 / 30 - 0.5) {
    last = now;
    const painted = new Map<string, HTMLCanvasElement>();
    for (const { started, grid, key, context } of moving) {
      started.current ??= now;
      const age = now - started.current;
      const phase = age < GEN_DOTS_INTRO_MS ? `${key}:${started.current}` : key;
      const source = painted.get(phase);
      if (source) {
        context.clearRect(0, 0, grid.width, grid.height);
        context.drawImage(source, 0, 0, grid.width, grid.height);
      } else {
        paint(context, grid, now / 1000, age);
        painted.set(phase, context.canvas);
      }
    }
  }
  frame = requestAnimationFrame(tick);
}

function animate(tile: Tile) {
  moving.add(tile);
  frame ??= requestAnimationFrame(tick);
  return () => {
    moving.delete(tile);
    if (!moving.size && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  };
}

// The tile stays mounted from submission through the queue until the run ends.
export const GenDots = memo(function GenDots({ overPicture }: { overPicture: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const started = useRef<number | null>(null);
  const { ref: measure, width, height } = useElementSize<HTMLCanvasElement>();
  const { ref: observe, entry } = useIntersection<HTMLCanvasElement>();
  const ref = useMergedRef(canvas, measure, observe);
  const scheme = useComputedColorScheme('dark');
  const dark = overPicture || scheme === 'dark';
  const focused = usePageFocused();
  const visible = useDocumentVisibility() === 'visible' && entry?.isIntersecting;
  const reduced = useReducedMotion(undefined, { getInitialValueInEffect: false });
  // Covered phone layers and the shell under Kubi Preview keep their layout and
  // can still intersect the viewport. Recheck their inert state on layer changes.
  const previewing = useStore((s) => s.previewSession !== null);
  const phoneLayer = useStore((s) => s.inboxOpen ? 'inbox' : s.phoneView);

  useEffect(() => {
    if (!visible || previewing || !canvas.current || !width || !height) return;
    if (phoneLayer && canvas.current.closest('[inert]')) return;
    const context = canvas.current.getContext('2d');
    if (!context) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.current.width = Math.round(width * density);
    canvas.current.height = Math.round(height * density);
    context.setTransform(canvas.current.width / width, 0, 0, canvas.current.height / height, 0, 0);
    const grid = makeGenDots(width, height, dark);
    if (!focused || reduced) {
      paint(context, grid, null);
      return;
    }
    return animate({ context, grid, key: [width, height, dark, density].join(':'), started });
  }, [width, height, dark, visible, focused, reduced, previewing, phoneLayer]);

  return <canvas aria-hidden className="lines-gen-dots" ref={ref} />;
});
