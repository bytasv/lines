/**
 * Canvas notes: comments on Kubi layers, collected one by one and sent as one
 * message. Select a layer, type, "Add note"; select another, type, add; Send
 * folds them all into a numbered list, each note carrying its layers the way
 * the selection chip does (lib/kubiSelection.ts) — as a `kubi` mention baked
 * into the prompt text, so no bridge or wire change.
 *
 * Per session, kept in localStorage like the composer draft, so a reload keeps
 * notes that were not sent yet.
 */
import { useSyncExternalStore } from 'react';
import type { MentionCandidate } from '@lines/shared';
import { kubiSelectionMention, type KubiSelection } from './kubiSelection.ts';

export interface KubiNote {
  selection: KubiSelection;
  note: string;
}

const MAX_NOTES = 50;
const MAX_NOTE_CHARS = 4000;
const EMPTY: KubiNote[] = [];

const bySession = new Map<string, KubiNote[]>();
const listeners = new Set<() => void>();

const storageKey = (sessionId: string) => `lines.kubiNotes.${sessionId}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function isNote(v: unknown): v is KubiNote {
  if (!v || typeof v !== 'object') return false;
  const n = v as Partial<KubiNote>;
  return (
    typeof n.note === 'string' &&
    !!n.selection &&
    typeof n.selection.pageId === 'string' &&
    Array.isArray(n.selection.items) &&
    n.selection.items.length > 0 &&
    n.selection.items.every((i) => i && typeof i.id === 'string' && typeof i.name === 'string')
  );
}

function load(sessionId: string): KubiNote[] {
  const cached = bySession.get(sessionId);
  if (cached) return cached;
  let notes: KubiNote[] = EMPTY;
  try {
    const raw = storage()?.getItem(storageKey(sessionId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) notes = parsed.filter(isNote).slice(0, MAX_NOTES);
  } catch {
    notes = EMPTY;
  }
  bySession.set(sessionId, notes);
  return notes;
}

function save(sessionId: string, notes: KubiNote[]): void {
  bySession.set(sessionId, notes.length ? notes : EMPTY);
  try {
    if (notes.length) storage()?.setItem(storageKey(sessionId), JSON.stringify(notes));
    else storage()?.removeItem(storageKey(sessionId));
  } catch {
    // Storage full or blocked: the notes still live for this page.
  }
  for (const l of listeners) l();
}

/** Pin a note on the selected layers. Empty text adds nothing. */
export function addKubiNote(sessionId: string, selection: KubiSelection, note: string): void {
  const text = note.trim().slice(0, MAX_NOTE_CHARS);
  if (!text || selection.items.length === 0) return;
  const notes = load(sessionId);
  if (notes.length >= MAX_NOTES) return;
  save(sessionId, [...notes, { selection, note: text }]);
}

export function removeKubiNote(sessionId: string, index: number): void {
  const notes = load(sessionId);
  if (index < 0 || index >= notes.length) return;
  save(sessionId, notes.filter((_, i) => i !== index));
}

/** The session's notes, cleared: what a Send takes. */
export function takeKubiNotes(sessionId: string): KubiNote[] {
  const notes = load(sessionId);
  if (notes.length) save(sessionId, []);
  return notes;
}

export function kubiNotes(sessionId: string): KubiNote[] {
  return load(sessionId);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useKubiNotes(sessionId: string): KubiNote[] {
  return useSyncExternalStore(
    subscribe,
    () => load(sessionId),
    () => load(sessionId),
  );
}

/** What a note's chip and its line in the message call its layers. */
export function kubiNoteLabel(selection: KubiSelection): string {
  const first = selection.items[0];
  const more = selection.items.length - 1;
  return `${first?.name || 'Layer'}${more > 0 ? ` +${more}` : ''}`;
}

/**
 * The message a Send makes from the notes: a numbered list ("1. Header: make it
 * wider"), then any free text, and one `kubi` mention per note. An attached
 * selection with typed text is the last note, so select-type-send reads the
 * same as before; an attached selection with no text is a note with none. The
 * "change them with render_design" line rides on the last mention only.
 *
 * Null when there are no notes: the caller sends as it always did.
 */
export function foldKubiNotes(
  notes: KubiNote[],
  text: string,
  attached: KubiSelection | null,
): { text: string; mentions: MentionCandidate[] } | null {
  if (notes.length === 0) return null;
  const typed = text.trim();
  const all = attached ? [...notes, { selection: attached, note: typed }] : notes;
  const free = attached ? '' : typed;
  const list = all
    .map((n, i) => `${i + 1}. ${kubiNoteLabel(n.selection)}${n.note ? `: ${n.note}` : ''}`)
    .join('\n');
  return {
    text: free ? `${list}\n\n${free}` : list,
    mentions: all.map((n, i) =>
      kubiSelectionMention(n.selection, { note: i + 1, ...(i === all.length - 1 ? { about: all.map((each) => each.selection) } : {}) }),
    ),
  };
}

/** Tests only: forget the in-memory cache, so the next read comes from storage. */
export function resetKubiNotesForTests(): void {
  bySession.clear();
}
