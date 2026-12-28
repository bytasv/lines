import { Tooltip, UnstyledButton } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import type { GivenRef } from '@lines/shared';
import { useAsset, viewAsset } from '../../lib/gen';
import { AssetFace, ClipTime } from './media';
import './gen.css';

/** Room for a word on a tile; its tooltip has the whole of it. */
const SHORT: Record<string, string> = { 'Start frame': 'Start', 'End frame': 'End' };
const wordFor = (item: GivenRef) => (item.label === item.name ? item.name : (SHORT[item.label] ?? item.name.split(' ')[0]));

/** One attached picture, clip or sound, under the name its prompt has for it. A click shows it large. */
function RefTile({ item, among, onRemove }: { item: GivenRef; among: string[]; onRemove?: () => void }) {
  const asset = useAsset(item.ref.id);
  const { name } = item.ref;
  return (
    <div className="lines-gen-ref">
      <Tooltip label={asset ? `${item.label}: ${name}` : `${name} is no longer in Assets`} openDelay={400}>
        <UnstyledButton className="lines-gen-ref-face" aria-label={`Show ${name}, ${item.label}`} onClick={() => asset && viewAsset(asset.id, among)}>
          {asset && <AssetFace asset={asset} />}
          {asset?.kind === 'video' && <ClipTime seconds={item.kind === 'video' ? item.ref.seconds : undefined} />}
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

export function RefTiles({ refs, onRemove }: { refs: GivenRef[]; onRemove?: (id: string) => void }) {
  const among = refs.map((r) => r.ref.id);
  return refs.map((r) => <RefTile key={r.ref.id} item={r} among={among} onRemove={onRemove && (() => onRemove(r.ref.id))} />);
}
