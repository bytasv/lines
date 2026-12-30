/**
 * The annotations that wait to be sent, per session: what the user drew on the Kubi canvas
 * (KubiPane.tsx hands it over) or pinned on a selection with "Add note", each with its comment.
 * Lines owns the list; Kubi draws what is in it. A send takes it whole.
 *
 * Kept in localStorage like the composer's draft, so a reload keeps it, and a second window follows
 * along. The close-ups are too large for that: `setCloseUpStore` says where they go (../store.ts).
 */
import { useSyncExternalStore } from 'react';
import {
  ANNOTATIONS_MAX,
  ANNOTATION_COMMENT_MAX,
  isInlinePicture,
  readAnnotations,
  type Annotation,
  type AnnotationDrawn,
} from '@lines/shared';
import type { KubiSelection } from './kubiSelection.ts';

export interface AnnotationsView {
  items: Annotation[];
  /** Picked on the canvas or in the list: what the Delete key is about. */
  picked: string | null;
  /** Whose comment is being written. It is picked too. */
  editing: string | null;
  /** Under the pointer in the list: the others step back on the canvas. */
  hot: string | null;
  /** A sent message's, pointed at in the chat: the canvas shows them in place of these. */
  peek: { items: Annotation[]; hot: string | null } | null;
  /** The canvas is being drawn on. */
  drawing: boolean;
  /** Those whose frame or layer is no longer in the document, by id. */
  lost: readonly string[];
}

interface Entry extends AnnotationsView {
  gone: { item: Annotation; at: number }[];
}

const EMPTY: AnnotationsView = { items: [], picked: null, editing: null, hot: null, peek: null, drawing: false, lost: [] };

const bySession = new Map<string, Entry>();
const listeners = new Set<() => void>();
const KEY = 'lines.annotations.';
/** Where the canvas notes were before there were annotations. */
const NOTES_KEY = 'lines.kubiNotes.';

