import type { ComponentType } from 'react';
import { LandingPage } from '../../web/src/components/LandingPage';

// The marketing page. `appUrl` is the standalone build on the apex (plain links, no Clerk);
// empty, the page as the app itself shows it. The Mac download shows only in a build with a
// published DMG link, so here the hero has its no-download buttons.

/** The scroll-driven fade never finishes on a canvas, which does not scroll the page. */
const STILL = '[class*="reveal"] { animation: none !important; }';

export default {
  component: LandingPage,
  title: 'Landing/LandingPage',
  argTypes: {
    appUrl: { type: 'string' },
    pageWidth: { type: 'number' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { appUrl: 'https://run.heylines.com', pageWidth: 1440 },
  decorators: [
    (Story: ComponentType, context?: { args?: { pageWidth?: number } }) => (
      <div style={{ width: context?.args?.pageWidth ?? 1440, ['--lines-viewport' as string]: '900px' }}>
        <style>{STILL}</style>
        <Story />
      </div>
    ),
  ],
};

export const Marketing = {};
/** Empty, not undefined: a story's undefined args fall back to the defaults above. */
export const InTheApp = { args: { appUrl: '' } };
export const Light = { args: { scheme: 'light' } };
