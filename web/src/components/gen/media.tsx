import { useEffect, useReducer, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconCube, IconPlayerPauseFilled, IconPlayerPlayFilled, IconVolume } from '@tabler/icons-react';
import { formatSeconds, type AssetInfo, type GenKind } from '@lines/shared';
import { loadGenLibrary } from '../../lib/gen';
import { drawSoon } from '../../lib/pictures3d';
import { useStore } from '../../store';
import { GenDots } from './GenDots';
import './gen.css';

/** Re-renders while something runs, so its clock and progress move. */
export function useTicking(on: boolean, ms = 250): void {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(tick, ms);
    return () => clearInterval(t);
  }, [on, ms]);
}

/**
 * How far a run is, 0 to 1. Nothing says: it follows the model's typical time, slowing
 * as it nears the end, so it is never done before it is.
 */
export const genProgress = (startedAt: number, seconds: number, now = Date.now()): number =>
  Math.min(0.97, 1 - Math.exp((-1.7 * Math.max(0, now - startedAt)) / 1000 / Math.max(1, seconds)));

let reread = 0;
/** An address ran out: read the library again for new ones, once in a while at most. A file's own does not. */
export const onExpired = (src: string) => {
  if (src.startsWith('blob:') || Date.now() - reread < 60_000) return;
  reread = Date.now();
  void loadGenLibrary().catch(() => {});
};

/** A picture, a clip's first frame or 3D as it stands, filling its box. A sound has its icon. */
export function AssetFace({ asset, full, style }: { asset: AssetInfo; full?: boolean; style?: CSSProperties }) {
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (asset.kind === '3d') drawSoon(asset);
  }, [asset]);
  const src = asset.kind === 'image' ? (full ? asset.url : (asset.thumb ?? asset.url)) : asset.thumb;
  if (asset.kind === 'audio' || !src || failed === src)
    return (
      <span className="lines-gen-gone" style={style}>
        {asset.kind === 'audio' ? <IconVolume size={18} /> : asset.kind === 'video' ? <IconPlayerPlayFilled size={14} /> : asset.kind === '3d' ? <IconCube size={16} /> : null}
      </span>
    );
  return (
    <img
      className="lines-gen-face"
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      style={style}
      onError={() => {
        setFailed(src);
        onExpired(src);
      }}
    />
  );
}

/** In a tile's corner, where it would pass for a picture: how long it plays, or that it is 3D. */
export function KindBadge({ asset }: { asset: AssetInfo }) {
  if (asset.kind !== '3d' && asset.seconds === undefined) return null;
  return (
    <span className="lines-gen-tile-badge">
      {asset.kind === 'video' && <IconPlayerPlayFilled size={8} />}
      {asset.kind === '3d' && <IconCube size={11} />}
      {asset.kind === '3d' ? '3D' : formatSeconds(asset.seconds!)}
    </span>
  );
}

/** On a clip's tile, which would pass for a picture: that it plays, and for how long. */
export function ClipTime({ seconds }: { seconds?: number }) {
  return (
    <span className="lines-gen-ref-time">
      <IconPlayerPlayFilled size={7} />
      {seconds ? formatSeconds(seconds) : null}
    </span>
  );
}

/**
 * A clip's or a sound's own clock, from the element that plays it. A clip plays as loud as
 * the user last left one. `smooth`: its time runs with the screen rather than in steps.
 */
