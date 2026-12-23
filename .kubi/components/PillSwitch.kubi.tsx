import { type ComponentProps, type ComponentType, useEffect, useState } from 'react';
import { PillSwitch, PILL_SWITCH_NEUTRAL_DOT } from '../../web/src/components/PillSwitch';
import { PERMISSION_MODES, SEGMENT_MODES } from '../../web/src/lib/permissionModes';
import {
  ChatComposer as ChatComposerProposal,
  GenComposerCard as GenComposerCardProposal,
  GenComposerTabs as GenComposerTabsProposal,
  GenDropdown as GenDropdownProposal,
  GenFlow as GenFlowProposal,
  GenProposalCard as GenProposalCardProposal,
  PickerDemo as PickerDemoProposal,
  type FlowStart,
  type GenDropdownProps,
  type PriceStyle,
} from '../proposals/gen';

type Props = ComponentProps<typeof PillSwitch<string>>;

// Interactive in Preview: clicks move the selection, so the pill slides.
function Interactive(args: Props) {
  const [value, setValue] = useState(args.value);
  useEffect(() => setValue(args.value), [args.value]);
  return (
    <PillSwitch
      {...args}
      value={value}
      onChange={(v) => {
        setValue(v);
        args.onChange?.(v);
      }}
    />
  );
}

// Sidebar column width for the full-width stories.
const withSidebarWidth = (Story: ComponentType) => (
  <div style={{ width: 279 }}>
    <Story />
  </div>
);

const MODE_DOTS: Record<string, string> = {
  plan: 'rgb(182, 174, 247)',
  bypassPermissions: 'rgb(111, 211, 189)',
};

/*
 * Gen AI proposal (design only, .kubi/proposals/gen). Islands placed on the
 * canvas render through this default render with their props (story-level
 * renders do not apply to them), so a `proposal` prop picks what to draw:
 * - 'flow': the whole app with chat, Gen AI, runs and Assets working together
 *   (value: where it starts, 'chat', 'gen' or 'assets'; width: 1440)
 * - 'picker': the model picker held open above the composer it drives (value: a model id)
 * - 'tabs': the composer under Chat / Gen AI tabs (value: a model id, or 'chat')
 * - 'model': the Gen AI composer card for one model (value: the model id)
 * - 'card': the agent's proposal, the same card filled in (value: the model id)
 * - 'composer': the real chat composer
 * - 'dropdown': the composer's quiet picker and frosted menu
 *   (title, options [{value,label,hint?}], value, display?, width?)
 * `width` (px) sets the island's width: islands size to their content otherwise.
 * Use 920, the composer's real width, for all but 'flow' and 'dropdown'.
 * `price` moves the estimate for comparison (button, beside, row or footer).
 * Without `proposal`, this is the plain PillSwitch.
 */
type RenderArgs = Props & {
  proposal?: 'flow' | 'picker' | 'tabs' | 'model' | 'card' | 'composer' | 'dropdown';
  title?: string;
  display?: string;
  options?: GenDropdownProps['options'];
  kinds?: string[];
  width?: number;
  price?: PriceStyle;
};

function render(args: RenderArgs) {
  switch (args.proposal) {
    case 'dropdown':
      return (
        <GenDropdownProposal
          title={args.title ?? ''}
          options={args.options ?? []}
          value={args.value ?? undefined}
          display={args.display}
          width={args.width}
        />
      );
    case 'tabs':
      return args.value === 'chat' ? (
        <GenComposerTabsProposal initial="chat" width={args.width} />
      ) : (
        <GenComposerTabsProposal initial="gen" model={args.value ?? undefined} width={args.width} />
      );
    case 'picker':
      return <PickerDemoProposal model={args.value ?? undefined} width={args.width} />;
    case 'flow':
      return <GenFlowProposal start={(args.value as FlowStart) ?? undefined} width={args.width} />;
    case 'model':
      return <GenComposerCardProposal model={args.value ?? undefined} width={args.width} price={args.price} />;
    case 'card':
      return <GenProposalCardProposal model={args.value ?? undefined} width={args.width} />;
    case 'composer':
      return <ChatComposerProposal width={args.width} />;
    default:
      return <Interactive {...args} />;
  }
}

