import { ActionIcon, Tooltip } from '@mantine/core';
import { IconBolt, IconBoltFilled } from '@tabler/icons-react';
import { useStore } from '../store';
import { PhoneIconButton } from './PhoneBar';

/** The bolt: replies and plans as their short versions, in this browser. */
export function QuickButton({ phone }: { phone?: boolean }) {
  const on = useStore((s) => s.quickView);
  const toggle = () => useStore.getState().setQuickView(!on);
  const Bolt = on ? IconBoltFilled : IconBolt;
  if (phone) {
    return (
      <PhoneIconButton label="Quick view" aria-pressed={on} data-on={on || undefined} onClick={toggle}>
        <Bolt size={18} />
      </PhoneIconButton>
    );
  }
  return (
    <Tooltip label={on ? 'Quick view is on. Click for full replies' : 'Quick view: short, plain replies'} withArrow>
      <ActionIcon
        variant={on ? 'light' : 'subtle'}
        color="gray"
        c={on ? undefined : 'dimmed'}
        size="sm"
        aria-label="Quick view"
        aria-pressed={on}
        onClick={toggle}
      >
        <Bolt size={14} />
      </ActionIcon>
    </Tooltip>
  );
}
