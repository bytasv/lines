import { useEffect, useMemo, useState } from 'react';
import { Menu, UnstyledButton } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { IconCheck, IconCopy, IconDots, IconLayoutBoard, IconPencil, IconShare } from '@tabler/icons-react';
import { findWorktree } from '@lines/shared';
import { useCanOnSession } from '../lib/can';
import { turnCostLabel } from '../lib/format';
import { openDesigns } from '../lib/kubiPreview';
import { openSessions } from '../lib/sessionTabs';
import { SHARING_ENABLED } from '../lib/shares';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { useWaitingCount } from '../lib/useWaitingCount';
import { sessionAhead, useStore } from '../store';
import { useDesignsOffered } from './DesignPreview';
import { InlineSessionName } from './InlineSessionName';
import { PhoneBack, PhoneBar, PhoneIconButton, StatusMark } from './PhoneBar';
import { PresenceStack } from './PresenceStack';
import { ShareSessionModal } from './ShareModal';
import styles from './Phone.module.css';

/**
 * The bar over a phone's session: back to the list, what this session is and where
 * it runs, who else is here, how many are open, and what can be done with it. The
 * shell mounts it, not SessionView, so it also stands over a session whose machine
 * is out of reach, or whose view has failed.
 */
export function SessionBar() {
  const id = useStore(sessionAhead);
  const session = useStore((s) => (id ? s.sessions[id] : undefined));
  const tabs = useStore((s) => s.sessionTabs);
  const open = useMemo(() => openSessions(tabs), [tabs]);
  const openIds = useMemo(() => open.map((t) => t.id), [open]);
  const tab = open.find((t) => t.id === id);
  const deviceId = useStore((s) => (id ? s.sessionMachine[id] : undefined)) ?? tab?.deviceId;
  const branch = useStore((s) => (session ? findWorktree(s.projects, session.cwd)?.worktree.branch : undefined));
  const showLayer = useStore((s) => s.showLayer);
  const setPhoneView = useStore((s) => s.setPhoneView);
  const { projectLabelOf, machineNameOf, awayOf } = useSessionTabLabels();
  // Each waiting session is flagged once, where the tap that leads to it is: here
  // the ones behind the list, on the counter the ones that are open.
  const behind = useWaitingCount({ outside: openIds, except: id });
  const amongOpen = useWaitingCount({ among: openIds, except: id });
  const designs = useDesignsOffered(id);
  const [renaming, setRenaming] = useState(false);
  useEffect(() => setRenaming(false), [id]);
  if (!id) return null;

  const meta = [
    session ? projectLabelOf(session) : tab?.project,
    machineNameOf(deviceId),
    branch,
    tab && awayOf(tab)?.toLowerCase(),
  ].filter(Boolean);
  return (
    <PhoneBar
      lead={<PhoneBack label="Back to the sessions" turns waiting={behind} onClick={() => showLayer(1)} />}
      mark={session && !renaming && <StatusMark session={session} />}
      title={
        session && renaming ? (
          <InlineSessionName sessionId={id} name={session.name} fw={600} onDone={() => setRenaming(false)} />
        ) : (
          (session?.name ?? tab?.name ?? 'Session')
        )
      }
      meta={meta.join(' · ')}
    >
      <PresenceStack sessionId={id} />
      {designs && (
        <PhoneIconButton label="Designs" onClick={() => openDesigns({ sessionId: id, all: true })}>
          <IconLayoutBoard size={18} />
        </PhoneIconButton>
      )}
      <Counter n={open.length} waits={amongOpen > 0} onClick={() => setPhoneView('open')} />
      {session && <SessionActions sessionId={id} onRename={() => setRenaming(true)} />}
    </PhoneBar>
  );
}

/** How many sessions are open, and the way to all of them. The dot: another of them waits on you. */
function Counter({ n, waits, onClick }: { n: number; waits: boolean; onClick: () => void }) {
  return (
    <UnstyledButton
      className={`${styles.lead} ${styles.counter}`}
      aria-label={`${n} open ${n === 1 ? 'session' : 'sessions'}${waits ? ', another one waits on you' : ''}`}
      onClick={onClick}
    >
      <span>{n}</span>
      {waits && <i />}
    </UnstyledButton>
  );
}

function SessionActions({ sessionId, onRename }: { sessionId: string; onRename: () => void }) {
  const session = useStore((s) => s.sessions[sessionId]);
  const liveSpend = useStore((s) => s.turnSpend[sessionId]);
  const guest = useStore((s) => s.access !== null);
  const canRename = useCanOnSession(sessionId, 'manageSessions') && !session?.readOnly;
  const clipboard = useClipboard({ timeout: 1500 });
  const [sharing, setSharing] = useState(false);
  if (!session) return null;
  const cost = turnCostLabel(session, liveSpend);
  return (
    <>
      {/* No focus return: it would land on the ⋯ button after "Rename" and blur
          (so commit) the input that just took focus. */}
      <Menu position="bottom-end" width={220} withinPortal returnFocus={false}>
        <Menu.Target>
          <PhoneIconButton label="Session actions">
            <IconDots size={18} />
          </PhoneIconButton>
        </Menu.Target>
        <Menu.Dropdown>
          {cost && <Menu.Label>{cost}</Menu.Label>}
          {canRename && (
            <Menu.Item leftSection={<IconPencil size={14} />} onClick={onRename}>
              Rename
            </Menu.Item>
          )}
          {/* Owner only: sharing somebody else's session is not a grant anyone
              holds, and there is no storage to record a grant in a local install. */}
          {!guest && SHARING_ENABLED && (
            <Menu.Item leftSection={<IconShare size={14} />} onClick={() => setSharing(true)}>
              Share session
            </Menu.Item>
          )}
          <Menu.Item
            leftSection={clipboard.copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            closeMenuOnClick={false}
            onClick={() => clipboard.copy(session.cwd)}
          >
            {clipboard.copied ? 'Copied' : 'Copy path'}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {sharing && <ShareSessionModal session={session} onClose={() => setSharing(false)} />}
    </>
  );
}
