import type { ComponentProps, ComponentType } from 'react';
import { AgentRotator } from '../../web/src/components/AgentRotator';

// The hero's cycling word. It takes its size and weight from the heading around it, so
// here the args stand in for that heading.

/** ProviderMark's ANTHROPIC_CLAY, written out: a story's args cannot carry an app import. */
const CLAY = '#d97757';

const WORDS: ComponentProps<typeof AgentRotator>['words'] = [
  {
    name: 'Claude Code',
    gradient: [`color-mix(in oklab, ${CLAY} 78%, white)`, CLAY, `color-mix(in oklab, ${CLAY} 80%, black)`],
  },
  {
    name: 'Codex',
    gradient: ['var(--mantine-color-text)', 'var(--mantine-color-dimmed)', 'var(--mantine-color-text)'],
  },
];

export default {
  component: AgentRotator,
  title: 'Landing/AgentRotator',
  argTypes: {
    words: { type: 'array' },
    intervalMs: { type: 'number' },
    fontSize: { type: 'number' },
  },
  args: { words: WORDS, fontSize: 64 },
  decorators: [
    (Story: ComponentType, context?: { args?: { fontSize?: number } }) => (
      <div
        className="kubi-rotator"
        style={{
          width: 'max-content',
          fontSize: context?.args?.fontSize ?? 64,
          fontWeight: 600,
          lineHeight: 1.05,
          letterSpacing: '-0.03em',
        }}
      >
        {/* The word sits in a heading on the page's own background, not on the island's. */}
        <style>{'.kubi-mantine-root:has(> .kubi-rotator) { background: transparent !important; }'}</style>
        <Story />
      </div>
    ),
  ],
};

export const Hero = {};
export const PhoneHero = { args: { fontSize: 40 } };
