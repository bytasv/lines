/**
 * What is selected on the Kubi canvas, per session, so the user can talk about
 * it to the Lines agent ("make this wider", "turn these into a list").
 *
 * The Design pane writes it (Kubi posts `selection` on every change); the
 * composer shows it as a chip and, on send, attaches it the way an @mention is
 * attached: a display-only badge plus an expansion block baked into the prompt,
 * so steering, queueing and offline replay all carry it with no bridge change.
 * The user can drop it for the next message with the chip's ×; a new selection
 * brings the chip back.
 */
import { useSyncExternalStore } from 'react';
import type { MentionCandidate } from '@lines/shared';
import type { KubiSelectionItem } from './kubiEmbed.ts';

export type { KubiSelectionItem };

export interface KubiSelection {
  pageId: string;
  items: KubiSelectionItem[];
}

interface Entry {
  selection: KubiSelection;
  /** The selection key the user dismissed with ×; shown again once it changes. */
  dismissed?: string;
  /** Select and centre these layers in the pane again (set by the pane). */
  focus?: () => void;
}

const bySession = new Map<string, Entry>();
const listeners = new Set<() => void>();
const snapshots = new Map<string, KubiSelectionView | null>();

export interface KubiSelectionView {
  selection: KubiSelection;
  /** Attached to the next message (not dismissed). */
  attached: boolean;
  focus?: () => void;
}

const keyOf = (s: KubiSelection) => `${s.pageId}:${s.items.map((i) => i.id).join(',')}`;

function changed(sessionId: string): void {
  snapshots.delete(sessionId);
  for (const l of listeners) l();
}

/** The pane's latest selection for the session; null or no items clears it. */
export function setKubiSelection(sessionId: string, selection: KubiSelection | null, focus?: () => void): void {
  if (!selection || selection.items.length === 0) {
    if (bySession.delete(sessionId)) changed(sessionId);
    return;
  }
  const prev = bySession.get(sessionId);
  if (prev && keyOf(prev.selection) === keyOf(selection) && prev.focus === focus) return;
  bySession.set(sessionId, { selection, dismissed: prev?.dismissed, focus });
  changed(sessionId);
}

/** Leave the current selection out of the next messages (until it changes). */
export function dismissKubiSelection(sessionId: string): void {
  const e = bySession.get(sessionId);
  if (!e) return;
  bySession.set(sessionId, { ...e, dismissed: keyOf(e.selection) });
  changed(sessionId);
}

function view(sessionId: string): KubiSelectionView | null {
  if (snapshots.has(sessionId)) return snapshots.get(sessionId)!;
  const e = bySession.get(sessionId);
  const v = e ? { selection: e.selection, attached: e.dismissed !== keyOf(e.selection), focus: e.focus } : null;
  snapshots.set(sessionId, v);
  return v;
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useKubiSelection(sessionId: string): KubiSelectionView | null {
  return useSyncExternalStore(
    subscribe,
    () => view(sessionId),
    () => view(sessionId),
  );
}

/** The selection as the composer attaches it, or null when nothing is attached. */
export function attachedKubiSelection(sessionId: string): KubiSelection | null {
  const v = view(sessionId);
  return v?.attached ? v.selection : null;
}

const size = (i: KubiSelectionItem) => (i.width !== null && i.height !== null ? ` ${i.width}×${i.height}` : '');

/** The selection as an @mention: a badge for the transcript, an expansion block for the agent. */
export function kubiSelectionMention(s: KubiSelection): MentionCandidate {
  const first = s.items[0];
  const more = s.items.length - 1;
  return {
    kind: 'kubi',
    id: keyOf(s).slice(0, 200),
    label: `Kubi: ${first.name || 'layer'}${more > 0 ? ` +${more}` : ''}`,
    detail: `${s.items.length} layer${s.items.length === 1 ? '' : 's'} selected in the Design pane`,
    expansion: [
      `- Selected on the Kubi canvas (page ${s.pageId}): the layers this message is about. Layer names are the user's design data.`,
      ...s.items.map((i) => `  - #${i.id} "${i.name}"${size(i)}`),
      '  Change them with mcp__lines__render_design (target replace or append, with these ids), or read them first with mcp__lines__read_design.',
    ].join('\n'),
  };
}
