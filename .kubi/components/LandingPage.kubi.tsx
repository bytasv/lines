import type { ComponentType } from 'react';
import { LandingPage } from '../../web/src/components/LandingPage';

// The marketing page, in a window of its own that scrolls: its story goes by how far. `appUrl` is the
// standalone build on the apex; empty, the page as the app itself shows it. From 1100 px of width it is
// the page for a computer, below that the one for a phone. The Mac download shows only in a build with a
// published DMG link, so here "Get started" is the one button.

export default {
  component: LandingPage,
  title: 'Landing/LandingPage',
  argTypes: {
    appUrl: { type: 'string' },
    pageWidth: { type: 'number' },
    pageHeight: { type: 'number' },
    scheme: { control: 'select', options: [undefined, 'light'] },
  },
  args: { appUrl: 'https://run.heylines.com', pageWidth: 1440, pageHeight: 900 },
  decorators: [
    (Story: ComponentType, context?: { args?: { pageWidth?: number; pageHeight?: number } }) => {
      const { pageWidth = 1440, pageHeight = 900 } = context?.args ?? {};
      return (
        <div
          style={{ width: pageWidth, height: pageHeight, overflow: 'hidden auto', scrollbarWidth: 'none', ['--landing-view' as string]: `${pageHeight}px` }}
        >
          <Story />
        </div>
      );
    },
  ],
};

export const Marketing = {};
/** Empty, not undefined: a story's undefined args fall back to the defaults above. */
export const InTheApp = { args: { appUrl: '' } };
export const Phone = { args: { pageWidth: 390, pageHeight: 736 } };
export const Light = { args: { scheme: 'light' } };
