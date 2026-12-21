import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Code,
  Collapse,
  Divider,
  Group,
  Loader,
  Menu,
  Paper,
  Popover,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useClipboard } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDots,
  IconFolder,
  IconGitBranch,
  IconInfoCircle,
  IconLogin,
  IconPencil,
  IconPlayerPlay,
  IconPlayerStopFilled,
  IconShare,
  IconPlayerSkipForward,
  IconRefresh,
} from '@tabler/icons-react';
import {
  findWorktree,
  hasEstimatedSpend,
  isSessionActive,
  isSessionInterruptible,
  isStudio,
  type BackgroundTaskInfo,
} from '@lines/shared';
import { useStore } from '../store';
import { formatDuration, formatSpendUsd, skippableFailedStep } from '../lib/format';
import { backgroundTaskOrigins, type BackgroundTaskOrigin } from '../lib/transcript';
import { useIsPhone } from '../lib/layout';
import { useStepResolver } from '../lib/useStepResolver';
import { send } from '../ws';
import { Transcript } from './Transcript';
import { transcriptHasMore } from '../lib/transcriptPage';
import { clearTranscriptPageInFlight, requestTranscriptPage } from '../lib/transcriptBackfill';
import { Composer } from './Composer';
import { ConversationPanel } from './ConversationPanel';
import { InlineSessionName } from './InlineSessionName';
import { OfflineQueuedMessages, QueuedMessages, SendingMessages, SteeringMessages } from './QueuedMessages';
import { WorkflowStepper } from './WorkflowStepper';
import { PackagePanel } from './workflow/PackagePanel';
import { StudioConceptQuestion } from './workflow/WorkflowChoices';
import { NewSessionPicker } from './NewSessionPicker';
import pickerStyles from './NewSessionPicker.module.css';
import { showsNewSessionView } from '../lib/recentWorkflows';
import { ShareModal } from './ShareModal';
import { DesignToggle, KubiSplit, useKubiOrigin } from './KubiPane';
import { designPaneAvailable } from '../lib/kubiEmbed';
import { useKubiRequests } from '../lib/kubiRequests';
import { MachineDot } from './MachineDot';
import { PresenceStack } from './PresenceStack';
import { linkedMachineHealth } from '../lib/machineHealth';
import { PRESET_COPY } from '../lib/shares';
import {
  useCanOnSession,
  useIsGuestOnSession,
  useClaudeLoginNeeded,
  useSessionMachine,
  useSessionMachineHealth,
} from '../lib/can';
import { SHARING_ENABLED } from '../lib/shares';
import { rememberedDeviceId } from '../lib/storage';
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

  // Layout only: what the header can hold at 390px. Never a second decision
  // path — both branches call the same handlers.
  const isPhone = useIsPhone();
  // Header title swapped in place for an input (double-click on desktop, "Rename"
  // in the phone menu). Same gate as the sidebar row's archive.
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
  const deviceId = rememberedDeviceId();
  // Named in the modal title, so "share the whole machine" says which machine.
  const machineName = devices?.find((d) => d.id === deviceId)?.name ?? null;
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
          onDoubleClick={canRename && !isPhone ? () => setRenaming(true) : undefined}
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
  const shareButton = (
    <>
      {/* Owner only: sharing somebody else's session is not a grant anyone
          holds, and there is no storage to record a grant in a local install. */}
      {!access && SHARING_ENABLED && (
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
        <Divider />
        <Group px="md" py={6} gap="xs" wrap="nowrap" bg="var(--mantine-color-default-hover)">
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
      </>
    )}
    <Divider />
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
      <NewSessionPicker session={session} onEditWorkflows={onEditWorkflows} />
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
    {/* The live truth about work that outlived the turn. The transcript keeps its
        own task rows, but those are a record — this strip is what a page reload
        rebuilds from, and what tells you the session is not as idle as it reads.
        A background agent can sit running for minutes before its first nested
        message lands, so the description is the only thing to show. */}
    {!!session.backgroundTasks?.length && (
      <BackgroundTasksStrip sessionId={sessionId} tasks={session.backgroundTasks} />
    )}
    <SteeringMessages session={session} />
    <QueuedMessages session={session} />
    <OfflineQueuedMessages session={session} />
    <SendingMessages session={session} />
    {workflow && session.workflow && <PackagePanel key={session.id+'/'+workflow.id} session={session} workflow={workflow} />}
    {/* A read-only session keeps its composer: it shows why and offers the dev copy. */}
    {inConversation && !session.readOnly ? (
      <ConversationPanel session={session} />
    ) : (
      <Composer session={session} />
    )}
    </>
  );
  const shareModal = sharing && deviceId && (
    <ShareModal
      opened={sharing}
      onClose={() => setSharing(false)}
      deviceId={deviceId}
      machineName={machineName}
      session={{ id: session.id, name: session.name }}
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
      </>
    );
  }

  return (
    // Stable hooks (session-view, transcript, composer, question-card) for the
    // Design pane's capture of the real UI: a selector to capture, and the layer
    // names Kubi gives the parts.
    <Stack gap={0} h="100%" data-testid="session-view">
      {/* One line at any width: the name side shrinks and ellipsizes, the
          trailing actions never wrap under it. */}
      <Group px="md" py={8} justify="space-between" wrap="nowrap" data-testid="session-header">
        <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
          {headerLeft}
        </Group>
        <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
          <PresenceStack sessionId={sessionId} />
          {/* Phone: the share button and the cost read-out do not fit beside
              a session name at 390px, so they fold into one menu. Same actions,
              same handlers — a second decision path here is how the two would
              drift. */}
          {isPhone ? (
            // No focus return: it would land on the ⋯ button after "Rename" and
            // blur (so commit) the input that just took focus.
            <Menu position="bottom-end" width={220} withinPortal returnFocus={false}>
              <Menu.Target>
                <ActionIcon variant="subtle" color="gray" size="sm" aria-label="Session actions">
                  <IconDots size={16} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                {liveSpend ? (
                  <Menu.Label>this turn {formatSpendUsd(liveSpend.costUsd, true)}</Menu.Label>
                ) : (
                  session.lastCostUsd != null && (
                    <Menu.Label>
                      last turn{' '}
                      {formatSpendUsd(session.lastCostUsd, hasEstimatedSpend(session.costByModel))}
                    </Menu.Label>
                  )
                )}
                {canRename && (
                  <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setRenaming(true)}>
                    Rename
                  </Menu.Item>
                )}
                {!access && SHARING_ENABLED && (
                  <Menu.Item leftSection={<IconShare size={14} />} onClick={() => setSharing(true)}>
                    Share session
                  </Menu.Item>
                )}
              </Menu.Dropdown>
            </Menu>
          ) : (
            <>
          {liveSpend ? (
            <Text size="xs" c="dimmed">
              this turn {formatSpendUsd(liveSpend.costUsd, true)}
            </Text>
          ) : (
            session.lastCostUsd != null && (
              <Text size="xs" c="dimmed">
                last turn {formatSpendUsd(session.lastCostUsd, hasEstimatedSpend(session.costByModel))}
              </Text>
            )
          )}
          {designAvailable && <DesignToggle open={false} onClick={() => setDesignOpen(true)} />}
          {shareButton}
            </>
          )}
        </Group>
      </Group>
      {conversation}
      {shareModal}
    </Stack>
  );
}

