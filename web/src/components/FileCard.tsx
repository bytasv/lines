import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconFile, IconFolder, IconMovie, IconMusic, IconPhoto, IconPlayerPauseFilled, IconPlayerPlayFilled } from '@tabler/icons-react';
import { formatSeconds, type TreeEntry } from '@lines/shared';
import { soundShape, useFilePreview, useScrubStills, type FilePreview } from '../lib/filePreview';
import { useFileContent, useMediaUrl } from '../lib/files';
import { mediaKindFor } from '../lib/language';
import { useStore } from '../store';
import type { FileKind } from './FileChip';
import { usePlayer, Waveform } from './gen/media';
import classes from './FilePreviews.module.css';

/** Of a text file, around the line its link names. */
const LINES = 8;
/** Of a folder. */
const ENTRIES = 8;

export const baseName = (path: string) => path.replace(/\/+$/, '').split('/').pop() || path;

const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

/**
 * A picture, or a clip that follows the pointer: its left edge is the start, its right edge
 * the end. The stills for that are read once the pointer is on it.
 */
export function FileFace({ path, preview }: { path: string; preview?: FilePreview }) {
  const [at, setAt] = useState<number | null>(null);
  const clip = preview?.kind === 'video';
  const over = clip && at !== null;
  const read = useScrubStills(over && preview.index ? path : undefined);
  const stills = preview?.stills ?? (read?.state === 'ready' ? read.value : undefined);
  const seconds = preview?.seconds;
  const moment = over && stills?.length && seconds ? at * seconds : null;
  const still = moment !== null ? stills!.reduce((a, b) => (Math.abs(b.seconds - moment) < Math.abs(a.seconds - moment) ? b : a)) : undefined;
  const url = still?.url ?? preview?.url;
  const move = (e: PointerEvent<HTMLElement>) => {
    // A finger does not hover.
    if (e.pointerType === 'touch') return;
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)));
  };
  return (
    <span className={classes.face} data-kind={preview?.kind} onPointerMove={move} onPointerLeave={() => setAt(null)}>
      {url && <img src={url} alt="" draggable={false} />}
      {clip && moment === null && (
        <span className={classes.play}>
          <IconPlayerPlayFilled size={16} />
        </span>
      )}
      {moment !== null && <span className={classes.at} style={{ left: `${at! * 100}%` }} />}
      {clip && !!seconds && (
        <span className={classes.time}>
          {moment !== null && `${formatSeconds(Math.floor(moment))} / `}
          {formatSeconds(seconds)}
        </span>
      )}
    </span>
  );
}

const Foot = ({ path, meta }: { path: string; meta?: string }) => (
  <div className={classes.foot} title={path}>
    <span className={classes.footName}>{baseName(path)}</span>
    {meta && <span className={classes.meta}>{meta}</span>}
  </div>
);

/** Plays from the card. The file is loaded when it is first played, and its shape is known by then. */
function SoundCard({ path, preview }: { path: string; preview?: FilePreview }) {
  const [wanted, setWanted] = useState(false);
  const { url, blob, error, progress } = useMediaUrl(wanted ? path : undefined);
  const [shape, setShape] = useState<Pick<FilePreview, 'seconds' | 'peaks'>>();
  const audio = useRef<HTMLAudioElement>(null);
  const player = usePlayer(audio, preview?.seconds);
  const peaks = preview?.peaks ?? shape?.peaks;
  useEffect(() => {
    // Refused where the press is too long ago by now: the next one plays it at once.
    if (url) void audio.current?.play().catch(() => {});
  }, [url]);
  useEffect(() => {
    if (!blob || preview?.peaks) return;
    let gone = false;
    void soundShape(blob, baseName(path)).then((s) => !gone && setShape(s));
    return () => {
      gone = true;
    };
  }, [blob, path, preview?.peaks]);
  const loading = wanted && !url && !error;
  const seconds = player.seconds || preview?.seconds;
  return (
    <>
      <div className={classes.sound}>
        <audio ref={audio} src={url ?? undefined} />
        <UnstyledButton
          className={classes.round}
          aria-label={player.playing ? 'Pause' : 'Play'}
          disabled={loading || !!error}
          onClick={() => (url ? player.toggle() : setWanted(true))}
        >
          {player.playing ? <IconPlayerPauseFilled size={12} /> : <IconPlayerPlayFilled size={12} />}
        </UnstyledButton>
        {error ? (
          <span className={classes.meta}>{error}</span>
        ) : (
          <Waveform peaks={peaks} played={loading ? progress : player.seconds ? player.at / player.seconds : 0} bars={44} height={34} onSeek={url ? player.seek : undefined} />
        )}
      </div>
      <Foot path={path} meta={seconds ? formatSeconds(seconds) : preview && fileSize(preview.bytes)} />
    </>
  );
}

