import { Tooltip, UnstyledButton } from '@mantine/core';
import { IconStar, IconStarFilled } from '@tabler/icons-react';
import type { AssetInfo } from '@lines/shared';
import { library } from '../../lib/gen';
import { starPressed } from './drawStarDust';
import './gen.css';

/**
 * The star of a tile, in one spot whether it is seen at rest or offered under the pointer:
 * only the plate behind it grows. It comes after the tile's shade, which would take the
 * press. `plain`: there is nothing to press, and it shows only on a starred one. `waits`:
 * not to be pressed yet.
 */
export function TileStar({ asset, plain, waits, onStar }: { asset: Pick<AssetInfo, 'id' | 'starred'>; plain?: boolean; waits?: boolean; /** In place of starring it in the library. */ onStar?: () => void }) {
  const { id, starred } = asset;
  const sign = starred ? <IconStarFilled size={12} /> : <IconStar size={12} />;
  if (plain)
    return starred ? (
      <span className="lines-gen-tile-star" data-spot data-on>
        {sign}
      </span>
    ) : null;
  const label = starred ? 'Unstar' : 'Star';
  return (
    <Tooltip label={label} openDelay={300} disabled={waits}>
      <UnstyledButton
        className="lines-gen-tile-star"
        data-spot
        data-on={starred || undefined}
        aria-label={label}
        disabled={waits}
        onClick={(e) => {
          e.stopPropagation();
          if (!starred) starPressed(e.currentTarget);
          if (onStar) onStar();
          else void library.star(id);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {sign}
      </UnstyledButton>
    </Tooltip>
  );
}
