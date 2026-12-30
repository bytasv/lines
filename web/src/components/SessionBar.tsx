import { useEffect, useState } from 'react';
import { Menu } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import { IconCheck, IconCopy, IconDots, IconFileText, IconLayoutBoard, IconLayoutGrid, IconPencil, IconShare } from '@tabler/icons-react';
import { findWorktree, isLinesSession } from '@lines/shared';
import { useCanOnSession } from '../lib/can';
import { turnCostLabel } from '../lib/format';
import { useAssetsEnabled, useGenStore } from '../lib/gen';
import { openDesigns } from '../lib/kubiPreview';
import { openPlan } from '../lib/sessionPane';
import { SHARING_ENABLED } from '../lib/shares';
import { useSessionPlans } from '../lib/useSessionPlans';
import { useSessionTabLabels } from '../lib/useSessionTabLabels';
import { sessionAhead, useStore } from '../store';
import { useDesignsOffered } from './DesignPreview';
import { InlineSessionName } from './InlineSessionName';
import { PhoneBar, PhoneIconButton, StatusMark } from './PhoneBar';
import { PresenceStack } from './PresenceStack';
import { QuickButton } from './QuickButton';
import { ShareSessionModal } from './ShareModal';
import { UnseenMark, withUnseen } from './UnseenMark';

/**
 * The bar over a phone's session: what this session is and where it runs, which is
 * also the way back to the list, who else is here, and what can be done with it. The
 * shell mounts it, not SessionView, so it also stands over a session whose machine
 * is out of reach, or whose view has failed.
 */
export function SessionBar() {
  const id = useStore(sessionAhead);
  const session = useStore((s) => (id ? s.sessions[id] : undefined));
  const tab = useStore((s) => s.sessionTabs.find((t) => t.id === id));
  const deviceId = useStore((s) => (id ? s.sessionMachine[id] : undefined)) ?? tab?.deviceId;
  const branch = useStore((s) => (session ? findWorktree(s.projects, session.cwd)?.worktree.branch : undefined));
  const showLayer = useStore((s) => s.showLayer);
  const { projectLabelOf, machineNameOf, awayOf } = useSessionTabLabels();
  const designs = useDesignsOffered(id);
  const unseen = session?.unseenDesigns?.length ?? 0;
  const plan = useSessionPlans(id).at(-1);
  // What was made here is in the library, in this session's folder: a phone has no pane for it.
  const assetsEnabled = useAssetsEnabled();
  const made = useGenStore((s) => {
    const folder = s.folders.find((f) => f.session && f.session.id === id)?.id;
    return folder && s.assets.some((a) => a.folder === folder) ? folder : undefined;
  });
  const [renaming, setRenaming] = useState(false);
  useEffect(() => setRenaming(false), [id]);
  if (!id) return null;

  const name = session?.name ?? tab?.name ?? 'Session';
  const meta = [
    session ? projectLabelOf(session) : tab?.project,
    machineNameOf(deviceId),
    branch,
    tab && awayOf(tab)?.toLowerCase(),
  ].filter(Boolean);
  return (
    <PhoneBar
      corner
      up={{ label: `${name}. Back to the sessions`, go: () => showLayer(1), apart: renaming }}
      mark={session && !renaming && <StatusMark session={session} />}
      title={
        session && renaming ? (
          <InlineSessionName sessionId={id} name={session.name} fw={600} onDone={() => setRenaming(false)} />
        ) : (
          name
        )
      }
      meta={meta.join(' · ')}
    >
      <PresenceStack sessionId={id} />
      {!isLinesSession(session) && <QuickButton phone />}
      {plan && (
        <PhoneIconButton
          label={plan.state === 'waiting' ? 'Plan, waiting for you' : 'Plan'}
          onClick={() => openPlan(id)}
        >
          <UnseenMark on={plan.state === 'waiting'}>
            <IconFileText size={18} />
          </UnseenMark>
        </PhoneIconButton>
      )}
      {designs && (
        <PhoneIconButton label={withUnseen('Designs', unseen)} onClick={() => openDesigns({ sessionId: id, all: true })}>
          <UnseenMark on={unseen > 0}>
            <IconLayoutBoard size={18} />
          </UnseenMark>
        </PhoneIconButton>
      )}
      {assetsEnabled && made && (
        <PhoneIconButton
          label="Assets"
          onClick={() => {
            const app = useStore.getState();
            app.setAssetsOpen(true, made);
            app.setPhoneView('sessions');
          }}
        >
          <IconLayoutGrid size={18} />
        </PhoneIconButton>
      )}
      {session && <SessionActions sessionId={id} onRename={() => setRenaming(true)} />}
    </PhoneBar>
  );
}

function SessionActions({ sessionId, onRename }: { sessionId: string; onRename: () => void }) {
  const session = useStore((s) => s.sessions[sessionId]);
  const liveSpend = useStore((s) => s.turnSpend[sessionId]);
  const guest = useStore((s) => s.access !== null);
  const canRename = useCanOnSession(sessionId, 'manageSessions') && !session?.readOnly && !isLinesSession(session);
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
          {!guest && SHARING_ENABLED && !isLinesSession(session) && (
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
