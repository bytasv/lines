import { Box, Tooltip } from '@mantine/core';
import logoUrl from '../assets/logo-mark.png';

export const LOCAL_BUILD_NOTE = 'Local build: this page is served by your dev server on this machine, not the hosted app.';

/**
 * The Lines mark, plated.
 *
 * The art is near-black on transparent and would vanish into the dark header, so
 * the plate supplies the white ground and the rounded corners the PNG no longer
 * bakes in. Shared by the app header and the pre-app gate screens: two copies of
 * this styling would drift, and the second one would be the one nobody notices
 * has gone grey.
 *
 * There is no sibling wordmark, so `alt` carries the accessible name. `bare` leaves out the
 * note a local build has on it, for a mark that is a button with a tooltip of its own.
 * `plain` leaves out its orange outline too, where something else is drawn round the mark.
 */
export function BrandMark({ height = 24, bare, plain }: { height?: number; bare?: boolean; plain?: boolean }) {
  const mark = (
    <Box
      style={{
        background: '#ffffff',
        borderRadius: 6,
        padding: 4,
        display: 'flex',
        boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
        ...(import.meta.env.DEV && !plain ? { outline: '2px solid var(--mantine-color-orange-6)', outlineOffset: 2 } : {}),
      }}
    >
      <img src={logoUrl} alt="Lines" height={height} style={{ display: 'block', width: 'auto' }} />
    </Box>
  );
  if (!import.meta.env.DEV || bare) return mark;
  return (
    <Tooltip
      label={LOCAL_BUILD_NOTE}
      withArrow
      multiline
      w={240}
    >
      {mark}
    </Tooltip>
  );
}
