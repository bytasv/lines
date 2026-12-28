import { useEffect, useState } from 'react';
import { Alert } from '@mantine/core';
import type { AssetInfo } from '@lines/shared';
import { readMedia } from '../lib/mediaFile';
import composer from './Composer.module.css';
import { Stage } from './assets/Stage';

/**
 * A picture, a clip or a sound that is a file and in no library, previewed as an asset is:
 * the same zoom, the same player. `url` is its bytes' own (`blob`), and a new one is a new file.
 */
export function MediaStage({ url, blob, name, kind }: { url: string; blob: Blob; name: string; kind: 'image' | 'video' | 'audio' }) {
  const [read, setRead] = useState<{ url: string; asset?: AssetInfo; error?: string } | null>(null);
  useEffect(() => {
    let over = false;
    void readMedia({ url, blob, name, kind }, (asset) => !over && setRead({ url, asset })).catch((err: Error) => !over && setRead({ url, error: err.message }));
    return () => {
      over = true;
    };
  }, [url, blob, name, kind]);
  if (read?.url !== url) return null;
  if (read.error)
    return (
      <Alert color="gray" m="xs">
        {read.error}
      </Alert>
    );
  return (
    <div className={`${composer.palette} lines-media-stage`}>
      {/* A drawing has no size of its own to keep to. */}
      <Stage asset={read.asset!} natural={blob.type !== 'image/svg+xml'} />
    </div>
  );
}
