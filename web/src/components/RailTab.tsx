import type { ComponentType, CSSProperties } from 'react';
import { Tooltip, UnstyledButton } from '@mantine/core';
import { IconFolders, IconMessage2, IconPhoto } from '@tabler/icons-react';
import type { SessionMeta } from '@lines/shared';
import { useStore } from '../store';
import { sessionRowMeta } from '../lib/format';
import { useAssetsEnabled } from '../lib/gen';
import { MOD } from '../lib/platform';
import { hiddenChat } from '../lib/sidePanels';

/** How the hidden chat is doing. An idle one has nothing to say. */
function chatStatus(session: SessionMeta | null) {
  if (!session) return null;
  const { color, label, actionable } = sessionRowMeta(session);
  // Asked after the row's own reading: an interrupted turn is `idle` too, and waits on the user.
  if (session.status === 'idle' && label === 'idle') return null;
  return { color, label: label.charAt(0).toUpperCase() + label.slice(1), actionable };
}

/**
 * Where the desktop's closed side panels wait: the machine rail's foot, grown
 * out to the right around one small button per closed panel, the projects' over
 * the chat's. With one closed (`data-lone`) the tab is only as tall as its
 * button, in line with the avatar. With the projects panel open and only the chat
 * hidden it is a cut in the session card beside the panel instead, in the panel's
 * colour. Nothing closed, nothing here.
 *
 * The chat's button says how its session is doing, since nothing else on screen
 * does: a dot, and once Claude waits on the user the dot pulses and the icon
 * takes its colour. The words are the button's name and tooltip.
 *
 * The shape is its own element, behind the buttons: the first box starts inside
 * the rail, where the shape's clip would cut it.
 */
export function RailTab({ projects }: { /** The projects panel is hidden. */ projects: boolean }) {
  const chatId = useStore(hiddenChat);
  const session = useStore((s) => (chatId ? (s.sessions[chatId] ?? null) : null));
  const setProjectsHidden = useStore((s) => s.setProjectsHidden);
  const setChatHidden = useStore((s) => s.setChatHidden);
  // The hidden panel comes back as what it was.
  const assetsEnabled = useAssetsEnabled();
  const assets = useStore((s) => s.assetsOpen) && assetsEnabled;
  if (!projects && !chatId) return null;
  const status = chatStatus(session);
  return (
    <div
      className="lines-rail-tab"
      data-lone={!(projects && chatId) || undefined}
      data-beside={!projects || undefined}
    >
      <span className="lines-rail-tab-shape" aria-hidden />
      {projects && (
        <TabButton
          label={`Show ${assets ? 'assets' : 'projects'} (${MOD}B)`}
          icon={assets ? IconPhoto : IconFolders}
          onClick={() => setProjectsHidden(false)}
        />
      )}
      {chatId && (
        <TabButton
          label={status ? `Show chat · ${status.label}` : 'Show chat'}
          icon={IconMessage2}
          status={status}
          onClick={() => setChatHidden(chatId, false)}
        />
      )}
    </div>
  );
}

function TabButton({
  label,
  icon: Icon,
  status = null,
  onClick,
}: {
  label: string;
  icon: ComponentType<{ size?: number }>;
  status?: ReturnType<typeof chatStatus>;
  onClick: () => void;
}) {
  return (
    // To the side, as the rail's own: over the button it would cover the one above.
    <Tooltip label={label} position="right" withArrow openDelay={250}>
      <UnstyledButton
        className="lines-rail-tab-button"
        aria-label={label}
        data-asks={status?.actionable || undefined}
        style={
          status
            ? ({
                '--status-dot-color': `var(--mantine-color-${status.color}-6)`,
                '--status-pulse-color': `var(--mantine-color-${status.color}-5)`,
                '--rail-tab-tone': `light-dark(var(--mantine-color-${status.color}-8), var(--mantine-color-${status.color}-4))`,
              } as CSSProperties)
            : undefined
        }
        onClick={onClick}
      >
        <span className="lines-rail-tab-face">
          <span className="lines-rail-tab-icon">
            <Icon size={14} />
            {status && <span className="status-dot" data-pulse={status.actionable || undefined} />}
          </span>
        </span>
      </UnstyledButton>
    </Tooltip>
  );
}
