import { Box } from '@mantine/core';
import type { AssetInfo } from '@lines/shared';
import { assetRatio } from '../../lib/assets';
import { ClipPlayer } from '../gen/ClipPlayer';
import { AudioRow } from '../gen/media';
import { fileOf } from '../../lib/pictures3d';
import { ModelStage } from './ModelStage';
import { PictureStage } from './PictureStage';
import './assets.css';

/** A picture, a clip, a sound or 3D at the size there is room for. `natural`: a small picture is not made larger. */
export function Stage({ asset, natural }: { asset: AssetInfo; natural?: boolean }) {
  if (asset.kind === 'image') return <PictureStage asset={asset} natural={natural} />;
  if (asset.kind === '3d') return <ModelStage key={fileOf(asset)} asset={asset} />;
  if (asset.kind === 'audio')
    return (
      <Box w="calc(100% - 32px)" maw={680} p="26px 24px" style={{ borderRadius: 10, background: 'var(--lines-hover)' }} onClick={(e) => e.stopPropagation()}>
        <AudioRow asset={asset} />
      </Box>
    );
  return (
    <div className="lines-gen-stage-fit" style={{ ['--gen-ratio' as string]: assetRatio(asset) }}>
      <ClipPlayer asset={asset} className="lines-gen-stage-face" style={{ aspectRatio: String(assetRatio(asset)) }} />
    </div>
  );
}
