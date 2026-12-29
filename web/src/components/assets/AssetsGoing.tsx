import { Tooltip } from '@mantine/core';
import type { AssetInfo } from '@lines/shared';
import { useGenStore, viewAsset } from '../../lib/gen';
import { Thumb } from './shared';

/** More than this on a card is a wall: the rest are counted. */
const SHOWN = 24;

/** The assets an agent wants deleted, each to be looked at first. One this window has no picture of goes by its name. */
export function AssetsGoing({ items, why }: { items: Pick<AssetInfo, 'id' | 'name' | 'kind'>[]; why?: string }) {
  const assets = useGenStore((s) => s.assets);
  const shown = items.slice(0, SHOWN);
  const pictured = shown.flatMap((i) => assets.find((a) => a.id === i.id) ?? []);
  const named = shown.filter((i) => !pictured.some((a) => a.id === i.id));
  const more = items.length - shown.length;
  return (
    <div className="lines-gen-going">
      {why && <p>{why}</p>}
      {pictured.length > 0 && (
        <div className="lines-gen-going-faces">
          {pictured.map((a) => (
            <Tooltip key={a.id} label={a.name} openDelay={300}>
              <button type="button" aria-label={`Show ${a.name}`} onClick={() => viewAsset(a.id, pictured.map((x) => x.id))}>
                <Thumb asset={a} width={64} height={64} />
              </button>
            </Tooltip>
          ))}
        </div>
      )}
      {(named.length > 0 || more > 0) && <p>{[...named.map((i) => i.name), ...(more > 0 ? [`${more} more`] : [])].join(', ')}</p>}
    </div>
  );
}
