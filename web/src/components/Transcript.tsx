import {
  createContext,
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Collapse,
  Divider,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  Skeleton,
  Stack,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useClipboard, useHover } from '@mantine/hooks';
import {
  IconArchive,
  IconArrowBackUp,
  IconArrowDown,
  IconArrowsExchange,
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconFile,
  IconLogin,
  IconPencil,
  IconPlayerSkipForward,
  IconRefresh,
  IconRoute,
  IconTarget,
  IconZoomIn,
} from '@tabler/icons-react';
import type {
  Attachment,
  ContextCompactData,
  GoalMarkerData,
  ParallelOverlapData,
  PermissionRequestData,
  ProviderSwitchData,
  TranscriptEvent,
  WorkflowMarkerData,
} from '@lines/shared';
import { annotationsAsList, buildMatcher, copyBlock, hasEstimatedSpend, isLinesSession, rewindBlock, saidOf } from '@lines/shared';
import { agentLabel, sessionCaps } from '../lib/capabilities';
import { useStore } from '../store';
import { useIsCoarse, useIsPhone } from '../lib/layout';
import { messageActionsShown, tapsMessage } from '../lib/pointer';
import { send } from '../ws';
import {
  buildTranscript,
  findItemIndexForSeq,
  foldAgentTurns,
  reconcileItems,
  turnToolStats,
  type AgentTurnItem,
  type QuickTurnItem,
  type ResultItem,
  type TranscriptItem,
} from '../lib/transcript';
import { REVEAL_STEP_EVENT } from '../lib/workflowReveal';
import { DesignAnnotationsLine } from './annotate/AnnotationsLine';
import { AttachedAnnotationsLine } from './annotate/MarkedPicture';
import { StepPromptHeader } from './StepPromptHeader';
import { modelLabel } from './workflow/StepSettings';
import { requestRest } from '../lib/transcriptBackfill';
import {
  anchorDelta,
  firstVisibleRow,
  idleGrowth,
  type RowAnchor,
  SCROLL_SETTLE_MS,
  settleDelay,
} from '../lib/transcriptWindow';
import { useAttachmentUrl } from '../lib/files';
import { useStepResolver } from '../lib/useStepResolver';
import { mentionKindMeta } from '../lib/mentions';
import { formatDuration, formatSpendUsd, formatTokens, skippableFailedStep } from '../lib/format';
import { useClaudeLoginNeeded } from '../lib/can';
import { sessionRecoveryText } from '../lib/recoveryStatus';
import { PromptAuthor } from './PromptAuthor';
import { Markdown, ReplyFiles } from './Markdown';
import { FileChip } from './FileChip';
import { SessionChip } from './SessionChip';
import { LinesEventRow, SortItOut, ViaMessage, WatchRow } from './LinesRows';
import { readingBlock, VoiceLine } from './ReadAloud';
import { QuickAnswer } from './QuickAnswer';
import { ToolGroup } from './ToolGroup';
import { PermissionPrompt } from './PermissionPrompt';
import { GenRunCard } from './gen/GenRunCard';
import { AssetFace, ClipTime } from './gen/media';
import { useAsset, useGenEnabled, usePresses, viewAsset } from '../lib/gen';
import { withoutGen, withPresses } from '../lib/genCard';
import { ActivityRow } from './ActivityRow';
import { ConfirmModal } from './ConfirmModal';
import { DesignList } from './DesignPreview';
import { TurnChecklist } from './TurnChecklist';
import { Reveal } from './Reveal';
import { useChangeKey } from '../lib/useChangeKey';
import { spokenView } from '../lib/speechSelector';
import { quickTurns, replyText } from '../lib/quickView';
import { latestDesignTurn, noteDesignTurn } from '../lib/kubiPreview';
import { taskCarries, turnSteps, type TaskState } from '../lib/turnSteps';

/**
 * A workflow marker the transcript renders. Only the load-bearing ones do — see
 * {@link isNoisyWorkflowMarker}, which drops the rest before they reach here, so
 * this has no branch for `approved` / `retried` / `interrupted` / a clean park.
 */
function WorkflowMarker({ data }: { data: WorkflowMarkerData }) {
  // No visible divider for a step start: the step's opening bubble already names
  // the step (StepPromptHeader). Kept as an invisible anchor for the stepper's
  // click-to-scroll and progress bar. It sits right above that bubble, and the
  // negative margin cancels the Stack gap a zero-height row would otherwise add.
  if (data.event === 'started') {
    return (
      <Box
        data-workflow-step={data.stepIndex}
        aria-hidden
        style={{ height: 0, marginBottom: 'calc(-1 * var(--stack-gap, 0px))' }}
      />
    );
  }
  const label =
    data.event === 'waiting-approval'
      ? data.missingOutputs?.length
        ? `${data.stepName} — not run: nothing published for ${data.missingOutputs
            .map((n) => `{outputs.${n}}`)
            .join(', ')}`
        : `${data.stepName} — failed, retry or skip it`
      : 'Workflow complete';
  return (
    <Divider
      label={
        <Group gap={6}>
          <IconRoute size={12} />
          <Text size="xs">{label}</Text>
        </Group>
      }
      labelPosition="center"
      color={data.event === 'workflow-done' ? 'teal' : 'gray'}
    />
  );
}

/**
 * A mid-session model change, e.g. "Sonnet 5.5 → Opus 5.5". Deliberately quieter
 * than the other dividers: two short hairlines that fade toward the edges, no
 * icon or chip. The builder places it above the prompt that first ran on the
 * new model.
 */
function ModelChangeMarker({ from, to }: { from?: string; to: string }) {
  // Primitives, so an unrelated store change does not re-render the row.
  const fromLabel = useStore((s) => (from ? modelLabel(s.models, from) : null));
  const toLabel = useStore((s) => modelLabel(s.models, to));
  const hairline = (fadeFrom: 'left' | 'right') => (
    <Box
      h={1}
      style={{
        width: 96,
        minWidth: 16,
        flexShrink: 1,
        opacity: 0.7,
        background: `linear-gradient(to ${fadeFrom === 'left' ? 'right' : 'left'}, transparent, var(--mantine-color-default-border))`,
      }}
    />
  );
  return (
    <Group gap={10} justify="center" wrap="nowrap">
      {hairline('left')}
      <Text fz={11} c="dimmed" style={{ whiteSpace: 'nowrap' }}>
        {fromLabel && <>{fromLabel} → </>}
        <Text span inherit c="var(--mantine-color-text)" opacity={0.8}>
          {toLabel}
        </Text>
      </Text>
      {hairline('right')}
    </Group>
  );
}

/** Turn count suffix for a goal marker, e.g. " (3/10)". */
function goalTurns(data: GoalMarkerData): string {
  return data.turnsUsed != null && data.maxTurns != null ? ` (${data.turnsUsed}/${data.maxTurns})` : '';
}

const GOAL_PAUSE_LABEL: Record<NonNullable<GoalMarkerData['pauseReason']>, string> = {
  cap: 'turn limit reached',
  'turn-failed': 'the turn failed',
  'judge-failed': 'the goal could not be checked',
  restart: 'the bridge restarted',
};

/** Session goal transition: set, judged, paused, stopped or cleared. */
export function GoalMarker({ data }: { data: GoalMarkerData }) {
  const label =
    data.event === 'set'
      ? `Goal set: ${data.condition ?? ''}`
      : data.event === 'met'
        ? `Goal met${goalTurns(data)}`
        : data.event === 'unmet'
          ? `Goal not met yet — continuing${goalTurns(data)}`
          : data.event === 'paused'
            ? `Goal paused: ${data.pauseReason ? GOAL_PAUSE_LABEL[data.pauseReason] : 'paused'}${goalTurns(data)}`
            : data.event === 'stopped'
              ? 'Goal stopped — Stop never auto-continues'
              : 'Goal cleared';
  return (
    <Stack gap={2}>
      <Divider
        label={
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconTarget size={12} />
            <Text size="xs" lineClamp={1}>
              {data.stepIndex !== undefined ? `Step ${data.stepIndex + 1} · ` : ''}
              {label}
            </Text>
          </Group>
        }
        labelPosition="center"
        color={data.event === 'met' ? 'teal' : data.event === 'paused' ? 'orange' : 'gray'}
      />
      {data.reason && (
        <Text size="xs" c="dimmed" ta="center" lineClamp={2} style={{ overflowWrap: 'anywhere' }}>
          {data.reason}
        </Text>
      )}
    </Stack>
  );
}

/** Compaction marker: the conversation up to here was replaced by a summary. */
function ContextCompactMarker({ data, stale }: { data: ContextCompactData; stale?: boolean }) {
  // `stale` is an unmatched 'requested' with no turn left to close it — the
  // compaction died with its query (a worker restart, a crash). Nothing is
  // compacting any more, so it reads as stopped rather than spinning forever.
  const pending = data.phase === 'requested' && !stale;
  const failed = data.ok === false || (data.phase === 'requested' && stale);
  const label = pending
    ? 'Compacting context…'
    : failed
      ? data.error === 'no-compact-boundary'
        ? 'Compaction unavailable — nothing was compacted'
        : 'Compaction stopped — nothing was compacted'
      : data.preTokens != null && data.postTokens != null
        ? `Compacted: ${formatTokens(data.preTokens)} → ${formatTokens(data.postTokens)} tokens`
        : data.trigger === 'auto'
          ? 'Context auto-compacted'
          : 'Context compacted';
  return (
    <Divider
      label={
        <Group gap={6}>
          {pending ? <Loader size={10} /> : <IconArchive size={12} />}
          <Text size="xs">{label}</Text>
        </Group>
      }
      labelPosition="center"
      color={failed ? 'orange' : 'gray'}
    />
  );
}

/**
 * Provider-switch marker: the conversation above this line was dropped, and the
 * model below it was seeded with a summary of it.
 *
 * The only durable signal that the transcript above is invisible to the model
 * below, so it renders whether or not the summary worked — a fallback seed says
 * so rather than disappearing.
 */
