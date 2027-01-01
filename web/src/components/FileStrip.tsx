import { useContext, useMemo, useRef, useState, type RefObject } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { loadedPreview, useFailedPreviews, useFilePreview } from '../lib/filePreview';
import { useNear } from '../lib/useNear';
import { resolveFileLink, useStore } from '../store';
import { baseName, FileFace } from './FileCard';
import { fileKind, FileMark, SettledReply } from './FileChip';
import { useFileDrag } from './gen/AssetDrop';
import { GenDots } from './gen/GenDots';
import { Waveform } from './gen/media';
import classes from './FilePreviews.module.css';

const FOLDED_KEY = 'lines.foldedFileStrips';
/** Strips remembered as folded: they start open. */
const FOLDED_MAX = 200;
/** Small pictures beside a folded strip's count. */
const MINIS = 8;

function foldedStrips(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter((k) => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function keepFolded(strip: string, folded: boolean) {
  const others = foldedStrips().filter((k) => k !== strip);
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify(folded ? [...others, strip].slice(-FOLDED_MAX) : others));
  } catch {
    // Storage is full or turned off: it is folded until the page is loaded again.
  }
}

interface StripFile {
  /** As the reply writes it. */
  file: string;
  path: string;
}

function useStripPreview(path: string, near: boolean) {
  const found = useFilePreview(near ? path : undefined, useContext(SettledReply) ?? '');
  return found?.state === 'ready' ? found.value : undefined;
}

function Tile({ item, near, strip }: { item: StripFile; near: boolean; strip: RefObject<HTMLElement | null> }) {
  const tile = useRef<HTMLButtonElement>(null);
  const beside = useNear(tile, { within: strip });
  const preview = useStripPreview(item.path, near && beside);
  const drag = useFileDrag(item.path, preview);
  return (
    <UnstyledButton ref={tile} className={classes.tile} title={item.path} onClick={() => useStore.getState().openFileLink(item.file)} {...drag}>
      {fileKind(item.path) === 'audio' ? (
        <span className={classes.wave}>
          <Waveform peaks={preview?.peaks} bars={34} height={40} />
        </span>
      ) : (
        <FileFace path={item.path} preview={preview} />
      )}
      <span className={classes.label}>{baseName(item.path)}</span>
    </UnstyledButton>
  );
}

function Mini({ item, near }: { item: StripFile; near: boolean }) {
  const preview = useStripPreview(item.path, near);
  const kind = fileKind(item.path);
  return <FileMark kind={kind} preview={preview} loading={!preview && kind !== 'audio'} />;
}

/**
 * The pictures, clips and sounds of a reply, at its end: one low row that scrolls sideways,
 * under a line that folds it. A tile opens its file as the chip in the text does. Its height
 * is there from the start, and stays when a file turns out to be missing.
 */
export function FileStrip({ files }: { files: string[] }) {
  const reply = useContext(SettledReply) ?? '';
  const session = useStore((s) => s.selectedSessionId);
  // `files` is a new list after every parse of the reply, with the same in it.
  const named = files.join('\n');
  const items = useMemo(
    () =>
      named.split('\n').flatMap((file): StripFile[] => {
        const path = resolveFileLink(useStore.getState(), file)?.resolved;
        return path ? [{ file, path }] : [];
      }),
    [named],
  );
  // One that cannot be shown leaves the strip.
  const failed = useFailedPreviews(
    items.map((i) => i.path),
    reply,
  );
  const strip = `${session}\n${named}`;
  const [folded, setFolded] = useState(() => foldedStrips().includes(strip));

  const shelf = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const near = useNear(shelf, { known: items.some((i) => loadedPreview(i.path, reply)) });
  const shown = items.filter((i) => !failed.has(i.path));
  if (!shown.length) return null;
  return (
    <div ref={shelf} className={classes.shelf} data-testid="file-strip">
      <UnstyledButton
        className={classes.fold}
        aria-expanded={!folded}
        onClick={() => {
          keepFolded(strip, !folded);
          setFolded(!folded);
        }}
      >
        <IconChevronRight size={12} className={classes.chevron} aria-hidden />
        {shown.length} {shown.length === 1 ? 'file' : 'files'}
        {folded && (
          <span className={classes.minis}>
            {shown.slice(0, MINIS).map((i) => (
              <Mini key={i.file} item={i} near={near} />
            ))}
          </span>
        )}
      </UnstyledButton>
      {!folded && (
        <div ref={row} className={classes.strip}>
          {shown.map((i) => (
            <Tile key={i.file} item={i} near={near} strip={row} />
          ))}
        </div>
      )}
    </div>
  );
}

// Keep pending calls visible even when their tool group or turn is folded.
export function PendingPicture({ source }: { source?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const near = useNear(ref);
  const path = source && fileKind(source) === 'image' ? resolveFileLink(useStore.getState(), source)?.resolved : undefined;
  const preview = useFilePreview(near ? path : undefined, useContext(SettledReply) ?? '');
  const url = preview?.state === 'ready' ? preview.value.url : undefined;
  return (
    <div ref={ref} className={classes.tile} role="status" aria-label={source ? 'Editing image' : 'Generating image'}>
      <div className={classes.face}>
        {url && <div className="lines-gen-under-dots"><img alt="" src={url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></div>}
        <GenDots overPicture={!!url} />
      </div>
    </div>
  );
}
