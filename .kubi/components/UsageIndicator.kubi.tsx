import { useEffect, useRef, type ComponentType } from 'react';
import { UsageIndicator } from '../../web/src/components/UsageIndicator';
import { Frame } from '../askSurfaces';
import { withSessionStore } from '../decorators';
import {
  CLAUDE_USAGE_NEAR_LIMIT,
  COST_BY_MODEL,
  GRACE,
  OPENAI_USAGE_AT_LIMIT,
  SESSION_IDLE,
} from '../fixtures';
import { StoreOverrides, useStore } from '../mocks/store';

// Plan usage: one trigger for every signed-in provider, grey until the pointer is
// on it, and the card it opens: each plan's limits, then the spend. It stands in
// the machine rail, and in the documentation's header. Reads `usage` /
// `openaiUsage` / `auth` from the store (seeded: Claude Max at 34% of the 5-hour
// window, ChatGPT Pro at 12%).

type State = ReturnType<typeof useStore.getState>;

const signedOutOfOpenai = { openaiAuth: null, openaiUsage: null };
const LEVELS = {
  'claude-only': signedOutOfOpenai,
  near: { usage: CLAUDE_USAGE_NEAR_LIMIT },
  limit: { openaiUsage: OPENAI_USAGE_AT_LIMIT },
  empty: { usage: null, ...signedOutOfOpenai },
  guest: { access: { ownerProfile: GRACE }, auth: { loggedIn: false }, ...signedOutOfOpenai },
};

/** Args, not `parameters.store`: a canvas instance gets args only (see askState.tsx). */
interface Args {
  placement?: 'rail' | 'header';
  level?: keyof typeof LEVELS;
  /** Starts with the card open, as if the pointer were on the trigger. */
  open?: boolean;
}

const states = new Map<Args['level'], Partial<State>>();
/** Kept per level, so an override's identity never changes under a rendered island. */
function stateAt(level: Args['level']): Partial<State> {
  let state = states.get(level);
  if (!state) {
    state = {
      sessions: { [SESSION_IDLE.id]: { ...SESSION_IDLE, costByModel: COST_BY_MODEL } },
      selectedSessionId: null,
      ...(level && LEVELS[level]),
    } as unknown as Partial<State>;
    states.set(level, state);
  }
  return state;
}

/** The foot of the rail, or the right end of the header, with room for the card once it is open. */
function Corner({ placement = 'rail', open, Story }: Args & { Story: ComponentType }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // The frame draws its content once it has a box of its own, so not on the first pass.
    const timer = setInterval(() => {
      const trigger = box.current?.querySelector('button');
      if (trigger?.getAttribute('aria-expanded') === 'true') clearInterval(timer);
      else trigger?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    }, 200);
    return () => clearInterval(timer);
  }, [open]);
  const rail = placement === 'rail';
  return (
    <Frame height={open ? 460 : rail ? 108 : 60} style={{ width: open ? 480 : rail ? 68 : 140, background: 'var(--lines-chrome)' }}>
      <div
        ref={box}
        style={{
          height: '100%',
          boxSizing: 'border-box',
          padding: rail ? '16px 14px' : 10,
          display: 'flex',
          alignItems: rail ? 'flex-end' : 'flex-start',
          justifyContent: rail ? 'flex-start' : 'flex-end',
        }}
      >
        <Story />
      </div>
    </Frame>
  );
}

const withCorner = (Story: ComponentType, context?: { args?: Args }) => (
  <StoreOverrides value={stateAt(context?.args?.level)}>
    <Corner {...context?.args} Story={Story} />
  </StoreOverrides>
);

export default {
  component: UsageIndicator,
  title: 'Shell/UsageIndicator',
  argTypes: {
    placement: { control: 'select', options: ['rail', 'header'] },
    level: { control: 'select', options: [undefined, ...Object.keys(LEVELS)] },
    open: { type: 'boolean' },
  },
  args: { placement: 'rail' },
  decorators: [withCorner, withSessionStore],
};

export const BothProviders = {};
export const CardOpen = { args: { open: true } };
export const ClaudeOnly = { args: { level: 'claude-only' } };
/** Claude's weekly limit is running out: a dim yellow, at rest too, behind the neutral 5-hour one. */
export const NearLimit = { args: { level: 'near' } };
/** ChatGPT's 5-hour limit is reached, with a reset to spend. */
export const AtLimit = { args: { level: 'limit', open: true } };
/** Signed in, before the first usage reading lands: a dimmed mark over an empty bar. */
export const NoReadingYet = { args: { level: 'empty' } };
/** On somebody else's machine: their limits alone. */
export const Guest = { args: { level: 'guest', open: true } };
export const InTheHeader = { args: { placement: 'header' } };
