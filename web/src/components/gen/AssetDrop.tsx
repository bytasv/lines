import { useState, type DragEvent } from 'react';
import { refKind, type AssetInfo, type GenKind } from '@lines/shared';
import type { Place } from '../../lib/assets';
import { ASSET_DRAG_TYPE, assetOf, library, useGenStore } from '../../lib/gen';
import './gen.css';

const LEAN = ['', 'translate(3px, 1px) rotate(8deg)', 'translate(-3px, 1px) rotate(-8deg)'];
/** What several look like under the pointer: the first few on top of each other, and how many. */
function pileOf(assets: AssetInfo[]): HTMLElement {
  const pile = document.createElement('div');
  pile.className = 'lines-gen-pile';
  for (const [i, a] of assets.slice(0, LEAN.length).entries()) {
    const src = a.thumb ?? (a.kind === 'image' ? a.url : undefined);
    // As the page has it already, so that it is there when the browser looks.
    const face = src ? Object.assign(new Image(), { src, decoding: 'sync' }) : document.createElement('span');
    face.style.transform = LEAN[i];
    pile.prepend(face);
  }
  pile.appendChild(document.createElement('b')).textContent = String(assets.length);
  return document.body.appendChild(pile);
}

/**
 * Makes an asset something to drag: onto a composer, the agent's card, or a folder.
 * `picked`: the ones it was picked with, which come along.
 */
export const assetDrag = (asset: AssetInfo, picked: AssetInfo[] = []) => ({
  draggable: true,
  onDragStart: (e: DragEvent) => {
    e.stopPropagation();
    const along = picked.includes(asset);
    const all = along ? picked : [asset];
    e.dataTransfer.setData(ASSET_DRAG_TYPE, all.map((a) => a.id).join(' '));
    e.dataTransfer.effectAllowed = 'copyMove';
    const pile = all.length > 1 ? pileOf([asset, ...all.filter((a) => a !== asset)]) : null;
    if (pile) e.dataTransfer.setDragImage(pile, 24, 20);
    // After the browser has taken its picture of what is dragged.
    setTimeout(() => {
      pile?.remove();
      useGenStore.setState({ dragging: all, ...(along ? {} : { picked: null }) });
    });
    // On the window: the row or card it came from may be gone by the time it is let go.
    const over = () => {
      for (const type of ['dragend', 'drop'] as const) window.removeEventListener(type, over, true);
      setTimeout(() => useGenStore.setState({ dragging: null }));
    };
    for (const type of ['dragend', 'drop'] as const) window.addEventListener(type, over, true);
  },
});

const dropped = (e: DragEvent): AssetInfo[] => e.dataTransfer.getData(ASSET_DRAG_TYPE).split(' ').flatMap((id) => assetOf(id) ?? []);

/**
 * Takes assets dragged from the transcript or the library: handlers for the element that
 * takes them, and a cover for it to hold while they are on their way. The element has to be
 * positioned. `onAssets` null: it takes none. `takes`: only these types light it up.
 */
export function useAssetDrop(onAssets: ((assets: AssetInfo[]) => void) | null, label = (what: string) => `Drop to work from ${what}`, takes: (kind: GenKind) => boolean = () => true) {
  const many = useGenStore((s) => (onAssets && s.dragging ? s.dragging.filter((a) => takes(refKind(a.kind))).length : 0));
  const [over, setOver] = useState(false);
  const handlers = {
    onDragOver: (e: DragEvent) => {
      if (!many || !e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      setOver(false);
      const assets = dropped(e).filter((a) => takes(refKind(a.kind)));
      if (!assets.length || !onAssets) return;
      e.preventDefault();
      onAssets(assets);
    },
  };
  const cover = many > 0 && (
    <div className="lines-gen-drop-here" data-over={over || undefined}>
      {label(many > 1 ? 'them' : 'it')}
    </div>
  );
  return { handlers, cover };
}

/** Puts a tag on what is dropped on it: what the element of each needs, by its name. */
export function useTagDrop() {
  const dragging = useGenStore((s) => s.dragging);
  const [over, setOver] = useState<string | null>(null);
  return (tag: string) => ({
    'data-over': over === tag || undefined,
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(ASSET_DRAG_TYPE) || dragging?.every((a) => a.tags?.includes(tag))) return;
      e.preventDefault();
      // Not a move: it stays where it is.
      e.dataTransfer.dropEffect = 'copy';
      if (over !== tag) setOver(tag);
    },
    onDragLeave: () => setOver((o) => (o === tag ? null : o)),
    onDrop: (e: DragEvent) => {
      const ids = dropped(e).map((a) => a.id);
      setOver(null);
      if (!ids.length) return;
      e.preventDefault();
      void library.tagAll(ids, tag, true);
    },
  });
}

/** Takes assets into folders: what the element of each needs, by its id. `uploads` takes an upload out of the one it is in. */
export function useFolderDrop(onMoved?: (folder: string) => void) {
  const dragging = useGenStore((s) => s.dragging);
  const [over, setOver] = useState<Place | null>(null);
  return (place: Place) => {
    const folder = place === 'uploads' ? null : place;
    const moves = (a: AssetInfo) => a.folder !== folder && (folder !== null || !a.made);
    return {
      'data-over': over === place || undefined,
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(ASSET_DRAG_TYPE) || !dragging?.some(moves)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (over !== place) setOver(place);
      },
      onDragLeave: () => setOver((o) => (o === place ? null : o)),
      onDrop: (e: DragEvent) => {
        const ids = dropped(e).flatMap((a) => (moves(a) ? [a.id] : []));
        setOver(null);
        if (!ids.length) return;
        e.preventDefault();
        void library.move(ids, folder);
        if (folder) onMoved?.(folder);
      },
    };
  };
}
