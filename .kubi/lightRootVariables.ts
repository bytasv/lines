import { ROOT_VARIABLES } from './rootVariables';

/**
 * Laid over ROOT_VARIABLES for an island shown in the light theme (`scheme: 'light'`, see
 * askSurfaces.tsx): index.css's `:root[data-mantine-color-scheme='light']` surfaces, and the layout
 * values both schemes share. Everything else there is a dark tint of Mantine's own colours, so it is
 * handed back: `revert-layer` in a style attribute falls through to Mantine's rule for the scheme.
 */
export const LIGHT_ROOT_VARIABLES: Record<string, string> = {
  ...Object.fromEntries(Object.keys(ROOT_VARIABLES).map((name) => [name, 'revert-layer'])),
  '--lines-transcript-width': ROOT_VARIABLES['--lines-transcript-width'],
  '--lines-card-gap': ROOT_VARIABLES['--lines-card-gap'],
  '--lines-chrome': '#f4f4f4',
  '--lines-rail': '#ebebeb',
  '--lines-card': '#ffffff',
  '--lines-hover': 'rgba(0, 0, 0, 0.045)',
  '--lines-selected': 'rgba(0, 0, 0, 0.07)',
  '--lines-hairline': '#e2e2e2',
  '--lines-pane-line': 'var(--mantine-color-default-border)',
  '--lines-popover': '#ffffff',
  '--lines-rail-edge': 'rgba(0, 0, 0, 0.06)',
};
