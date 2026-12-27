/**
 * The app's page-level CSS variables, as an island needs them.
 *
 * `web/src/index.css` declares them on `:root` (the dark scheme's on
 * `:root[data-mantine-color-scheme='dark']`), which matches nothing inside the shadow root Kubi
 * renders an island in. Without them the transcript and the composer lose their 920px column
 * (`--lines-transcript-width`), the shell its surfaces (`--lines-card`, `--lines-chrome`, …) and the
 * badges their dark tints. kubi.config.tsx sets them on the wrapper every island renders in; dark
 * only, as islands render dark.
 *
 * Copied, not read: Kubi builds these islands with esbuild, which bundles CSS and cannot import it as
 * text. `server/src/kubiRootVariables.test.ts` keeps this in step with index.css. Left out:
 * `--lines-viewport` (the decorators size each window themselves) and `--lines-safe-top` /
 * `--lines-keyboard` (kubi.config.tsx pins them to 0px).
 */
export const ROOT_VARIABLES: Record<string, string> = {
  '--mantine-color-default-color': 'var(--mantine-color-text)',
  '--mantine-color-red-light': 'color-mix(in srgb, var(--mantine-color-red-6) 16%, transparent)',
  '--mantine-color-red-light-hover': 'color-mix(in srgb, var(--mantine-color-red-6) 22%, transparent)',
  '--mantine-color-red-light-color': 'var(--mantine-color-red-4)',
  '--mantine-color-pink-light': 'color-mix(in srgb, var(--mantine-color-pink-6) 16%, transparent)',
  '--mantine-color-pink-light-hover': 'color-mix(in srgb, var(--mantine-color-pink-6) 22%, transparent)',
  '--mantine-color-pink-light-color': 'var(--mantine-color-pink-4)',
  '--mantine-color-grape-light': 'color-mix(in srgb, var(--mantine-color-grape-6) 16%, transparent)',
  '--mantine-color-grape-light-hover': 'color-mix(in srgb, var(--mantine-color-grape-6) 22%, transparent)',
  '--mantine-color-grape-light-color': 'var(--mantine-color-grape-4)',
  '--mantine-color-violet-light': 'color-mix(in srgb, var(--mantine-color-violet-6) 16%, transparent)',
  '--mantine-color-violet-light-hover': 'color-mix(in srgb, var(--mantine-color-violet-6) 22%, transparent)',
  '--mantine-color-violet-light-color': 'var(--mantine-color-violet-4)',
  '--mantine-color-indigo-light': 'color-mix(in srgb, var(--mantine-color-indigo-6) 16%, transparent)',
  '--mantine-color-indigo-light-hover': 'color-mix(in srgb, var(--mantine-color-indigo-6) 22%, transparent)',
  '--mantine-color-indigo-light-color': 'var(--mantine-color-indigo-4)',
  '--mantine-color-blue-light': 'color-mix(in srgb, var(--mantine-color-blue-6) 16%, transparent)',
  '--mantine-color-blue-light-hover': 'color-mix(in srgb, var(--mantine-color-blue-6) 22%, transparent)',
  '--mantine-color-blue-light-color': 'var(--mantine-color-blue-4)',
  '--mantine-color-cyan-light': 'color-mix(in srgb, var(--mantine-color-cyan-6) 16%, transparent)',
  '--mantine-color-cyan-light-hover': 'color-mix(in srgb, var(--mantine-color-cyan-6) 22%, transparent)',
  '--mantine-color-cyan-light-color': 'var(--mantine-color-cyan-4)',
  '--mantine-color-teal-light': 'color-mix(in srgb, var(--mantine-color-teal-6) 16%, transparent)',
  '--mantine-color-teal-light-hover': 'color-mix(in srgb, var(--mantine-color-teal-6) 22%, transparent)',
  '--mantine-color-teal-light-color': 'var(--mantine-color-teal-4)',
  '--mantine-color-green-light': 'color-mix(in srgb, var(--mantine-color-green-6) 16%, transparent)',
  '--mantine-color-green-light-hover': 'color-mix(in srgb, var(--mantine-color-green-6) 22%, transparent)',
  '--mantine-color-green-light-color': 'var(--mantine-color-green-4)',
  '--mantine-color-lime-light': 'color-mix(in srgb, var(--mantine-color-lime-6) 16%, transparent)',
  '--mantine-color-lime-light-hover': 'color-mix(in srgb, var(--mantine-color-lime-6) 22%, transparent)',
  '--mantine-color-lime-light-color': 'var(--mantine-color-lime-4)',
  '--mantine-color-yellow-light': 'color-mix(in srgb, var(--mantine-color-yellow-6) 16%, transparent)',
  '--mantine-color-yellow-light-hover': 'color-mix(in srgb, var(--mantine-color-yellow-6) 22%, transparent)',
  '--mantine-color-yellow-light-color': 'var(--mantine-color-yellow-4)',
  '--mantine-color-orange-light': 'color-mix(in srgb, var(--mantine-color-orange-6) 16%, transparent)',
  '--mantine-color-orange-light-hover': 'color-mix(in srgb, var(--mantine-color-orange-6) 22%, transparent)',
  '--mantine-color-orange-light-color': 'var(--mantine-color-orange-4)',
  '--mantine-color-gray-light': 'color-mix(in srgb, var(--mantine-color-gray-6) 16%, transparent)',
  '--mantine-color-gray-light-hover': 'color-mix(in srgb, var(--mantine-color-gray-6) 22%, transparent)',
  '--mantine-color-gray-light-color': 'var(--mantine-color-gray-4)',
  '--lines-transcript-width': '920px',
  '--lines-card-gap': '12px',
  '--lines-chrome': '#171717',
  '--lines-rail': '#111111',
  '--lines-card': 'var(--mantine-color-body)',
  '--lines-hover': 'rgba(255, 255, 255, 0.045)',
  '--lines-selected': 'rgba(255, 255, 255, 0.075)',
  '--lines-hairline': '#262626',
  '--lines-pane-line': 'rgba(0, 0, 0, 0.38)',
  '--lines-popover': '#242424',
  '--lines-rail-edge': 'rgba(255, 255, 255, 0.045)',
  '--lines-rail-shadow': 'linear-gradient(90deg, rgba(0, 0, 0, 0.36) 0%, rgba(0, 0, 0, 0.14) 30%, rgba(0, 0, 0, 0) 100%)',
  '--lines-tabs-shadow': 'rgba(0, 0, 0, 0.55)',
};
