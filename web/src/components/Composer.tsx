import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { annotationsAsList, annotationsInWords, pictureMarksInWords, canInterjectWith, isStudio, withReferences } from '@lines/shared';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  CloseButton,
  Drawer,
  Group,
  Loader,
  Menu,
  Modal,
  Paper,
  Popover,
  Select,
  Stack,
  Text,
  Tooltip as MantineTooltip,
  UnstyledButton,
} from '@mantine/core';
import { useHover } from '@mantine/hooks';
import {
  IconAdjustmentsHorizontal,
  IconArrowUp,
  IconBrush,
  IconCheck,
  IconChevronDown,
  IconClock,
  IconFile,
  IconLock,
  IconMicrophone,
  IconPaperclip,
  IconSend,
  IconTarget,
  IconTrash,
  IconX,
  IconZoomIn,
} from '@tabler/icons-react';
import type {
  AssetInfo,
  ClientMessage,
  ModelProvider,
  PermissionMode,
  PromptAttachment,
  ReasoningEffort,
  SessionMeta,
} from '@lines/shared';
import {
  formatSeconds,
  ASSET_KIND_LABEL,
  hasEstimatedSpend,
  isLinesSession,
  isSessionInterruptible,
  planAllowAllActive,
  providerForModel,
  providerSwitchBlock,
  rootsForCwd,
} from '@lines/shared';
import { formatSpendUsd, isWorkflowFinished, stepAfterProviderSwitch, withLiveSpend } from '../lib/format';
import { useExitDelay } from '../lib/useExitDelay';
import { useStepResolver } from '../lib/useStepResolver';
import { agentLabel, sessionCaps } from '../lib/capabilities';
import {
  readDraft,
  readDraftAttachments,
  useStore,
  writeDraft,
  writeDraftAttachments,
} from '../store';
import {
  AUTO_EFFORT,
  describedOptionRenderer,
  describedOptionStyles,
  effortSelectData,
  modelSelectData,
  renderOptionWithDescription,
} from '../lib/modelSelect';
import {
  permissionModeLabel,
  PERMISSION_MODES,
  SEGMENT_MODES,
} from '../lib/permissionModes';
import { withStarter } from '../lib/connectionStarters';
import { attachedId, withAttachedWords } from '../lib/attachedMentions';
import { type MentionCandidate, type MentionValue, uniqueMentions } from '../lib/mentions';
import { linkedMachineHealth } from '../lib/machineHealth';
import { useCan, useIsGuestOnSession, useSessionMachine, useSessionMachineHealth } from '../lib/can';
import { usePresence } from '../lib/presence';
import { assetOf, library, setComposerTab, takeAsset, takeFiles, useAsset, useAssetsEnabled, useComposerTab, useGenBusy, useGenEnabled, useGenStore, viewAsset } from '../lib/gen';
import { useCanUpload } from '../lib/genApi';
import { ComposerLight } from './ComposerLight';
import { ComposerPasteHint } from './ComposerPasteHint';
import { ComposerTabs } from './gen/ComposerTabs';
import { GenComposer } from './gen/GenComposer';
import { useAssetDrop } from './gen/AssetDrop';
import { AssetFace } from './gen/media';
import { ConfirmModal } from './ConfirmModal';
import { EffortMenu } from './EffortMenu';
import { ModelMenu } from './ModelMenu';
import { GoalModal } from './GoalModal';
import { GoalChip } from './GoalChip';
import { BackgroundTasks } from './BackgroundTasks';
import { ContextWindowIndicator } from './ContextWindowIndicator';
import { SettingsModal, type SettingsSection } from './SettingsModal';
import { MentionInput, spliceTranscript, type MentionInputHandle, type MentionSource } from './MentionInput';
import { useAssetPicker } from './assets/AssetPicker';
import { PressTooltip as Tooltip } from './PressTooltip';
import { PILL_SWITCH_NEUTRAL_DOT, PillSwitch } from './PillSwitch';
import { VoiceWaveform } from './VoiceWaveform';
import { send } from '../ws';
import { formatElapsed, useVoiceDictation } from '../lib/useVoiceDictation';
import { DictateButton, VoiceLimitNotice } from './DictateButton';
import { ConversationButton } from './ConversationButton';
import { FastEnglishOffer } from './FastEnglishOffer';
import { useIsPhone, useNarrow } from '../lib/layout';
import { prepareAttachment } from '../lib/imageDownscale';
import { isTextField, usePasteTarget } from '../lib/usePasteTarget';
import { inDialog, useWindowFileDrop } from '../lib/useWindowFileDrop';
import { FileDropPanel, FileDropScrim } from './FileDrop';
import styles from './Composer.module.css';
import { KubiSelectionChip, useKubiOrigin } from './KubiPane';
import { attachedKubiSelection, dismissKubiSelection, kubiSelectionMention, useKubiSelection } from '../lib/kubiSelection';
import { settlePlanDesign } from '../lib/planActions';
import { planQuote, setPlanQuote, usePlanQuote, withPlanQuote } from '../lib/planQuote';
import { addAnnotation, annotatedCanvas, layerAnnotation, restoreAnnotations, takeAnnotations, useAnnotations } from '../lib/annotations';
import { draftOf, joinDrafts } from '../lib/promptDraft';
import { DesignAnnotationLines } from './annotate/DesignAnnotationLines';
import { PictureAnnotator } from './annotate/PictureAnnotator';
import { PictureMarkLines, TileMarks } from './annotate/MarkedPicture';
import { readyMarked, usePictureMarks, withMarkedCopy } from '../lib/pictureMarks';

/**
 * Read a File into a raw-base64 PromptAttachment, downscaling large photos
 * first (see `prepareAttachment`). Kept here because QueuedMessages imports it.
 */
export function fileToAttachment(file: File): Promise<PromptAttachment> {
  return prepareAttachment(file);
}

/**
 * Send a composed prompt to `sessionId`. Module-level so a dictated Send can
 * still go out after its composer has unmounted.
 */
function sendPromptMessage(
  sessionId: string,
  value: MentionValue,
  attachments: PromptAttachment[],
  opts?: { queue?: boolean },
): void {
  // Each picture that was drawn on goes with a copy that shows it (lib/pictureMarks.ts).
  attachments = attachments.map(withMarkedCopy);
  // The Kubi canvas selection rides along like a mention (lib/kubiSelection.ts):
  // read at send time, so a dictated Send carries what is selected then.
  const kubi = attachedKubiSelection(sessionId);
  // What was drawn on the design (lib/annotations.ts) goes with it, all of it, and the drawing is over.
  const annotations = takeAnnotations(sessionId);
  annotatedCanvas(sessionId)?.stop();
  const own = withAttachedWords(value.ranges, attachments);
  const mentions = kubi ? [...own, kubiSelectionMention(kubi)] : own;
  // Bake the @mention expansions into the text (so workflow-first-prompt and
  // offline queueing see it too); `mentions` rides along display-only.
  // The passage of the plan it is about ("Ask" in the plan), read at send time too.
  const quote = planQuote(sessionId);
  if (quote) setPlanQuote(sessionId, null);
  // A bridge that knows no annotations would drop them: there they are a list in the message itself.
  const { sessionMachine, primaryDeviceId, machines } = useStore.getState();
  const takes = !!machines[sessionMachine[sessionId] ?? primaryDeviceId ?? '']?.bridge?.annotations;
  const typed = takes ? value.text.trim() : [annotationsAsList(annotations), value.text.trim()].filter(Boolean).join('\n\n');
  const expanded = withPlanQuote(quote, withReferences(typed, [...uniqueMentions(mentions).map((m) => m.expansion), ...attachments.flatMap((a, i) => (a.marks?.length ? [pictureMarksInWords(i + 1, a.name, a.marks, takes && !!a.marked)] : [])), annotationsInWords(annotations)]));
  const wireMentions = uniqueMentions(mentions).map(({ kind, id, label, detail }) => ({
    kind,
    id,
    label,
    detail,
  }));
  // Sending in a preview tab keeps it.
  if (useStore.getState().sessionTabs.some((t) => t.id === sessionId && t.preview)) {
    useStore.getState().pinSessionTab(sessionId);
  }
  send({
    type: 'prompt',
    sessionId,
    text: expanded,
    attachments,
    mentions: wireMentions.length ? wireMentions : undefined,
    ...(takes && annotations.length ? { annotations } : {}),
    // Kept only if the server queues this prompt, so the queue row can be
    // re-opened in a composer with its pills instead of the expanded text.
    // Not with a quoted plan, or annotations in the text: that is no longer what the composer held.
    draft: value.ranges.length && !quote && typed === value.text.trim() ? value : undefined,
    // "Do this after": hold until the turn settles instead of steering into it.
    queue: opts?.queue || undefined,
  });
}

/** The passage of the plan the next message is about, over the prompt; × leaves it out. */
function PlanQuoteChip({ sessionId }: { sessionId: string }) {
  const quote = usePlanQuote(sessionId);
  if (!quote) return null;
  return (
    <div className={styles.planQuote} data-testid="plan-quote">
      <div className={styles.planQuoteText}>{quote}</div>
      <CloseButton size="xs" aria-label="Remove the quoted passage" onClick={() => setPlanQuote(sessionId, null)} />
    </div>
  );
}

/** How many of the library an @ in a message lists: features and files are over them. */
const NAMED_MAX = 30;

