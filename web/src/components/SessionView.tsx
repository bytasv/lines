import { useCallback, useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import {
  IconAlertTriangle,
  IconGitBranch,
  IconLogin,
  IconPhoto,
  IconPlayerPlay,
  IconShare,
  IconPlayerSkipForward,
  IconRefresh,
} from '@tabler/icons-react';
import {
  findWorktree,
  isLinesSession,
  isSessionActive,
  isSessionInterruptible,
  isStudio,
  waitsForUser,
} from '@lines/shared';
import { useStore } from '../store';
import { skippableFailedStep, turnCostLabel } from '../lib/format';
import { isPhoneDevice, useIsPhone } from '../lib/layout';
import { useStepResolver } from '../lib/useStepResolver';
import { send } from '../ws';
import { Transcript } from './Transcript';
import { useTranscriptLoad } from '../lib/useTranscriptLoad';
import { Composer } from './Composer';
import { ConversationPanel } from './ConversationPanel';
import { InlineSessionName } from './InlineSessionName';
import { PermissionDock } from './PermissionDock';
import { OfflineQueuedMessages, QueuedMessages, SendingMessages, SteeringMessages } from './QueuedMessages';
import { WorkflowStepper } from './WorkflowStepper';
import { PackagePanel } from './workflow/PackagePanel';
import { StudioConceptQuestion } from './workflow/WorkflowChoices';
import { SuggestedReplies } from './SuggestedReplies';
import { ConfirmModal } from './ConfirmModal';
import { NewSessionPicker } from './NewSessionPicker';
import pickerStyles from './NewSessionPicker.module.css';
import { showsNewSessionView } from '../lib/recentWorkflows';
import { SessionNotice } from './SessionNotice';
import { SettingsModal } from './SettingsModal';
import { ShareSessionModal } from './ShareModal';
import { useDesignsOffered } from './DesignPreview';
import { DesignPane, DesignToggle, useKubiOrigin } from './KubiPane';
import { PaneSplit, PaneToggles } from './PaneSplit';
import { PhonePlan, PlanDock, PlanPane, PlanToggle } from './PlanPane';
import { UnseenMark, withUnseen } from './UnseenMark';
import { designPaneAvailable, showsDesignToggle } from '../lib/kubiEmbed';
import { openDesigns } from '../lib/kubiPreview';
import { useKubiHost } from '../lib/kubiHosts';
import { useKubiRequests } from '../lib/kubiRequests';
import { closePane, dismissPlan } from '../lib/planActions';
import { shouldAutoOpenPlan } from '../lib/planFocus';
import {
  notePlanShown,
  openPlan,
  planClosed,
  planShown,
  setPaneView,
  takeExpectedPlan,
  usePaneView,
} from '../lib/sessionPane';
import type { SessionPlan } from '../lib/sessionPlans';
import { useSessionPlans } from '../lib/useSessionPlans';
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
import { useAssetsEnabled, useGenStore, usePresses } from '../lib/gen';
import { AssetsPane, AssetsToggle, useSessionAssets } from './assets/AssetsPane';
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

/** Opens a plan that has just arrived beside the chat, when it may (lib/planFocus.ts). */
function usePlanAutoOpen(sessionId: string, latest: SessionPlan | undefined, designing: boolean) {
  const arrived = latest?.pending ? latest.requestId : null;
  useEffect(() => {
    if (!arrived) return;
    const open = () => {
      const gate = { phone: isPhoneDevice(), tabFocused: document.hasFocus(), designing };
      if (planShown(sessionId, arrived) || !shouldAutoOpenPlan({ ...gate, closed: false })) return;
      // Settled from the open Design pane: the plan is what was asked for there.
      const asked = takeExpectedPlan(sessionId);
      if (shouldAutoOpenPlan({ ...gate, closed: planClosed(sessionId) && !asked })) openPlan(sessionId);
    };
    open();
    // It came while the user was in another window: it opens when they are back.
    window.addEventListener('focus', open);
    return () => window.removeEventListener('focus', open);
  }, [sessionId, arrived, designing]);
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
  const [dialog, setDialog] = useState<'connections' | 'quick-replies' | 'transcript' | null>(null);
  // Conversation mode follows the selected session, unless it is with Lines; its panel stands in for the composer.
  const inConversation = useStore((s) => s.conversation?.sessionId === sessionId);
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

  const { requestedAt, retry: retryLoad } = useTranscriptLoad(sessionId);

  // A phone's header is a bar of the shell's (SessionBar): it has to stand over a
  // session that will not load, too. What is left here is the conversation.
  const isPhone = useIsPhone();
  // Header title swapped in place for an input on a double-click. Same gate as
  // the sidebar row's archive.
  const lines = isLinesSession(session);
  const canRename = useCanOnSession(sessionId, 'manageSessions') && !session?.readOnly && !lines;
  const [renaming, setRenaming] = useState(false);
  useEffect(() => setRenaming(false), [sessionId]);
  // The new-session picker's gate inputs: anything on its way in (sending, or
  // held for a reconnect) means the session is no longer empty.
  const canCreate = useCanOnSession(sessionId, 'createSessions');
  const guest = useIsGuestOnSession(sessionId);
  const canPrompt = useCanOnSession(sessionId, 'prompt');
  const promptNeedsApproval = useCanOnSession(sessionId, 'promptNeedsApproval') && guest;
  const suggestedReplies = useStore((s) => s.suggestedReplies);
  const quickReplies = useStore((s) => s.quickReplies);
  const onOpenFullReply = useCallback(() => {
    if (useStore.getState().claimQuickRepliesHint()) setDialog('quick-replies');
  }, []);
  /** The composer holds nothing to send. Unknown until it says so. */
  const [composerEmpty, setComposerEmpty] = useState(false);
  const sending = useStore((s) => (s.sendingPrompts[sessionId]?.length ?? 0) > 0);
  const offlineQueued = useStore((s) => s.queuedPrompts.some((q) => q.sessionId === sessionId));
  // The pane beside the chat, the plan, the assets or the design: kept per session, across reloads (lib/sessionPane.ts).
  const kubi = useKubiOrigin();
  const view = usePaneView(sessionId);
  const plans = useSessionPlans(sessionId);
  const latestPlan = plans.at(-1);
  usePlanAutoOpen(sessionId, latestPlan, session?.permissionMode === 'plan' && session.planDesign === true);
  const planOpen = !isPhone && view === 'plan' && !!latestPlan;
  const assets = useSessionAssets(sessionId);
  // Before the library is read, there is no saying whether it has any.
  const libraryLoaded = useGenStore((s) => s.libraryLoaded);
  const assetsEnabled = useAssetsEnabled();
  const hasAssets = assets.all.length + assets.running.length > 0;
  const assetsOpen = !isPhone && view === 'assets' && assetsEnabled && (hasAssets || !libraryLoaded);
  const latestPlanId = latestPlan?.requestId;
  useEffect(() => {
    if (planOpen && latestPlanId) notePlanShown(sessionId, latestPlanId);
  }, [planOpen, latestPlanId, sessionId]);
  // canRename already folds in read-only sessions, and is the `manageSessions`
  // cap a guest has only with Full access: theirs is the owner's document.
  const designAvailable = !!session && designPaneAvailable({ kubiOrigin: kubi, isPhone, canManage: canRename });
  // Pictures of the designs, where the pane is no use (DesignPreview): a phone, held either way up.
  const designs = useDesignsOffered(sessionId);
  // The agent asked to draw or read here: the pane opens itself, and its hook
  // claims the request (lib/kubiRequests.ts). Without the pane nothing claims it,
  // and the bridge tells the agent so.
  const designRequested = useKubiRequests(sessionId).length > 0;
  // Its editor may still run behind an open plan or the assets, and answers from there.
  const designBehind = !!useKubiHost(sessionId) && (planOpen || assetsOpen);
  useEffect(() => {
    if (designRequested && designAvailable && !designBehind) setPaneView(sessionId, 'design');
  }, [designRequested, designAvailable, designBehind, sessionId]);

  if (!session) return null;
  const designOpen = view === 'design' && designAvailable && !!kubi;
  const paneOpen = planOpen || assetsOpen || designOpen;
  // Nothing has happened here yet: offer the workflows in place of the empty
  // transcript. Stays up while a picked workflow waits for its first prompt.
  // A generation pressed in a new session is its first row.
  const generating = usePresses(sessionId).length > 0;
  const showPicker =
    canCreate &&
    !generating &&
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
  // Under the agent's last message, only while a tap would go straight to a waiting agent.
  const canTapReply =
    suggestedReplies &&
    composerEmpty &&
    waitsForUser(session) &&
    !state?.advancing &&
    !!loaded &&
    health.connected &&
    linkedMachineHealth(health).block === null &&
    !sending &&
    !offlineQueued &&
    canPrompt &&
    !promptNeedsApproval &&
    !session.readOnly &&
    !inConversation &&
    // Its own cards ask here, and a reply would redo the pitch.
    !choosingConcept;
  // A work-tree session is confined to that checkout, which the path alone doesn't
  // say — the branch is what makes it identifiable at a glance.
  const worktree = findWorktree(projects, session.cwd)?.worktree;
  const turnCost = turnCostLabel(session, liveSpend);
  // The bar below names the machine hosting this session as the switcher does, not
  // its owner: one person can share several machines.
  const hostDeviceId = remote.deviceId ?? primaryDeviceId;
  const hostMachineName = devices?.find((d) => d.id === hostDeviceId)?.name ?? null;

  const titleLeft = (
    <>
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
  const canShare = !access && SHARING_ENABLED && !lines;
  const unseenDesigns = session.unseenDesigns?.length ?? 0;
  const planToggle = !isPhone && latestPlan && <PlanToggle open={false} onClick={() => openPlan(sessionId)} />;
  const designToggle = designAvailable && showsDesignToggle(session) && (
    <DesignToggle open={false} unseen={unseenDesigns} onClick={() => setPaneView(sessionId, 'design')} />
  );
  const assetsToggle = !isPhone && hasAssets && <AssetsToggle open={false} count={assets.all.length} onClick={() => setPaneView(sessionId, 'assets')} />;
  const closedToggles = !paneOpen && !!(planToggle || assetsToggle || designToggle);
  // One row, the pane open or closed. One line at any width: the name side shrinks and
  // ellipsizes, the trailing actions never wrap under it. It shares the transcript's
  // column; the right margin puts the last word or icon, not its button's box, on its edge.
  const titleRow = (
    <Group
      className="lines-transcript-column lines-session-title"
      justify="space-between"
      wrap="nowrap"
      data-testid="session-header"
    >
      <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
        {titleLeft}
      </Group>
      <Group gap="xs" wrap="nowrap" mr={closedToggles ? -7 : canShare ? -4 : undefined} style={{ flexShrink: 0 }}>
        <PresenceStack sessionId={sessionId} />
        {/* Not beside the pane, where the row is narrow; the composer still shows the session
            cost. A workflow has its figures in the step row. */}
        {!paneOpen && turnCost && !(workflow && session.workflow) && (
          <Text size="xs" c="dimmed" className="lines-header-detail">
            {turnCost}
          </Text>
        )}
        {/* A phone's own bar has this button (SessionBar): this is for that phone turned on its
            side. Not with the same icon, which is the pane's here. */}
        {!paneOpen && designs && (
          <ActionIcon
            variant="subtle"
            color="gray"
            c="dimmed"
            size="sm"
            aria-label={withUnseen('Designs', unseenDesigns)}
            onClick={() => openDesigns({ sessionId, all: true })}
          >
            <UnseenMark on={unseenDesigns > 0}>
              <IconPhoto size={14} />
            </UnseenMark>
          </ActionIcon>
        )}
        {canShare && (
          <Tooltip label="Share this session" withArrow>
            <ActionIcon
              variant="subtle"
              color="gray"
              c="dimmed"
              size="sm"
              aria-label="Share this session"
              onClick={() => setSharing(true)}
            >
              <IconShare size={14} />
            </ActionIcon>
          </Tooltip>
        )}
        {/* Last, where the pane will start. Open, the switches head the pane's own row. */}
        {closedToggles && (
          <PaneToggles>
            {planToggle}
            {assetsToggle}
            {designToggle}
          </PaneToggles>
        )}
      </Group>
    </Group>
  );
  const conversation = (
    <>
    {/* A persistent bar, not a toast: which machine a session runs on, and what
        you may do there, has to be true for as long as you are looking at it.
        Deliberately not one of the global banners — those keep their own
        "exactly one at a time" precedence for the primary machine. */}
    {(access || remote.isRemote) && (
      <SessionNotice
        tone="neutral"
        icon={
          <MachineDot
            health={linkedMachineHealth({
              bridgeAttached: health.bridgeAttached,
              worker: health.worker,
              storage: health.storage,
            })}
          />
        }
      >
        <Group gap="xs">
          <span>
            Running on{' '}
            {hostMachineName ??
              `${remote.ownerProfile?.name ?? access?.ownerProfile?.name ?? access?.ownerProfile?.email ?? 'another person'}’s machine`}
          </span>
          {access && (
            <Badge size="xs" variant="light" color="gray">
              {presetOfCaps(access.caps, access.scope)
                ? PRESET_COPY[presetOfCaps(access.caps, access.scope)!].label
                : 'custom access'}
            </Badge>
          )}
        </Group>
      </SessionNotice>
    )}
    {(showPicker || (workflow && session.workflow)) && (
      <div className={`lines-session-steps ${showPicker ? pickerStyles.stepperSlot : ''}`}>
        {workflow && session.workflow && (
          <WorkflowStepper session={session} workflow={workflow} approvalInQuestion={approvalInQuestion} />
        )}
      </div>
    )}
    {session.status === 'error' && session.errorMessage && (
      <SessionNotice
        tone="error"
        icon={<IconAlertTriangle size={14} />}
        actions={
          <>
            {skipStep !== null && (
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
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
              color="gray"
              leftSection={<IconRefresh size={12} />}
              onClick={() => send({ type: 'retryTurn', sessionId })}
            >
              Retry
            </Button>
            {needsSignIn && (
              <Button size="compact-xs" leftSection={<IconLogin size={12} />} onClick={openLoginModal}>
                Sign in
              </Button>
            )}
          </>
        }
      >
        {session.errorMessage}
      </SessionNotice>
    )}
    {session.interruptedAt && !isSessionActive(session.status) && session.status !== 'error' && (
      <SessionNotice
        tone="attention"
        icon={<IconPlayerPlay size={14} />}
        actions={
          <Button size="compact-xs" onClick={() => send({ type: 'continueTurn', sessionId })}>
            Continue
          </Button>
        }
      >
        Interrupted when the app closed. The agent can pick up where it left off.
      </SessionNotice>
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
        onManageConnections={() => setDialog('connections')}
      />
    ) : (
      <Transcript
        sessionId={sessionId}
        events={events ?? []}
        designs={designs}
        stepCount={workflow?.steps.length}
        renderWorkflowQuestion={choosingConcept ? (items) => (
          <StudioConceptQuestion
            session={session}
            items={items}
            approvalInQuestion={approvalInQuestion}
            connected={remote.isRemote ? health.connected : connected}
          />
        ) : undefined}
        quick={quickReplies}
        onOpenFullReply={guest || lines || inConversation ? undefined : onOpenFullReply}
        suggestedReplies={<SuggestedReplies session={session} events={events ?? []} available={canTapReply} />}
      />
    )}
    <SteeringMessages session={session} />
    <QueuedMessages session={session} />
    <OfflineQueuedMessages session={session} />
    <SendingMessages session={session} />
    {workflow && session.workflow && <PackagePanel key={session.id+'/'+workflow.id} session={session} workflow={workflow} />}
    {isPhone && <PermissionDock sessionId={sessionId} events={events} />}
    {isPhone && <PlanDock sessionId={sessionId} plan={latestPlan} events={events} />}
    {/* A read-only session keeps its composer: it shows why and offers the dev copy. */}
    {inConversation && !session.readOnly ? (
      <ConversationPanel session={session} />
    ) : (
      <Composer session={session} onEmptyChange={setComposerEmpty} settleBeside={designOpen} />
    )}
    </>
  );
  const shareModal = sharing && <ShareSessionModal session={session} onClose={() => setSharing(false)} />;

  const pane = planOpen ? (
    <PlanPane
      key="plan"
      session={session}
      plans={plans}
      designToggle={
        <>
          {assetsToggle}
          {designToggle}
        </>
      }
      onClose={() => dismissPlan(sessionId)}
    />
  ) : assetsOpen ? (
    <AssetsPane
      key={`assets-${sessionId}`}
      sessionId={sessionId}
      assets={assets}
      planToggle={planToggle}
      designToggle={designToggle}
      onClose={() => closePane(sessionId)}
    />
  ) : designOpen ? (
    // Keyed: the pane mounts fresh per session, so its save guard's baseline is always this session's.
    <DesignPane
      key={`design-${sessionId}`}
      session={session}
      origin={kubi}
      planToggle={
        <>
          {planToggle}
          {assetsToggle}
        </>
      }
      onClose={() => closePane(sessionId)}
    />
  ) : null;

  return (
    <>
      <PaneSplit sessionId={sessionId} title={!isPhone && titleRow} conversation={conversation} pane={pane} />
      {isPhone && latestPlan && <PhonePlan session={session} plans={plans} />}
      {shareModal}
      <ConfirmModal
        opened={dialog === 'quick-replies'}
        title="Prefer full replies?"
        message="Turn off Quick replies in Transcript settings to see saved and new replies in full."
        cancelLabel="Got it"
        confirmLabel="Open Transcript settings"
        onCancel={() => setDialog(null)}
        onConfirm={() => setDialog('transcript')}
      />
      {/* Keep settings mounted outside the picker and transcript during reconnects. */}
      <SettingsModal
        opened={dialog === 'connections' || dialog === 'transcript'}
        onClose={() => setDialog(null)}
        initialSection={dialog === 'transcript' ? 'transcript' : 'connections'}
      />
    </>
  );
}
