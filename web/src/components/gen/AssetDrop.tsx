import { useState, type DragEvent } from 'react';
import { refKind, type AssetInfo, type GenKind } from '@lines/shared';
import { assetRatio, fileAsAsset, moves, type Place } from '../../lib/assets';
import { useIsGuestOnSession } from '../../lib/can';
import type { FilePreview } from '../../lib/filePreview';
import { ASSET_DRAG_TYPE, assetOf, FILE_DRAG_TYPE, library, useAssetsEnabled, useGenStore } from '../../lib/gen';
import { useIsPhone } from '../../lib/layout';
import { useStore } from '../../store';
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

/** As wide, and as tall, as one alone is under the pointer. */
const PRINT = { width: 112, height: 84 };
/** One alone, small and beside the pointer: what it is over can be read. A sound is its shape, and what has no picture its name. */
function printOf(a: AssetInfo): HTMLElement {
  const src = a.thumb ?? (a.kind === 'image' ? a.url : undefined);
  const print = src ? Object.assign(new Image(), { src, decoding: 'sync' }) : document.createElement('div');
  print.className = 'lines-gen-print';
  if (src) {
    const ratio = assetRatio(a);
    const width = Math.round(Math.min(PRINT.width, PRINT.height * ratio));
    Object.assign(print.style, { width: `${width}px`, height: `${Math.max(24, Math.round(width / ratio))}px` });
  } else if (a.kind === 'audio' && a.peaks?.length) {
    const step = a.peaks.length / 18;
    for (let i = 0; i < 18; i += 1) print.appendChild(document.createElement('i')).style.height = `${Math.max(8, a.peaks[Math.floor(i * step)])}%`;
  } else print.appendChild(document.createElement('span')).textContent = a.name;
  return document.body.appendChild(print);
}

/** Runs `then` once, when what was dragged off `el` has been let go. */
function onceLetGo(el: Element, then: () => void): void {
  // On the window: the row or card it came from may be gone by then. And on itself: one that
  // is no longer in the page is the only one to hear of it.
  const over = () => {
    for (const type of ['dragend', 'drop'] as const) window.removeEventListener(type, over, true);
    el.removeEventListener('dragend', over);
    setTimeout(then);
  };
  for (const type of ['dragend', 'drop'] as const) window.addEventListener(type, over, true);
  el.addEventListener('dragend', over);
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
    const several = all.length > 1;
    const shown = several ? pileOf([asset, ...all.filter((a) => a !== asset)]) : printOf(asset);
    if (several) e.dataTransfer.setDragImage(shown, 24, 20);
    else e.dataTransfer.setDragImage(shown, -8, -10);
    // After the browser has taken its picture of what is dragged.
    setTimeout(() => {
      shown.remove();
      useGenStore.setState({ dragging: all, ...(along ? {} : { picked: null }) });
    });
    onceLetGo(e.currentTarget, () => useGenStore.setState({ dragging: null }));
  },
});

/**
 * Makes a file named in a reply something to drag to the library (RailAssets), which takes it
 * in first. Of a type of its own: a message and a folder have no use for it. Nothing where the
 * library would not take it. `preview`: what is known of it already. `onStart`: it is on its way.
 */
export function useFileDrag(path: string | undefined, preview?: FilePreview, onStart?: () => void) {
  const enabled = useAssetsEnabled();
  const guest = useIsGuestOnSession(useStore((s) => s.selectedSessionId) ?? '');
  const phone = useIsPhone();
  if (!path || !enabled || guest || phone || !fileAsAsset(path)) return {};
  return {
    draggable: true,
    onDragStart: (e: DragEvent<HTMLElement>) => {
      // From a card over it, which is inside it only for React.
      if (!e.currentTarget.contains(e.target as Node)) return;
      e.stopPropagation();
      const file = fileAsAsset(path, preview && { url: preview.url, width: preview.width, height: preview.height, seconds: preview.seconds, peaks: preview.peaks })!;
      // A link brings its address along, and a message would take that as text.
      e.dataTransfer.clearData();
      e.dataTransfer.setData(FILE_DRAG_TYPE, path);
      e.dataTransfer.effectAllowed = 'copy';
      const shown = printOf(file);
      e.dataTransfer.setDragImage(shown, -8, -10);
      setTimeout(() => {
        shown.remove();
        useGenStore.setState({ draggingFile: file });
      });
      onceLetGo(e.currentTarget, () => useGenStore.setState({ draggingFile: null }));
      onStart?.();
    },
  };
}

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
    return {
      'data-over': over === place || undefined,
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(ASSET_DRAG_TYPE) || !dragging?.some((a) => moves(a, folder))) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (over !== place) setOver(place);
      },
      onDragLeave: () => setOver((o) => (o === place ? null : o)),
      onDrop: (e: DragEvent) => {
        const ids = dropped(e).flatMap((a) => (moves(a, folder) ? [a.id] : []));
        setOver(null);
        if (!ids.length) return;
        e.preventDefault();
        void library.move(ids, folder);
        if (folder) onMoved?.(folder);
      },
    };
  };
}