/** Where the close-ups of a session's waiting annotations are kept, by annotation id. */
export interface CloseUpStore {
  read(sessionId: string): Promise<Record<string, string>>;
  write(sessionId: string, pictures: Record<string, string>): Promise<void>;
}
let closeUps: CloseUpStore | null = null;
export function setCloseUpStore(store: CloseUpStore | null): void {
  closeUps = store;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function parsed(key: string): unknown {
  try {
    return JSON.parse(storage()?.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

const newId = () => crypto.randomUUID();

/** An annotation on whole layers, as "Add note" makes it. */
export const layerAnnotation = ({ pageId, items }: KubiSelection, comment: string, projectId?: string): Annotation => ({
  id: newId(),
  kind: 'layer',
  pageId,
  anchor: { space: 'layer' },
  pts: [],
  layers: items.map((i) => ({ ...i })),
  comment,
  ...(projectId ? { projectId } : {}),
});

/** Notes that waited when this version came, once: from then on they are annotations. */
function converted(sessionId: string): Annotation[] {
  const notes = parsed(NOTES_KEY + sessionId);
  try {
    storage()?.removeItem(NOTES_KEY + sessionId);
  } catch {
    // Blocked: nothing was read either.
  }
  if (!Array.isArray(notes)) return [];
  return readAnnotations(
    notes.flatMap((n: { selection?: KubiSelection; note?: unknown } | null) =>
      n?.selection && Array.isArray(n.selection.items) && typeof n.note === 'string' ? [layerAnnotation(n.selection, n.note)] : [],
    ),
  );
}

function entry(sessionId: string): Entry {
  const had = bySession.get(sessionId);
  if (had) return had;
  const old = converted(sessionId);
  const made: Entry = { ...EMPTY, items: [...readAnnotations(parsed(KEY + sessionId)), ...old].slice(0, ANNOTATIONS_MAX), gone: [] };
  bySession.set(sessionId, made);
  if (old.length) persist(sessionId, made.items);
  if (made.items.length) {
    void closeUps?.read(sessionId).then((pictures) => {
      const now = bySession.get(sessionId);
      if (!now || !Object.keys(pictures).length) return;
      const items = now.items.map((a) => (!a.picture && isInlinePicture(pictures[a.id]) ? { ...a, picture: pictures[a.id] } : a));
      bySession.set(sessionId, { ...now, items });
      tell();
    });
  }
  return made;
}

function tell(): void {
  for (const l of listeners) l();
}

function persist(sessionId: string, items: Annotation[]): void {
  try {
    if (items.length) storage()?.setItem(KEY + sessionId, JSON.stringify(items.map(({ picture: _picture, ...a }) => a)));
    else storage()?.removeItem(KEY + sessionId);
  } catch {
    // Full or blocked: they still live for this page.
  }
}

const pictured = (items: Annotation[]) => Object.fromEntries(items.flatMap((a) => (a.picture ? [[a.id, a.picture] as const] : [])));

function set(sessionId: string, to: Partial<Entry>): void {
  const was = entry(sessionId);
  const next = { ...was, ...to };
  bySession.set(sessionId, next);
  if (to.items) {
    persist(sessionId, next.items);
    // Only when a picture came or went: typing a comment writes none.
    const [before, after] = [pictured(was.items), pictured(next.items)];
    const ids = Object.keys(after);
    if (ids.length !== Object.keys(before).length || ids.some((id) => before[id] !== after[id])) void closeUps?.write(sessionId, after);
  }
  tell();
}

export const annotationsOf = (sessionId: string): Annotation[] => entry(sessionId).items;
export const annotationsView = (sessionId: string): AnnotationsView => entry(sessionId);

/** One more; `edit` puts the caret in its comment. False when the list is full. */
export function addAnnotation(sessionId: string, item: Annotation, edit = false): boolean {
  const { items } = entry(sessionId);
  if (items.some((a) => a.id === item.id)) return true;
  if (items.length >= ANNOTATIONS_MAX) return false;
  set(sessionId, { items: [...items, item], ...(edit ? { picked: item.id, editing: item.id } : {}) });
  return true;
}

const change = (sessionId: string, id: string, to: (a: Annotation) => Annotation) => {
  const { items } = entry(sessionId);
  if (items.some((a) => a.id === id)) set(sessionId, { items: items.map((a) => (a.id === id ? to(a) : a)) });
};

/** It was moved. Its close-up shows the old place, so that goes until there is a new one. */
export const moveAnnotation = (sessionId: string, drawn: AnnotationDrawn): void =>
  change(sessionId, drawn.id, ({ picture: _old, ...a }) => ({ ...a, ...drawn }));

export const commentAnnotation = (sessionId: string, id: string, comment: string): void =>
  change(sessionId, id, (a) => ({ ...a, comment: comment.slice(0, ANNOTATION_COMMENT_MAX) }));

export const pictureAnnotation = (sessionId: string, id: string, picture: string): void => {
  if (isInlinePicture(picture)) change(sessionId, id, (a) => ({ ...a, picture }));
};

export function removeAnnotation(sessionId: string, id: string): void {
  const { items, gone } = entry(sessionId);
  const at = items.findIndex((a) => a.id === id);
  if (at < 0) return;
  set(sessionId, { items: items.filter((a) => a.id !== id), gone: [...gone, { item: items[at], at }], picked: null, editing: null, hot: null });
}

/** Bring the last one removed back, where it was and with its comment. */
export function undoAnnotation(sessionId: string): void {
  const { items, gone } = entry(sessionId);
  const last = gone.at(-1);
  if (!last) return;
  set(sessionId, { items: [...items.slice(0, last.at), last.item, ...items.slice(last.at)], gone: gone.slice(0, -1), picked: last.item.id });
}

export function pickAnnotation(sessionId: string, id: string | null): void {
  const { picked, editing } = entry(sessionId);
  if (picked !== id || editing) set(sessionId, { picked: id, editing: null });
}

/** Write its comment, or be done with it: then it is let go of too. */
export function editAnnotation(sessionId: string, id: string | null): void {
  const { picked, editing } = entry(sessionId);
  if (picked !== id || editing !== id) set(sessionId, { picked: id, editing: id });
}

export function heatAnnotation(sessionId: string, id: string | null): void {
  if (entry(sessionId).hot !== id) set(sessionId, { hot: id });
}

/** Show a sent message's on the canvas while they are pointed at; null shows the waiting ones again. */
export function peekAnnotations(sessionId: string, peek: AnnotationsView['peek']): void {
  if (entry(sessionId).peek !== peek) set(sessionId, { peek });
}

/** The session's list, emptied: what a send takes. */
export function takeAnnotations(sessionId: string): Annotation[] {
  const { items } = entry(sessionId);
  const { gone, drawing } = entry(sessionId);
  if (items.length || gone.length) set(sessionId, { ...EMPTY, drawing, gone: [] });
  return items;
}

export function setDrawing(sessionId: string, drawing: boolean): void {
  if (entry(sessionId).drawing !== drawing) set(sessionId, { drawing });
}

export function setLostAnnotations(sessionId: string, lost: readonly string[]): void {
  const had = entry(sessionId).lost;
  if (had.length !== lost.length || lost.some((id) => !had.includes(id))) set(sessionId, { lost });
}

/** What the open canvas can be asked, set by the pane while it is up. */
export interface AnnotatedCanvas {
  /** Give it the keyboard back. */
  focus(): void;
  /** Leave the drawing mode: what was drawn is on its way. */
  stop(): void;
}
const canvases = new Map<string, AnnotatedCanvas>();
export function setAnnotatedCanvas(sessionId: string, canvas: AnnotatedCanvas | null): void {
  if (canvas) canvases.set(sessionId, canvas);
  else canvases.delete(sessionId);
}
export const annotatedCanvas = (sessionId: string): AnnotatedCanvas | undefined => canvases.get(sessionId);

/** What came back unsent, ahead of what was drawn meanwhile. */
export function restoreAnnotations(sessionId: string, back: readonly Annotation[] | undefined): void {
  if (!back?.length) return;
  const { items } = entry(sessionId);
  const own = new Set(back.map((a) => a.id));
  set(sessionId, { items: [...back, ...items.filter((a) => !own.has(a.id))].slice(0, ANNOTATIONS_MAX) });
}

// Another window changed the list: this one follows, keeping the close-ups it has.
const page = globalThis as { addEventListener?: (type: 'storage', listener: (e: { key: string | null }) => void) => void };
if (page.addEventListener) {
  page.addEventListener('storage', (e) => {
    if (!e.key?.startsWith(KEY)) return;
    const sessionId = e.key.slice(KEY.length);
    const now = bySession.get(sessionId);
    if (!now) return;
    const pictures = pictured(now.items);
    const items = readAnnotations(parsed(e.key)).map((a) => (pictures[a.id] ? { ...a, picture: pictures[a.id] } : a));
    const kept = (id: string | null) => (items.some((a) => a.id === id) ? id : null);
    bySession.set(sessionId, { ...now, items, picked: kept(now.picked), editing: kept(now.editing), hot: null });
    tell();
  });
}

/** The sessions with a stored list, so that the caller can decide which may go. */
export function annotatedSessionIds(): string[] {
  const all = storage();
  if (!all) return [];
  return Array.from({ length: all.length }, (_, i) => all.key(i) ?? '').flatMap((k) =>
    k.startsWith(KEY) ? [k.slice(KEY.length)] : k.startsWith(NOTES_KEY) ? [k.slice(NOTES_KEY.length)] : [],
  );
}

export function pruneAnnotations(doomed: Set<string>): void {
  for (const id of doomed) {
    bySession.delete(id);
    try {
      storage()?.removeItem(KEY + id);
      storage()?.removeItem(NOTES_KEY + id);
    } catch {
      // Nothing to remove where nothing can be stored.
    }
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useAnnotations(sessionId: string): AnnotationsView {
  const view = () => entry(sessionId);
  return useSyncExternalStore(subscribe, view, view);
}

/** Tests only: forget what is in memory, so the next read comes from storage. */
export function resetAnnotationsForTests(): void {
  bySession.clear();
}