/**
 * Live background tasks as one collapsed line in the composer column: the lone
 * task's description (or "N background tasks") plus Stop all. Expands into a
 * row per task — kind, elapsed time, its own Stop — and each row opens a
 * details popover: what the task runs, the model's stated reason, and a jump to
 * the launching tool card. The details are derived from loaded transcript
 * events (see backgroundTaskOrigins) and degrade to the description while the
 * task's start is still paging in. Every Stop is hidden from a guest without
 * `interrupt`.
 */
function BackgroundTasksStrip({ sessionId, tasks }: { sessionId: string; tasks: BackgroundTaskInfo[] }) {
  const canStop = useCanOnSession(sessionId, 'interrupt');
  const events = useStore((s) => s.transcripts[sessionId]);
  const [expanded, setExpanded] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Minute granularity is all the rows show.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const idsKey = tasks.map((t) => t.id).join();
  const origins = useMemo(
    () => backgroundTaskOrigins(events ?? [], tasks),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on ids; type is fixed per id
    [events, idsKey],
  );
  const stopAll = () => send({ type: 'stopBackgroundTasks', sessionId });

  return (
    <Stack gap={0} maw={920} mx="auto" w="100%" px="md" pb={4}>
      <Paper withBorder radius="md">
        <Group justify="space-between" wrap="nowrap" px="xs" py={4} gap="xs">
          <UnstyledButton
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
            style={{ minWidth: 0, flex: 1 }}
          >
            <Group gap={6} wrap="nowrap">
              <Loader size={12} />
              <Text size="xs" c="dimmed" truncate style={{ minWidth: 0 }}>
                {tasks.length === 1 ? tasks[0].description : `${tasks.length} background tasks`}
              </Text>
              {expanded ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
            </Group>
          </UnstyledButton>
          {canStop && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              leftSection={<IconPlayerStopFilled size={10} />}
              onClick={stopAll}
            >
              {tasks.length > 1 ? 'Stop all' : 'Stop'}
            </Button>
          )}
        </Group>
        <Collapse expanded={expanded}>
          <Stack gap={2} px="xs" py={4} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
            {tasks.map((t) => (
              <BackgroundTaskRow
                key={t.id}
                sessionId={sessionId}
                task={t}
                origin={origins.get(t.id) ?? { kind: t.type }}
                now={now}
                canStop={canStop}
                opened={openId === t.id}
                onOpenChange={(o) => setOpenId(o ? t.id : null)}
              />
            ))}
          </Stack>
        </Collapse>
      </Paper>
    </Stack>
  );
}

