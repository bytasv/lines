import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActionIcon, Alert, Badge, Box, Button, Divider, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconCheck,
  IconFolder,
  IconGitBranch,
  IconLogin,
  IconPlayerPlay,
  IconShare,
  IconPlayerSkipForward,
  IconRefresh,
} from '@tabler/icons-react';
import { findWorktree, isSessionActive, isSessionInterruptible, isStudio, type TranscriptEvent } from '@lines/shared';
import { useStore } from '../store';
import { skippableFailedStep, turnCostLabel } from '../lib/format';
import { useIsPhone } from '../lib/layout';
import { useStepResolver } from '../lib/useStepResolver';
import { send } from '../ws';
import { Transcript } from './Transcript';
import { transcriptHasMore } from '../lib/transcriptPage';
import { clearTranscriptPageInFlight, requestTranscriptPage } from '../lib/transcriptBackfill';
import { pendingPermissions } from '../lib/pendingPermissions';
import { Composer } from './Composer';
import { ConversationPanel } from './ConversationPanel';
import { InlineSessionName } from './InlineSessionName';
import { PermissionPrompt } from './PermissionPrompt';
import { OfflineQueuedMessages, QueuedMessages, SendingMessages, SteeringMessages } from './QueuedMessages';
import { WorkflowStepper } from './WorkflowStepper';
import { PackagePanel } from './workflow/PackagePanel';
import { StudioConceptQuestion } from './workflow/WorkflowChoices';
import { NewSessionPicker } from './NewSessionPicker';
import pickerStyles from './NewSessionPicker.module.css';
import { showsNewSessionView } from '../lib/recentWorkflows';
import { SettingsModal } from './SettingsModal';
import { ShareSessionModal } from './ShareModal';
import { DesignToggle, KubiSplit, useKubiOrigin } from './KubiPane';
import { designPaneAvailable } from '../lib/kubiEmbed';
import { useKubiRequests } from '../lib/kubiRequests';
import { MachineDot } from './MachineDot';
import { PresenceStack } from './PresenceStack';
import { linkedMachineHealth } from '../lib/machineHealth';
import { PRESET_COPY } from '../lib/shares';
import {
  useCan,
  useCanOnSession,
  useIsGuestOnSession,
  useClaudeLoginNeeded,
  useSessionMachine,
  useSessionMachineHealth,
} from '../lib/can';
import { SHARING_ENABLED } from '../lib/shares';
import { useDevices } from '../lib/devices';
import { presetOfCaps } from '@lines/shared';

/** Past this, the wait is worth explaining and a manual re-send is offered. */
const SLOW_LOAD_MS = 8000;

/**
 * Stand-in for the transcript while its first load is outstanding. The reason
 * line follows the same precedence as the machine dot: the link, then the
 * bridge, then the worker — so a merely reconnecting link never reads "offline".
 */
function TranscriptLoading({
  health,
  ownerName,
  requestedAt,
  onRetry,
}: {
  health: ReturnType<typeof useSessionMachineHealth>;
  ownerName: string | null;
  requestedAt: number | null;
  onRetry: () => void;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (requestedAt == null) return;
    const t = setTimeout(() => setSlow(true), Math.max(0, requestedAt + SLOW_LOAD_MS - Date.now()));
    return () => clearTimeout(t);
  }, [requestedAt]);

  const reason = !health.connected
    ? `Connecting to ${ownerName ? `${ownerName}’s machine` : 'your machine'}…`
    : !health.bridgeAttached
      ? linkedMachineHealth(health).block
      : health.worker?.connected === false
        ? 'Machine’s worker is restarting…'
        : 'Loading transcript…';

  return (
    <Stack flex={1} mih={0} align="center" justify="center" gap="xs" px="md">
      <Group gap="xs" wrap="nowrap">
        <Loader size="sm" />
        <Text size="sm" c="dimmed">
          {reason}
        </Text>
      </Group>
      {slow && health.connected && (
        <>
          <Text size="xs" c="dimmed" ta="center" maw={420}>
            Taking longer than usual — the machine may be waking from sleep or the transcript is large.
          </Text>
          <Button size="compact-xs" variant="light" leftSection={<IconRefresh size={12} />} onClick={onRetry}>
            Retry
          </Button>
        </>
      )}
    </Stack>
  );
}

/**
 * A phone's pending permission, between the queue and the composer: the newest
 * one nobody has answered, which is also the one a spoken "yes" answers. Its row
 * in the transcript is empty meanwhile, except for a guest who may not approve
 * (see PermissionPrompt).
 */