export default {
  component: PillSwitch,
  render,
  title: 'Controls/PillSwitch',
  description:
    'A segmented switch with a sliding pill: the composer’s permission modes and the sidebar’s selectors. A `proposal` prop draws the design-only Gen AI proposals instead.',
  argTypes: {
    disabled: { type: 'boolean' },
    tooltipsDisabled: { type: 'boolean' },
    fullWidth: { type: 'boolean' },
    onChange: { action: 'changed' },
    items: { type: 'array' },
    // Gen AI proposal only (see render).
    proposal: { type: 'string' },
    title: { type: 'string' },
    display: { type: 'string' },
    options: { type: 'array' },
    kinds: { type: 'array' },
    width: { type: 'number' },
    // Where the Gen AI estimate sits: button | beside | row | footer.
    price: { type: 'string' },
  },
  args: {
    'aria-label': 'Permission mode',
    value: 'auto',
    items: SEGMENT_MODES.map((value) => {
      const mode = PERMISSION_MODES.find((m) => m.value === value)!;
      return {
        value,
        label: mode.label,
        tooltip: mode.description,
        dot: MODE_DOTS[value] ?? PILL_SWITCH_NEUTRAL_DOT,
      };
    }),
  },
};

export const ComposerModes = {};

// Gen AI proposals, as palette entries: each seeds the `proposal` prop.
export const GenDropdown = {
  args: {
    proposal: 'dropdown',
    title: 'Resolution',
    value: '1k',
    options: [
      { value: '1k', label: '1K', hint: '×1 price' },
      { value: '2k', label: '2K', hint: '×1.5 price' },
      { value: '4k', label: '4K', hint: '×3 price' },
    ],
  },
};
export const GenFlow = { args: { proposal: 'flow', value: 'chat', width: 1440 } };
export const GenPicker = { args: { proposal: 'picker', value: 'nano-banana-2', width: 920 } };
export const GenTabs = { args: { proposal: 'tabs', value: 'nano-banana-2', width: 920 } };
export const GenModel = { args: { proposal: 'model', value: 'veo-3-1-fast', width: 920 } };
export const GenProposal = { args: { proposal: 'card', value: 'flux-2-pro', width: 920 } };
export const ChatComposerAt920 = { args: { proposal: 'composer', width: 920 } };

export const SessionsFiles = {
  decorators: [withSidebarWidth],
  args: {
    'aria-label': 'Sidebar view',
    fullWidth: true,
    value: 'sessions',
    items: [
      { value: 'sessions', label: 'Sessions' },
      { value: 'files', label: 'Files' },
    ],
  },
};

export const SearchScope = {
  decorators: [withSidebarWidth],
  args: {
    'aria-label': 'Search scope',
    fullWidth: true,
    value: 'all',
    items: [
      { value: 'all', label: 'All', tooltip: 'All sessions', 'aria-label': 'All sessions' },
      { value: 'session', label: 'Current', tooltip: 'This session', 'aria-label': 'This session' },
      { value: 'files', label: 'Files', tooltip: 'Files in this project', 'aria-label': 'Files in this project' },
    ],
  },
};

export const SearchScopeNoSession = {
  decorators: [withSidebarWidth],
  args: {
    'aria-label': 'Search scope',
    fullWidth: true,
    value: 'all',
    items: [
      { value: 'all', label: 'All', tooltip: 'All sessions', 'aria-label': 'All sessions' },
      {
        value: 'session',
        label: 'Current',
        tooltip: 'This session',
        'aria-label': 'This session',
        disabled: true,
      },
      { value: 'files', label: 'Files', tooltip: 'Files in this project', 'aria-label': 'Files in this project' },
    ],
  },
};
