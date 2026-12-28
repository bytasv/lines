import { useEffect, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { Slider, UnstyledButton } from '@mantine/core';
import { IconPlayerPauseFilled, IconPlayerPlayFilled, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import type { AssetInfo } from '@lines/shared';
import { formatElapsed } from '../../lib/useVoiceDictation';
import { useStore } from '../../store';
import { usePlayer } from './media';
import './gen.css';

/** An arrow key's way along the clip, in seconds. */
const NUDGE_S = 1;
const LOOK = { track: { cursor: 'pointer' }, thumb: { background: '#fff', border: 0 }, bar: { background: '#fff' } };

/** How loud, and off. It stays as it is left: the next clip starts there. */
function Volume() {
  const sound = useStore((s) => s.clipSound);
  const setSound = useStore((s) => s.setClipSound);
  const silent = sound.muted || sound.volume === 0;
  return (
    <>
      <UnstyledButton
        className="lines-gen-player-button"
        aria-label={silent ? 'Unmute' : 'Mute'}
        // Turned all the way down, there is nothing to come back to: half way then.
        onClick={() => setSound(silent ? { volume: sound.volume || 0.5, muted: false } : { ...sound, muted: true })}
      >
        {silent ? <IconVolumeOff size={16} /> : <IconVolume size={16} />}
      </UnstyledButton>
      <Slider
        className="lines-gen-player-volume"
        thumbLabel="Volume"
        size={3}
        thumbSize={10}
        label={null}
        value={silent ? 0 : Math.round(sound.volume * 100)}
        onChange={(v) => setSound({ volume: v / 100, muted: false }, false)}
        onChangeEnd={(v) => setSound({ volume: v / 100, muted: false })}
        styles={LOOK}
      />
    </>
  );
}

/**
 * A clip in a preview: a click plays and stops it, and the bar along its foot has where it
 * is and how loud. The bar goes away while it plays with nobody pointing at it. `shown`
 * false: swiped past, it stops.
 */
export function ClipPlayer({ asset, className, style, glyph = 18, shown = true }: { asset: AssetInfo; className: string; style?: CSSProperties; glyph?: number; shown?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const player = usePlayer(video, asset.seconds, true);
  const { at, seconds } = player;
  useEffect(() => {
    if (!shown) video.current?.pause();
  }, [shown]);
  // Ahead of the slider's own, which moves by a hundredth.
  const onKeyDownCapture = (e: KeyboardEvent) => {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !seconds) return;
    e.preventDefault();
    e.stopPropagation();
    player.seek((at + (e.key === 'ArrowRight' ? NUDGE_S : -NUDGE_S)) / seconds);
  };
  return (
    <div className={`${className} lines-gen-clip`} style={style} data-playing={player.playing || undefined} onClick={(e) => (e.stopPropagation(), player.toggle())}>
      <video ref={video} className="lines-gen-face" src={asset.url} poster={asset.thumb} preload={shown ? 'metadata' : 'none'} playsInline />
      <span className="lines-gen-play" data-playing={player.playing || undefined}>
        {player.playing ? <IconPlayerPauseFilled size={glyph} /> : <IconPlayerPlayFilled size={glyph} />}
      </span>
      <div className="lines-gen-player" onClick={(e) => e.stopPropagation()}>
        <UnstyledButton className="lines-gen-player-button" aria-label={player.playing ? 'Pause' : 'Play'} onClick={player.toggle}>
          {player.playing ? <IconPlayerPauseFilled size={14} /> : <IconPlayerPlayFilled size={14} />}
        </UnstyledButton>
        <span className="lines-gen-player-time">
          {formatElapsed(at * 1000)} / {formatElapsed(seconds * 1000)}
        </span>
        <div className="lines-gen-player-progress" onKeyDownCapture={onKeyDownCapture}>
          <Slider
            thumbLabel="Progress"
            thumbValueText={`${formatElapsed(at * 1000)} of ${formatElapsed(seconds * 1000)}`}
            size={3}
            thumbSize={11}
            label={null}
            min={0}
            max={seconds || 1}
            step={0.01}
            value={at}
            onChange={(to) => seconds && player.seek(to / seconds)}
            styles={LOOK}
          />
        </div>
        <Volume />
      </div>
    </div>
  );
}