function ProviderSwitchMarker({ data, handoff }: { data: ProviderSwitchData; handoff?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Stack gap={4}>
      <Divider
        label={
          <Group gap={6}>
            <IconArrowsExchange size={12} />
            <Text size="xs">
              Switched to {data.to} — earlier turns are not in its context
              {data.summarized ? '' : ' (no summary could be made)'}
            </Text>
            {/* The seed prompt is real and was really sent; this is the way to read
                it without a wall of generated summary sitting in the transcript
                as though somebody had typed it. */}
            {handoff && (
              <UnstyledButton onClick={() => setOpen((v) => !v)}>
                <Group gap={2}>
                  {open ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
                  <Text size="xs" c="dimmed">
                    {open ? 'hide context' : 'context sent'}
                  </Text>
                </Group>
              </UnstyledButton>
            )}
          </Group>
        }
        labelPosition="center"
        color={data.summarized ? 'gray' : 'orange'}
      />
      {handoff && (
        <Collapse expanded={open} transitionDuration={150}>
          {open && (
            <Paper withBorder radius="sm" p="xs" bg="var(--mantine-color-default-hover)">
              <Markdown text={handoff} />
            </Paper>
          )}
        </Collapse>
      )}
    </Stack>
  );
}

/** Another running session edited the same files as this one. */
function ParallelOverlapRow({ data, sessionId }: { data: ParallelOverlapData; sessionId: string }) {
  return (
    <Group gap={6} fz="xs" c="dimmed" className="md-body">
      <span>Also being edited in</span>
      <SessionChip sessionId={data.siblingId} fallback="another session" />
      {data.files.map((file) => (
        <FileChip key={file} file={file}>
          {file.split('/').pop()}
        </FileChip>
      ))}
      <SortItOut sessionId={sessionId} data={data} />
    </Group>
  );
}

/**
 * One attachment tile. A component rather than inline JSX because each tile
 * resolves its own blob URL through a hook, and hooks can't run inside a .map()
 * callback. Attachments arrive as base64 over the socket now — see
 * useAttachmentUrl.
 */
export function AttachmentTile({
  att,
  onImage,
}: {
  att: Attachment;
  onImage: (src: string) => void;
}) {
  // att.url is the legacy `/attachments/<sessionId>/<file>` shape; the request
  // takes the part below the user's attachments root.
  const rel = decodeURIComponent((att.marked ?? att.url).replace(/^\/attachments\//, ''));
  const isImage = att.mediaType.startsWith('image/');
  // A clip or a sound of the library: there is no file with the message.
  const asset = useAsset(isImage ? null : att.asset);
  const { url } = useAttachmentUrl(asset ? undefined : rel);

  // Render anything the browser shows as an image (incl. SVG, which the model
  // receives as text but is still a displayable image).
  if (isImage) {
    if (!url) return <Skeleton width={72} height={72} radius="md" />;
    return <ImageThumb src={url} alt={att.name} onOpen={() => onImage(url)} />;
  }
  if (asset)
    return (
      <Tooltip label={att.name}>
        <Paper withBorder radius="md" component="button" p={0} aria-label={`Show ${att.name}`} onClick={() => viewAsset(asset.id)} style={{ position: 'relative', width: 72, height: 72, overflow: 'hidden', flexShrink: 0, cursor: 'zoom-in' }}>
          <AssetFace asset={asset} />
          {asset.kind === 'video' && <ClipTime seconds={asset.seconds} />}
        </Paper>
      </Tooltip>
    );
  return (
    <Tooltip label={att.name}>
      <Paper
        withBorder
        radius="md"
        component="a"
        href={url ?? undefined}
        target="_blank"
        rel="noreferrer noopener"
        style={{ width: 72, height: 72, overflow: 'hidden', flexShrink: 0, display: 'block', cursor: 'pointer' }}
      >
        <Stack align="center" justify="center" gap={2} h="100%" px={4}>
          <IconFile size={22} opacity={0.6} />
          <Text size="9px" ta="center" lineClamp={1} style={{ maxWidth: '100%' }}>
            {att.name}
          </Text>
        </Stack>
      </Paper>
    </Tooltip>
  );
}

/** Square image thumbnail with a zoom-icon overlay on hover; click opens the lightbox. */
function ImageThumb({ src, alt, onOpen }: { src: string; alt: string; onOpen: () => void }) {
  const { hovered, ref } = useHover<HTMLDivElement>();
  return (
    <Paper
      ref={ref}
      withBorder
      radius="md"
      title={alt}
      onClick={onOpen}
      style={{ position: 'relative', width: 72, height: 72, overflow: 'hidden', flexShrink: 0, cursor: 'zoom-in' }}
    >
      <img src={src} alt={alt} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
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
          <IconZoomIn size={22} color="white" />
        </Box>
      )}
    </Paper>
  );
}

/** Chars of a user prompt rendered before it collapses behind a toggle. */
const USER_TEXT_CAP = 4000;

/**
 * A user prompt, capped. Workflow hand-off prompts splice in prior step output,
 * and user items are fold *boundaries* — never collapsed,
 * always rendered on first paint. Running ReactMarkdown + highlight over a
 * multi-megabyte prompt blocks the main thread long enough to trip the socket
 * heartbeat, and the reconnect re-downloads the transcript into the same stall.
 */
function UserText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  if (text.length <= USER_TEXT_CAP) return <Markdown text={text} />;
  return (
    <>
      <Markdown text={expanded ? text : text.slice(0, USER_TEXT_CAP) + '\n\n…'} />
      <Button variant="subtle" size="compact-xs" mt={4} onClick={() => setExpanded((e) => !e)}>
        {expanded
          ? 'Show less'
          : `Show full message (${Math.round(text.length / 1000).toLocaleString()}k chars)`}
      </Button>
    </>
  );
}

/**
 * What the user can do about the trailing failed turn. Reads the session straight
 * out of the store rather than threading two more props through Item/AgentTurn;
 * `retryKey` upstream is still the only gate on whether this renders at all.
 */