const ENTRY_ICONS = { video: IconMovie, image: IconPhoto, audio: IconMusic, pdf: IconFile };

function Entries({ path, entries }: { path: string; entries: TreeEntry[] }) {
  return (
    <>
      <div className={classes.entries}>
        {entries.slice(0, ENTRIES).map((e) => {
          const kind = mediaKindFor(e.name);
          const Icon = e.type === 'dir' ? IconFolder : kind ? ENTRY_ICONS[kind] : IconFile;
          return (
            <div key={e.name}>
              <Icon size={14} aria-hidden />
              <span className={classes.name}>{e.name}</span>
            </div>
          );
        })}
        {entries.length > ENTRIES && <span className={classes.meta}>and {entries.length - ENTRIES} more</span>}
        {!entries.length && <span className={classes.meta}>Empty</span>}
      </div>
      <Foot path={path} meta={`${entries.length} ${entries.length === 1 ? 'item' : 'items'}`} />
    </>
  );
}

/** The first lines of a text file, or those around `line`; of a folder, what is in it. */
function TextCard({ path, line, onNothing }: { path: string; line?: number; onNothing: () => void }) {
  const { content, entries, error } = useFileContent(path);
  useEffect(() => {
    if (error) onNothing();
  }, [error]);
  if (entries) return <Entries path={path} entries={entries} />;
  const all = content?.replace(/\n$/, '').split('\n') ?? [];
  const from = line ? Math.max(0, Math.min(line - 1 - LINES / 2, all.length - LINES)) : 0;
  return (
    <>
      <pre className={classes.code}>
        {all.slice(from, from + LINES).map((text, i) => (
          <span key={i} data-named={from + i + 1 === line || undefined}>
            {text.slice(0, 200) || ' '}
          </span>
        ))}
      </pre>
      <Foot path={path} meta={content === null ? undefined : `${all.length} ${all.length === 1 ? 'line' : 'lines'}`} />
    </>
  );
}

function MediaCard({ path, reply, onNothing }: { path: string; reply: string; onNothing: () => void }) {
  const found = useFilePreview(path, reply, true);
  const failed = found?.state === 'failed';
  useEffect(() => {
    if (failed) onNothing();
  }, [failed]);
  const preview = found?.state === 'ready' ? found.value : undefined;
  if (mediaKindFor(path) === 'audio') return <SoundCard path={path} preview={preview} />;
  const { width, height } = preview ?? {};
  return (
    <>
      <div className={classes.whole} style={preview?.kind === 'image' && width && height ? { aspectRatio: Math.max(1, width / height) } : undefined}>
        <FileFace path={path} preview={preview} />
      </div>
      <Foot path={path} meta={preview && (preview.kind === 'image' && width && height ? `${width} × ${height}` : fileSize(preview.bytes))} />
    </>
  );
}

/**
 * What a file named in a reply holds, beside its chip. A click on a picture or a clip opens
 * it, as one on the chip does. `onNothing`: there is nothing to show, so no card either.
 */
export function FileCard({ file, path, line, kind, reply, onNothing }: { file: string; path: string; line?: number; kind: FileKind; reply: string; onNothing: () => void }): ReactNode {
  if (kind !== 'video' && kind !== 'image' && kind !== 'audio') return <TextCard path={path} line={line} onNothing={onNothing} />;
  const card = <MediaCard path={path} reply={reply} onNothing={onNothing} />;
  if (kind === 'audio') return card;
  return (
    <div className={classes.opens} onClick={() => useStore.getState().openFileLink(file)}>
      {card}
    </div>
  );
}
