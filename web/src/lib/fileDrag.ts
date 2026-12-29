/**
 * Pure helpers for getting files in by drop or paste: the window-wide drop into
 * the composer, and a paste into it or into a screenshot dropzone. DOM-free so the
 * server's node:test suite can import them.
 */

/** Where a file drag stands: no highlight, somewhere in the window, or over the composer. */
export type DropZone = 'off' | 'window' | 'target';

/** What the drag carries. Unknown (null) when the browser hides the items mid-drag. */
export interface DragFiles {
  count: number;
  /** Every file is an image. */
  images: boolean;
}

/** True when the drag carries OS files (not a tab, tree row or text drag). */
export function isFileDrag(types: readonly string[]): boolean {
  return types.includes('Files');
}

/**
 * Nested-element enter/leave counter: the browser fires `dragenter` on the new
 * element before `dragleave` on the old one, so a boolean would flicker. The
 * highlight is on while the depth is above zero.
 */
export function nextDragDepth(depth: number, kind: 'enter' | 'leave' | 'drop'): number {
  if (kind === 'enter') return depth + 1;
  if (kind === 'leave') return Math.max(0, depth - 1);
  return 0;
}

/**
 * Whether the composer should attach a window-level file drop. Not when an inner
 * dropzone already handled it, when it landed inside an open dialog, or when the
 * composer cannot attach.
 */
export function shouldTakeDrop(opts: { defaultPrevented: boolean; inDialog: boolean; canAttach: boolean }): boolean {
  return !opts.defaultPrevented && !opts.inDialog && opts.canAttach;
}

/**
 * Whether a target should take the files of a paste made anywhere in its reach.
 * Word and Excel copy text together with a picture of it, so in a text field the
 * text wins; everywhere else the files do.
 */
export function shouldTakePaste(opts: {
  defaultPrevented: boolean;
  /** Made where a paste belongs to this target (its dialog, or the page). */
  inReach: boolean;
  inTextField: boolean;
  hasFiles: boolean;
  hasText: boolean;
}): boolean {
  if (opts.defaultPrevented || !opts.inReach || !opts.hasFiles) return false;
  return !(opts.inTextField && opts.hasText);
}

/** The zone a `dragover` puts the drag in: off wherever the drop would not attach here. */
export function dropZone(opts: {
  defaultPrevented: boolean;
  inDialog: boolean;
  canAttach: boolean;
  overTarget: boolean;
}): DropZone {
  if (!shouldTakeDrop(opts)) return 'off';
  return opts.overTarget ? 'target' : 'window';
}

/**
 * Count the files in `dataTransfer.items`. Chromium and Firefox expose each
 * item's kind and type mid-drag; when nothing is exposed the count is unknown.
 */
export function summarizeDragItems(items: readonly { kind: string; type: string }[]): DragFiles | null {
  const files = items.filter((i) => i.kind === 'file');
  if (!files.length) return null;
  return { count: files.length, images: files.every((f) => f.type.startsWith('image/')) };
}

/** "3 files", "1 image"; null when the count is unknown. */
export function dragFilesLabel(files: DragFiles | null): string | null {
  if (!files) return null;
  const noun = files.images ? 'image' : 'file';
  return `${files.count} ${noun}${files.count === 1 ? '' : 's'}`;
}

/**
 * A `dragleave` that left the window: nothing on the other side, and the pointer
 * outside the viewport (Chromium reports 0,0 on exit). Safari leaves
 * `relatedTarget` null on every `dragleave`, hence the coordinate check.
 */
export function leftWindow(
  e: { relatedTarget: unknown; clientX: number; clientY: number },
  viewport: { width: number; height: number },
): boolean {
  if (e.relatedTarget !== null) return false;
  return e.clientX <= 0 || e.clientY <= 0 || e.clientX >= viewport.width || e.clientY >= viewport.height;
}
