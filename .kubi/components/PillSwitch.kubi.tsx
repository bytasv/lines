import { type ComponentProps, type ComponentType, useEffect, useState } from 'react';
import { PillSwitch, PILL_SWITCH_NEUTRAL_DOT } from '../../web/src/components/PillSwitch';
import { PERMISSION_MODES, SEGMENT_MODES } from '../../web/src/lib/permissionModes';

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

export default {
  component: PillSwitch,
  render: (args: Props) => <Interactive {...args} />,
  title: 'Controls/PillSwitch',
  description:
    'A segmented switch with a sliding pill: the composer’s permission modes and the sidebar’s selectors.',
  argTypes: {
    disabled: { type: 'boolean' },
    tooltipsDisabled: { type: 'boolean' },
    fullWidth: { type: 'boolean' },
    onChange: { action: 'changed' },
    items: { type: 'array' },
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
