import { Box, Text } from '@mantine/core';
import { bannerPlace, useIsPhone } from '../lib/layout';
import { useStore } from '../store';

/**
 * Orange pill shown when the bridge can't reach the agent worker — the process
 * that owns the Claude CLI children. Without it a dead worker reads as an
 * unexplained Continue banner (or, on a cold-start protocol mismatch, as a
 * permanent spinner).
 *
 * Less severe than ConnectionBanner's red (the browser still has a bridge).
 * Cloud sync being down has no pill at all — SyncIndicator in the header says it.
 * All of them render at the same fixed coordinates, so exactly one may show:
 * bridge-down wins over this, then contract skew (SkewBanner — this status was
 * read off messages the client may be misreading), and this wins over an
 * update (see UpdateBanner).
 */
export function WorkerBanner({ headerHeight }: { headerHeight: number }) {
  const isPhone = useIsPhone();
  const status = useStore((s) => s.workerStatus);
  const connection = useStore((s) => s.connectionStatus);
  const skew = useStore((s) => s.protocolSkew);
  if (connection !== 'connected' || status?.connected !== false) return null;
  if (skew) return null;

  // A version pair alone doesn't say which process is stale, so name both and
  // give the remedy for the common case (worker restarted onto a new protocol
  // while the bridge stayed put).
  const message = status.mismatch
    ? `Agent worker speaks v${status.mismatch.worker}, bridge speaks v${status.mismatch.bridge} — restart the bridge.`
    : `Agent worker not responding${
        status.since
          ? ` since ${new Date(status.since).toLocaleTimeString('en-GB', {
              hour: '2-digit',
              minute: '2-digit',
            })}`
          : ''
      }`;

  return (
    <Box
      style={{
        ...bannerPlace(headerHeight, isPhone),
        background: 'var(--mantine-color-orange-filled)',
        color: 'var(--mantine-color-black)',
        borderRadius: 'var(--mantine-radius-xl)',
        padding: '4px 14px',
        boxShadow: 'var(--mantine-shadow-sm)',
        whiteSpace: isPhone ? undefined : 'nowrap',
        maxWidth: 'calc(100vw - 2rem)',
        textAlign: 'center',
      }}
    >
      <Text size="sm" fw={500}>
        {message}
      </Text>
    </Box>
  );
}