/** Square attachment preview; images get a zoom-icon overlay on hover, a remove X on all. */
function PreviewTile({
  att,
  onOpen,
  onRemove,
}: {
  att: PromptAttachment;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const isImage = att.mediaType.startsWith('image/');
  const { hovered, ref } = useHover<HTMLDivElement>();
  return (
    <Paper
      ref={ref}
      withBorder
      radius="md"
      onClick={isImage ? onOpen : undefined}
      style={{
        position: 'relative',
        width: 64,
        height: 64,
        overflow: 'hidden',
        flexShrink: 0,
        cursor: isImage ? 'zoom-in' : 'default',
      }}
    >
      {isImage ? (
        <>
          <img
            src={`data:${att.mediaType};base64,${att.data}`}
            alt={att.name}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              display: 'block',
            }}
          />
          {hovered && (
            <Box
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(0,0,0,0.45)',
              }}
            >
              <IconZoomIn size={20} color="white" />
            </Box>
          )}
        </>
      ) : (
        <Tooltip label={att.name}>
          <Stack align="center" justify="center" gap={2} h="100%" px={4}>
            <IconFile size={20} opacity={0.6} />
            <Text size="9px" ta="center" lineClamp={1} style={{ maxWidth: '100%' }}>
              {att.name}
            </Text>
          </Stack>
        </Tooltip>
      )}
      <ActionIcon
        size="xs"
        radius="xl"
        variant="filled"
        color="dark"
        style={{ position: 'absolute', top: 2, right: 2, zIndex: 2 }}
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
      >
        <IconX size={10} />
      </ActionIcon>
    </Paper>
  );
}

