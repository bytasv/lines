import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Text, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCamera, IconCheck, IconMinus, IconPlus, IconRefresh } from '@tabler/icons-react';
import type { AssetInfo } from '@lines/shared';
import { pictureOf, showing } from '../../lib/gen';
import { canUpload } from '../../lib/genApi';
import type { Stage3D } from '../../lib/model3d';
import { fileOf, modelBytes } from '../../lib/pictures3d';
import { fitSize, type Size } from '../../lib/pictureZoom';
import { AssetFace } from '../gen/media';
import { CLEAR } from './PictureStage';
import './assets.css';

/** The shape its pictures have, so that nothing moves as it comes to life. */
const SHAPE: Size = { width: 4, height: 3 };
const PICTURE_PX = 1600;
/** What − and + do. */
const STEP = 1.3;

/**
 * 3D as large as there is room for: a drag turns it, a wheel or a pinch zooms, a drag with
 * the right button moves it. Its picture stands there until the file is read. Keyed by its
 * file: a canvas that was let go of is not drawn on again.
 */
export function ModelStage({ asset }: { asset: AssetInfo }) {
  const room = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage3D | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const live = useRef(size);
  live.current = size;
  const [state, setState] = useState<'reading' | 'open' | { failed: string }>('reading');
  const [turned, setTurned] = useState(false);
  const [saved, setSaved] = useState(false);

  useLayoutEffect(() => {
    const el = room.current!;
    const measure = () => {
      if (!el.clientWidth) return;
      const { width, height } = fitSize(SHAPE, { width: el.clientWidth - 2 * CLEAR.x, height: el.clientHeight - 2 * CLEAR.y });
      setSize({ width: Math.round(width), height: Math.round(height) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const file = fileOf(asset);
  useEffect(() => {
    let over = false;
    let hide = () => {};
    void (async () => {
      const [{ openStage }, bytes] = await Promise.all([import('../../lib/model3d'), modelBytes(asset)]);
      if (over) return;
      const opened = await openStage(canvas.current!, bytes, setTurned);
      if (over) return opened.close();
      stage.current = opened;
      if (live.current) opened.resize(live.current.width, live.current.height);
      hide = showing({ id: asset.id, picture: () => opened.picture(PICTURE_PX) });
      setState('open');
    })().catch((err: unknown) => !over && setState({ failed: err instanceof Error ? err.message : String(err) }));
    return () => {
      over = true;
      hide();
      stage.current?.close();
      stage.current = null;
    };
    // The file is all there is to it: a new address or a star changes nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  useLayoutEffect(() => {
    if (size) stage.current?.resize(size.width, size.height);
  }, [size]);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 1600);
    return () => clearTimeout(t);
  }, [saved]);

  const failed = typeof state === 'object';
  // Not `disabled`: the button would lose the focus, and the lightbox its keys.
  const button = (label: string, icon: ReactNode, run: () => void, off?: boolean) => (
    <Tooltip label={label} openDelay={400}>
      <UnstyledButton aria-label={label} aria-disabled={off} onClick={run}>
        {icon}
      </UnstyledButton>
    </Tooltip>
  );
  return (
    <div ref={room} className="lines-gen-zoom" data-zoomed={turned || undefined}>
      <div className="lines-gen-model" style={{ ...size, visibility: size ? undefined : 'hidden' }} data-state={failed ? 'failed' : state} onClick={(e) => e.stopPropagation()}>
        <AssetFace asset={asset} />
        <canvas ref={canvas} role="img" aria-label={`${asset.name}, to turn`} data-testid="model-canvas" />
        {failed && (
          <Text className="lines-gen-model-failed" size="sm">
            {state.failed}
          </Text>
        )}
      </div>
      {state === 'open' && (
        <div className="lines-gen-zoom-bar" onClick={(e) => e.stopPropagation()}>
          {button('Zoom out', <IconMinus size={13} />, () => stage.current?.zoom(1 / STEP))}
          {button('Zoom in', <IconPlus size={13} />, () => stage.current?.zoom(STEP))}
          {button('Reset the view', <IconRefresh size={13} />, () => stage.current?.reset(), !turned)}
          {canUpload() &&
            button('Save this view as a picture', saved ? <IconCheck size={13} /> : <IconCamera size={14} />, () => void pictureOf(asset).then((made) => setSaved(!!made)))}
        </div>
      )}
    </div>
  );
}
