import { Tooltip, UnstyledButton } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import type { AssetInfo, GivenRef } from '@lines/shared';
import { useAsset, viewAsset } from '../../lib/gen';
import { TileMarks } from '../annotate/MarkedPicture';
import { AssetFace, ClipTime } from './media';
import './gen.css';

/** Room for a word on a tile; its tooltip has the whole of it. */
const SHORT: Record<string, string> = { 'Start frame': 'Start', 'End frame': 'End' };
const wordFor = (item: GivenRef) => (item.label === item.name ? item.name : (SHORT[item.label] ?? item.name.split(' ')[0]));

/** One attached picture, clip or sound, under the name its prompt has for it. A click shows it large. */
function RefTile({ item, among, onRemove, onOpen }: { item: GivenRef; among: string[]; onRemove?: () => void; onOpen?: (asset: AssetInfo) => boolean }) {
  const asset = useAsset(item.ref.id);
  const { name } = item.ref;
  return (
    <div className="lines-gen-ref">
      <Tooltip label={asset ? `${item.label}: ${name}` : `${name} is no longer in Assets`} openDelay={400}>
        <UnstyledButton className="lines-gen-ref-face" aria-label={`Show ${name}, ${item.label}`} onClick={() => asset && !onOpen?.(asset) && viewAsset(asset.id, among)}>
          {asset && <AssetFace asset={asset} />}
          {asset?.kind === 'video' && <ClipTime seconds={item.kind === 'video' ? item.ref.seconds : undefined} />}
          {asset && <TileMarks marks={item.ref.marks} ratio={item.ref.ratio} />}
          <span className="lines-gen-ref-word">{wordFor(item)}</span>
        </UnstyledButton>
      </Tooltip>
      {onRemove && (
        <UnstyledButton className="lines-gen-ref-remove" aria-label={`Remove ${name}`} onClick={onRemove}>
          <IconX size={10} stroke={2.6} />
        </UnstyledButton>
      )}
    </div>
  );
}

/** `onOpen` may take a click on one itself, by answering true. */
export function RefTiles({ refs, onRemove, onOpen }: { refs: GivenRef[]; onRemove?: (id: string) => void; onOpen?: (asset: AssetInfo) => boolean }) {
  const among = refs.map((r) => r.ref.id);
  return refs.map((r) => <RefTile key={r.ref.id} item={r} among={among} onRemove={onRemove && (() => onRemove(r.ref.id))} onOpen={onOpen} />);
}