/** `248 KB`, from the attachment's raw base64 length. */
function attachmentSize(att: PromptAttachment): string {
  const bytes = Math.round((att.data.length * 3) / 4);
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Desktop attachment chip: thumbnail, name and size, and a remove ×. */
function AttachmentChip({
  att,
  onOpen,
  onRemove,
}: {
  att: PromptAttachment;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const isImage = att.mediaType.startsWith('image/');
  const asset = useAsset(isImage ? null : att.asset);
  const [ratio, setRatio] = useState(1);
  return (
    <div className={styles.file}>
      {isImage || asset ? (
        <UnstyledButton
          className={styles.fileThumb}
          aria-label={`Preview ${att.name}`}
          onClick={asset ? () => viewAsset(asset.id) : onOpen}
          style={{ cursor: 'zoom-in' }}
        >
          {asset ? <AssetFace asset={asset} /> : <img src={`data:${att.mediaType};base64,${att.data}`} alt={att.name} onLoad={(e) => setRatio(e.currentTarget.naturalWidth / (e.currentTarget.naturalHeight || 1))} />}
          <TileMarks marks={att.marks} ratio={ratio} />
        </UnstyledButton>
      ) : (
        <div className={styles.fileThumb} />
      )}
      <div className={styles.fileMeta}>
        <div className={styles.fileName} title={att.name}>
          {att.name}
        </div>
        <div className={styles.fileSize}>{asset ? [ASSET_KIND_LABEL[asset.kind], asset.seconds && formatSeconds(asset.seconds)].filter(Boolean).join(' · ') : attachmentSize(att)}</div>
      </div>
      <UnstyledButton className={styles.fileRemove} aria-label={`Remove ${att.name}`} onClick={onRemove}>
        ×
      </UnstyledButton>
    </div>
  );
}

/** How long the pointer rests on a composer control before its tooltip shows. */
const TOOLTIP_OPEN_DELAY = 900;

/**
 * The Options sheet's menus: over the sheet, not inside it, where one as short as
 * its content would cut them off at its top edge. From the field's own left side:
 * centred, a menu starts half off the screen before it is measured, and a phone's
 * browser zooms the page out to fit it, over and over.
 */
const SHEET_COMBOBOX = { position: 'bottom-start' as const };

/** Under this the composer's own width no longer holds its controls on one line. */
const COMPACT_WIDTH = 660;

/** Why a dev bridge's read-only session's controls are disabled. */
const READ_ONLY_REASON = 'This session runs in the installed Lines app. Continue here to work on a dev copy.';

/** The modes whose dot has a colour of its own when active; the rest are grey. */
const MODE_DOTS: Partial<Record<PermissionMode, string>> = {
  plan: 'rgb(182, 174, 247)',
  bypassPermissions: 'rgb(111, 211, 189)',
};

export function Composer({
  session,
  onEmptyChange,
  settleBeside,
}: {
  session: SessionMeta;
  /** Told whether there is anything here to send, at mount and whenever that changes. */
  onEmptyChange?: (empty: boolean) => void;
  /** The Design pane is open beside this chat: Settle plan is under it, not here. */
  settleBeside?: boolean;
}) {
  const isPhone = useIsPhone();
  const rootRef = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(rootRef, COMPACT_WIDTH);
  // One line of controls, the rarer ones behind Options: on a phone, and wherever
  // a desktop's chat is as narrow (beside the Design pane). `isPhone` alone is for
  // what comes with the device: the keyboard, touch, and sheets from the bottom.
  const compact = isPhone || narrow;
  const [optionsOpen, setOptionsOpen] = useState(false);
  // A workflow waiting for its first prompt: its steps bring their own model, effort
  // and goal, and the first one overwrites what is set here. A goal set now would
  // also count as something said, which ends the choice of a workflow.
  const workflowWaiting = !!session.workflow && !session.workflow.started;
  useEffect(() => {
    if (!compact || workflowWaiting) setOptionsOpen(false);
  }, [compact, workflowWaiting]);
  const [goalOpen, setGoalOpen] = useState(false);
  // Runs are on keys Lines pays for: the owner's alone, and not with the coordinator.
  const guest = useIsGuestOnSession(session.id);
  const genOffered = useGenEnabled() && !guest && !session.readOnly && !isLinesSession(session);
  // The user's own library, to attach from: everyone has it.
  const assetsOffered = useAssetsEnabled() && !guest && !session.readOnly && !isLinesSession(session);
  const chosenTab = useComposerTab(session.id);
  const canUpload = useCanUpload();
  const genLoaded = useGenStore((s) => s.models.length > 0);
  const tab = genOffered ? chosenTab : 'chat';
  const models = useStore((s) => s.models);
  // Settled total plus the in-flight turn's live estimate, while one runs.
  const liveSpend = useStore((s) => s.turnSpend[session.id]);
  const sessionCost = withLiveSpend(
    session.totalCostUsd,
    liveSpend,
    hasEstimatedSpend(session.costByModel),
  );
  const smartRoutingMode = useStore((s) => s.smartRouting?.mode ?? 'off');
  const projects = useStore((s) => s.projects);
  const connectionStatus = useStore((s) => s.connectionStatus);
  // A guest's grant decides which of these controls exist. All true on your own
  // machine; the bridge refuses anything that slips through regardless.
  // A session the installed app runs (dev bridge): typing stays allowed, but
  // nothing session-scoped goes out from here — the strip offers a dev copy.
  const readOnly = session.readOnly === true;
  const canPrompt = useCan('prompt') && !readOnly;
  // On a workflow session the goal is the current step's (the bridge routes it).
  const workflowRunning = !!session.workflow && !isWorkflowFinished(session);
  const stepGoal =
    workflowRunning && session.workflow!.stepGoal?.stepIndex === session.workflow!.stepIndex
      ? session.workflow!.stepGoal
      : undefined;
  const shownGoal = workflowRunning ? stepGoal : session.goal;
  const goalDisabledReason = readOnly
    ? READ_ONLY_REASON
    : !canPrompt
      ? 'Your access does not allow prompting this session.'
      : null;
  const goalTooltip =
    goalDisabledReason ??
    (shownGoal
      ? 'Edit goal'
      : workflowRunning
        ? 'Set a goal for this step — it keeps working until the goal is met'
        : 'Set a goal — keep going until a condition is met');
  // The one that actually matters: an accented composer makes typing a prompt
  // into somebody else's machine unaware impossible.
  const remote = useSessionMachine(session.id);
  // This session's own machine, not the one the UI is on: a shared session may be
  // hosted on a laptop that is asleep while the machine in front of you is fine.
  const health = useSessionMachineHealth(session.id);
  // It always asks before it changes anything, and works towards no goal: neither is offered.
  const coordinator = isLinesSession(session);
  const canInterrupt = useCan('interrupt') && !readOnly;
  const canSetModel = useCan('setModel') && !readOnly;
  const canSetMode = useCan('setPermissionMode') && !readOnly;
  const agy = useStore(s => s.antigravity);
  const openaiConnected = useStore((s) => s.openaiAuth?.loggedIn === true);
  const claudeCli = useStore((s) => s.claudeCli);
  const codexCli = useStore((s) => s.codexCli);
  /** This session's provider, derived from its model — there is no stored field. */
  const provider: ModelProvider = providerForModel(session.model);
  /** What this session's engine can do. Asked as capabilities rather than as
   *  "is it codex", so a control comes back on its own when the engine gains it. */
  const caps = sessionCaps(session);
  /**
   * The session has a conversation that a provider switch would leave behind.
   * Nothing carries context between a Claude session and a codex thread, so the
   * other provider is not a plain `setModel` any more — it is the confirmed,
   * conversation-dropping `switchProvider` below.
   */
  const hasRun = Boolean(session.claudeSessionId || session.codexThreadId || session.antigravitySessionId);
  const others: ModelProvider[] = ['anthropic', 'openai', 'antigravity'];
  /**
   * Why that switch can't run right now, if it can't — the same predicate the
   * server guards with, so a blocked option explains itself in the dropdown
   * instead of failing silently on click (see modelSelectData's `unavailable`).
   * Only once the session has run: before that a model change is free.
   */
  const switchBlock = hasRun ? providerSwitchBlock(session) : null;
  const modelUnavailable: Partial<Record<ModelProvider, string>> = {
    ...(!agy || agy.reason ? {antigravity:agy?.reason || 'Antigravity unavailable'} : {}),
    ...(switchBlock ? Object.fromEntries(others.filter(p => p !== provider).map(p => [p, switchBlock.reason])) : {}),
    ...(openaiConnected || provider === 'openai'
      ? {}
      : { openai: 'Connect an OpenAI account in Settings' }),
  };
  /**
   * A missing engine blocks the model like any other reason, but says so with a
   * warning icon that is a link: it is the one prerequisite the app cannot fix
   * for you, so the row leads to the pane that can. Null on a bridge too old to
   * report it — absent is not "broken".
   *
   * Kept to a few words on purpose: the version, the floor and the install
   * command all live in Settings → Updates, which the icon opens.
   */
  const cliWarning = (status: { state: string } | null, name: string): string | undefined =>
    !status || status.state === 'ok'
      ? undefined
      : status.state === 'missing'
        ? `${name} CLI is not installed on this machine`
        : `${name} CLI on this machine is out of date`;
  const modelWarn: Partial<Record<ModelProvider, string>> = {
    ...(cliWarning(claudeCli, 'Claude Code') ? { anthropic: cliWarning(claudeCli, 'Claude Code')! } : {}),
    ...(cliWarning(codexCli, 'Codex') ? { openai: cliWarning(codexCli, 'Codex')! } : {}),
  };
  /** Opened from a model's warning icon — see describedOptionRenderer. */
  /** Which settings pane that icon (or the mic's warning) opened, if any. */
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  /**
   * The picker's dropdown, controlled only so the warning icon can close it on
   * the way to Settings — otherwise the option list stays open around a modal
   * nobody opened from it.
   *
   * Through `dropdownOpened` + the two callbacks, NOT by handing `Select` a
   * `store` via comboboxProps: Select builds its own store from this prop and
   * drives every interaction through that one, so an injected store only
   * replaces what the dropdown renders with and the picker stops opening.
   */
  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  /** A model's display label, falling back to its id for one no longer offered. */
  const modelLabel = (id: string): string => models.find((m) => m.id === id)?.label ?? id;
  /**
   * The step the workflow would take its own model back at, if this session is
   * mid-workflow. Resolved here rather than server-side because the dialog has to
   * say it *before* the switch is sent. Step refs resolve through the same
   * libraries WorkflowStepper reads (useStepResolver).
   */
  const { findWorkflow, lookup: lookupStep } = useStepResolver();
  // An inline snapshot (a guest's own workflow) wins: it is not in any library here.
  const workflowDef = session.workflow
    ? (session.workflow.def ?? findWorkflow(session.workflow.workflowId))
    : undefined;
  const nextStep = workflowDef ? stepAfterProviderSwitch(session, workflowDef, lookupStep) : null;
  /** The model a provider switch is being confirmed for, or null. */
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  /** …and whether that switch has been sent and is still in flight. */
  const [switching, setSwitching] = useState(false);
  const actionError = useStore((s) => s.actionError);
  // The switch is fire-and-forget over the socket and blocks on a summary query
  // for up to a minute with no turn visible, so the dialog holds its loader until
  // the session comes back on the new model — or the server refuses.
  useEffect(() => {
    setSwitching(false);
    setSwitchTo(null);
  }, [session.model, actionError]);
  // Safety net for the one case that clears nothing: the same refusal twice in a
  // row is the same string in the store, so there is no change to react to. The
  // server's own summary bound is a minute; this sits past it.
  useEffect(() => {
    if (!switching) return;
    const timer = setTimeout(() => setSwitching(false), 90_000);
    return () => clearTimeout(timer);
  }, [switching]);
  const needsApproval = useStore((s) => s.access?.caps.promptNeedsApproval === true);
  // Prompt text plus the inline @mention pill ranges painted over it. Seeded from
  // the persisted draft — SessionView is keyed by session id, so this component
  // remounts per session and the lazy initializer is enough to restore.
  const [prompt, setPrompt] = useState(() => readDraft(session.id));
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
  const assets = useGenStore((s) => s.assets);
  // Files picked but still being read or downscaled: shown as spinner tiles, and
  // Send waits for them so ⌘/Enter cannot go out without the image.
  const [pendingFiles, setPendingFiles] = useState<{ id: string; name: string }[]>([]);
  // Staged attachments load from IndexedDB asynchronously (unlike the text
  // draft, which reads synchronously in the initializer above) — this guards
  // the mirror-to-storage effect below from firing with an empty array and
  // wiping the stored attachment draft before the load resolves.
  const attachmentsLoaded = useRef(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [composerFocused, setComposerFocused] = useState(false);
  /** The card: the window-wide file drop's target. */
  const dropRef = useRef<HTMLDivElement>(null);
  const genRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mentionRef = useRef<MentionInputHandle>(null);
  /** Send was pressed while dictating: send once the transcript is spliced in. */
  const sendAfterVoiceRef = useRef(false);
  /** The options that pending Send was pressed with (`queue`). */
  const sendAfterVoiceOptsRef = useRef<{ queue?: boolean } | undefined>(undefined);
  // Splice the transcript in at the caret — then send it, if Send was pressed
  // meanwhile. A failure leaves the prompt exactly as it was and sends nothing.
  const dictation = useVoiceDictation(session.id, (text) => {
    // Replaces the live preview at the place dictation started.
    const next = mentionRef.current?.endLive(text) ?? null;
    // Sends the prompt `insertText` returned, not this closure's stale `prompt`.
    if (next && sendAfterVoiceRef.current) sendPrompt(next, sendAfterVoiceOptsRef.current);
  });
  const { voice, voiceError, setVoiceError, voiceLevel } = dictation;
  // Live dictation writes into the prompt (read-only meanwhile) at the caret as it
  // was when recording started. However it ends without a transcript — cancel,
  // failure, nothing heard — the prompt goes back to how it was.
  //
  // Layout effects, both: the prompt must change in the same paint as the bar
  // above it. As passive effects they ran after the paint, so the bar went
  // first and the live text and waves trailed it, for longer on a busy frame.
  useLayoutEffect(() => {
    if (voice === 'recording') mentionRef.current?.beginLive();
    else if (voice === 'idle') mentionRef.current?.endLive(null);
  }, [voice]);
  // Text heard so far, then word-shaped waves standing in for speech not transcribed yet.
  const { committed: liveCommitted, interim: liveInterim, pending: livePending } = dictation.liveText;
  useLayoutEffect(() => {
    if (voice === 'idle') return;
    mentionRef.current?.showLive([liveCommitted, liveInterim].filter(Boolean).join(' '), livePending);
    // `voice` only gates: a state change alone has nothing new to show.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveCommitted, liveInterim, livePending]);
  // However the dictation ended — sent, failed, discarded — a pending Send is spent.
  useEffect(() => {
    if (voice === 'idle') sendAfterVoiceRef.current = false;
  }, [voice]);
  const interruptible = isSessionInterruptible(session.status);
  // A plain send goes into the running turn rather than the queue. A hint for the
  // labels only — the server makes the real call and queues whenever it cannot
  // steer (compaction, a Stop in flight, a closed worker link, …).
  const steers =
    interruptible &&
    session.status === 'running' &&
    canInterjectWith(caps, attachments) &&
    !needsApproval &&
    !session.queued?.length &&
    // A steer the turn settled under: Claude is about to run it as its own turn,
    // so the server queues anything sent now (see canInterject).
    !session.steering?.some((s) => s.afterTurn);
  // Background tasks (backgrounded subagents / Bash) outlive the turn and are
  // stopped from their own row (BackgroundTasks), so the round Stop is the turn's
  // alone. Deliberately does not gate Send: the CLI runs a new turn concurrently
  // with a background task.
  const bgTasks = session.backgroundTasks?.length ?? 0;
  const awaitingApproval = session.status === 'waiting-approval';
  // The light around the card, kept mounted while it fades out. On the Gen AI tab also for what that has in the making.
  const running = session.status === 'running';
  const making = useGenBusy(session.id);
  const chatLight = useExitDelay(running, 400);
  const genLight = useExitDelay(running || making, 400);
  const light = tab === 'gen' ? genLight : chatLight;

  /**
   * Why this session's machine cannot take a prompt right now, or null.
   *
   * A link that is merely down is not one of those cases: `send` queues prompts
   * and replays them on reconnect, which is the whole point of the offline hint
   * below. The blocking cases are the ones where the socket is fine and the
   * machine behind it is not — the relay drops a frame for a detached bridge in
   * silence, so without this the prompt just disappears.
   */
  const machineBlock = health.connected
    ? linkedMachineHealth({
        bridgeAttached: health.bridgeAttached,
        worker: health.worker,
        storage: health.storage,
      }).block
    : null;

  // "I am looking at this session, and my composer has focus." Debounced inside.
  usePresence(session.id, composerFocused);

  // While dictating, Send finishes the recording and sends with the transcript,
  // so there is always something on its way.
  const { items: annotations } = useAnnotations(session.id);
  const kubiSelected = useKubiSelection(session.id);
  const nothingToSend = voice === 'idle' && !prompt.text.trim() && attachments.length === 0 && annotations.length === 0;
  // "Add note": the typed text becomes an annotation on the attached Kubi selection, and
  // both are cleared, so the next selection and text make the next one.
  const canAddNote = !!kubiSelected?.attached && !!prompt.text.trim() && canPrompt;
  const addNote = () => {
    if (!kubiSelected?.attached || !prompt.text.trim()) return;
    if (!addAnnotation(session.id, layerAnnotation(kubiSelected.selection, prompt.text.trim(), session.design?.projectId))) {
      useStore.getState().setActionError('That is as many annotations as one message takes: send these first.');
      return;
    }
    setPrompt({ text: '', ranges: [] });
    dismissKubiSelection(session.id);
  };
  // Drawing on an attached picture: it opens over the chat, so that its comments are written right here.
  const drawsPictures = useStore((s) => !!s.machines[s.sessionMachine[session.id] ?? s.primaryDeviceId ?? '']?.bridge?.annotations) && !isPhone && canPrompt;
  const pictureMarks = usePictureMarks(
    useMemo(() => attachments.flatMap((a, i) => (a.mediaType.startsWith('image/') && a.mediaType !== 'image/svg+xml' && a.data ? [{ id: String(i), label: a.name, marks: a.marks ?? [] }] : [])), [attachments]),
    (id, marks) => setAttachments((all) => all.map((a, i) => (String(i) === id ? { ...a, marks: marks.length ? marks : undefined } : a))),
  );
  const [openedPicture, setOpenedPicture] = useState<string | null>(null);
  const [drawing, setDrawing] = useState(false);
  const opened = drawsPictures && openedPicture !== null ? attachments[Number(openedPicture)] : undefined;
  const closePicture = () => {
    setOpenedPicture(null);
    setDrawing(false);
    pictureMarks.pick(null);
  };
  const openAttachment = (i: number) => {
    if (drawsPictures && pictureMarks.pictures.some((p) => p.id === String(i))) setOpenedPicture(String(i));
    else setLightbox(`data:${attachments[i].mediaType};base64,${attachments[i].data}`);
  };
  const removeAttachment = (i: number) => {
    // The ones after it are counted anew.
    closePicture();
    setAttachments((a) => a.filter((_, j) => j !== i));
  };
  useEffect(() => readyMarked(attachments), [attachments]);
  const preparing = pendingFiles.length > 0;
  const cannotSend = nothingToSend || preparing || machineBlock !== null || !canPrompt;
  const empty = nothingToSend && !preparing;
  useEffect(() => onEmptyChange?.(empty), [empty, onEmptyChange]);

  // Esc discards the recording and closes the popover. Bubble phase, so a nearer
  // Esc owner (the mention menu) handles the key first and wins. Listens only
  // for the recording.
  useEffect(() => {
    if (voice !== 'recording') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      dictation.cancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // `dictation.cancel` touches only refs and setters, so the closure from the
    // render that started recording stays valid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voice]);

  // Focus the prompt on a session this tab just created. Keyed on the store's
  // create intent rather than `createdAt`, which is stamped on the bridge machine's
  // clock. On a phone this moves focus off the Sidebar's keyboard primer, so iOS
  // keeps the keyboard it raised inside the tap.
  const focusComposerFor = useStore((s) => s.focusComposerFor);
  const takeComposerFocus = useStore((s) => s.takeComposerFocus);
  useEffect(() => {
    if (focusComposerFor !== session.id) return;
    textareaRef.current?.focus();
    takeComposerFocus();
  }, [focusComposerFor, session.id, takeComposerFocus]);

  // Mirror the draft into localStorage so a reload/restart keeps unsent text.
  // Not while dictating: the prompt then holds a live preview, not the user's text.
  useEffect(() => {
    if (voice === 'idle') writeDraft(session.id, prompt);
  }, [session.id, prompt, voice]);

  // Restore staged attachments once on mount (SessionView remounts Composer per
  // session via `key`), then mirror every change back to IndexedDB.
  useEffect(() => {
    readDraftAttachments(session.id).then((loaded) => {
      attachmentsLoaded.current = true;
      // Guard the (unlikely) race where the user attaches a file before this
      // load resolves — never clobber attachments already staged in state.
      if (loaded.length) setAttachments((prev) => (prev.length ? prev : loaded));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (attachmentsLoaded.current) void writeDraftAttachments(session.id, attachments);
  }, [session.id, attachments]);

  // A rewind hands the sent prompt back for editing. Subscribed rather than read
  // once on mount: the rewind usually happens in the session already on screen,
  // so this composer is mounted before the reply arrives. Taking it clears it, so
  // the effect's second run (with no prefill) is a no-op.
  //
  // A connection starter comes the same way, but goes in front of the draft
  // instead of replacing it, and leaves the attachments alone.
  //
  // Not while dictating: live dictation rewrites the prompt from its own
  // snapshot, so anything put in meanwhile would be lost.
  //
  // The stored text is the expanded form: draftOf takes it apart again.
  const prefill = useStore((s) => s.composerPrefill[session.id]);
  const takeComposerPrefill = useStore((s) => s.takeComposerPrefill);
  useEffect(() => {
    if (!prefill || voice !== 'idle') return;
    takeComposerPrefill(session.id);
    if ('starters' in prefill) {
      setPrompt((current) => withStarter(current, prefill.text, prefill.starters));
    } else {
      // A rewind replaces the draft. A guide example only targets a newly created chat.
      const draft = draftOf(prefill);
      setPrompt({ text: draft.text, ranges: draft.ranges });
      restoreAnnotations(session.id, draft.annotations);
      setAttachments(prefill.attachments);
    }
    textareaRef.current?.focus();
  }, [prefill, voice, session.id, takeComposerPrefill]);

  useEffect(() => {
    const restore = (event: Event) => {
      const rejected = (event as CustomEvent<Extract<ClientMessage, { type: 'prompt' }>>).detail;
      if (rejected.sessionId !== session.id) return;
      event.preventDefault(); // This mounted composer owns attachment persistence.
      const draft = draftOf(rejected);
      setPrompt((current) => joinDrafts(draft, current));
      restoreAnnotations(session.id, draft.annotations);
      setAttachments((current) => [...(rejected.attachments ?? []), ...current]);
    };
    window.addEventListener('lines:prompt-restored', restore);
    return () => window.removeEventListener('lines:prompt-restored', restore);
  }, [session.id]);

  // A Send pressed while dictating went out after its composer unmounted. If this
  // composer remounted on the same session before then, it restored the draft
  // that Send consumed: drop it, unless it has been edited since.
  useEffect(() => {
    const sent = (event: Event) => {
      const { sessionId, text } = (event as CustomEvent<{ sessionId: string; text: string }>).detail;
      if (sessionId !== session.id) return;
      setPrompt((current) => (current.text === text ? { text: '', ranges: [] } : current));
      setAttachments([]);
    };
    window.addEventListener('lines:draft-sent', sent);
    return () => window.removeEventListener('lines:draft-sent', sent);
  }, [session.id]);

  /** "Continue here" was pressed and the dev copy has not landed yet. */
  const [forking, setForking] = useState(false);
  /**
   * Copy this read-only session into one the dev bridge owns. The bridge answers
   * with the copy's `sessionUpsert`, which claims the selection through the
   * pending create intent; the draft typed here moves to it at that moment.
   */
  const continueHere = () => {
    if (forking) return;
    setForking(true);
    const sourceId = session.id;
    const draft = prompt;
    const draftAttachments = attachments;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      unsubscribe();
      clearTimeout(timer);
    };
    const unsubscribe = useStore.subscribe((state, prev) => {
      if (state.actionError && state.actionError !== prev.actionError) {
        // Refused: drop the intent so the next unrelated session does not claim it.
        finish();
        useStore.setState({ pendingCreate: false });
        setForking(false);
        return;
      }
      const next = state.selectedSessionId;
      if (!next || next === prev.selectedSessionId) return;
      finish();
      // Only the claim itself carries the draft: a brand-new session selected
      // while the intent was pending, not the user navigating elsewhere.
      if (!prev.pendingCreate || state.pendingCreate || prev.sessions[next]) return;
      writeDraft(next, draft);
      void writeDraftAttachments(next, draftAttachments);
      restoreAnnotations(next, takeAnnotations(sourceId));
      writeDraft(sourceId, { text: '', ranges: [] });
      void writeDraftAttachments(sourceId, []);
    });
    // A CLI fork of a long conversation can take a while; past this, give the
    // button back rather than spin forever.
    timer = setTimeout(() => {
      unsubscribe();
      setForking(false);
    }, 120_000);
    useStore.getState().markSessionCreatePending(null);
    send({ type: 'forkLockedSession', sessionId: sourceId });
  };

  const addFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    const placeholders = list.map((file) => ({ id: crypto.randomUUID(), name: file.name }));
    setPendingFiles((p) => [...p, ...placeholders]);
    // One at a time, not Promise.all: a phone decoding several 12MP photos at
    // once stalls. Each tile swaps in as soon as its own file is ready.
    for (const [i, file] of list.entries()) {
      const { id } = placeholders[i];
      try {
        const att = await fileToAttachment(file);
        setAttachments((a) => [...a, att]);
      } catch {
        useStore.getState().setActionError(`Couldn't attach ${file.name}.`);
      } finally {
        setPendingFiles((p) => p.filter((f) => f.id !== id));
      }
    }
  };
  /** Assets of the library, as attachments like any other. */
  const attachAssets = async (assets: AssetInfo[]) => {
    const pending = assets.map((a) => ({ id: crypto.randomUUID(), name: a.name }));
    setPendingFiles((p) => [...p, ...pending]);
    for (const [i, asset] of assets.entries()) {
      try {
        // The agent sees a picture at once. A clip, a sound or 3D it opens itself, by its id.
        const att = asset.kind === 'image' ? await fileToAttachment(await library.file(asset.id)) : { name: asset.name, mediaType: asset.mime, data: '' };
        setAttachments((a) => [...a, { ...att, asset: asset.id }]);
      } catch (err) {
        useStore.getState().setActionError(`Couldn't attach ${asset.name}: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setPendingFiles((p) => p.filter((f) => f.id !== pending[i].id));
      }
    }
  };
  const picker = useAssetPicker();
  const offersAssets = assetsOffered && canPrompt;
  // What @ names in a message besides features and files: what is attached, and the library.
  const named = useMemo((): MentionSource => {
    const said = (a: AssetInfo): MentionCandidate => ({
      kind: 'asset',
      id: a.id,
      label: a.name,
      detail: ASSET_KIND_LABEL[a.kind],
      expansion: `- Asset "${a.name}" of the user's library (${ASSET_KIND_LABEL[a.kind]}), asset ${a.id}. mcp__lines__asset_get opens it.`,
    });
    const taken = new Set(attachments.flatMap((a) => a.asset ?? []));
    return {
      beside: true,
      find: (query) => {
        const has = (name: string) => name.toLowerCase().includes(query.toLowerCase());
        const here = attachments.flatMap((a, i) => (has(a.name) ? [{ kind: 'attached', id: attachedId(attachments, i), label: a.name, detail: `Attachment ${i + 1}`, expansion: '' }] : []));
        const more = offersAssets ? assets.filter((a) => !taken.has(a.id) && has(a.name)).slice(0, NAMED_MAX).map(said) : [];
        return [...here, ...more];
      },
      onPick: (c) => {
        const asset = c.kind === 'asset' ? assetOf(c.id) : undefined;
        if (asset && !taken.has(asset.id)) void attachRef.current([asset]);
      },
      picture: (c, large) => {
        const asset = c.kind === 'asset' || c.kind === 'attached' ? assetOf(c.id) : undefined;
        const att = c.kind === 'attached' && !asset ? attachments.find((_, i) => attachedId(attachments, i) === c.id) : undefined;
        if (!(asset && (!large || asset.kind !== 'audio')) && !(att?.data && att.mediaType.startsWith('image/'))) return null;
        return (
          <span className={large ? 'lines-gen-named-large' : 'lines-gen-named'}>
            {asset ? <AssetFace asset={asset} /> : <img className="lines-gen-face" src={`data:${att!.mediaType};base64,${att!.data}`} alt="" />}
          </span>
        );
      },
      ...(offersAssets && {
        browse: (done) =>
          picker.ask({
            accepts: () => true,
            taken,
            onDone: (chosen) => {
              void attachRef.current(chosen);
              done(chosen.map(said));
            },
          }),
      }),
    };
  }, [attachments, assets, offersAssets, picker.ask]);
  const attachRef = useRef(attachAssets);
  attachRef.current = attachAssets;
  // Dragged here, it goes to the tab that is on.
  const assetDrop = useAssetDrop(
    !assetsOffered || (tab === 'chat' && !canPrompt)
      ? null
      : (assets) => (tab === 'gen' ? assets.forEach((a) => takeAsset(session.id, a, 'reference')) : void attachAssets(assets)),
    tab === 'gen' ? undefined : (what) => `Drop to attach ${what} to your message`,
  );
  // Files from outside, dropped or pasted, go to the tab that is on as well.
  const onGen = tab === 'gen';
  const takesFiles = onGen ? canUpload && genLoaded : canPrompt;
  const onFiles = (files: FileList) => void (onGen ? takeFiles(session.id, Array.from(files)) : addFiles(files));
  const drop = useWindowFileDrop({
    targetRef: onGen ? genRef : dropRef,
    canAttach: takesFiles,
    onFiles,
    resetKey: session.id,
  });
  // From the prompt itself, or with no field focused. Any other field keeps its
  // paste, and so does the file tree, which pastes files of its own.
  const pasteReady = usePasteTarget({
    active: takesFiles,
    inReach: (target) => {
      if (inDialog(target)) return false;
      const prompt = onGen ? genRef.current?.querySelector('textarea') : textareaRef.current;
      if (prompt && target === prompt) return true;
      return !isTextField(target) && !(target instanceof Element && target.closest('[role="tree"]'));
    },
    onFiles,
  });

  const submit = (opts?: { queue?: boolean }) => {
    // Guards ⌘/Enter too, not just the buttons — the keyboard path is the one
    // that would otherwise send into a machine that cannot run it.
    if (cannotSend) return;
    if (voice === 'idle') {
      sendPrompt(prompt, opts);
      return;
    }
    // Dictating: finish first, and let the transcript handler send once the text
    // is in. Already transcribing (the check, or the length limit) needs only the flag.
    sendAfterVoiceRef.current = true;
    sendAfterVoiceOptsRef.current = opts;
    // Leaving the session before the transcript lands must not lose the Send: it
    // goes to this session with the prompt as it stood before dictating, the
    // transcript at the place live dictation writes to (appended without one).
    const sessionId = session.id;
    const anchor = mentionRef.current?.liveAnchor() ?? null;
    const snapshot = anchor?.value ?? prompt;
    const at = anchor ?? { start: snapshot.text.length, end: snapshot.text.length };
    const staged = attachments;
    dictation.commit((text) => {
      const next = spliceTranscript(snapshot, at.start, at.end, text);
      if (!next) return;
      sendPromptMessage(sessionId, next.value, staged, opts);
      writeDraft(sessionId, { text: '', ranges: [] });
      void writeDraftAttachments(sessionId, []);
      window.dispatchEvent(
        new CustomEvent('lines:draft-sent', { detail: { sessionId, text: snapshot.text } }),
      );
    });
    if (voice === 'recording') void dictation.finish();
  };

  const sendPrompt = (value: MentionValue, opts?: { queue?: boolean }) => {
    closePicture();
    sendPromptMessage(session.id, value, attachments, opts);
    setPrompt({ text: '', ranges: [] });
    setAttachments([]);
  };

  const setPermissionMode = (mode: PermissionMode) =>
    send({ type: 'setPermissionMode', sessionId: session.id, mode });

  // Design mode, Plan's Kubi sub-mode: offered in plan when this browser
  // has Kubi; Settle stays reachable while designing either way.
  const kubiOrigin = useKubiOrigin();
  const designing = session.permissionMode === 'plan' && session.planDesign === true;
  const designOffered =
    caps.planMode && canSetMode && session.permissionMode === 'plan' && (designing || kubiOrigin !== null);
  const setPlanDesign = (on: boolean) => send({ type: 'setPlanDesign', sessionId: session.id, on });
  const settle = () => settlePlanDesign(session.id);
  const designControl = !designOffered || (designing && settleBeside) ? null : designing ? (
    <Tooltip label="Designing in Kubi: app code stays read-only. Settle to have the agent write the plan for the chosen design.">
      <Button
        size="compact-xs"
        variant="light"
        leftSection={<IconBrush size={12} />}
        onClick={settle}
        aria-label="Settle plan"
      >
        Settle plan
      </Button>
    </Tooltip>
  ) : (
    <Tooltip label="Design in Kubi first: talk the design through on the canvas, with no question or plan cards, then settle the plan.">
      <Button
        size="compact-xs"
        variant="subtle"
        color="gray"
        leftSection={<IconBrush size={12} />}
        onClick={() => setPlanDesign(true)}
        aria-label="Design mode"
      >
        Design
      </Button>
    </Tooltip>
  );

  // A plan-mode "Allow all" given on a permission card, kept in sight while it holds.
  const allowAll = canSetMode ? planAllowAllActive(session) : null;
  const clearAllowAll = () => send({ type: 'clearPlanAllowAll', sessionId: session.id });
  const allowAllControl = allowAll && (
    <Tooltip label={`You allowed all in this ${allowAll.scope}: plan mode runs covered calls without asking. Click to ask again.`}>
      <Button
        size="compact-xs"
        variant="default"
        rightSection={<IconX size={12} />}
        onClick={clearAllowAll}
        aria-label={`Stop allowing all in this ${allowAll.scope}`}
      >
        Allowing all · {allowAll.scope}
      </Button>
    </Tooltip>
  );

  // The pills' compact twin: the same three modes, with the description each
  // pill carries in its tooltip spelled out under the label instead.
  const modeDot = (value: PermissionMode) => (
    <span
      className={styles.modeMark}
      style={{ '--dot': MODE_DOTS[value] ?? PILL_SWITCH_NEUTRAL_DOT } as CSSProperties}
      aria-hidden
    />
  );
  const permissionModeMenu = (
    <Menu position="top-start" width={260} withinPortal>
      <Menu.Target>
        <UnstyledButton
          className={styles.picker}
          disabled={!canSetMode || !caps.approvals}
          aria-label="Permission mode"
        >
          {caps.approvals && modeDot(session.permissionMode)}
          <span className={styles.pickerLabel}>
            {caps.approvals
              ? designing
                ? `${permissionModeLabel(session.permissionMode)} · Design`
                : permissionModeLabel(session.permissionMode)
              : 'Sandboxed'}
          </span>
          {caps.approvals && <IconChevronDown size={14} />}
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        {SEGMENT_MODES.map((value) => {
          const mode = PERMISSION_MODES.find((m) => m.value === value)!;
          return (
            <Menu.Item
              key={value}
              onClick={() => setPermissionMode(value)}
              leftSection={modeDot(value)}
              rightSection={value === session.permissionMode ? <IconCheck size={14} /> : undefined}
            >
              <Text size="sm">{mode.label}</Text>
              <Text size="xs" c="dimmed">
                {mode.description}
              </Text>
            </Menu.Item>
          );
        })}
        {designOffered && (
          <>
            <Menu.Divider />
            <Menu.Item
              leftSection={<IconBrush size={14} />}
              onClick={designing ? settle : () => setPlanDesign(true)}
            >
              <Text size="sm">{designing ? 'Settle plan' : 'Design in Kubi'}</Text>
              <Text size="xs" c="dimmed">
                {designing
                  ? 'Leave Design mode and have the agent write the plan for the chosen design.'
                  : 'Plan sub-mode: design on the canvas with no question or plan cards.'}
              </Text>
            </Menu.Item>
          </>
        )}
        {allowAll && (
          <>
            <Menu.Divider />
            <Menu.Item leftSection={<IconX size={14} />} onClick={clearAllowAll}>
              <Text size="sm">Allowing all · {allowAll.scope}</Text>
              <Text size="xs" c="dimmed">
                Plan mode runs covered calls without asking. Tap to ask again.
              </Text>
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );

  const routingOn = smartRoutingMode !== 'off' && session.permissionMode !== 'plan';
  const suggestion = session.routingSuggestion;
  const routingTooltip = session.routingPaused
    ? 'Smart routing is paused for this session. Click to resume.'
    : session.lastRouting
      ? `Smart routing is on. Last change: ${modelLabel(session.lastRouting.model)} · ${
          session.lastRouting.effort ?? 'default'
        } (confidence ${session.lastRouting.confidence.toFixed(2)}). Click to pause.`
      : 'Smart routing is on: each turn may move to another allowed model or effort. Click to pause.';
  const chooseModel = (v: string | null) => {
    if (!v || v === session.model) return;
    // Crossing providers on a session that has run drops its
    // conversation, so it is confirmed rather than dispatched.
    if (hasRun && providerForModel(v) !== provider) {
      setOptionsOpen(false);
      setSwitchTo(v);
      return;
    }
    send({ type: 'setModel', sessionId: session.id, model: v });
  };
  const chooseEffort = (v: string | null) =>
    v &&
    send({
      type: 'setReasoningEffort',
      sessionId: session.id,
      effort: v === AUTO_EFFORT ? null : (v as ReasoningEffort),
    });
  const routingBadge = routingOn && (
    // Smart routing's state for this session; a click pauses or resumes it.
    // A manual model/effort change pauses it on the bridge.
    <Tooltip label={routingTooltip} withArrow openDelay={300} multiline maw={260}>
      <Badge
        size="sm"
        variant={session.routingPaused ? 'outline' : 'light'}
        color={session.routingPaused ? 'gray' : 'violet'}
        style={{ cursor: canSetModel ? 'pointer' : undefined, alignSelf: 'center' }}
        onClick={() =>
          canSetModel &&
          send({ type: 'setRoutingPaused', sessionId: session.id, paused: !session.routingPaused })
        }
      >
        {session.routingPaused ? 'auto off' : 'auto'}
      </Badge>
    </Tooltip>
  );
  // The phone's Options sheet. A desktop has its own menus for these, below.
  const modelControls = (
    <>
      <Select
        w="100%"
        label="Model"
        disabled={!canSetModel}
        comboboxProps={SHEET_COMBOBOX}
        dropdownOpened={modelDropdownOpen}
        onDropdownOpen={() => setModelDropdownOpen(true)}
        onDropdownClose={() => setModelDropdownOpen(false)}
        // Both providers, with every model this machine or this session cannot
        // take rendered disabled. The reason sits on the models it applies to
        // rather than beside the control, and where the fix is a CLI install
        // the icon opens the pane that carries it.
        data={modelSelectData(models, session.model, {
          unavailable: modelUnavailable,
          warn: modelWarn,
        })}
        renderOption={describedOptionRenderer(() => {
          setModelDropdownOpen(false);
          setOptionsOpen(false);
          setSettingsSection('updates');
        })}
        styles={describedOptionStyles}
        value={session.model}
        onChange={chooseModel}
        allowDeselect={false}
      />
      {/* Disabled rather than hidden on an engine with no effort control, for
              the same reason the permission segments above are, and inside a span
              so the tooltip fires over it. */}
      <Tooltip
        label={
          caps.reasoningEfforts.length
            ? 'How hard the model thinks. Takes effect on the next turn.'
            : 'This engine does not expose a reasoning-effort control.'
        }
        withArrow
        openDelay={400}
      >
        <span
          style={{
            display: 'inline-flex',
            width: '100%',
          }}
        >
          <Select
            w="100%"
            label="Reasoning effort"
            disabled={!canSetModel || caps.reasoningEfforts.length === 0}
            comboboxProps={SHEET_COMBOBOX}
            data={effortSelectData(caps.reasoningEfforts, session.reasoningEffort)}
            renderOption={renderOptionWithDescription}
            value={session.reasoningEffort ?? AUTO_EFFORT}
            onChange={chooseEffort}
            allowDeselect={false}
          />
        </span>
      </Tooltip>
      {routingBadge}
    </>
  );
  const stopTurn = () => send({ type: 'interrupt', sessionId: session.id });

  const borderColor = remote.isRemote ? 'var(--mantine-color-grape-5)' : undefined;

  // Desktop toolbar pieces.
  const modelData = modelSelectData(models, session.model, {
    unavailable: modelUnavailable,
    warn: modelWarn,
  });
  const effortData = effortSelectData(caps.reasoningEfforts, session.reasoningEffort);
  const effortValue = session.reasoningEffort ?? AUTO_EFFORT;
  const modeSwitch = (
    <PillSwitch
      items={SEGMENT_MODES.map((value) => {
        const mode = PERMISSION_MODES.find((m) => m.value === value)!;
        return { value, label: mode.label, tooltip: mode.description, dot: MODE_DOTS[value] ?? PILL_SWITCH_NEUTRAL_DOT };
      })}
      value={session.permissionMode}
      onChange={setPermissionMode}
      aria-label="Permission mode"
      disabled={!canSetMode || !caps.approvals}
      tooltipsDisabled={!caps.approvals}
    />
  );
  const modelMenu = (
    <ModelMenu
      options={modelData}
      text={modelLabel(session.model)}
      onChange={chooseModel}
      onFix={() => setSettingsSection('updates')}
      disabled={!canSetModel}
      position={compact ? 'top-end' : 'top-start'}
      // In the Options popover, whose outside a portal would be.
      inline={compact}
    />
  );
  const effortMenu = (
    <EffortMenu
      label="Reasoning effort"
      options={effortData}
      value={effortValue}
      onChange={chooseEffort}
      disabled={!canSetModel || caps.reasoningEfforts.length === 0}
      tooltip={
        caps.reasoningEfforts.length
          ? 'How hard the model thinks. Takes effect on the next turn.'
          : 'This engine does not expose a reasoning-effort control.'
      }
      position={compact ? 'top-end' : 'top-start'}
      inline={compact}
    />
  );
  const onMic = () => {
    if (dictation.voiceBlock) {
      if (dictation.voiceBlockActionable) setSettingsSection('voice');
      else setVoiceError(dictation.voiceBlock);
      return;
    }
    void (voice === 'recording' ? dictation.finish() : dictation.start());
  };
  const micLabel = dictation.voiceBlock
    ? dictation.voiceBlockActionable
      ? `${dictation.voiceBlock} — open Voice input settings`
      : dictation.voiceBlock
    : voice === 'recording'
      ? 'Finish and transcribe'
      : voice === 'transcribing'
        ? 'Transcribing…'
        : 'Dictate';
  const dictateControl = (
    <div className={styles.anchor}>
      <Tooltip label={micLabel} withArrow multiline maw={260} disabled={voice === 'recording'}>
        <UnstyledButton
          className={styles.iconButton}
          data-active={voice === 'recording' || undefined}
          aria-label={dictation.voiceBlock ?? micLabel}
          aria-disabled={dictation.voiceBlock !== null || undefined}
          disabled={voice === 'transcribing'}
          onClick={onMic}
        >
          {voice === 'transcribing' ? (
            <Loader size={14} color="gray" />
          ) : (
            <IconMicrophone size={compact ? 18 : 16} opacity={dictation.voiceBlock ? 0.5 : 1} />
          )}
        </UnstyledButton>
      </Tooltip>
    </div>
  );
  // While dictating, a bar at the top of the composer card: status and time on
  // the left, the actions on the right. What is heard goes into the prompt below
  // it — text, and waves for speech not transcribed yet — so nothing covers the
  // field. It stays through the final transcription with every action disabled:
  // by then the recording is over and the text is on its way. No Send of its own:
  // the toolbar's finishes the recording too. A phone shows the waveform instead.
  const dictationBar = !isPhone && voice !== 'idle' && (
    <div className={styles.dictationBar}>
      <div className={styles.dictationStatus} aria-live="polite">
        {/* One dot throughout, red while listening and grey while transcribing: a
            spinner in its place was a different size and nudged the label. */}
        <span
          className={styles.recordingDot}
          data-transcribing={voice === 'transcribing' || undefined}
          aria-hidden
        />
        <span>{voice === 'recording' ? 'Listening' : 'Transcribing…'}</span>
      </div>
      {/* Near the limit the time gives way to the countdown and its "+2 min". */}
      <div className={styles.dictationTimer}>
        {dictation.remainingMs !== null ? (
          <VoiceLimitNotice dictation={dictation} keepFocus />
        ) : (
          `${formatElapsed(dictation.elapsed)} / ${formatElapsed(dictation.limitSeconds * 1000)}`
        )}
      </div>
      <div className={styles.actions}>
        <UnstyledButton
          className={`${styles.ghostButton} ${styles.dictationDiscard}`}
          onMouseDown={(e) => e.preventDefault()}
          disabled={voice !== 'recording'}
          onClick={dictation.cancel}
        >
          <IconTrash size={12} />
          Discard
        </UnstyledButton>
        <UnstyledButton
          className={`${styles.ghostButton} ${styles.dictationDone}`}
          onMouseDown={(e) => e.preventDefault()}
          disabled={voice !== 'recording'}
          // Ends the recording; the text stays in the prompt for editing.
          onClick={() => void dictation.finish()}
        >
          <IconCheck size={12} />
          Done
        </UnstyledButton>
      </div>
    </div>
  );
  const sendLabel = awaitingApproval
    ? "Send — keeps iterating on this step (won't advance the workflow)"
    : bgTasks > 0
      ? 'Send — the background task keeps running'
      : 'Send message';
  const stopLabel =
    session.workflow?.started &&
    session.workflow.stepStatuses[session.workflow.stepIndex] === 'running'
      ? 'Stop — the step will wait for your review'
      : 'Interrupt';
  const showCost =
    sessionCost.usd != null &&
    (!caps.contextWindow || (!session.contextSummary && !session.contextUsage));
  const goalButton = (
    <Tooltip label={goalTooltip}>
      <span className={styles.anchor}>
        <UnstyledButton
          className={styles.iconButton}
          data-active={shownGoal ? true : undefined}
          aria-label="Goal"
          disabled={goalDisabledReason !== null}
          onClick={() => setGoalOpen(true)}
        >
          <IconTarget size={14} />
        </UnstyledButton>
      </span>
    </Tooltip>
  );
  // Compact, the goal is in Options; a set one still shows on its chip above the prompt.
  const goalOption = (
    <Button
      size={isPhone ? 'sm' : 'xs'}
      variant="default"
      fullWidth
      leftSection={<IconTarget size={14} />}
      disabled={goalDisabledReason !== null}
      onClick={() => {
        setOptionsOpen(false);
        setGoalOpen(true);
      }}
    >
      {shownGoal ? 'Edit goal' : 'Set a goal'}
    </Button>
  );
  const optionsButton = (
    <UnstyledButton
      className={styles.iconButton}
      data-active={optionsOpen || undefined}
      aria-label="Options"
      onClick={() => setOptionsOpen((o) => !o)}
    >
      <IconAdjustmentsHorizontal size={18} />
    </UnstyledButton>
  );
  const costNote = showCost && (
    <Text size="xs" c="dimmed">
      Session cost {formatSpendUsd(sessionCost.usd!, sessionCost.estimated)}
    </Text>
  );
  const stopButton = interruptible && (
    <Tooltip label={stopLabel}>
      <UnstyledButton
        className={styles.stop}
        disabled={!canInterrupt}
        aria-label="Stop current turn"
        onClick={stopTurn}
      >
        <span className={styles.stopSquare} />
      </UnstyledButton>
    </Tooltip>
  );

  // One delay group for every tooltip in the composer: the first waits
  // TOOLTIP_OPEN_DELAY before showing, and moving on to a neighbour while one
  // is open shows the next straight away.
  const body = (
    <MantineTooltip.Group openDelay={TOOLTIP_OPEN_DELAY} closeDelay={100}>
      <FileDropPanel zone={onGen ? 'off' : drop.zone} files={drop.files} />
      {(bgTasks > 0 || dictationBar) && (
        <div className={styles.top}>
          <BackgroundTasks session={session} />
          {dictationBar}
        </div>
      )}
      {readOnly && (
        <div className={styles.readOnlyStrip}>
          <span className={styles.readOnlyBadge}>
            <IconLock size={12} />
            Runs in installed app
          </span>
          <Text size="xs" c="dimmed" className={styles.readOnlyText}>
            Read-only here. Continue in a dev copy to keep going.
          </Text>
          <Button size="compact-xs" variant="light" color="orange" loading={forking} onClick={continueHere}>
            Continue here
          </Button>
        </div>
      )}
      {shownGoal && (
        <GoalChip
          goal={shownGoal}
          stepIndex={stepGoal?.stepIndex}
          canEdit={canPrompt}
          onEdit={() => setGoalOpen(true)}
          onClear={() => send({ type: 'clearGoal', sessionId: session.id })}
        />
      )}
      <PlanQuoteChip sessionId={session.id} />
      <DesignAnnotationLines sessionId={session.id} />
      <KubiSelectionChip sessionId={session.id} onAddNote={canAddNote ? addNote : undefined} />
      {!isPhone && (attachments.length > 0 || pendingFiles.length > 0) && (
        <div className={styles.attachments}>
          {attachments.map((att, i) => (
            <AttachmentChip
              key={i}
              att={att}
              onOpen={() => openAttachment(i)}
              onRemove={() => removeAttachment(i)}
            />
          ))}
          {pendingFiles.map((f) => (
            <div key={f.id} className={styles.file} aria-label={`Preparing ${f.name}`}>
              <div className={styles.fileThumb}>
                <Loader size={14} color="gray" />
              </div>
              <div className={styles.fileMeta}>
                <div className={styles.fileName} title={f.name}>
                  {f.name}
                </div>
                <div className={styles.fileSize}>Preparing…</div>
              </div>
            </div>
          ))}
        </div>
      )}
      {isPhone && (attachments.length > 0 || pendingFiles.length > 0) && (
        <Group gap="xs" px={6} pb={6}>
          {attachments.map((att, i) => (
            <PreviewTile
              key={i}
              att={att}
              onOpen={() => openAttachment(i)}
              onRemove={() => removeAttachment(i)}
            />
          ))}
          {pendingFiles.map((f) => (
            <Tooltip key={f.id} label={`Preparing ${f.name}…`}>
              <Paper
                withBorder
                radius="md"
                aria-label={`Preparing ${f.name}`}
                style={{
                  width: 64,
                  height: 64,
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Loader size="sm" />
              </Paper>
            </Tooltip>
          ))}
          {preparing && (
            <Text size="xs" c="dimmed">
              Preparing image…
            </Text>
          )}
        </Group>
      )}
      <PictureMarkLines held={pictureMarks} hint={drawing} onDone={() => rootRef.current?.querySelector<HTMLElement>('[data-picture-stage]')?.focus({ preventScroll: true })} onShow={(id) => openAttachment(Number(id))} />
      {suggestion && (
        // Ask-mode routing: the turn is held on the bridge until one of these.
        <Paper withBorder radius="md" p="xs" mx={6} mb={6}>
          <Group justify="space-between" gap="xs" wrap="nowrap">
            <Text size="sm">
              JEV suggests {modelLabel(suggestion.model)} · {suggestion.effort ?? 'default'} (
              {suggestion.confidence.toFixed(2)})
            </Text>
            <Group gap={6} wrap="nowrap">
              <Button
                size="compact-xs"
                disabled={!canSetModel}
                onClick={() => send({ type: 'routingChoice', sessionId: session.id, accept: true })}
              >
                Switch &amp; send
              </Button>
              <Button
                size="compact-xs"
                variant="default"
                disabled={!canSetModel}
                onClick={() => send({ type: 'routingChoice', sessionId: session.id, accept: false })}
              >
                Send as is
              </Button>
            </Group>
          </Group>
        </Paper>
      )}
      {connectionStatus !== 'connected' && (
        <Text size="xs" c="dimmed" px={6} pb={6}>
          Reconnecting — messages are queued and sent once connected
        </Text>
      )}
      {!canPrompt && !readOnly && (
        <Text size="xs" c="dimmed" px={6} pb={6}>
          You have view-only access to this session.
        </Text>
      )}
      {canPrompt && needsApproval && (
        // Said before sending, not after: a prompt that silently waits for
        // somebody else to release it reads as a broken send.
        <Text size="xs" c="dimmed" px={6} pb={6}>
          Your prompts wait for the owner to release them.
        </Text>
      )}
      {machineBlock && (
        // Named, not dimmed: this is why the send button is dead, and the
        // alternative is a prompt that looks sent and never runs. Deliberately not
        // a banner — ConnectionBanner/WorkerBanner/UpdateBanner keep their own
        // "exactly one at a time" precedence, and machine health belongs on the
        // surface you are about to type into.
        <Text size="xs" c="orange" px={6} pb={6}>
          {machineBlock}
        </Text>
      )}
      {voiceError && (
        // Click to dismiss, like the sidebar's action error: a notice about one
        // dictation, not a state.
        <Text size="xs" c="red" px={6} pb={6} onClick={() => setVoiceError(null)} style={{ cursor: 'pointer' }}>
          {voiceError}
        </Text>
      )}
      {!isPhone && <FastEnglishOffer sessionId={session.id} voice={voice} />}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.currentTarget.files) void addFiles(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      {/* Positioned so the recording overlay can sit exactly over the input,
          which stays mounted underneath — its caret is where the text lands. */}
      <Box
        style={{ position: 'relative' }}
        // ⌘/Ctrl+Enter: "Add note" while a Kubi selection is attached (the input itself leaves it unbound).
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || !canAddNote) return;
          if (e.nativeEvent.isComposing) return;
          e.preventDefault();
          addNote();
        }}
      >
        <MentionInput
          value={prompt}
          onChange={setPrompt}
          onSubmit={submit}
          cwd={session.cwd}
          roots={rootsForCwd(projects, session.cwd)}
          placeholder={
            session.workflow && !session.workflow.started
              ? isStudio(session.workflow.def)
                ? 'Describe your video idea. Attach references if you have them…'
                : 'Describe the task — this kicks off the workflow…'
              : `Message ${provider === 'openai' ? 'Codex' : provider === 'antigravity' ? 'Antigravity' : 'Claude'}…${
                  compact ? '' : ` (↵ to send, ⇧↵ for newline${steers ? ', ⌥↵ to queue' : ''})`
                }`
          }
          source={named}
          textareaRef={textareaRef}
          handleRef={mentionRef}
          minRows={compact ? 1 : 3}
          onFocusChange={setComposerFocused}
          onPasteFiles={(files) => void addFiles(files)}
          readOnly={voice !== 'idle'}
        />
        {isPhone && voice === 'recording' && voiceLevel && (
          // ChatGPT-style: while recording, the input *is* the waveform, on the
          // card's own fill. On a desktop a bar over the prompt carries the
          // recording instead.
          <Group gap="xs" px={4} wrap="nowrap" className={styles.waveform}>
            <Box style={{ flex: 1, minWidth: 0 }} c="dimmed">
              <VoiceWaveform level={voiceLevel} height={24} />
            </Box>
            {/* Near the limit the timer gives way to the countdown and its
                "+2 min"; pressing it must not take focus off the textarea. */}
            {dictation.remainingMs !== null ? (
              <VoiceLimitNotice dictation={dictation} keepFocus />
            ) : (
              <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatElapsed(dictation.elapsed)}
              </Text>
            )}
          </Group>
        )}
      </Box>
      <div className={styles.toolbar}>
        <div className={styles.tools}>
          <div className={styles.toolPair}>
            <Tooltip label="Attach files">
              <UnstyledButton
                className={styles.iconButton}
                aria-label="Attach files"
                disabled={!canPrompt}
                onClick={() => fileInputRef.current?.click()}
              >
                <IconPaperclip size={compact ? 18 : 14} />
              </UnstyledButton>
            </Tooltip>
            {!compact && !coordinator && !workflowWaiting && goalButton}
          </div>
          {compact ? (
            <>
              {/* The mode is the one setting worth knowing before you send, so it
                  is its own dropdown; the rarer goal, model and context settings sit
                  behind Options: a sheet on a phone, a popover on a desktop. While a
                  workflow waits, nothing in there would have an effect. */}
              {!coordinator && permissionModeMenu}
              {workflowWaiting ? null : isPhone ? (
                optionsButton
              ) : (
                <Popover
                  opened={optionsOpen}
                  onChange={setOptionsOpen}
                  position="top-start"
                  offset={8}
                  width={232}
                >
                  <Popover.Target>{optionsButton}</Popover.Target>
                  <Popover.Dropdown className={`${styles.palette} ${styles.options}`}>
                    <div className={styles.optionsRow}>
                      <span>Model</span>
                      {modelMenu}
                    </div>
                    <div className={styles.optionsRow}>
                      <span>Effort</span>
                      {effortMenu}
                    </div>
                    {routingBadge && (
                      <div className={styles.optionsRow}>
                        <span>Smart routing</span>
                        {routingBadge}
                      </div>
                    )}
                    <div className={styles.optionsRow}>
                      <span>Context</span>
                      <ContextWindowIndicator session={session} withinPortal={false} />
                    </div>
                    {costNote}
                    {!coordinator && goalOption}
                  </Popover.Dropdown>
                </Popover>
              )}
            </>
          ) : (
            <>
              {/* Visible but disabled for a codex session, deliberately: its absence
                  would read as a bug, and the tooltip is where the reduced surface
                  gets explained. Only wrapped in that disabled state — each mode
                  carries its own description tooltip otherwise. */}
              {coordinator ? null : caps.approvals ? (
                modeSwitch
              ) : (
                <Tooltip
                  label={
                    'This session runs sandboxed and approves its own tool calls. ' +
                    'Plan mode is read-only here, and your MCP connections do not apply.'
                  }
                  withArrow
                  openDelay={400}
                >
                  <span className={styles.anchor}>{modeSwitch}</span>
                </Tooltip>
              )}
              {designControl}
              {allowAllControl}
              {!workflowWaiting && (
                <>
                  {modelMenu}
                  {effortMenu}
                  {routingBadge}
                </>
              )}
            </>
          )}
        </div>
        <div className={styles.tools}>
          {!compact && <ContextWindowIndicator session={session} />}
          {!compact && showCost && (
            <span className={styles.cost}>{formatSpendUsd(sessionCost.usd!, sessionCost.estimated)}</span>
          )}
          {/* Conversation mode just before the mic: both are the voice way in.
              Compact, it gives way once something is typed, or Stop, Queue and Send
              would not fit beside the mode. */}
          {canPrompt && voice === 'idle' && (!compact || nothingToSend) && (
            <div className={styles.anchor}>
              <ConversationButton
                sessionId={session.id}
                className={styles.iconButton}
                iconSize={compact ? 18 : 16}
              />
            </div>
          )}
          {canPrompt &&
            (isPhone ? (
              <DictateButton dictation={dictation} iconSize={18} onBlockedClick={() => setSettingsSection('voice')} />
            ) : (
              dictateControl
            ))}
          {/* Running, Send gives way to Stop; it comes back beside Stop once
              there is something to steer in (or queue, ⌥↵ — a button of its own
              on a phone, which has no ⌥). */}
          {compact && stopButton}
          {isPhone && steers && !nothingToSend && (
            <UnstyledButton
              className={styles.iconButton}
              disabled={cannotSend}
              aria-label="Queue message"
              onClick={() => submit({ queue: true })}
            >
              <IconClock size={18} />
            </UnstyledButton>
          )}
          {(!interruptible || !nothingToSend) && (
            <Tooltip
              label={
                interruptible
                  ? steers
                    ? 'Send into the current turn — ⌥↵ to queue for after'
                    : 'Queue message — sends after the current turn'
                  : sendLabel
              }
            >
              <UnstyledButton
                className={styles.send}
                data-ready={!cannotSend || undefined}
                aria-label={interruptible && !steers ? 'Queue message' : 'Send message'}
                onClick={() => submit()}
                disabled={cannotSend}
              >
                {compact ? <IconArrowUp size={18} stroke={2.4} /> : <IconSend size={16} />}
              </UnstyledButton>
            </Tooltip>
          )}
          {!compact && stopButton}
        </div>
      </div>
      {/* Sized by its content, not by a share of the screen: a sheet pinned at
          80dvh is the same height whether it holds four controls or one, and
          four controls do not fill a phone. The top padding on
          `.lines-mobile-sheet-inner` is what stops a long one running off the top. */}
      <Drawer
        opened={isPhone && optionsOpen}
        onClose={() => setOptionsOpen(false)}
        position="bottom"
        size="auto"
        padding="sm"
        title="Options"
        classNames={{
          content: 'lines-mobile-sheet',
          inner: 'lines-mobile-sheet-inner',
        }}
      >
        <Stack gap="sm" className="lines-safe-bottom">
          {/* The mode itself lives in its own dropdown on the row; only the
              sandbox caption stays, since a disabled "Sandboxed" chip cannot
              explain itself. */}
          {!caps.approvals && (
            <Text size="xs" c="dimmed">
              Sandboxed: this session approves its own tool calls. Plan mode is read-only, and your MCP connections do not apply.
            </Text>
          )}
          {modelControls}
          {!coordinator && goalOption}
          {goalDisabledReason && !coordinator && (
            <Text size="xs" c="dimmed">
              {goalDisabledReason}
            </Text>
          )}
          {!canSetModel && (
            <Text size="xs" c="dimmed">
              Your access does not allow changing the model or reasoning effort.
            </Text>
          )}
          {caps.reasoningEfforts.length === 0 && (
            <Text size="xs" c="dimmed">
              This engine does not expose a reasoning-effort control.
            </Text>
          )}
          {[...new Set([...Object.values(modelUnavailable), ...Object.values(modelWarn)])].map(
            (reason) => (
              <Text key={reason} size="xs" c="dimmed">
                {reason}
              </Text>
            ),
          )}
          <ContextWindowIndicator session={session} inline />
          {costNote}
        </Stack>
      </Drawer>
      {/* Opened only from a model's or the mic's warning icon — the pane that carries the
          version, the floor and the install command. Rendered here, exactly as
          SyncIndicator opens its own copy at Diagnostics. */}
      <GoalModal session={session} opened={goalOpen} onClose={() => setGoalOpen(false)} />
      <SettingsModal
        opened={settingsSection !== null}
        onClose={() => setSettingsSection(null)}
        initialSection={settingsSection ?? 'updates'}
      />
      <ConfirmModal
        opened={switchTo !== null}
        title="Switch provider?"
        message={
          [
            `This session has been running on ${agentLabel(session)}. ` +
              `Moving it to ${modelLabel(switchTo ?? '')} starts a brand-new conversation: ` +
              'everything said so far is dropped, and a summary of it is sent as the first ' +
              'message instead. The transcript here is kept — but the summary is lossy, so ' +
              'anything it misses is gone from the new model’s view.',
            // Named before the click, because it is not undone afterwards.
            interruptible ? 'The turn running now is stopped first.' : '',
            nextStep
              ? `Step ${nextStep.index + 1} takes the workflow’s own model back` +
                (nextStep.model ? ` (${modelLabel(nextStep.model)})` : '') +
                '.' +
                // Only when the switch actually changes what that step does: a step
                // already set to start fresh would have done this anyway.
                (nextStep.inherits
                  ? ' It continues this conversation, so it will start fresh from the ' +
                    'previous step’s output instead.'
                  : '')
              : '',
          ]
            .filter(Boolean)
            .join(' ')
        }
        confirmLabel="Switch and summarize"
        confirmLoading={switching}
        onConfirm={() => {
          if (!switchTo) return;
          setSwitching(true);
          send({
            type: 'switchProvider',
            sessionId: session.id,
            model: switchTo,
          });
        }}
        onCancel={() => setSwitchTo(null)}
      />
      {picker.node}
      <Modal
        opened={lightbox !== null}
        onClose={() => setLightbox(null)}
        withCloseButton={false}
        centered
        padding={0}
        size="auto"
        styles={{ content: { background: 'transparent', boxShadow: 'none' } }}
      >
        {lightbox && (
          <img
            src={lightbox}
            alt=""
            style={{
              maxWidth: '90vw',
              maxHeight: 'calc(var(--lines-viewport) - var(--lines-safe-top) - 2rem)',
              display: 'block',
              borderRadius: 8,
            }}
          />
        )}
      </Modal>
    </MantineTooltip.Group>
  );

  return (
    // One root at both widths: turning a phone must not remount the prompt, or
    // take a dictation in progress away from under the mic.
    <div
      ref={rootRef}
      className={`${styles.palette} ${styles.root} lines-transcript-column`}
      data-testid="composer"
      // The compact look, and where a desktop's differs from the phone's.
      data-phone={compact || undefined}
      data-narrow={(compact && !isPhone) || undefined}
      data-tab={genOffered ? tab : undefined}
      {...assetDrop.handlers}
    >
      {genOffered && (
        <div className={styles.tabbed} data-drop={(onGen && drop.zone !== 'off') || undefined}>
          <ComposerTabs tab={tab} onChange={(next) => setComposerTab(session.id, next)} />
          {onGen && (
            <div
              ref={genRef}
              className={styles.genCard}
              data-drop={drop.zone !== 'off' ? drop.zone : undefined}
              data-landed={drop.landed || undefined}
            >
              <GenComposer session={session} />
              <FileDropPanel zone={drop.zone} files={drop.files} adds="Adds to what you generate from" flush />
            </div>
          )}
        </div>
      )}
      {/* Chat's own stays mounted behind Gen AI, so its draft and a dictation survive the switch. */}
      <div
        className={styles.wrap}
        style={tab === 'gen' ? { display: 'none' } : undefined}
        data-drop={drop.zone !== 'off' ? drop.zone : undefined}
      >
        <div
          ref={dropRef}
          className={styles.card}
          data-mode={session.permissionMode}
          data-running={session.status === 'running' || undefined}
          data-drop={drop.zone !== 'off' ? drop.zone : undefined}
          data-landed={drop.landed || undefined}
          style={{ borderColor }}
        >
          {body}
        </div>
      </div>
      {light !== 'hidden' && (
        // No halo on a phone: a blur repainted for as long as a turn runs.
        <ComposerLight exiting={light === 'exiting'} halo={!isPhone} dropping={drop.zone !== 'off'} open={genOffered ? tab : undefined} />
      )}
      <ComposerPasteHint active={pasteReady} what={onGen ? 'media' : undefined} open={genOffered ? tab : undefined} />
      {opened && !onGen && (
        <PictureAnnotator
          key={openedPicture}
          id={openedPicture!}
          src={`data:${opened.mediaType};base64,${opened.data}`}
          name=""
          box={rootRef.current}
          held={pictureMarks}
          drawing={drawing}
          onDrawing={setDrawing}
          onClose={closePicture}
        />
      )}
      {assetDrop.cover}
      <FileDropScrim active={drop.zone !== 'off'} />
    </div>
  );
}