export function usePlayer(ref: RefObject<HTMLMediaElement | null>, seconds = 0, smooth = false) {
  const sound = useStore((s) => s.clipSound);
  useEffect(() => {
    const el = ref.current;
    if (el instanceof HTMLVideoElement) Object.assign(el, { volume: sound.volume, muted: sound.muted });
  }, [ref, sound]);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(seconds);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      setPlaying(!el.paused && !el.ended);
      setAt(el.ended ? 0 : el.currentTime);
      if (Number.isFinite(el.duration) && el.duration > 0) setLength(el.duration);
    };
    const events = ['play', 'pause', 'ended', 'timeupdate', 'loadedmetadata'] as const;
    for (const e of events) el.addEventListener(e, read);
    const failed = () => onExpired(el.src);
    el.addEventListener('error', failed);
    return () => {
      for (const e of events) el.removeEventListener(e, read);
      el.removeEventListener('error', failed);
    };
  }, [ref]);
  useEffect(() => {
    if (!smooth || !playing) return;
    let frame = requestAnimationFrame(function step() {
      if (ref.current) setAt(ref.current.currentTime);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [ref, smooth, playing]);
  return {
    playing,
    at,
    seconds: length,
    toggle: () => {
      const el = ref.current;
      if (!el) return;
      if (el.paused || el.ended) void el.play().catch(() => {});
      else el.pause();
    },
    stop: () => ref.current?.pause(),
    seek: (part: number) => {
      if (!ref.current || !length) return;
      const to = Math.min(1, Math.max(0, part)) * length;
      ref.current.currentTime = to;
      // Shown at once: the element says so only when it has read that far.
      setAt(to);
    },
  };
}

/** A sound's shape; `played` (0 to 1) is the part already heard. Flat where it is not known. */
export function Waveform({ peaks, played = 0, bars = 88, height = 36, onSeek }: { peaks?: number[]; played?: number; bars?: number; height?: number; onSeek?: (part: number) => void }) {
  const levels = Array.from({ length: bars }, (_, i) => {
    if (!peaks?.length) return 18;
    const from = Math.floor((i * peaks.length) / bars);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / bars));
    return Math.max(8, Math.max(...peaks.slice(from, to)));
  });
  return (
    <div
      className="lines-gen-wave"
      style={{ height, cursor: onSeek ? 'pointer' : undefined }}
      aria-hidden
      onClick={(e) => {
        if (!onSeek) return;
        const box = e.currentTarget.getBoundingClientRect();
        onSeek((e.clientX - box.left) / box.width);
      }}
    >
      {levels.map((level, i) => (
        <span key={i} data-played={i / bars < played || undefined} style={{ height: `${level}%` }} />
      ))}
    </div>
  );
}

/** A sound: play, its shape, its length. */
export function AudioRow({ asset, compact }: { asset: AssetInfo; compact?: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const player = usePlayer(audio, asset.seconds);
  return (
    <div className="lines-gen-audio">
      <audio ref={audio} src={asset.url} preload="none" />
      <UnstyledButton className="lines-gen-audio-play" aria-label={`${player.playing ? 'Pause' : 'Play'} ${asset.name}`} onClick={player.toggle}>
        {player.playing ? <IconPlayerPauseFilled size={12} /> : <IconPlayerPlayFilled size={12} />}
      </UnstyledButton>
      <Waveform peaks={asset.peaks} played={player.seconds ? player.at / player.seconds : 0} bars={compact ? 44 : 170} height={26} onSeek={player.seek} />
      {player.seconds > 0 && (
        <span className="lines-gen-audio-time">
          {player.playing || player.at > 0 ? `${formatSeconds(Math.floor(player.at))} / ` : ''}
          {formatSeconds(player.seconds)}
        </span>
      )}
    </div>
  );
}

/** A sound still being made. */
export function MakingSound({ progress, compact }: { progress: number; compact?: boolean }) {
  return (
    <div className="lines-gen-audio">
      <UnstyledButton className="lines-gen-audio-play" disabled aria-label="Play">
        <IconPlayerPlayFilled size={12} />
      </UnstyledButton>
      <Waveform played={progress} bars={compact ? 44 : 170} height={26} />
    </div>
  );
}

/** Pictures use Kubi's working dots. Clips keep their gradual change of focus. */
export function MakingFace({ kind, progress, from }: { kind: GenKind; progress: number; from?: AssetInfo }) {
  const picture = kind === 'image';
  const source = from?.kind === 'audio' ? undefined : from;
  const clipStyle: CSSProperties | undefined = picture ? undefined : {
    position: 'absolute',
    inset: -30,
    filter: `blur(${(26 * (1 - progress) + 6).toFixed(1)}px) saturate(${(0.35 + progress * 0.6).toFixed(2)}) brightness(${(0.45 + progress * 0.35).toFixed(2)})`,
    transition: 'filter 300ms linear',
  };
  return (
    <>
      {source && (
        <div className={picture ? 'lines-gen-under-dots' : undefined} style={clipStyle}>
          <AssetFace asset={source} />
        </div>
      )}
      {picture ? <GenDots overPicture={!!source} /> : <div className="lines-gen-making" />}
      <span className="lines-gen-bar">
        <span style={{ width: `${progress * 100}%` }} />
      </span>
    </>
  );
}