/** "<1m" / "3m" / "1h 5m" — the strip ticks every 30s, so seconds would lie. */
function elapsedLabel(ms: number): string {
  return ms < 60_000 ? '<1m' : formatDuration(ms).replace(/ \d+s$/, '');
}

/** One task in the expanded strip, with its details popover. */
function BackgroundTaskRow({
  sessionId,
  task,
  origin,
  now,
  canStop,
  opened,
  onOpenChange,
}: {
  sessionId: string;
  task: BackgroundTaskInfo;
  origin: BackgroundTaskOrigin;
  now: number;
  canStop: boolean;
  opened: boolean;
  onOpenChange: (opened: boolean) => void;
}) {
  const elapsed = origin.startedAt != null ? elapsedLabel(Math.max(0, now - origin.startedAt)) : null;
  const stop = () => send({ type: 'stopBackgroundTasks', sessionId, taskId: task.id });
  const known = origin.runs != null || origin.reason != null || origin.seq != null;
  const isBash = origin.kind === 'Bash';
  return (
    <Popover
      opened={opened}
      onChange={onOpenChange}
      width="min(360px, calc(100vw - 2rem))"
      position="top"
      withArrow
      shadow="md"
    >
      <Popover.Target>
        <Group wrap="nowrap" gap={6}>
          <UnstyledButton
            onClick={() => onOpenChange(!opened)}
            style={{ flex: 1, minWidth: 0 }}
            aria-label={`Details for ${task.description}`}
          >
            <Group wrap="nowrap" gap={6}>
              <Badge size="xs" variant="light" style={{ flexShrink: 0 }}>
                {origin.kind}
              </Badge>
              <Text size="xs" truncate style={{ flex: 1, minWidth: 0 }}>
                {task.description}
              </Text>
              {elapsed && (
                <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
                  {elapsed}
                </Text>
              )}
            </Group>
          </UnstyledButton>
          <ActionIcon
            size="xs"
            variant="subtle"
            color="gray"
            aria-label={`About ${task.description}`}
            onClick={() => onOpenChange(!opened)}
          >
            <IconInfoCircle size={12} />
          </ActionIcon>
          {canStop && (
            <ActionIcon
              size="xs"
              variant="subtle"
              color="gray"
              aria-label={`Stop ${task.description}`}
              onClick={stop}
            >
              <IconPlayerStopFilled size={10} />
            </ActionIcon>
          )}
        </Group>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap={6}>
          <Group gap={6} wrap="nowrap" align="flex-start">
            <Badge size="xs" variant="light" style={{ flexShrink: 0 }}>
              {origin.kind}
            </Badge>
            <Text size="xs" fw={600} lineClamp={2} style={{ flex: 1, minWidth: 0 }}>
              {task.description}
            </Text>
          </Group>
          {elapsed && (
            <Text size="xs" c="dimmed">
              started {elapsed} ago
            </Text>
          )}
          {!known && (
            <Text size="xs" c="dimmed">
              Details unavailable — start of this task isn&apos;t loaded yet
            </Text>
          )}
          {origin.runs != null && (
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                Runs
              </Text>
              {isBash ? (
                <Code block fz="xs" style={{ maxHeight: 120, overflow: 'auto' }}>
                  {origin.runs}
                </Code>
              ) : (
                <Text size="xs" lineClamp={4}>
                  {origin.runs}
                </Text>
              )}
            </Stack>
          )}
          {origin.reason != null && (
            <Stack gap={2}>
              <Text size="xs" c="dimmed">
                Why
              </Text>
              <Text size="xs" fs="italic" c="dimmed" lineClamp={4}>
                {origin.reason}
              </Text>
            </Stack>
          )}
          {(origin.seq != null || canStop) && (
            <Group justify="space-between" wrap="nowrap">
              {origin.seq != null ? (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => {
                    useStore.getState().jumpToTranscript(sessionId, origin.seq!, origin.toolUseId);
                    onOpenChange(false);
                  }}
                >
                  Show in transcript
                </Button>
              ) : (
                <span />
              )}
              {canStop && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  leftSection={<IconPlayerStopFilled size={10} />}
                  onClick={stop}
                >
                  Stop
                </Button>
              )}
            </Group>
          )}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