function FailedTurnActions({ sessionId }: { sessionId: string }) {
  const { resolveStepContent } = useStepResolver();
  const needsSignIn = useStore((s) => s.sessions[sessionId]?.errorKind === 'auth');
  const loggedOut = useClaudeLoginNeeded();
  const openLoginModal = useStore((s) => s.openLoginModal);
  const skipStep = useStore((s) => {
    const session = s.sessions[sessionId];
    return session ? skippableFailedStep(session, resolveStepContent) : null;
  });
  const connected = useStore((s) => s.connectionStatus === 'connected');
  return (
    <>
      {needsSignIn && loggedOut && (
        <Button size="compact-xs" leftSection={<IconLogin size={12} />} onClick={openLoginModal}>
          Sign in
        </Button>
      )}
      {skipStep !== null && (
        <Button
          size="compact-xs"
          variant="light"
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
    </>
  );
}

/**
 * The message whose actions a tap has brought up, one at a time in a transcript.
 * A context, so a tap re-renders the messages and none of the rows between them.
 */
const TappedMessage = createContext<{ key: string | null; toggle: (key: string) => void }>({
  key: null,
  toggle: () => {},
});

/** Whether a message shows its own actions, and the click on it that a finger does that with. */
function useMessageActions(key: string, hovered: boolean) {
  const coarse = useIsCoarse();
  const tapped = useContext(TappedMessage);
  return {
    coarse,
    show: messageActionsShown({ hovered, coarse, tapped: tapped.key === key }),
    onClick: (e: ReactMouseEvent) => {
      const onControl = (e.target as Element).closest('a, button, img, [role="button"]') !== null;
      if (tapsMessage({ coarse, onControl, selecting: !!window.getSelection()?.toString() })) tapped.toggle(key);
    },
  };
}

/** What a confirmed rewind does with the message it rewound to. */
type RewindIntent = 'edit' | 'rewind';

/**
 * A sent prompt, with its Copy / Edit / Rewind actions revealed under the bubble
 * on hover, or by a tap on it. Edit and Rewind both discard this message and everything after it;
 * Edit additionally hands the text back to the composer. Copy is a plain
 * clipboard read and is never gated.
 *
 * Its own component because the hover/confirm state needs hooks, which the
 * switch in {@link Item} cannot host.
 */
function UserBubble({
  item,
  sessionId,
  onImage,
}: {
  item: Extract<TranscriptItem, { kind: 'user' }>;
  sessionId: string;
  onImage: (src: string) => void;
}) {
  const { hovered, ref } = useHover<HTMLDivElement>();
  const { coarse, show, onClick } = useMessageActions(item.key, hovered);
  const clipboard = useClipboard({ timeout: 1500 });
  /** The action awaiting confirmation, or null when the dialog is closed. */
  const [confirming, setConfirming] = useState<RewindIntent | null>(null);
  /** No earlier assistant reply to fork the CLI conversation at, so a rewind here
   *  clears Claude's memory of the session outright. Said in the dialog rather
   *  than done silently. */
  const [fullReset, setFullReset] = useState(false);
  /** The model the session was on before a switch this rewind would undo, or null
   *  when the rewind stays inside the conversation that is running now. */
  const [switchedFrom, setSwitchedFrom] = useState<string | null>(null);
  // A primitive (the reason string, or null) rather than the meta object: this
  // selector runs on every store change and every user bubble holds one, so
  // returning anything with a fresh identity would re-render the whole transcript.
  const blockReason = useStore((s) => {
    const meta = s.sessions[sessionId];
    if (!meta) return 'That session is gone.';
    if (s.connectionStatus !== 'connected') return 'Reconnecting…';
    return rewindBlock(meta)?.reason ?? null;
  });
  // A boolean, for the same reason the block reason is a string: a stable
  // selector result keeps this bubble out of unrelated re-renders.
  const inWorkflow = useStore((s) => s.sessions[sessionId]?.workflow?.started === true);
  // Hidden rather than disabled where the engine cannot rewind: rewindBlock
  // would report it as "send a message first", which is both wrong and unfixable
  // by the user. Asked as a capability, so this comes back on its own when the
  // engine gains thread forking.
  const canRewind = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? sessionCaps(meta).rewind && !isLinesSession(meta) : true;
  });
  // What to call the agent in this session's copy. A primitive, for the same
  // re-render reason as the block reason above.
  const agent = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? agentLabel(meta) : 'the agent';
  });
  const seq = Number(item.key.slice(1));
  // A workflow step's opening prompt shows only what the user typed; the step's
  // instructions fold into the header. Older events carry no `step` and render as before.
  const step = item.step;
  // As typed: what it points at is in the text for the agent, and shown below as pills and annotations.
  const shownText = saidOf((step ? step.userText : item.text) ?? '');
  /** Approve or auto-advance with nothing typed: outlined, so it reads as automated. */
  const stepOnly = !!step && !step.userText;

  const openConfirm = (intent: RewindIntent) => {
    // Read at click time, not subscribed: the transcript changes on every event
    // and this is needed once, for two lines of dialog copy.
    const events = useStore.getState().transcripts[sessionId] ?? [];
    // The first provider switch *after* this message, if any: rewinding above it
    // undoes the switch, so the session goes back to the model it was on then.
    // Mirrors the era the server resolves in rewindSession.
    const crossed = events.find((e) => e.seq > seq && e.kind === 'provider-switch');
    setSwitchedFrom(crossed ? (crossed.data as ProviderSwitchData).from : null);
    // Anchor search, bounded below by the switch that opened this message's era —
    // an anchor from an older conversation is one the fork would not contain.
    // Same floor the server applies.
    let anchored = false;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if (e.seq >= seq) continue;
      if (e.kind === 'provider-switch') break;
      if (e.kind !== 'sdk') continue;
      const d = e.data as { type?: string; uuid?: string } | null;
      if (d?.type === 'assistant' && d.uuid) {
        anchored = true;
        break;
      }
    }
    setFullReset(!anchored);
    setConfirming(intent);
  };

  /** Shared by both actions: what is deleted is identical, and only the fate of
   *  this message's own text differs. Both sentences say "deleted" rather than
   *  "rewound to" — the ambiguity being avoided is whether the message survives. */
  const lostCopy =
    `Every reply and prompt after it is deleted too, and ${agent} forgets those turns. ` +
    'This cannot be undone, and what the deleted turns already cost is not refunded.' +
    (inWorkflow
      ? ' The workflow goes back to the step this message belongs to and waits there; later steps and anything they published are discarded.'
      : '') +
    (fullReset
      ? ` There is no earlier reply to go back to, so ${agent}'s memory of this session is cleared completely.`
      : '') +
    (switchedFrom
      ? ` This is before a provider switch, so the session goes back to ${switchedFrom} and picks up the ` +
        'conversation it had then — or starts fresh there, if that conversation is no longer on this machine.'
      : '');

  /** Icon-only, so the tooltip carries the whole explanation — and it has to say
   *  what is *deleted*, since both actions truncate and only Edit gives the text
   *  back. A blocked action shows the block reason there instead, rather than
   *  leaving a dead button unexplained. `label` is the short name, for screen
   *  readers and nothing else. */
  const action = (intent: RewindIntent, Icon: typeof IconPencil, label: string, hint: string) => (
    <Tooltip label={blockReason ?? hint} key={intent}>
      {/* A span so the tooltip still fires over a disabled control. */}
      <span style={{ display: 'inline-flex' }}>
        <ActionIcon
          size="sm"
          variant="subtle"
          color="gray"
          aria-label={label}
          disabled={blockReason !== null}
          onClick={() => openConfirm(intent)}
        >
          <Icon size={14} />
        </ActionIcon>
      </span>
    </Tooltip>
  );

  return (
    // mt on top of the list's own gap: a prompt reads as the start of the next
    // exchange, so it needs more air above it than the rows inside one do. Only
    // above — the hover action row below the bubble already supplies the space there.
    <Stack ref={ref} gap={6} align="flex-end" mt="sm">
      {/* width: 100% is load-bearing: the outer Stack's align="flex-end" would
          otherwise shrink this row to fit, and the bubble's maxWidth: 80% below
          would resolve against the text's own width instead of the column. */}
      <Box
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 6,
          alignItems: 'flex-end',
          width: '100%',
        }}
      >
        <Paper
          radius="md"
          px="sm"
          py={6}
          data-testid="user-message"
          onClick={onClick}
          bg={stepOnly ? 'transparent' : 'var(--mantine-color-default-hover)'}
          withBorder={stepOnly}
          // maxWidth: 80% resolves against the full-width row above, so the
          // bubble caps at 80% of the transcript column and hugs its text below
          // that. minWidth: 0 is load-bearing twice — it stops a wide code block
          // from growing the flex item, and since used width is
          // max(min-width, min(max-width, width)), a default min-width: auto
          // (min-content) would beat maxWidth: 80% for one long unbreakable token.
          style={{ maxWidth: '80%', minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {/* Sent by the session goal, not typed: said so the automated turns read apart. */}
          {item.source === 'goal' && (
            <Badge
              size="xs"
              variant="light"
              color="grape"
              leftSection={<IconTarget size={10} />}
              mb={4}
              style={{ textTransform: 'none' }}
            >
              Goal
            </Badge>
          )}
          {step && (
            <Box mb={shownText ? 4 : 0}>
              <StepPromptHeader step={step} text={item.text} />
            </Box>
          )}
          {shownText && <UserText text={shownText} />}
          {item.mentions && item.mentions.length > 0 && (
            <Group gap={6} mt={shownText ? 6 : 0}>
              {item.mentions.map((m) => {
                const meta = mentionKindMeta[m.kind];
                const Icon = meta?.icon;
                return (
                  <Badge
                    key={`${m.kind}:${m.id}`}
                    variant="light"
                    color={meta?.color ?? 'gray'}
                    leftSection={Icon ? <Icon size={11} /> : undefined}
                    style={{ textTransform: 'none' }}
                  >
                    {m.label}
                  </Badge>
                );
              })}
            </Group>
          )}
          <DesignAnnotationsLine sessionId={sessionId} items={item.annotations} />
          <AttachedAnnotationsLine attachments={item.attachments} />
          {item.attachments && item.attachments.length > 0 && (
            <Group gap="xs" mt={shownText ? 6 : 0}>
              {item.attachments.map((att) => (
                <AttachmentTile key={att.url} att={att} onImage={onImage} />
              ))}
            </Group>
          )}
        </Paper>
        <PromptAuthor actor={item.actor} ts={item.ts} />
      </Box>
      {/* Under the bubble, right-aligned so it sits beneath the avatar. The row
          keeps its height when hidden: revealing it on hover must not shift the
          transcript under the pointer. A tap is a choice to see it, and under a
          finger an empty row per message is a lot of screen. */}
      <Group
        gap={4}
        h={28}
        pr={30}
        justify="flex-end"
        display={coarse && !show && !confirming ? 'none' : undefined}
        style={{
          opacity: show || confirming ? 1 : 0,
          transition: 'opacity 120ms',
          pointerEvents: show || confirming ? 'auto' : 'none',
        }}
      >
        <Tooltip label={clipboard.copied ? 'Copied' : 'Copy message'}>
          <ActionIcon
            size="sm"
            variant="subtle"
            color="gray"
            aria-label="Copy message"
            // Never gated: reading your own text back is not a session action.
            onClick={() => clipboard.copy(shownText || annotationsAsList(item.annotations ?? []) || item.text)}
          >
            {clipboard.copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
          </ActionIcon>
        </Tooltip>
        {canRewind && (
          <>
            {/* Nothing typed to put back in the composer on a step-only bubble. */}
            {!stepOnly &&
              action(
                'edit',
                IconPencil,
                'Edit',
                'Edit and resend — deletes this message and everything after it, and puts its text back in the composer',
              )}
            {action(
              'rewind',
              IconArrowBackUp,
              'Delete from here',
              'Delete this message and everything after it — the text is not kept',
            )}
          </>
        )}
      </Group>
      <ConfirmModal
        opened={confirming !== null}
        title={confirming === 'rewind' ? 'Delete from this message?' : 'Edit this message?'}
        message={
          confirming === 'rewind'
            ? `This message is deleted and its text is not kept. ${lostCopy}`
            : `This message is deleted, but its text comes back in the composer to edit and send again. ${lostCopy}`
        }
        confirmLabel={confirming === 'rewind' ? 'Delete' : 'Edit'}
        confirmColor="red"
        onConfirm={() => {
          const edit = confirming === 'edit';
          setConfirming(null);
          send({ type: 'rewindSession', sessionId, seq, edit });
        }}
        onCancel={() => setConfirming(null)}
      />
    </Stack>
  );
}

/**
 * A queued prompt the user sent into the turn that was already running.
 *
 * Deliberately not a {@link UserBubble}. It is human-authored, so it keeps the
 * right alignment and the avatar — but it is *outlined rather than filled*,
 * because the filled bubble means "this opened a turn" and this did not. It is
 * also not a rewind anchor: rewindSession truncates from a `kind:'user'` seq, and
 * there is nothing mid-turn to go back to. So no Edit, no Delete from here —
 * copy is the only action, the same one UserBubble never gates.
 */
function InterjectionRow({
  item,
  sessionId,
  onImage,
}: {
  item: Extract<TranscriptItem, { kind: 'interject' }>;
  sessionId: string;
  onImage: (src: string) => void;
}) {
  const { hovered, ref } = useHover<HTMLDivElement>();
  const { coarse, show, onClick } = useMessageActions(item.key, hovered);
  const clipboard = useClipboard({ timeout: 1500 });
  const shownText = saidOf(item.text ?? '');
  const copied = shownText || annotationsAsList(item.annotations ?? []);
  return (
    <Stack ref={ref} gap={2} align="flex-end">
      {/* Same width: 100% trick as UserBubble — the outer align="flex-end" would
          otherwise resolve maxWidth against the text's own width. */}
      <Box
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 6,
          alignItems: 'flex-end',
          width: '100%',
        }}
      >
        {/* Outside the bubble, so the bubble holds only what the user wrote. The
            whole explanation lives in its tooltip — measured, not guessed: the
            model reads it on its next inference, after the tool call that was
            already running returns. Promising anything faster would have someone
            watch a 3-minute Bash and think it was lost. */}
        <Tooltip label="Sent into this turn — the agent reads it after the current step">
          <IconBolt size={14} style={{ flexShrink: 0, marginBottom: 5, opacity: 0.6 }} />
        </Tooltip>
        <Paper
          radius="md"
          px="sm"
          py={4}
          withBorder
          bg="transparent"
          onClick={onClick}
          style={{ maxWidth: '80%', minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {shownText && <UserText text={shownText} />}
          {item.mentions && item.mentions.length > 0 && (
            <Group gap={6} mt={shownText ? 6 : 0}>
              {item.mentions.map((m) => {
                const meta = mentionKindMeta[m.kind];
                const Icon = meta?.icon;
                return (
                  <Badge
                    key={`${m.kind}:${m.id}`}
                    variant="light"
                    color={meta?.color ?? 'gray'}
                    leftSection={Icon ? <Icon size={11} /> : undefined}
                    style={{ textTransform: 'none' }}
                  >
                    {m.label}
                  </Badge>
                );
              })}
            </Group>
          )}
          <DesignAnnotationsLine sessionId={sessionId} items={item.annotations} />
          <AttachedAnnotationsLine attachments={item.attachments} />
          {item.attachments && item.attachments.length > 0 && (
            <Group gap="xs" mt={shownText ? 6 : 0}>
              {item.attachments.map((att) => (
                <AttachmentTile key={att.url} att={att} onImage={onImage} />
              ))}
            </Group>
          )}
        </Paper>
        <PromptAuthor actor={item.actor} ts={item.ts} />
      </Box>
      {/* Under the bubble and right-aligned, and shown and hidden as UserBubble's
          actions are. Images alone have nothing to copy. */}
      {copied && (
        <Group
          gap={4}
          h={24}
          pr={30}
          justify="flex-end"
          display={coarse && !show ? 'none' : undefined}
          style={{
            opacity: show ? 1 : 0,
            transition: 'opacity 120ms',
            pointerEvents: show ? 'auto' : 'none',
          }}
        >
          <Tooltip label={clipboard.copied ? 'Copied' : 'Copy message'}>
            <ActionIcon
              size="sm"
              variant="subtle"
              color="gray"
              aria-label="Copy message"
              onClick={() => clipboard.copy(copied)}
            >
              {clipboard.copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            </ActionIcon>
          </Tooltip>
        </Group>
      )}
    </Stack>
  );
}

/**
 * What a successful turn cost, where no turn card carries it: a text-only turn at
 * Compact level, and every turn at Grouped/Full. Trailing and dimmed rather than a
 * centered row of its own — the figure is worth having, not worth announcing.
 */
function ResultMeta({ item, sessionId }: { item: ResultItem; sessionId: string }) {
  // A boolean selector, so this row stays out of unrelated store updates and only
  // re-renders when the estimate flag itself flips.
  const estimated = useStore((s) => hasEstimatedSpend(s.sessions[sessionId]?.costByModel));
  const parts = [
    item.costUsd != null ? formatSpendUsd(item.costUsd, estimated) : null,
    item.durationMs != null ? formatDuration(item.durationMs) : null,
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return (
    <Text size="xs" c="dimmed" ta="right">
      {parts.join(' · ')}
    </Text>
  );
}

/**
 * One transcript row. Memoized: {@link reconcileItems} hands unchanged items back
 * across rebuilds, so with stable props an untouched row skips reconciliation
 * entirely — which is the whole point of the structural sharing upstream.
 */
const Item = memo(function Item({
  item,
  sessionId,
  onImage,
  renderNested,
  retryKey,
  activeGroupKey,
  activeTurnKey,
  liveCompactKey,
  inTurn,
  taskCarry,
  atTail,
  quickOpen,
  onQuickToggle,
}: {
  item: TranscriptItem;
  sessionId: string;
  onImage: (src: string) => void;
  /** Renders a subagent's items inside a Task card. Owned by Transcript so it stays
   *  referentially stable — a fresh closure would defeat ToolGroup's memo. */
  renderNested: (items: TranscriptItem[]) => ReactNode;
  /** Key of the trailing failed result that should show a Retry button, if any. */
  retryKey?: string | null;
  /** Key of the tool-group that is the agent's current (live) work — rendered expanded. */
  activeGroupKey?: string | null;
  /** Key of the agent-turn that is the current (live) turn — rendered expanded (Compact). */
  activeTurnKey?: string | null;
  /** Key of the one compaction marker still entitled to spin. Every other open
   *  marker belongs to a compaction whose turn is gone. */
  liveCompactKey?: string | null;
  /** This row is a child of an `agent-turn` card (Compact level). A successful
   *  result renders nothing there — the turn header already carries its figures. */
  inTurn?: boolean;
  /** An `agent-turn`'s open tasks carried in from earlier turns (see taskCarries). */
  taskCarry?: readonly TaskState[];
  /** The live `agent-turn` is still the transcript's last item (see AgentTurn). */
  atTail?: boolean;
  /** Quick view: this short version's full reply is open, and what opens and closes it. */
  quickOpen?: boolean;
  onQuickToggle?: (key: string) => void;
}) {
  const showRetry = item.key === retryKey;
  const isActiveGroup = item.key === activeGroupKey;
  const estimated = useStore((s) => hasEstimatedSpend(s.sessions[sessionId]?.costByModel));
  // Conversation mode: the block of this reply being read aloud, or -1.
  const readingAt = useStore((s) => readingBlock(s.conversation, sessionId, item));
  let reply: string;
  switch (item.kind) {
    case 'user':
      if (item.watch) return <WatchRow sessionIds={item.watch} />;
      if (item.via) return <ViaMessage via={item.via} text={saidOf(item.step?.userText ?? item.text)} step={item.step} full={item.text} />;
      // The only bubble in the transcript: a bubble means "a human said this".
      // Right-aligned even for a peer's prompt, deliberately: agent output is
      // flush-left by established convention, so a left-aligned peer bubble
      // would read as the agent talking. Authorship is carried by the avatar
      // and its colour instead of by side.
      return <UserBubble item={item} sessionId={sessionId} onImage={onImage} />;
    case 'interject':
      if (item.via) return <ViaMessage via={item.via} text={item.text} />;
      return <InterjectionRow item={item} sessionId={sessionId} onImage={onImage} />;
    case 'assistant':
      // Agent output is unwrapped and flush-left — no bubble, no icon gutter.
      reply = item.blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
      return (
        <Stack gap={6} style={{ minWidth: 0 }} data-testid="assistant-message">
          {item.blocks.map((block, i) => {
            if (block.type === 'text') {
              // Conversation mode: a line read aloud, with its speaker in the checklist's icon column.
              return item.spoken ? (
                <VoiceLine key={i} reading={i === readingAt}>
                  <Markdown text={block.text} strip={`${sessionId}/${item.key}/${i}`} />
                </VoiceLine>
              ) : (
                <Markdown key={i} text={block.text} strip={`${sessionId}/${item.key}/${i}`} reply={reply} />
              );
            }
            return (
              <Text
                key={i}
                size="xs"
                c="dimmed"
                fs="italic"
                // pre-wrap keeps the author's line breaks but still cannot break an
                // unbroken token, so it needs the wrap guard of its own.
                style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {block.text.length > 600 ? block.text.slice(0, 600) + '…' : block.text}
              </Text>
            );
          })}
        </Stack>
      );
    case 'tool-group':
      return (
        <ToolGroup
          group={item}
          active={!!isActiveGroup}
          sessionId={sessionId}
          // A subagent's items are rendered by this same component; passing the
          // renderer down avoids an import cycle (Transcript → ToolGroup → card).
          renderNested={renderNested}
        />
      );
    case 'agent-turn':
      return (
        <AgentTurn
          turn={item}
          active={item.key === activeTurnKey}
          sessionId={sessionId}
          onImage={onImage}
          renderNested={renderNested}
          retryKey={retryKey}
          activeGroupKey={activeGroupKey}
          taskCarry={taskCarry}
          atTail={!!atTail}
        />
      );
    case 'quick-turn':
      return (
        <QuickTurn
          turn={item}
          sessionId={sessionId}
          onImage={onImage}
          renderNested={renderNested}
          taskCarry={taskCarry}
          open={!!quickOpen}
          onToggle={onQuickToggle}
          reading={readingAt === 0}
        />
      );
    case 'streaming':
      // Liveness is the CSS caret, not a gutter Loader — an indent here would make
      // the text jump left the moment it settles into an 'assistant' item.
      return (
        <Box className="tx-streaming" style={{ minWidth: 0 }}>
          {item.spoken ? (
            <VoiceLine reading={readingAt === 0}>
              <Markdown text={item.text} />
            </VoiceLine>
          ) : (
            <Markdown text={item.text} />
          )}
        </Box>
      );
    case 'system-init':
      // A later init only reaches here when the model actually moved, and "session
      // started" would be a lie about it.
      if (item.changed) return <ModelChangeMarker from={item.from} to={item.model} />;
      return (
        <Text size="xs" c="dimmed" ta="center">
          session started · {item.model}
        </Text>
      );
    case 'result': {
      // Being re-sent: the turn goes on, and the activity row says what it waits for.
      if (item.recovering) return null;
      // A turn that ended badly is news and keeps its row —
      // it is also the only mount point for the Retry actions. A successful one is
      // not: inside a turn card the header chips already say what it cost, and at
      // top level it reduces to a quiet trailing figure.
      if (!item.isError && !item.stopped) {
        return inTurn ? null : <ResultMeta item={item} sessionId={sessionId} />;
      }
      return (
        <Stack gap={2} align="center">
          <Group gap="xs" justify="center">
            <Text size="xs" c={item.isError ? 'red' : 'dimmed'} ta="center">
              {/* A stopped turn is the user's own doing, not a failure: neutral, and
                  Retry drops out on its own because `isError` is false. */}
              {item.stopped ? 'turn stopped' : 'turn failed'}
              {item.costUsd != null ? ` · ${formatSpendUsd(item.costUsd, estimated)}` : ''}
              {item.durationMs != null ? ` · ${(item.durationMs / 1000).toFixed(1)}s` : ''}
            </Text>
            {showRetry && <FailedTurnActions sessionId={sessionId} />}
          </Group>
          {/* The durable record of why: SessionView's alert vanishes on the next prompt. */}
          {item.error && (
            <Text
              size="xs"
              c="dimmed"
              ta="center"
              lineClamp={3}
              style={{ overflowWrap: 'anywhere' }}
            >
              {item.error}
            </Text>
          )}
        </Stack>
      );
    }
    case 'permission':
      // Auto-allowed calls are filtered out upstream; only real prompts reach here.
      return (
        <PermissionPrompt
          sessionId={sessionId}
          data={item.data}
          resolution={item.resolution}
          resolvedTs={item.resolvedTs}
          planChat={item.planChat}
          planComments={item.planComments}
          run={item.run}
        />
      );
    case 'gen':
      return <GenRunCard sessionId={sessionId} run={item.run} />;
    case 'workflow':
      return <WorkflowMarker data={item.data} />;
    case 'goal':
      return <GoalMarker data={item.data} />;
    case 'context-compact':
      return (
        <ContextCompactMarker
          data={item.data}
          stale={item.data.phase === 'requested' && item.key !== liveCompactKey}
        />
      );
    case 'provider-switch':
      return <ProviderSwitchMarker data={item.data} handoff={item.handoff} />;
    case 'parallel-overlap':
      return <ParallelOverlapRow data={item.data} sessionId={sessionId} />;
    case 'lines':
      return <LinesEventRow data={item.data} />;
    case 'task':
      // One dimmed row in the same register as session-init, and only for an orphan —
      // a task whose launching tool card is known renders as state on that card
      // instead. Clamped to one line: a `summary` can be the whole backgrounded
      // script, and a centered dimmed one-liner is the register this row is in.
      return (
        <Text
          size="xs"
          c={item.outcome?.status === 'failed' ? 'red' : 'dimmed'}
          ta="center"
          lineClamp={1}
          // lineClamp truncates lines, not a token too wide to fit on one.
          style={{ overflowWrap: 'anywhere' }}
        >
          background task
          {item.outcome ? ` ${item.outcome.status}` : ''}
          {' · '}
          {item.outcome?.summary || item.description || item.subagentType || 'running'}
        </Text>
      );
  }
});

/**
 * A permission item whose tool card already says everything it would.
 *
 * Auto-allowed calls never had anything to show. An `AskUserQuestion` is the
 * other way round: its card is the question and, once answered, the decision
 * log, and the tool row hides instead (see {@link isAskOnlyGroup}).
 */
function isRedundant(item: { data: PermissionRequestData; resolution?: string }): boolean {
  // Auto-denies stay visible: the user should see what plan mode rejected.
  return !!item.data.auto && item.resolution !== 'deny';
}

/**
 * A tool group holding nothing but question calls that have their own card: the
 * card is the question's one rendering, so the row would ask it twice. A call
 * without a card (codex, or one whose request was never seen) keeps its row.
 */
function isAskOnlyGroup(item: TranscriptItem): boolean {
  return item.kind === 'tool-group' && item.tools.length > 0 && item.tools.every((t) => !!t.askRequestId);
}

/**
 * A workflow marker that says nothing the live surfaces don't: the stepper above
 * the transcript and the approve card already carry a clean park, an approval, a
 * retry and a force-advance, and one step used to cost up to three dividers.
 *
 * What survives is what scrollback can't reconstruct: where a step began
 * (`started`), a park the user has to act on because the step *failed* or
 * published nothing, and the end of the workflow.
 *
 * Filtered out here rather than rendered as null so the tail window budget and
 * the "Show earlier messages" count stay honest, and after buildTranscript so the
 * group/text/plan resets a 'workflow' event performs during the build survive.
 */
function isNoisyWorkflowMarker(data: WorkflowMarkerData): boolean {
  if (data.event === 'started' || data.event === 'workflow-done') return false;
  if (data.event !== 'waiting-approval') return true;
  return !data.failed && !data.missingOutputs?.length;
}

/**
 * A reply's short version (Quick view, conversation mode). "Full reply" opens the work and
 * the whole text under it, as they read without Quick view.
 */
function QuickTurn({
  turn,
  sessionId,
  onImage,
  renderNested,
  taskCarry,
  open,
  onToggle,
  reading,
}: {
  turn: QuickTurnItem;
  sessionId: string;
  onImage: (src: string) => void;
  renderNested: (items: TranscriptItem[]) => ReactNode;
  taskCarry?: readonly TaskState[];
  open: boolean;
  onToggle?: (key: string) => void;
  reading: boolean;
}) {
  const compact = useStore((s) => s.compactionLevel === 'compact');
  const talking = useStore((s) => s.conversation?.sessionId === sessionId);
  const quickView = useStore((s) => s.quickView);
  const isPhone = useIsPhone();
  const { items, quick, key, plan } = turn;
  const text = useMemo(() => replyText(items), [items]);
  const settled = !items.some((i) => i.kind === 'streaming');
  const copyText = useMemo(() => (quick.copy ? copyBlock(text) : null), [quick, text]);
  const toggle = useCallback(() => onToggle?.(key), [onToggle, key]);
  const full = useMemo(() => (open ? (compact ? foldAgentTurns(items) : items) : []), [open, compact, items]);
  const card = (
    <QuickAnswer
      quick={quick}
      copyText={copyText}
      // A plan says the rest where it is approved. On a phone that is right below (PlanDock), with the title too.
      only={!plan ? undefined : plan === 'open' && quickView && isPhone ? 'switch' : 'head'}
      fullLabel="Full reply"
      open={open}
      onToggle={toggle}
    />
  );
  return (
    <Stack gap="sm" style={{ minWidth: 0 }} data-testid="quick-turn">
      {talking ? <VoiceLine reading={reading}>{card}</VoiceLine> : card}
      {open
        ? full.map((item) => (
            <Item
              key={item.key}
              item={item}
              sessionId={sessionId}
              onImage={onImage}
              renderNested={renderNested}
              taskCarry={item.kind === 'agent-turn' ? taskCarry : undefined}
            />
          ))
        : settled && <ReplyFiles text={text} name={`${sessionId}/${key}`} />}
    </Stack>
  );
}

// Which short versions are opened, by session: module scope, so it survives a remount.
const openQuicks = new Map<string, ReadonlySet<string>>();
const NONE_OPEN: ReadonlySet<string> = new Set();

// Sticky per-turn override (Compact level), keyed `${sessionId}:${turn.key}`. Module scope
// so it survives Transcript remount and rebuilds; `t*` keys never collide with `g*` groups.
const turnOverrides = new Map<string, boolean>();

const AgentTurn = memo(function AgentTurn({
  turn,
  active,
  sessionId,
  onImage,
  renderNested,
  retryKey,
  activeGroupKey,
  taskCarry,
  atTail,
}: {
  turn: AgentTurnItem;
  active: boolean;
  sessionId: string;
  onImage: (src: string) => void;
  renderNested: (items: TranscriptItem[]) => ReactNode;
  retryKey?: string | null;
  activeGroupKey?: string | null;
  taskCarry?: readonly TaskState[];
  atTail: boolean;
}) {
  const turnSummariesEnabled = useStore((s) => s.turnSummariesEnabled);
  // A boolean selector, so a memoized turn card only re-renders when the flag flips.
  const estimated = useStore((s) => hasEstimatedSpend(s.sessions[sessionId]?.costByModel));
  // The open turn's live estimate, until its result lands with the billed figure.
  const liveSpend = useStore((s) => (active ? s.turnSpend[sessionId] : undefined));
  // Walks every tool call in the turn (and diffs the edits) — recomputing it on
  // an unrelated re-render is pure waste; `turn.items` is rebuilt only when the
  // transcript itself changes.
  const { narrative, narration, summary, totals, result } = useMemo(
    () => turnToolStats(turn.items),
    [turn.items],
  );
  // The turn as checklist steps; `turn.items` keeps its identity across rebuilds
  // that didn't touch this turn (reconcileItems), so this holds.
  // Steps are live only while the card is the transcript's tail. Once the answer
  // streams in below it (or a decision card follows), the agent has moved past
  // them: the last step settles to done instead of shimmering under the answer.
  const stepsLive = active && atTail;
  const entries = useMemo(
    () => turnSteps(turn.items, stepsLive, taskCarry),
    [turn.items, stepsLive, taskCarry],
  );
  const steps = entries.filter((e) => e.kind === 'step');
  // A turn with no step (only passthrough items) renders its items as before.
  const checklist = steps.length > 0;
  const k = `${sessionId}:${turn.key}`;
  const [override, setOverride] = useState<boolean | null>(() => turnOverrides.get(k) ?? null);
  const expanded = override ?? active;
  const toggle = () => {
    turnOverrides.set(k, !expanded);
    setOverride(!expanded);
  };
  const renderItem = useCallback(
    (child: TranscriptItem) => (
      <Item
        item={child}
        sessionId={sessionId}
        onImage={onImage}
        renderNested={renderNested}
        retryKey={retryKey}
        activeGroupKey={activeGroupKey}
        inTurn
      />
    ),
    [sessionId, onImage, renderNested, retryKey, activeGroupKey],
  );

  // The cost and time the header used to carry; on a checklist they sit at the
  // end of the last row instead.
  // An attempt the bridge re-sent is billed already; the open one adds its estimate.
  const openSpend = result?.settled ? undefined : liveSpend;
  const costText = openSpend
    ? formatSpendUsd((result?.costUsd ?? 0) + openSpend.costUsd, true)
    : result?.costUsd != null
      ? formatSpendUsd(result.costUsd, estimated)
      : null;
  const durationText =
    result?.durationMs != null && (result.settled || !active) ? formatDuration(result.durationMs) : null;

  // The AI summary, once the server has written one, says what the turn amounted
  // to. It lands after the turn ends, so it animates when it arrives (not on mount).
  const turnSummary = checklist && !active && turnSummariesEnabled ? narrative : null;
  const summaryKey = useChangeKey(turnSummary ?? '');

  if (checklist) {
    // No header row: the steps are the turn.
    return (
      <Box>
        {turnSummary && (
          // Lands above the rows after the turn ends: grows in, so the rows slide down.
          <Reveal key={summaryKey} on={summaryKey > 0}>
            <Text size="xs" c="dimmed" mb={2}>
              {turnSummary}
            </Text>
          </Reveal>
        )}
        <TurnChecklist
          entries={entries}
          sessionId={sessionId}
          renderItem={renderItem}
          live={stepsLive}
          meta={
            costText || durationText ? (
              <Text size="xs" c="dimmed">
                {[costText, durationText].filter(Boolean).join(' · ')}
              </Text>
            ) : null
          }
        />
      </Box>
    );
  }

  // AI narrative (if enabled) > the agent's own narration > tool tally > generic fallback.
  const headline = (turnSummariesEnabled ? narrative : null) ?? narration ?? summary ?? 'response';
  const isHeadlineSentence = headline !== summary || headline === 'response';

  return (
    <Box>
      <Group
        className="tx-row"
        gap="xs"
        wrap="nowrap"
        justify="space-between"
        onClick={toggle}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <Group gap="xs" wrap="nowrap" style={{ minWidth: 0, flex: 1 }}>
          {expanded ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
          <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
            <Text size="xs" fw={isHeadlineSentence ? 400 : 600} lineClamp={2}>
              {headline}
            </Text>
            {summary && headline !== summary && (
              <Text size="xs" c="dimmed" truncate>
                {summary}
              </Text>
            )}
          </Stack>
        </Group>
        <Group gap={6} wrap="nowrap">
          {totals && (
            <Text size="xs" ff="monospace">
              <Text span c="teal">
                +{totals.added}
              </Text>{' '}
              <Text span c="red">
                −{totals.removed}
              </Text>
            </Text>
          )}
          {/* What the turn cost, where the result row used to say it — the success
              row renders nothing inside the card now. */}
          {costText && (
            <Text size="xs" c="dimmed">
              {costText}
            </Text>
          )}
          {durationText && (
            <Text size="xs" c="dimmed">
              {durationText}
            </Text>
          )}
          {active && <Loader size={12} />}
        </Group>
      </Group>
      {/* Only the open turn renders its children. A folded turn holds the whole
          turn — assistant markdown, tool groups, results — and on a long
          transcript nearly every turn is folded on first paint. */}
      <Collapse expanded={expanded} transitionDuration={150}>
        {expanded && (
          <Stack gap={6} mt={4}>
            {turn.items.map((child) => (
              <Item
                key={child.key}
                item={child}
                sessionId={sessionId}
                onImage={onImage}
                renderNested={renderNested}
                retryKey={retryKey}
                activeGroupKey={activeGroupKey}
                inTurn
              />
            ))}
          </Stack>
        )}
      </Collapse>
    </Box>
  );
});

/** How long the activity row must be wanted before it shows (see useSettledTrue). */
const ACTIVITY_SETTLE_MS = 250;

/**
 * `value`, except that it turns true only after staying true for `ms`. It turns
 * false at once.
 */
function useSettledTrue(value: boolean, ms: number): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!value) {
      setSettled(false);
      return;
    }
    const t = setTimeout(() => setSettled(true), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return value && settled;
}

/** Top-level items rendered on first paint, and the size of each backfill step. */
const INITIAL_WINDOW = 40;

/**
 * How long after a scroll gesture follow-the-stream stays out of the way. A
 * wheel notch or trackpad flick moves ~10px, well inside onScroll's 60px
 * near-bottom tolerance, so a single event can't unpin; the distance has to
 * accumulate across the gesture, which it can't if the autoscroll resets it to
 * zero between events. Spans the gaps between events in one deliberate gesture
 * (trackpad inertia is continuous; a slow hand-rolled scroll is not).
 */
const GESTURE_HOLD_MS = 500;

/** Keys that move the viewport, so pressing one counts as a scroll gesture. */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

/** The CSS Custom Highlight registered for session-search marks (see index.css). */
const SEARCH_HIGHLIGHT = 'lines-search';
/** Ceiling on marks per jump, so a one-letter query can't build thousands of ranges. */
const MAX_HIGHLIGHT_RANGES = 200;
const JUMP_PULSE_MS = 1600;

/** The Custom Highlight API, where the engine has it (Chromium, Safari ≥17.2). */
function highlightRegistry(): { set: (name: string, h: unknown) => void; delete: (name: string) => void } | null {
  const registry = (CSS as unknown as { highlights?: unknown }).highlights;
  return registry && typeof (globalThis as { Highlight?: unknown }).Highlight === 'function'
    ? (registry as { set: (name: string, h: unknown) => void; delete: (name: string) => void })
    : null;
}

function clearSearchHighlight() {
  highlightRegistry()?.delete(SEARCH_HIGHLIGHT);
}

/**
 * Mark every match of `query` inside `root`'s text nodes, without touching the
 * DOM or React: ranges registered as a CSS highlight paint over the text as it
 * is, so memoized rows are not re-rendered and Markdown needs no changes. Text
 * collapsed out of the DOM (a folded turn, a closed tool card) is not marked —
 * the row pulse still shows where the hit is. Returns the first range, which is
 * what the jump scrolls to.
 */
function highlightMatches(root: Element, query: string): Range | null {
  const registry = highlightRegistry();
  if (!registry || !query) return null;
  let match;
  try {
    match = buildMatcher(query);
  } catch {
    return null;
  }
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && ranges.length < MAX_HIGHLIGHT_RANGES; node = walker.nextNode()) {
    for (const [start, end] of match(node.nodeValue ?? '')) {
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, end);
      ranges.push(range);
    }
  }
  const HighlightCtor = (globalThis as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
  registry.set(SEARCH_HIGHLIGHT, new HighlightCtor(...ranges));
  return ranges[0] ?? null;
}

export function Transcript({
  sessionId,
  events,
  stepCount,
  renderWorkflowQuestion,
  suggestedReplies,
  quick,
  designs = false,
  empty = 'Send a prompt to start.',
}: {
  sessionId: string;
  events: TranscriptEvent[];
  /** Show pictures of what the last turn that designed anything drew, under its reply (a phone). */
  designs?: boolean;
  /** Show a pending workflow choice using the main conversation before turns are folded. */
  renderWorkflowQuestion?: (items: TranscriptItem[]) => ReactNode;
  /** The replies to tap under the last message (SuggestedReplies). */
  suggestedReplies?: ReactNode;
  /** Quick view: replies as their short versions. */
  quick?: boolean;
  /** What stands there before anything was said. */
  empty?: string;
  /** Workflow step count — segments the scroll progress bar per step. */
  stepCount?: number;
}) {
  const compactionLevel = useStore((s) => s.compactionLevel);
  // Previous built/folded lists, so a rebuild can hand back the objects it didn't
  // change (see reconcileItems). Refs, not state: this is a cache keyed by the
  // very inputs the memo below is keyed on, so writing it during render is idempotent.
  const builtRef = useRef<TranscriptItem[]>([]);
  const foldedRef = useRef<TranscriptItem[]>([]);
  // Flat item list. Full level ('full') leaves tools ungrouped (1-tool groups render bare);
  // otherwise consecutive tools fold into tool-groups. Auto-allowed permission one-liners
  // are redundant (their tool shows in the group card) so drop them; real prompts stay.
  // Workflow markers the stepper and the approve card already carry are dropped the
  // same way — see isNoisyWorkflowMarker.
  // Conversation mode on this session: spoken turns show only what was read aloud.
  const conversingSince = useStore((s) =>
    s.conversation && s.conversation.sessionId === sessionId ? s.conversation.since : null,
  );
  // Nobody without Gen AI sees any of it, in a session shared with them either.
  const genShown = useGenEnabled();
  const presses = usePresses(sessionId);
  const { built, live } = useMemo(() => {
    const { items: all, live } = buildTranscript(events, compactionLevel !== 'full');
    const items = genShown ? withPresses(all, presses) : withoutGen(all);
    const kept = items.filter(
      (it) =>
        !(it.kind === 'permission' && isRedundant(it)) &&
        // "session started · <model>" right under the prompt says nothing the session
        // header doesn't; only a model change is news.
        !(it.kind === 'system-init' && !it.changed) &&
        !(it.kind === 'workflow' && isNoisyWorkflowMarker(it.data)) &&
        !isAskOnlyGroup(it),
    );
    builtRef.current = reconcileItems(
      builtRef.current,
      conversingSince !== null ? spokenView(kept, conversingSince) : kept,
    );
    return { built: builtRef.current, live };
  }, [events, compactionLevel, conversingSince, genShown, presses]);
  // Compact level additionally folds each agent turn into a collapsible super-group.
  // The fold allocates fresh agent-turn wrappers around already-reused children, so
  // it needs its own reconcile pass.
  const status = useStore((s) => s.sessions[sessionId]?.status);
  // Quick view wraps each reply that has a short version before that fold, and so
  // does conversation mode, which reads them out.
  const quickOn = !!quick || conversingSince !== null;
  const turnLive = status === 'running' || status === 'waiting-permission';
  const items = useMemo(() => {
    const short = quickOn ? quickTurns(built, { live: turnLive }) : built;
    if (compactionLevel !== 'compact' && short === built) return built;
    foldedRef.current = reconcileItems(
      foldedRef.current,
      compactionLevel === 'compact' ? foldAgentTurns(short) : short,
    );
    return foldedRef.current;
  }, [built, compactionLevel, quickOn, turnLive]);
  const [quicksOpen, setQuicksOpen] = useState<{ sessionId: string; keys: ReadonlySet<string> }>(() => ({
    sessionId,
    keys: openQuicks.get(sessionId) ?? NONE_OPEN,
  }));
  const quickKeys = quicksOpen.sessionId === sessionId ? quicksOpen.keys : (openQuicks.get(sessionId) ?? NONE_OPEN);
  const setQuickOpen = useCallback(
    (key: string, open?: boolean) => {
      const keys = new Set(openQuicks.get(sessionId));
      if (open ?? !keys.has(key)) keys.add(key);
      else keys.delete(key);
      openQuicks.set(sessionId, keys);
      setQuicksOpen({ sessionId, keys });
    },
    [sessionId],
  );
  const toggleQuick = useCallback((key: string) => setQuickOpen(key), [setQuickOpen]);
  // The agent's open tasks at the start of each folded turn (Compact only). Fed the
  // previous map so an unchanged turn keeps its array and its memoized row.
  const taskCarryRef = useRef<ReadonlyMap<string, readonly TaskState[]>>(new Map());
  const taskCarry = useMemo(() => {
    taskCarryRef.current = compactionLevel === 'compact' ? taskCarries(items, taskCarryRef.current) : new Map();
    return taskCarryRef.current;
  }, [items, compactionLevel]);
  const turnStartedAt = useStore((s) => s.sessions[sessionId]?.turnStartedAt);
  const lastEventAt = useStore((s) => s.lastEventAt[sessionId]);
  // Why the turn is being re-sent, while it is (a string or null, so the selector is stable).
  const recoveryText = useStore((s) => sessionRecoveryText(s.sessions[sessionId]));
  // The active group is the latest tool-group while the session is live — it renders
  // expanded; any earlier group auto-collapses. Computed on the flat list so the key is
  // found even when the group is nested inside a folded turn. Pending permissions belong to it.
  const activeGroupKey = useMemo(() => {
    if (status !== 'running' && status !== 'waiting-permission') return null;
    for (let i = built.length - 1; i >= 0; i--) {
      const it = built[i];
      if (it.kind === 'permission') continue;
      return it.kind === 'tool-group' ? it.key : null;
    }
    return null;
  }, [built, status]);
  // The active turn (Compact level) is the latest agent-turn while the session is live.
  const activeTurnKey = useMemo(() => {
    if (status !== 'running' && status !== 'waiting-permission') return null;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].kind === 'agent-turn') return items[i].key;
      // A card above the newest prompt is the previous, finished turn: until the
      // new turn has a card of its own, no card is live (the activity row is).
      if (items[i].kind === 'user') return null;
    }
    return null;
  }, [items, status]);
  // The one compaction that may still be in flight: the last unmatched marker,
  // and only while the session actually has a turn. A span is closed by its 'done'
  // or by the next user prompt (see buildTranscript), so an earlier unmatched one
  // is always the debris of a compaction that died with its query.
  const liveCompactKey = useMemo(() => {
    if (status !== 'running' && status !== 'waiting-permission') return null;
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item.kind === 'context-compact' && item.data.phase === 'requested') return item.key;
    }
    return null;
  }, [items, status]);
  // Standalone activity row: shown while running unless the transcript tail
  // already carries a live indicator (streaming text, active group/turn loader,
  // or an open permission card). A live thinking/tool-prep phase overrides the
  // group/turn loaders — a stale previous-call spinner must not mask
  // "Writing plan…" — but never the streaming-text tail.
  const showActivity = useMemo(() => {
    if (status !== 'running') return false;
    // The wait has a cause worth naming, whatever the tail shows.
    if (recoveryText) return true;
    const last = items.at(-1);
    if (!last) return true;
    if (last.kind === 'streaming') return false;
    if (last.kind === 'permission' && !last.resolution) return false;
    // A live turn card is its own indicator: its in-progress step shimmers. Only a
    // long write the checklist can't name yet (the plan) still gets the row.
    if (last.key === activeTurnKey && !(live?.phase === 'tool-prep' && live.toolName === 'ExitPlanMode')) {
      return false;
    }
    const phaseOverride = live?.phase === 'thinking' || live?.phase === 'tool-prep';
    if (!phaseOverride && last.key === activeGroupKey) return false;
    return true;
  }, [items, status, live, activeGroupKey, activeTurnKey, recoveryText]);
  // The row appears only once it has been wanted for a moment, and goes at once.
  // Some tail states last a few milliseconds (an answer done, its result not yet
  // in): without this the row would grow in and vanish again right away.
  const activitySettled = useSettledTrue(showActivity, ACTIVITY_SETTLE_MS);
  // Fallback for sessions that predate turnStartedAt: the last user prompt's ts.
  const activityStartedAt = useMemo(() => {
    if (turnStartedAt != null) return turnStartedAt;
    for (let i = events.length - 1; i >= 0; i--) {
      // 'user' only, never 'interject': an interjection joins the turn that is
      // already running, so the elapsed clock must keep counting from its prompt.
      if (events[i].kind === 'user') return events[i].ts;
    }
    return undefined;
  }, [turnStartedAt, events]);
  // Retry only on the trailing failed result of a settled session — a retry
  // button mid-history or during a running turn would be stale/confusing.
  // Use the flat list so it's found even when the result is folded into a turn.
  // A workflow park marker, a goal marker or a compaction row can land *after* the result without
  // meaning the turn moved on, so scan past those kinds only: everything else
  // (a live permission card, or any content of a new turn) ends the scan.
  let trailing: TranscriptItem | undefined;
  for (let n = built.length - 1; n >= 0; n--) {
    const item = built[n]!;
    if (item.kind === 'workflow' || item.kind === 'goal' || item.kind === 'context-compact' || item.kind === 'lines') continue;
    trailing = item;
    break;
  }
  const retryKey =
    trailing?.kind === 'result' &&
    trailing.isError &&
    status !== 'running' &&
    status !== 'waiting-permission'
      ? trailing.key
      : null;
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [tappedKey, setTappedKey] = useState<string | null>(null);
  const tapped = useMemo(
    () => ({
      key: tappedKey,
      toggle: (key: string) => setTappedKey((current) => (current === key ? null : key)),
    }),
    [tappedKey],
  );
  const viewportRef = useRef<HTMLDivElement>(null);
  // Pinned = follow the stream. Scrolling up unpins; scrolling back down repins.
  const pinnedRef = useRef(true);
  const [hasNewContent, setHasNewContent] = useState(false);
  // Progress bar is updated imperatively — state here would re-render the whole
  // transcript on every scroll frame.
  const progressTrackRef = useRef<HTMLDivElement>(null);
  // Content element — observed for size changes so we re-pin on height shifts
  // that add no items (e.g. a turn's Collapse expanding on a status change).
  const contentRef = useRef<HTMLDivElement>(null);
  // While > now, onScroll ignores unpin — set right after a reflow-driven scroll
  // so a collapse/expand doesn't get mistaken for a user scrolling up. It is
  // immunity for *browser-initiated* scrolls only and must never outlast the
  // user: a real gesture clears it (see the scrollShellRef listener below), so
  // follow-the-stream can't hold the view down through a resize burst that
  // never lapses while a turn streams.
  const suppressUnpinUntilRef = useRef(0);
  // While > now, a scroll gesture is in progress and nothing follows the stream:
  // the user's scrolling has to be free to move the view away from the bottom
  // before onScroll can see it as an unpin. See GESTURE_HOLD_MS.
  const gestureUntilRef = useRef(0);
  // ScrollArea shell, not the viewport: a scrollbar-thumb drag lands on a
  // sibling of the viewport, so a viewport-only listener would miss it.
  const scrollShellRef = useRef<HTMLDivElement>(null);

  // ToolGroup / ToolCallCard are memoized, so the nested renderer has to keep one
  // identity across commits or their memo does nothing. It reaches itself through
  // a ref because a subagent's transcript can hold further Task cards.
  const renderNestedRef = useRef<(nested: TranscriptItem[]) => ReactNode>(() => null);
  const renderNested = useCallback(
    (nested: TranscriptItem[]) =>
      nested.map((child) => (
        <Item
          key={child.key}
          item={child}
          sessionId={sessionId}
          onImage={setLightbox}
          renderNested={renderNestedRef.current}
        />
      )),
    [sessionId],
  );
  renderNestedRef.current = renderNested;

  // Tail window. A cold mount of a long session commits every row in one
  // synchronous pass — the visible freeze on a session switch. Render the tail
  // first and backfill on idle until the list is whole.
  const [windowSize, setWindowSize] = useState(INITIAL_WINDOW);
  const hidden = Math.max(0, items.length - windowSize);
  const visibleItems = hidden > 0 ? items.slice(hidden) : items;
  // Which workflow steps have started, read off the item list rather than the
  // rendered [data-workflow-step] markers — the list is complete even while the
  // window is clipping, so the progress bar stays right on a workflow session.
  // Monotonic: until paged backfill reaches the start of the file, early markers
  // may be missing, and steps run in order, so every step up to the highest
  // started one has started.
  const startedSteps = useMemo(() => {
    let highest = -1;
    for (const it of items) {
      if (it.kind === 'workflow' && it.data.event === 'started') highest = Math.max(highest, it.data.stepIndex);
    }
    const set = new Set<number>();
    for (let i = 0; i <= highest; i++) set.add(i);
    return set;
  }, [items]);
  const designTurn = useMemo(() => (designs ? latestDesignTurn(items) : null), [designs, items]);
  // Still at it, it may draw more: its pictures wait until it ends, or waits for the user.
  // So may the background helper that drew it, through whatever turns come meanwhile.
  const liveTasks = useStore((s) => s.sessions[sessionId]?.backgroundTasks);
  const drawing =
    (status === 'running' && designTurn?.under === items.at(-1)?.key) ||
    !!designTurn?.tasks?.some((id) => liveTasks?.some((t) => t.id === id));
  useEffect(() => {
    if (designs && !drawing) noteDesignTurn(sessionId, designTurn);
  }, [designs, drawing, sessionId, designTurn]);
  const isPhone = useIsPhone();
  // The first row on screen and where it sat, refreshed on every scroll and
  // commit. Rows that appear above it, from a window growth or a backfill page,
  // would otherwise push the content down and jump the view.
  const anchorRef = useRef<RowAnchor | null>(null);
  // The width the rows on screen were last seen wrapped at.
  const widthRef = useRef(0);
  // While > now, the viewport is still moving (a gesture, or momentum after
  // one). Growth waits for it: the anchor correction is a scrollTop write, and
  // on iOS that write kills momentum.
  const scrollingUntilRef = useRef(0);
  // One pending near-top reveal, fired once scrolling settles.
  const nearTopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (nearTopTimerRef.current) clearTimeout(nearTopTimerRef.current);
    },
    [],
  );

  const showEarlier = () => setWindowSize((n) => n + INITIAL_WINDOW);

  /** Rect of a row's rendered box: the keyed wrapper is `display: contents`. */
  const rowBox = (row: Element) => row.firstElementChild?.getBoundingClientRect() ?? null;

  const recordAnchor = () => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    const rows = content.querySelectorAll<HTMLElement>(':scope > [data-item-key]');
    const viewportTop = viewport.getBoundingClientRect().top;
    const i = firstVisibleRow(rows.length, (j) => rowBox(rows[j])?.bottom ?? null, viewportTop);
    const box = i >= 0 ? rowBox(rows[i]) : null;
    anchorRef.current =
      box && rows[i].dataset.itemKey
        ? { key: rows[i].dataset.itemKey!, top: box.top - viewportTop, scrollHeight: viewport.scrollHeight }
        : null;
  };

  /** Put the recorded row back where the reader had it. */
  const holdAnchor = () => {
    const viewport = viewportRef.current;
    const anchor = anchorRef.current;
    if (!viewport || !anchor) return;
    const row = contentRef.current?.querySelector(`:scope > [data-item-key="${CSS.escape(anchor.key)}"]`);
    const box = row ? rowBox(row) : null;
    const top = box ? box.top - viewport.getBoundingClientRect().top : null;
    const moved = anchorDelta(anchor, top, viewport.scrollHeight);
    if (moved) viewport.scrollTop += moved;
  };

  // The stepper asked for a step whose start marker is still outside the window.
  // Drop the window and scroll to it once it has mounted (below).
  const [revealStep, setRevealStep] = useState<number | null>(null);
  useEffect(() => {
    const onReveal = (e: Event) => {
      if (!steppedRef.current) return;
      const step = (e as CustomEvent<number>).detail;
      // Already mounted in *this* viewport: scroll straight to it. Growing the
      // window would remount the whole transcript for a jump that needs no
      // extra rows. Unpin first, or a live turn's autoscroll fights the
      // animation and snaps the view back to the bottom.
      const marker = viewportRef.current?.querySelector(`[data-workflow-step="${step}"]`);
      if (marker) {
        pinnedRef.current = false;
        suppressUnpinUntilRef.current = 0;
        marker.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      setWindowSize(Number.MAX_SAFE_INTEGER);
      setRevealStep(step);
    };
    window.addEventListener(REVEAL_STEP_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_STEP_EVENT, onReveal);
  }, []);
  useEffect(() => {
    if (revealStep == null) return;
    const marker = viewportRef.current?.querySelector(`[data-workflow-step="${revealStep}"]`);
    if (!marker) {
      // Not even in the item list: its start marker is in history the backfill
      // has not fetched yet. Pull the rest at once; this re-runs when it lands.
      const listed = items.some(
        (it) => it.kind === 'workflow' && it.data.event === 'started' && it.data.stepIndex === revealStep,
      );
      if (!listed) requestRest(sessionId);
      return;
    }
    setRevealStep(null);
    // Not smooth: the window just grew by hundreds of rows, so an animated scroll
    // would race the reflow.
    marker.scrollIntoView({ block: 'start' });
    pinnedRef.current = false;
    suppressUnpinUntilRef.current = 0;
  }, [revealStep, visibleItems]);

  // A session-search hit asked for an event in this transcript. Resolve it to a
  // row, grow the window if the row is clipped, and once it has mounted, scroll
  // it to the centre and highlight the match. Waits across renders for the
  // transcript to load when the jump selected a session that was not open.
  const transcriptJump = useStore((s) =>
    s.transcriptJump?.sessionId === sessionId ? s.transcriptJump : null,
  );
  const clearTranscriptJump = useStore((s) => s.clearTranscriptJump);
  const searchOpen = useStore((s) => s.sidebarSearch !== null);
  const [jumpKey, setJumpKey] = useState<string | null>(null);
  useEffect(() => {
    if (!transcriptJump) return;
    const index = findItemIndexForSeq(items, transcriptJump.seq, transcriptJump.toolUseId);
    if (index < 0) {
      // Older than anything fetched so far: pull the rest of the history in one
      // frame rather than wait for the background pages. Re-runs when it lands.
      if (events.length > 0 && transcriptJump.seq < events[0].seq) requestRest(sessionId);
      return;
    }
    const needed = items.length - index;
    if (needed > windowSize) setWindowSize(needed + INITIAL_WINDOW);
    // The match is in the full text.
    if (items[index].kind === 'quick-turn') setQuickOpen(items[index].key, true);
    setJumpKey(items[index].key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [transcriptJump, items]);
  useEffect(() => {
    if (!jumpKey || !transcriptJump) return;
    const row = viewportRef.current?.querySelector(`[data-item-key="${CSS.escape(jumpKey)}"]`);
    if (!row) return;
    setJumpKey(null);
    clearTranscriptJump();
    // Unpinned first, exactly like a step reveal: a live turn's follow-the-stream
    // would otherwise snap the view straight back to the bottom.
    pinnedRef.current = false;
    suppressUnpinUntilRef.current = 0;
    const first = highlightMatches(row, transcriptJump.query);
    const target = first?.startContainer.parentElement ?? row.firstElementChild ?? row;
    // Not smooth: the window may just have grown by hundreds of rows.
    target.scrollIntoView({ block: 'center' });
    // The reader's place from here on: the next commit, which may come before the
    // scroll event, would put the last one back.
    recordAnchor();
    const pulsed = [...row.children];
    pulsed.forEach((el) => el.classList.add('lines-jump-pulse'));
    setTimeout(() => pulsed.forEach((el) => el.classList.remove('lines-jump-pulse')), JUMP_PULSE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpKey, visibleItems]);
  // Marks go with the search: closing it, or leaving the session, clears them.
  useEffect(() => {
    if (!searchOpen) clearSearchHighlight();
  }, [searchOpen]);
  useEffect(() => clearSearchHighlight, [sessionId]);

  // Read through a ref: the resize observer below keeps the first render's
  // updateProgress, which would take every step started since for one that never did.
  const startedStepsRef = useRef(startedSteps);
  startedStepsRef.current = startedSteps;
  const steppedRef = useRef(stepCount != null);
  steppedRef.current = stepCount != null;
  const updateProgress = () => {
    const el = viewportRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    // Own single-segment track (non-workflow sessions): hide when content fits.
    const ownTrack = progressTrackRef.current;
    if (ownTrack) ownTrack.style.display = maxScroll > 4 ? 'block' : 'none';

    // Fills live either in the WorkflowStepper connectors or in our own track.
    // Another transcript may be on screen (Lines', in its panel), so only a session
    // with steps looks for them outside of itself.
    const fills = Array.from(
      (steppedRef.current ? document : ownTrack)?.querySelectorAll<HTMLElement>('[data-progress-fill]') ?? [],
    );
    const n = fills.length;
    if (n === 0) return;
    // It all fits, so it has all been seen. The workflow header hides the fills of
    // steps that are not done itself.
    if (maxScroll <= 4) {
      fills.forEach((fill) => (fill.style.width = '100%'));
      return;
    }
    // Near the bottom counts as the bottom (as in onScroll): in a short last step a
    // sub-pixel gap would otherwise read as a good part of it unseen.
    const pos = maxScroll - el.scrollTop < 60 ? maxScroll : el.scrollTop;

    // Segment boundaries in scroll coordinates: step i spans [bounds[i], bounds[i+1]].
    // Which steps ran comes from the item list, not from the DOM: the tail window
    // clips earlier markers away, and a clipped step is a step that already ran.
    const started = new Array<boolean>(n).fill(false);
    started[0] = true; // pre-marker content belongs to step 1
    const bounds = new Array<number>(n + 1).fill(maxScroll);
    bounds[0] = 0;
    if (n > 1) {
      for (const i of startedStepsRef.current) if (i >= 0 && i < n) started[i] = true;
      const placed = new Array<boolean>(n + 1).fill(false);
      placed[0] = true;
      const viewportTop = el.getBoundingClientRect().top;
      el.querySelectorAll<HTMLElement>('[data-workflow-step]').forEach((marker) => {
        const i = Number(marker.dataset.workflowStep);
        if (i > 0 && i < n) {
          placed[i] = true;
          bounds[i] = Math.min(
            maxScroll,
            marker.getBoundingClientRect().top - viewportTop + el.scrollTop,
          );
        }
      });
      // A step that ran but whose marker is above the window starts at the very
      // top: all of its content is off the list, so scrolling past it is done.
      for (let i = 1; i < n; i++) if (started[i] && !placed[i]) bounds[i] = 0;
      // Keep boundaries monotonic in case markers render out of order.
      for (let i = 1; i <= n; i++) bounds[i] = Math.max(bounds[i], bounds[i - 1]);
    }

    fills.forEach((fill, i) => {
      if (!started[i]) {
        fill.style.width = '0%';
        return;
      }
      const span = bounds[i + 1] - bounds[i];
      const frac =
        pos >= bounds[i + 1] ? 1 : pos <= bounds[i] || span <= 0 ? 0 : (pos - bounds[i]) / span;
      fill.style.width = `${frac * 100}%`;
    });
  };

  const scrollToBottom = (smooth = false) => {
    const el = viewportRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    pinnedRef.current = true;
    setHasNewContent(false);
    // Reached the bottom on purpose (the "new content" button) — resume
    // following now rather than after the gesture hold lapses.
    gestureUntilRef.current = 0;
  };

  /** Follow-the-stream stands down while the user is working the scroller. */
  const following = () => pinnedRef.current && Date.now() >= gestureUntilRef.current;

  const onScroll = () => {
    const el = viewportRef.current;
    // Wrapped anew and not put back yet (the resize observer below): that is the
    // browser moving the view, and where it moved it is nobody's place.
    if (!el || el.clientWidth !== widthRef.current) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (nearBottom) {
      pinnedRef.current = true;
      setHasNewContent(false);
    } else if (Date.now() >= suppressUnpinUntilRef.current) {
      // A reflow (a turn collapsing/expanding on a step change) can move the
      // bottom away and fire a scroll event that mimics a user scroll-up. Only
      // honor the unpin outside the brief window after such a reflow.
      pinnedRef.current = false;
    }
    // Only the reader's own scrolling counts as movement: following the stream
    // scrolls on nearly every frame of a turn and would stall growth forever.
    if (!following()) {
      scrollingUntilRef.current = Math.max(scrollingUntilRef.current, Date.now() + SCROLL_SETTLE_MS);
    }
    recordAnchor();
    // Reaching the top of a clipped list is a request for more of it. User
    // driven, but deferred until the scroller settles, so the anchor write
    // never lands mid-momentum.
    if (hidden > 0 && el.scrollTop < 200 && !nearTopTimerRef.current) {
      const attempt = () => {
        const wait = settleDelay(Date.now(), scrollingUntilRef.current);
        if (wait > 0) {
          nearTopTimerRef.current = setTimeout(attempt, wait);
          return;
        }
        nearTopTimerRef.current = null;
        const vp = viewportRef.current;
        if (vp && vp.scrollTop < 200) showEarlier();
      };
      nearTopTimerRef.current = setTimeout(attempt, SCROLL_SETTLE_MS);
    }
    updateProgress();
  };

  // Backfill the window after first paint, one step per idle slot, so find-in-page
  // and the progress bar converge to the complete list. Desktop only, and never
  // while the scroller moves; a phone mounts older rows on demand.
  useEffect(() => {
    if (idleGrowth({ hidden, isPhone, now: 0, scrollingUntil: 0 }) === 'stop') return;
    const idle = typeof requestIdleCallback === 'function';
    let idleHandle: number | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = () => {
      idleHandle = null;
      timer = null;
      const now = Date.now();
      const decision = idleGrowth({ hidden, isPhone, now, scrollingUntil: scrollingUntilRef.current });
      if (decision === 'grow') showEarlier();
      else if (decision === 'wait') timer = setTimeout(schedule, settleDelay(now, scrollingUntilRef.current));
    };
    const schedule = () => {
      timer = null;
      if (idle) idleHandle = requestIdleCallback(attempt);
      else timer = setTimeout(attempt, 200);
    };
    schedule();
    return () => {
      if (idleHandle != null) cancelIdleCallback(idleHandle);
      if (timer != null) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, isPhone]);

  // Hold the reader's row still across anything that inserts rows above it: a
  // window growth, a backfill page, the rest of the history. Must run before the
  // [items] effect's pin check, hence layout: the rows are already laid out, not
  // painted. Following the stream needs no anchor; the pin check takes the view
  // to the bottom anyway.
  useLayoutEffect(() => {
    if (!following()) holdAnchor();
    recordAnchor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleItems]);

  useEffect(() => {
    if (following()) {
      scrollToBottom();
    } else if (!pinnedRef.current && items.length > 0) {
      setHasNewContent(true);
    }
    updateProgress();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  // Generate was pressed here: its card is what to look at, wherever the reader was.
  const pressed = [...presses].reverse().find((p) => p.run.sending)?.key;
  useEffect(() => {
    if (pressed) scrollToBottom(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressed]);

  // Layout can change height without changing items — a turn's Collapse
  // animating open on a status change, the approval panel unmounting, or late
  // content streaming in. Re-pin on any such resize so we stay at the bottom.
  useEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    widthRef.current = viewport.clientWidth;
    const observer = new ResizeObserver(() => {
      const rewrapped = viewport.clientWidth !== widthRef.current;
      widthRef.current = viewport.clientWidth;
      if (following()) {
        // Keep following through the resize burst (collapse/expand animation)
        // and hold off the scroll-driven unpin it would otherwise trigger.
        suppressUnpinUntilRef.current = Date.now() + 200;
        scrollToBottom();
      } else {
        // A phone turned, a panel dragged: every row above has a new height, and
        // only some browsers keep the view's place through that.
        if (rewrapped) holdAnchor();
        // A row resizing on its own (a Collapse) moves the anchor
        // without a commit; refresh it so the next commit doesn't undo that.
        recordAnchor();
      }
      updateProgress();
    });
    observer.observe(viewport);
    observer.observe(content);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A streaming turn resizes the content on nearly every frame, so the 200ms
  // immunity window above is re-armed faster than it can lapse and onScroll
  // never gets to unpin. A gesture revokes that window *and* holds off
  // follow-the-stream for GESTURE_HOLD_MS, which is the part that makes a
  // gentle scroll work: without it the autoscroll returns the view to the
  // bottom between events, so the distance never crosses onScroll's 60px
  // tolerance and only one aggressive flick could ever escape. Pin/unpin policy
  // itself stays in onScroll. Capture phase so a nested scroller (a table wrap,
  // a code block) or a stopPropagation inside a row can't hide the gesture.
  useEffect(() => {
    const shell = scrollShellRef.current;
    if (!shell) return;
    const hold = () => {
      suppressUnpinUntilRef.current = 0;
      gestureUntilRef.current = Date.now() + GESTURE_HOLD_MS;
      scrollingUntilRef.current = Math.max(scrollingUntilRef.current, Date.now() + SCROLL_SETTLE_MS);
    };
    // Upward only: a wheel-down is either a no-op at the bottom or a move
    // toward it, and holding follow off for it would stall the stream for
    // GESTURE_HOLD_MS and then jump. Also skips a table's horizontal scroll.
    const onWheel = (e: Event) => {
      if ((e as WheelEvent).deltaY < 0) hold();
    };
    // A press outside the viewport is the scrollbar (the thumb is a sibling of
    // it); inside is a row's own control, and a chevron click must still leave
    // the turn's Collapse animation glued to the bottom.
    const onPointerDown = (e: Event) => {
      if (!viewportRef.current?.contains(e.target as Node)) hold();
    };
    // Only keys that scroll — a transcript row can hold a text input, and
    // typing in one is not a request to stop following.
    const onKeyDown = (e: Event) => {
      if (SCROLL_KEYS.has((e as KeyboardEvent).key)) hold();
    };
    const opts = { capture: true, passive: true } as const;
    shell.addEventListener('wheel', onWheel, opts);
    shell.addEventListener('touchmove', hold, opts);
    shell.addEventListener('pointerdown', onPointerDown, opts);
    shell.addEventListener('keydown', onKeyDown, opts);
    return () => {
      shell.removeEventListener('wheel', onWheel, { capture: true });
      shell.removeEventListener('touchmove', hold, { capture: true });
      shell.removeEventListener('pointerdown', onPointerDown, { capture: true });
      shell.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, []);

  return (
    <Box ref={scrollShellRef} style={{ flex: 1, position: 'relative', minHeight: 0 }} data-testid="transcript">
      {stepCount == null && (
        <Box
          ref={progressTrackRef}
          className={isPhone ? undefined : 'lines-transcript-column'}
          style={{
            position: 'absolute',
            top: 0,
            // A phone's card has round top corners: a hairline between them, with
            // no track behind it.
            left: isPhone ? 16 : 0,
            right: isPhone ? 16 : 0,
            height: isPhone ? 2 : 3,
            borderRadius: isPhone ? undefined : 1.5,
            overflow: isPhone ? undefined : 'hidden',
            zIndex: 2,
            display: 'none',
            background: isPhone ? undefined : 'var(--mantine-color-default-border)',
          }}
        >
          <Box
            data-progress-fill
            className="lines-progress-fill"
            data-running={status === 'running' || undefined}
            style={{ height: '100%', width: 0 }}
          />
        </Box>
      )}
      {/* Mantine wraps content in `display: table; min-width: 100%`, and a table
          grows to its widest non-shrinking row — one nowrap header widened the
          whole column past a 390px phone. `block` pins it to the viewport width. */}
      <ScrollArea
        h="100%"
        viewportRef={viewportRef}
        scrollbars="y"
        // The side padding sits inside the viewport, which clips: a row's hover pill
        // bleeds into it (`.tx-row`). `px` would pad the root, outside the viewport.
        styles={{ content: { display: 'block', paddingInline: 'var(--mantine-spacing-md)' } }}
        // Content fades out at both edges, so a card scrolled half past the
        // composer or the tab strip dissolves instead of being cut.
        classNames={{ viewport: 'lines-transcript-viewport' }}
        onScrollPositionChange={onScroll}
      >
        {/* Positioned for a picked reply, which flies over the rows to its message. */}
        <Stack gap="sm" py="md" maw="var(--lines-transcript-width)" mx="auto" pos="relative" ref={contentRef}>
          {items.length === 0 && !renderWorkflowQuestion && (
            <Text size="sm" c="dimmed" ta="center" pt="xl">
              {empty}
            </Text>
          )}
          {/* Truthful about the clipping, and the only affordance a keyboard user
              has while the idle backfill is still catching up. */}
          {hidden > 0 && (
            <Button variant="subtle" size="compact-xs" onClick={showEarlier}>
              Show earlier messages ({hidden})
            </Button>
          )}
          {/* `display: contents` keeps each row a direct child of the Stack for
              layout, while giving a search jump something to find by key. */}
          <TappedMessage.Provider value={tapped}>
          {visibleItems.map((item) => (
            <Fragment key={item.key}>
              <div data-item-key={item.key} style={{ display: 'contents' }}>
                <Item
                  item={item}
                  sessionId={sessionId}
                  onImage={setLightbox}
                  renderNested={renderNested}
                  retryKey={retryKey}
                  activeGroupKey={activeGroupKey}
                  activeTurnKey={activeTurnKey}
                  liveCompactKey={liveCompactKey}
                  taskCarry={item.kind === 'agent-turn' || item.kind === 'quick-turn' ? taskCarry.get(item.key) : undefined}
                  atTail={item.kind === 'agent-turn' && item.key === activeTurnKey && item === items.at(-1)}
                  {...(item.kind === 'quick-turn' && {
                    quickOpen: quickKeys.has(item.key),
                    onQuickToggle: toggleQuick,
                  })}
                />
              </div>
              {designTurn && !drawing && item.key === designTurn.under && (
                <DesignList sessionId={sessionId} turn={designTurn} />
              )}
            </Fragment>
          ))}
          </TappedMessage.Provider>
          {renderWorkflowQuestion?.(built)}
          {suggestedReplies}
          {activitySettled && (
            <ActivityRow
              step
              sessionId={sessionId}
              startedAt={activityStartedAt}
              live={live}
              lastEventAt={lastEventAt}
              text={recoveryText ?? undefined}
              recovering={recoveryText !== null}
            />
          )}
        </Stack>
      </ScrollArea>
      {hasNewContent && (
        <Button
          radius="xl"
          size="compact-xs"
          variant="filled"
          fz={10.5}
          leftSection={<IconArrowDown size={11} />}
          onClick={() => scrollToBottom(true)}
          style={{
            position: 'absolute',
            bottom: 10,
            left: '50%',
            transform: 'translateX(-50%)',
            boxShadow: 'var(--mantine-shadow-md)',
          }}
        >
          new content
        </Button>
      )}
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
            style={{ maxWidth: '90vw', maxHeight: 'calc(var(--lines-viewport) - var(--lines-safe-top) - 2rem)', display: 'block', borderRadius: 8 }}
          />
        )}
      </Modal>
    </Box>
  );
}
