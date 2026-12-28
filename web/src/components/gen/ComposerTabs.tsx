import type { ReactNode } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconMessage, IconSparkles } from '@tabler/icons-react';
import type { ComposerTab } from '../../lib/gen';
import { useIsPhone } from '../../lib/layout';
import './gen.css';

/** Chat / Gen AI, on the composer card's top edge. Drawn only for a user who has Gen AI. */
export function ComposerTabs({ tab, onChange }: { tab: ComposerTab; onChange: (tab: ComposerTab) => void }) {
  const size = useIsPhone() ? 15 : 13;
  const item = (id: ComposerTab, icon: ReactNode, label: string) => (
    <UnstyledButton
      role="tab"
      aria-selected={tab === id}
      className="lines-gen-tab"
      data-active={tab === id || undefined}
      data-first={id === 'chat' || undefined}
      onClick={() => onChange(id)}
    >
      <span className="lines-gen-join" />
      {icon}
      <span className="lines-gen-label">{label}</span>
    </UnstyledButton>
  );
  return (
    <div className="lines-gen-tabs" role="tablist" aria-label="Composer mode">
      {item('chat', <IconMessage size={size} />, 'Chat')}
      {item('gen', <IconSparkles size={size} />, 'Gen AI')}
    </div>
  );
}
