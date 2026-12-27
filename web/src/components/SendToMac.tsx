import { useState } from 'react';
import { Button, type ButtonProps } from '@mantine/core';
import { IconCheck, IconShare2 } from '@tabler/icons-react';
import { isIos } from '../lib/push';

/** A phone or a tablet, however wide its window is: the Mac app cannot be put on it. */
export function isHandheld(): boolean {
  return isIos() || /Android/.test(navigator.userAgent);
}

/**
 * Gets the landing page to the reader's Mac: the phone's own share sheet, which has AirDrop
 * in it, or the link copied where there is none. `page` is where that page is on this host.
 * The tag is what the access log counts (deploy/README.md, Growth metrics).
 */
export function SendToMac({ page = '/welcome', ...props }: ButtonProps & { page?: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const share = async () => {
    const url = `${window.location.origin}${page}?ref=phone`;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'Lines', url });
        return;
      } catch (err) {
        // Put away again without picking anybody: that was an answer too.
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setSaid('Link copied');
    } catch {
      setSaid(`Open ${window.location.host} on your Mac`);
    }
  };
  return (
    <Button
      leftSection={said === 'Link copied' ? <IconCheck size={19} stroke={1.7} /> : <IconShare2 size={19} stroke={1.7} />}
      {...props}
      onClick={() => void share()}
    >
      {said ?? 'Send it to my Mac'}
    </Button>
  );
}