function PermissionDock({ sessionId, events }: { sessionId: string; events: TranscriptEvent[] | undefined }) {
  const canApprove = useCan('approvePermissions');
  const [newest, ...rest] = useMemo(() => pendingPermissions(events ?? []), [events]);
  if (!canApprove || !newest) return null;
  return (
    <div className="lines-transcript-column" style={{ flexShrink: 0, marginBottom: 8 }}>
      <PermissionPrompt key={newest.requestId} sessionId={sessionId} data={newest} docked={{ more: rest.length }} />
    </div>
  );
}

const designOpenKey = (sessionId: string) => `lines.designPane.${sessionId}`;

/** Whether the Design pane was left open in this session (this browser). */
function readDesignOpen(sessionId: string): boolean {
  try {
    return localStorage.getItem(designOpenKey(sessionId)) === '1';
  } catch {
    return false;
  }
}

function writeDesignOpen(sessionId: string, open: boolean): void {
  try {
    if (open) localStorage.setItem(designOpenKey(sessionId), '1');
    else localStorage.removeItem(designOpenKey(sessionId));
  } catch {
    /* not kept: the pane opens closed after a reload */
  }
}

export function SessionView({ sessionId, onEditWorkflows }: { sessionId: string; onEditWorkflows: () => void }) {
  const session = useStore((s) => s.sessions[sessionId]);
  // While a turn runs, its live estimate stands in for the last settled turn.
  const liveSpend = useStore((s) => s.turnSpend[sessionId]);
  // Null on your own machine. Present means this session is somebody else's, and
  // the header says so — typing into a colleague's laptop unaware is the failure
  // this exists to prevent.
  const access = useStore((s) => s.access);
  const [sharing, setSharing] = useState(false);
  const [managingConnections, setManagingConnections] = useState(false);
  // Conversation mode follows the selected session; its panel stands in for the composer.
  const inConversation = useStore((s) => s.conversation !== null && s.selectedSessionId === sessionId);
  const remote = useSessionMachine(sessionId);
  // The dot in this header describes the session's *own* machine, so a shared
  // session on a dead laptop is obvious before you type into it.
  const health = useSessionMachineHealth(sessionId);
  const devices = useDevices((d) => d.devices);
  const primaryDeviceId = useStore((s) => s.primaryDeviceId);
  const events = useStore((s) => s.transcripts[sessionId]);
  const loaded = useStore((s) => s.transcriptLoaded[sessionId]);
  // Own workflows first, then shared ones: a run of someone else's published
  // workflow gets its stepper too. The same lookup the composer uses.
  const { findWorkflow, resolveStepContent } = useStepResolver();
  const loggedOut = useClaudeLoginNeeded();
  const openLoginModal = useStore((s) => s.openLoginModal);
  const connected = useStore((s) => s.connectionStatus === 'connected');
  const projects = useStore((s) => s.projects);
  const clipboard = useClipboard({ timeout: 1500 });

  // Gated on the session's own link: `send` drops a non-prompt message on a dead
  // link, and with `loaded` still unset nothing would ever re-send it — the
  // transcript stayed blank until the session was re-picked. Keying on
  // `connected` re-sends on every reconnect instead.
  const [requestedAt, setRequestedAt] = useState<number | null>(null);
  useEffect(() => {
    setRequestedAt(null);
  }, [sessionId]);
  // The tail page only (`page: {}`): a long transcript as one frame kept a phone
  // on "Loading transcript…" for the whole download and parse. The backfill
  // below pulls the rest.
  useEffect(() => {
    if (loaded || !health.connected) return;
    if (send({ type: 'loadTranscript', sessionId, page: {} })) setRequestedAt(Date.now());
  }, [sessionId, loaded, health.connected]);
  const retryLoad = () => {
    if (send({ type: 'loadTranscript', sessionId, page: {} })) setRequestedAt(Date.now());
  };
  // Background backfill: one older page at a time until the cache reaches the
  // file's floor, so find-in-page, search jumps and rewind see the whole history.
  // Each reply moves the first seq, which re-runs this for the next page. Only the
  // open session backfills; others page in when opened.
  const floor = useStore((s) => s.transcriptFloor[sessionId]);
  const firstSeq = events?.[0]?.seq;
  const hasMore = transcriptHasMore(events, floor);
  useEffect(() => {
    if (!health.connected) {
      clearTranscriptPageInFlight(sessionId);
      return;
    }
    if (!loaded || !hasMore || firstSeq === undefined) return;
    requestTranscriptPage(sessionId, firstSeq);
  }, [sessionId, loaded, health.connected, hasMore, firstSeq]);

  // A phone's header is a bar of the shell's (SessionBar): it has to stand over a
  // session that will not load, too. What is left here is the conversation.
  const isPhone = useIsPhone();
  // Header title swapped in place for an input on a double-click. Same gate as
  // the sidebar row's archive.
  const canRename = useCanOnSession(sessionId, 'manageSessions') && !session?.readOnly;
  const [renaming, setRenaming] = useState(false);
  useEffect(() => setRenaming(false), [sessionId]);
  // The new-session picker's gate inputs: anything on its way in (sending, or
  // held for a reconnect) means the session is no longer empty.
  const canCreate = useCanOnSession(sessionId, 'createSessions');
  const guest = useIsGuestOnSession(sessionId);
  const sending = useStore((s) => (s.sendingPrompts[sessionId]?.length ?? 0) > 0);
  const offlineQueued = useStore((s) => s.queuedPrompts.some((q) => q.sessionId === sessionId));
  // The Design pane (KubiPane): open or closed per session, kept across reloads.
  // Read for the session being rendered, never carried over from the last one:
  // the pane mounts fresh per session (keyed), so the guard's baseline is
  // always this session's.
  const kubi = useKubiOrigin();
  const [designState, setDesignState] = useState(() => ({ sessionId, open: readDesignOpen(sessionId) }));
  const designOpen = designState.sessionId === sessionId ? designState.open : readDesignOpen(sessionId);
  const setDesignOpen = useCallback(
    (open: boolean) => {
      writeDesignOpen(sessionId, open);
      setDesignState({ sessionId, open });
    },
    [sessionId],
  );
  // canRename already folds in read-only sessions, and is the `manageSessions`
  // cap a guest has only with Full access: theirs is the owner's document.
  const designAvailable = !!session && designPaneAvailable({ kubiOrigin: kubi, isPhone, canManage: canRename });
  // The agent asked to draw or read here: the pane opens itself, and its hook
  // claims the request (lib/kubiRequests.ts). Without the pane nothing claims it,
  // and the bridge tells the agent so.
  const designRequested = useKubiRequests(sessionId).length > 0;
  useEffect(() => {
    if (designRequested && designAvailable) setDesignOpen(true);
  }, [designRequested, designAvailable, setDesignOpen]);

  if (!session) return null;
  const paneOpen = designOpen && designAvailable;
  // Nothing has happened here yet: offer the workflows in place of the empty
  // transcript. Stays up while a picked workflow waits for its first prompt.
  const showPicker =
    canCreate &&
    showsNewSessionView(session, { loaded: !!loaded, events: events?.length ?? 0, sending, offlineQueued });
  // Both halves matter: the server says a sign-in is required, and the client
  // still is signed out — so a re-login elsewhere retires the button with no
  // server sweep.
  const needsSignIn = session.errorKind === 'auth' && loggedOut;
  // A failed workflow step can be skipped instead of retried — the same Approve
  // the stepper sends, offered where the failure is actually reported.
  const skipStep = skippableFailedStep(session, resolveStepContent);
  // An inline snapshot (a guest's own workflow) wins: it is not in any library here.
  const workflow = session.workflow
    ? (session.workflow.def ?? findWorkflow(session.workflow.workflowId))
    : undefined;
  const state = session.workflow;
  const choosingConcept =
    !guest &&
    !session.readOnly &&
    isStudio(workflow) &&
    state?.started &&
    state.stepIndex === 0 &&
    state.stepStatuses[0] === 'waiting-approval' &&
    !state.stepFailure &&
    !state.advancing &&
    !isSessionInterruptible(session.status);
  // Keep the stepper's confirmation when work is still running in the background.
  const approvalInQuestion = !!choosingConcept && !session.backgroundTasks?.length && !state?.stepGoal;
  // A work-tree session is confined to that checkout, which the path alone doesn't
  // say — the branch is what makes it identifiable at a glance.
  const worktree = findWorktree(projects, session.cwd)?.worktree;
  const turnCost = turnCostLabel(session, liveSpend);
  // The bar below names the machine hosting this session as the switcher does, not
  // its owner: one person can share several machines.
  const hostDeviceId = remote.deviceId ?? primaryDeviceId;
  const hostMachineName = devices?.find((d) => d.id === hostDeviceId)?.name ?? null;

  const headerLeft = (
    <>
      {/* Ahead of the name, where the path used to trail it: this is the one
          control in the header, and a leading icon reads as one. The path itself
          is noise — a managed work tree's is long and says nothing the branch
          doesn't — but it stays one click away, since it is what you paste into a
          terminal to get there. */}
      <Tooltip
        label={clipboard.copied ? 'Copied' : `${session.cwd} — click to copy`}
        openDelay={200}
        multiline
        maw={420}
        styles={{ tooltip: { wordBreak: 'break-all' } }}
      >
        <ActionIcon
          variant="subtle"
          color="gray"
          size="sm"
          aria-label="Copy working directory"
          onClick={() => clipboard.copy(session.cwd)}
        >
          {clipboard.copied ? <IconCheck size={13} /> : <IconFolder size={13} />}
        </ActionIcon>
      </Tooltip>
      {renaming ? (
        <InlineSessionName
          sessionId={sessionId}
          name={session.name}
          fw={600}
          onDone={() => setRenaming(false)}
        />
      ) : (
        <Text
          fw={600}
          size="sm"
          truncate
          style={{ minWidth: 0 }}
          onDoubleClick={canRename ? () => setRenaming(true) : undefined}
        >
          {session.name}
        </Text>
      )}
      {worktree && (
        <Group gap={3} wrap="nowrap" c="dimmed" style={{ flexShrink: 0 }}>
          <IconGitBranch size={12} />
          <Text size="xs">{worktree.branch ?? 'detached'}</Text>
        </Group>
      )}
    </>
  );
  // Owner only: sharing somebody else's session is not a grant anyone holds, and
  // there is no storage to record a grant in a local install.
  const canShare = !access && SHARING_ENABLED;
  const shareButton = (
    <>
      {canShare && (
        <Tooltip label="Share this session" withArrow>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label="Share this session"
            onClick={() => setSharing(true)}
          >
            <IconShare size={14} />
          </ActionIcon>
        </Tooltip>
      )}
    </>
  );
  const conversation = (
    <>
    {/* A persistent bar, not a toast: which machine a session runs on, and what
        you may do there, has to be true for as long as you are looking at it.
        Deliberately not one of the global banners — those keep their own
        "exactly one at a time" precedence for the primary machine. */}
    {(access || remote.isRemote) && (
      <>
        {!isPhone && <Divider />}
        <Box py={6} bg="var(--mantine-color-default-hover)">
          <Group gap="xs" wrap="nowrap" className="lines-transcript-column">
            <MachineDot
              health={linkedMachineHealth({
                bridgeAttached: health.bridgeAttached,
                worker: health.worker,
                storage: health.storage,
              })}
            />
            <Text size="xs" c="dimmed">
              Running on{' '}
              {hostMachineName ??
                `${remote.ownerProfile?.name ?? access?.ownerProfile?.name ?? access?.ownerProfile?.email ?? 'another person'}’s machine`}
            </Text>
            {access && (
              <Badge size="xs" variant="light" color="gray">
                {presetOfCaps(access.caps, access.scope)
                  ? PRESET_COPY[presetOfCaps(access.caps, access.scope)!].label
                  : 'custom access'}
              </Badge>
            )}
          </Group>
        </Box>
      </>
    )}
    {!isPhone && <Divider />}
    {(showPicker || (workflow && session.workflow)) && (
      <div className={showPicker ? pickerStyles.stepperSlot : undefined}>
        {workflow && session.workflow && (
          <WorkflowStepper session={session} workflow={workflow} approvalInQuestion={approvalInQuestion} />
        )}
      </div>
    )}
    {session.status === 'error' && session.errorMessage && (
      <Alert color="red" icon={<IconAlertTriangle size={16} />} className="lines-transcript-column" my="sm" py={6}>
        <Group gap="sm" wrap="nowrap" justify="space-between">
          <Text size="xs">{session.errorMessage}</Text>
          <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
            {needsSignIn && (
              <Button
                size="compact-xs"
                color="red"
                leftSection={<IconLogin size={12} />}
                onClick={openLoginModal}
              >
                Sign in
              </Button>
            )}
            {skipStep !== null && (
              <Button
                size="compact-xs"
                variant="light"
                color="red"
                leftSection={<IconPlayerSkipForward size={12} />}
                // ws.ts silently drops non-prompt messages on a closed socket.
                disabled={!connected}
                onClick={() => send({ type: 'workflowApprove', sessionId, stepIndex: skipStep })}
              >
                Skip step
              </Button>
            )}
            <Button
              size="compact-xs"
              variant="light"
              color="red"
              leftSection={<IconRefresh size={12} />}
              onClick={() => send({ type: 'retryTurn', sessionId })}
            >
              Retry
            </Button>
          </Group>
        </Group>
      </Alert>
    )}
    {session.interruptedAt && !isSessionActive(session.status) && session.status !== 'error' && (
      <Alert color="yellow" icon={<IconPlayerPlay size={16} />} m="md" py={6}>
        <Group gap="sm" wrap="nowrap" justify="space-between">
          <Text size="xs">
            This session was interrupted mid-task when the app closed. The agent can pick up where it left off.
          </Text>
          <Button
            size="compact-xs"
            variant="light"
            color="yellow"
            style={{ flexShrink: 0 }}
            onClick={() => send({ type: 'continueTurn', sessionId })}
          >
            Continue
          </Button>
        </Group>
      </Alert>
    )}
    {/* Only while there is nothing cached to show: a reconnect reload keeps
        the transcript on screen. Without this gate an unloaded session claimed
        "Send a prompt to start." — indistinguishable from a dead one. */}
    {!loaded && !events?.length ? (
      <TranscriptLoading
        health={health}
        ownerName={remote.isRemote ? (remote.ownerProfile?.name ?? null) : null}
        requestedAt={requestedAt}
        onRetry={retryLoad}
      />
    ) : showPicker ? (
      <NewSessionPicker
        session={session}
        onEditWorkflows={onEditWorkflows}
        onManageConnections={() => setManagingConnections(true)}
      />
    ) : (
      <Transcript
        sessionId={sessionId}
        events={events ?? []}
        stepCount={workflow?.steps.length}
        renderWorkflowQuestion={choosingConcept ? (items) => (
          <StudioConceptQuestion
            session={session}
            items={items}
            approvalInQuestion={approvalInQuestion}
            connected={remote.isRemote ? health.connected : connected}
          />
        ) : undefined}
      />
    )}
    <SteeringMessages session={session} />
    <QueuedMessages session={session} />
    <OfflineQueuedMessages session={session} />
    <SendingMessages session={session} />
    {workflow && session.workflow && <PackagePanel key={session.id+'/'+workflow.id} session={session} workflow={workflow} />}
    {isPhone && <PermissionDock sessionId={sessionId} events={events} />}
    {/* A read-only session keeps its composer: it shows why and offers the dev copy. */}
    {inConversation && !session.readOnly ? (
      <ConversationPanel session={session} />
    ) : (
      <Composer session={session} />
    )}
    </>
  );
  const shareModal = sharing && <ShareSessionModal session={session} onClose={() => setSharing(false)} />;
  // Here rather than in the picker, which unmounts while a reconnect reloads the
  // session and would take a half-typed token with it.
  const connectionsModal = (
    <SettingsModal
      opened={managingConnections}
      onClose={() => setManagingConnections(false)}
      initialSection="connections"
    />
  );

  if (paneOpen && kubi) {
    return (
      <>
        <KubiSplit
          key={sessionId}
          session={session}
          origin={kubi}
          headerLeft={headerLeft}
          // No "last turn $" here: the row is the pane's; the composer still shows the session cost.
          headerActions={
            <>
              <PresenceStack sessionId={sessionId} />
              {shareButton}
            </>
          }
          conversation={conversation}
          onClose={() => setDesignOpen(false)}
        />
        {shareModal}
        {connectionsModal}
      </>
    );
  }

  return (
    // Stable hooks (session-view, transcript, composer, question-card) for the
    // Design pane's capture of the real UI: a selector to capture, and the layer
    // names Kubi gives the parts.
    <Stack gap={0} h="100%" data-testid="session-view">
      {/* One line at any width: the name side shrinks and ellipsizes, the
          trailing actions never wrap under it. It shares the transcript's column;
          the -4px margins put the outer icons, not their button boxes, on its edges. */}
      {!isPhone && (
        <Group
          className="lines-transcript-column"
          py={8}
          justify="space-between"
          wrap="nowrap"
          data-testid="session-header"
        >
          <Group gap="xs" wrap="nowrap" ml={-4} style={{ flex: 1, minWidth: 0 }}>
            {headerLeft}
          </Group>
          <Group gap="xs" wrap="nowrap" mr={canShare ? -4 : undefined} style={{ flexShrink: 0 }}>
            <PresenceStack sessionId={sessionId} />
            {turnCost && (
              <Text size="xs" c="dimmed">
                {turnCost}
              </Text>
            )}
            {designAvailable && <DesignToggle open={false} onClick={() => setDesignOpen(true)} />}
            {shareButton}
          </Group>
        </Group>
      )}
      {conversation}
      {shareModal}
      {connectionsModal}
    </Stack>
  );
}
