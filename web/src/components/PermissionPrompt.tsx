import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react';
import {
  ActionIcon,
  Anchor,
  Badge,
  Box,
  Button,
  Code,
  Collapse,
  Group,
  Modal,
  Paper,
  ScrollArea,
  Stack,
  Text,
  Textarea,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconArrowsMaximize,
  IconMap,
  IconMessagePlus,
  IconMessageQuestion,
  IconPencil,
  IconTrash,
  IconZoomScan,
} from '@tabler/icons-react';
import type {
  McpVetting,
  PermissionRequestData,
  PermissionRisk,
  PlanChatEventData,
  PlanComment,
} from '@lines/shared';
import {
  isLinesSession,
  DECLINE_PLAN_MESSAGE,
  KEEP_PLANNING_MESSAGE,
  PLAN_REPLY_MARKER,
  normalizePlanComments,
} from '@lines/shared';
import { send } from '../ws';
import { readPlanComments, useStore, writePlanComments } from '../store';
import { agentLabel, sessionCaps } from '../lib/capabilities';
import { permissionModeLabel } from '../lib/permissionModes';
import { useCanOnSession, useIsGuestOnSession, useSessionOwner } from '../lib/can';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import { DictateButton, DictationError, dictateSectionWidth } from './DictateButton';
import { useIsPhone } from '../lib/layout';
import { QuestionPrompt } from './QuestionPrompt';
import { PlanChat } from './PlanChat';
import { Markdown } from './Markdown';
import { computeDiff, isEditTool, type ToolBlock } from '../lib/transcript';
import { useFileContent } from '../lib/files';
import { shouldAutoOpenPlanFocus } from '../lib/planFocus';
import { askKeyAction, isTyping } from '../lib/askKeys';
import {
  PLAN_VERDICT_LABEL,
  clockTime,
  permissionRisk,
  permissionVerdict,
  planSections,
  planVerdict,
  resolutionNote,
  type Resolution,
} from '../lib/askLog';
import { CONTINUE_HERE_MESSAGE, START_SESSION_TOOL, startVerdict } from '../lib/startSession';
import { StartWithPicker, useStartWith } from './StartWithPicker';
import { AskCard, AskFooter, AskHeader, AskRow, ByWhom, Indicator, Keycap, askStyles } from './AskCard';
import cs from './Composer.module.css';

// See ToolCallCard: lazy and mounted only while open, so Monaco stays out of
// the entry chunk. The module pulls in `lib/monacoSetup` itself.
const MonacoDiffModal = lazy(() =>
  import('./MonacoDiffModal').then((m) => ({ default: m.MonacoDiffModal })),
);

/**
 * Whether a resolved card has anything worth expanding. Older persisted items can
 * lack the input, which would otherwise expand to an empty code block or path.
 */
function hasResolvedDetail(data: PermissionRequestData, p: ReturnType<typeof toolPresentation>) {
  if (p.body == null || p.allowLabel === null) return false;
  const input = data.input ?? {};
  if (data.toolName === 'Bash') return !!String(input.command ?? '');
  if (isEditTool(data.toolName)) return !!String(input.file_path ?? input.notebook_path ?? '');
  return true;
}

function respond(
  sessionId: string,
  requestId: string,
  allow: boolean,
  denyMessage?: string,
  /** ExitPlanMode only; the server re-validates and owns the deny wording. */
  planComments?: PlanComment[],
  /** The new-session card only: what the user picked to start it with. */
  startWith?: { workflowId: string | null },
) {
  send({ type: 'permissionResponse', sessionId, requestId, allow, denyMessage, planComments, startWith });
}

/** Per-tool presentation: title, icon, body, and button labels. */
function toolPresentation(data: PermissionRequestData, agent: string): {
  title: string;
  /** Null: only a deny would reach the bridge. */
  allowLabel: string | null;
  denyLabel: string;
  denyMessage?: string;
  body: React.ReactNode;
  /** The body is the call's raw input: an open card keeps it behind a toggle. */
  rawInput?: boolean;
  /** What the card's question line says, when not `title` (a Bash call's description). */
  headline?: string;
  /** What ↵ and esc do, when not "allow" and "deny". */
  hints?: { allow: string; deny: string };
  /** The answered card's verdict, when not "Allowed" or "Denied". */
  verdict?: string;
  /** This viewer may read the card but not answer it. */
  readOnly?: boolean;
  startWith?: { workflowId: string | null };
} {
  const input = data.input;

  // An MCP server asking for authorization, not a tool call. Checked first
  // because such a request carries no tool name at all.
  if (data.elicitation) {
    const { serverName, message, url } = data.elicitation;
    return {
      title: `${serverName || 'An MCP server'} needs authorization`,
      allowLabel: 'Done — I authorized it',
      denyLabel: 'Cancel',
      body: (
        <Stack gap={6}>
          {message && <Text size="sm">{message}</Text>}
          <Anchor href={url} target="_blank" rel="noreferrer noopener" size="sm">
            Authorize {serverName || 'server'} ↗
          </Anchor>
          <Text size="xs" c="dimmed">
            Opens in a new tab. Come back and confirm once you have signed in.
          </Text>
        </Stack>
      ),
    };
  }

  switch (data.toolName) {
    // The mock picker, still offered by a Lines app that is not updated yet: it
    // takes an allow only with a pick, and nothing here can pick.
    case 'mcp__lines__propose_ui':
      return {
        title: `${agent} wants to show UI mocks`,
        allowLabel: null,
        denyLabel: 'Dismiss',
        denyMessage: 'Lines no longer shows UI mocks in the chat. Draw the options in Kubi, or describe them in text.',
        body: (
          <Text size="xs" c="dimmed">
            Lines no longer shows these. Dismiss it to continue, and update Lines on this machine.
          </Text>
        ),
      };
    case 'Bash':
      return {
        title: `${agent} wants to run a command`,
        allowLabel: 'Run command',
        denyLabel: 'Deny',
        // The card's title is the call's description; the command is its body.
        headline: typeof input.description === 'string' && input.description ? input.description : undefined,
        body: <div className={askStyles.cmd}>{String(input.command ?? '')}</div>,
      };

    case 'WebFetch':
    case 'WebSearch':
      return {
        title:
          data.toolName === 'WebFetch'
            ? `${agent} wants to fetch a URL`
            : `${agent} wants to search the web`,
        allowLabel: 'Allow',
        denyLabel: 'Deny',
        body: (
          <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
            {String(input.url ?? input.query ?? '')}
          </Text>
        ),
      };

    default: {
      const connection = mcpConnectionPresentation(data, agent);
      if (connection) return connection;
      const workflowEdit = workflowToolPresentation(data.toolName, input, agent);
      if (workflowEdit) return workflowEdit;
      if (isEditTool(data.toolName)) {
        return {
          title:
            data.toolName === 'Write'
              ? `${agent} wants to write a file`
              : `${agent} wants to edit a file`,
          allowLabel: data.toolName === 'Write' ? 'Write file' : 'Apply edit',
          denyLabel: 'Deny',
          body: <EditPreview data={data} />,
        };
      }
      const json = JSON.stringify(input, null, 2);
      return {
        // The body is the call's raw input: the card keeps it behind a toggle.
        rawInput: true,
        title: `${agent} wants to use ${data.toolName || 'a tool'}`,
        allowLabel: 'Allow',
        denyLabel: 'Deny',
        body:
          json !== '{}' ? (
            <Code block style={{ fontSize: 11, maxHeight: 200, overflow: 'auto' }}>
              {json.length > 2000 ? json.slice(0, 2000) + '…' : json}
            </Code>
          ) : null,
      };
    }
  }
}

/** Lines' own workflow-editing MCP tools, as the model sees them. */
const WORKFLOW_TOOL_PREFIX = 'mcp__lines__';

const VETTING_COLOR: Record<McpVetting['level'], string> = {
  known: 'teal',
  unknown: 'yellow',
  suspicious: 'red',
};

const VETTING_LABEL: Record<McpVetting['level'], string> = {
  known: 'Recognised endpoint',
  unknown: 'Not recognised',
  suspicious: 'Looks wrong',
};

/**
 * The agent proposing an MCP server, which is the one card where the URL itself
 * is the thing being approved — a granted server contributes tools to every
 * session afterwards, and the agent may have read this endpoint off a web page.
 *
 * So: the URL verbatim and never abbreviated (the domain is what the user is
 * judging), the source the agent cited, and the bridge's trust check as a badge.
 * The check is advisory — it colours the card and nothing else.
 */
function mcpConnectionPresentation(
  data: PermissionRequestData,
  agent: string,
): ReturnType<typeof toolPresentation> | null {
  if (data.toolName !== `${WORKFLOW_TOOL_PREFIX}add_mcp_connection`) return null;
  const input = data.input;
  const name = String(input.name ?? '');
  const transport = String(input.transport ?? '');
  const url = String(input.url ?? '');
  const source = data.vetting?.source ?? (typeof input.source === 'string' ? input.source : '');
  const vetting = data.vetting;

  return {
    title: `${agent} wants to connect an MCP server (${name || 'unnamed'})`,
    allowLabel: 'Add connection',
    denyLabel: 'Deny',
    body: (
      <Stack gap={6}>
        {/* Never truncated: the host is the whole decision. */}
        <Text size="sm" ff="monospace" style={{ wordBreak: 'break-all' }}>
          {url}
        </Text>
        <Text size="xs" c="dimmed">
          Namespace <Code>{name}</Code> · {transport || 'http'} · signs in with OAuth
        </Text>
        {vetting && (
          <Group gap={6} wrap="nowrap" align="flex-start">
            <Badge size="xs" variant="light" color={VETTING_COLOR[vetting.level]} style={{ flexShrink: 0 }}>
              {VETTING_LABEL[vetting.level]}
            </Badge>
            <Text size="xs" c="dimmed" style={{ minWidth: 0 }}>
              {vetting.reason}
            </Text>
          </Group>
        )}
        {source && (
          <Text size="xs" c="dimmed" style={{ wordBreak: 'break-all' }}>
            {agent} says it found this at {source}
          </Text>
        )}
        <Text size="xs" c="dimmed">
          A check, not a verdict — read the domain yourself. Once added, this server’s tools are
          available to every session, and you authorize it from a browser on the machine running
          Lines.
        </Text>
      </Stack>
    ),
  };
}

/** The offer to run the user's request as a session of its own, in full: it is what would be sent. */
function startSessionPresentation(
  data: PermissionRequestData,
  extra: Partial<ReturnType<typeof toolPresentation>> = {},
  picker?: React.ReactNode,
): ReturnType<typeof toolPresentation> {
  const text = (key: string) => (typeof data.input[key] === 'string' ? (data.input[key] as string).trim() : '');
  const reason = text('reason');
  return {
    title: 'Start this as a new session?',
    allowLabel: 'Start new session',
    denyLabel: 'Continue here',
    denyMessage: CONTINUE_HERE_MESSAGE,
    hints: { allow: 'start', deny: 'continue here' },
    body: (
      <Stack gap={12}>
        <div>
          <div className={askStyles.label}>{[text('title'), text('project')].filter(Boolean).join(' · ')}</div>
          {reason && <div className={askStyles.desc}>{reason}</div>}
        </div>
        <div className={askStyles.handoff} data-testid="start-session-prompt">
          {text('prompt')}
        </div>
        {picker}
      </Stack>
    ),
    ...extra,
  };
}

type StartSessionProps = Omit<React.ComponentProps<typeof PermissionCard>, 'p'>;

/** The coordinator has no "here" to go on in: a no is only a no. */
function useCoordinatorOffer(sessionId: string): Partial<ReturnType<typeof toolPresentation>> {
  const lines = useStore((s) => isLinesSession(s.sessions[sessionId]));
  return lines
    ? { title: 'Start a new session?', denyLabel: "Don't start", denyMessage: undefined, hints: { allow: 'start', deny: "don't start" } }
    : {};
}

/** Open and answerable: the offer with its picker. */
function StartSessionOffer(props: StartSessionProps) {
  const state = useStartWith(props.sessionId, props.data);
  const own = useCoordinatorOffer(props.sessionId);
  return (
    <PermissionCard
      {...props}
      p={startSessionPresentation(
        props.data,
        { startWith: { workflowId: state.workflowId }, ...own },
        <StartWithPicker state={state} docked={!!props.docked} />,
      )}
    />
  );
}

function StartSessionPrompt(props: StartSessionProps) {
  const { sessionId, data, resolution } = props;
  // Accepting creates a session and prompts it, so it takes those rights too.
  const guest = useIsGuestOnSession(sessionId);
  const canAnswer = useCanOnSession(sessionId, 'approvePermissions');
  const canCreate = useCanOnSession(sessionId, 'createSessions');
  const held = useCanOnSession(sessionId, 'promptNeedsApproval') && guest;
  const verdict = useStore((s) =>
    resolution ? startVerdict(data, resolution, [...s.workflows, ...s.sharedWorkflows]) : undefined,
  );
  const own = useCoordinatorOffer(sessionId);
  if (resolution) {
    const no = resolution === 'deny' && own.denyLabel ? 'Not started' : verdict;
    return <PermissionCard {...props} p={startSessionPresentation(data, { ...own, verdict: no })} />;
  }
  if (!canAnswer || !canCreate || held) {
    return <PermissionCard {...props} p={startSessionPresentation(data, { readOnly: true })} />;
  }
  return <StartSessionOffer {...props} />;
}

const MESSAGE_SESSION_TOOL = 'mcp__lines__message_session';
const STOP_SESSION_TOOL = 'mcp__lines__stop_session';

/** The coordinator asks before it stops work, or writes into a session on its own account: about that session by its name. */
function LinesToolPrompt(props: StartSessionProps) {
  const { input, toolName } = props.data;
  const id = typeof input.session === 'string' ? input.session : '';
  const name = useStore((s) => s.sessions[id]?.name) ?? 'that session';
  const p: ReturnType<typeof toolPresentation> =
    toolName === STOP_SESSION_TOOL
      ? {
          title: `Stop ${name}?`,
          allowLabel: 'Stop it',
          denyLabel: 'Keep it running',
          hints: { allow: 'stop it', deny: 'keep it running' },
          verdict: props.resolution === 'allow' ? 'Stopped' : props.resolution === 'deny' ? 'Kept running' : undefined,
          body: <div className={askStyles.desc}>It is in the middle of something. Its changes so far stay in your files.</div>,
        }
      : {
          title: `Write to ${name}?`,
          allowLabel: 'Send',
          denyLabel: "Don't send",
          hints: { allow: 'send', deny: "don't send" },
          verdict: props.resolution === 'allow' ? 'Sent' : props.resolution === 'deny' ? 'Not sent' : undefined,
          body: <div className={askStyles.handoff}>{typeof input.text === 'string' ? input.text : ''}</div>,
        };
  return <PermissionCard {...props} p={p} />;
}

const workflowToolTitles = (
  agent: string,
): Record<string, { title: string; allowLabel: string }> => ({
  create_workflow: { title: `${agent} wants to create a workflow`, allowLabel: 'Create workflow' },
  update_workflow: { title: `${agent} wants to change a workflow`, allowLabel: 'Save workflow' },
  delete_workflow: { title: `${agent} wants to delete a workflow`, allowLabel: 'Delete workflow' },
  save_step: { title: `${agent} wants to save a reusable step`, allowLabel: 'Save step' },
  delete_step: { title: `${agent} wants to delete a reusable step`, allowLabel: 'Delete step' },
});

/**
 * A readable summary for a workflow write instead of the default JSON dump. A
 * five-step workflow serialises to a few hundred lines of prompt template, which
 * makes the approval a rubber stamp — the point of gating these is that the user
 * can see what changes.
 */
function workflowToolPresentation(
  toolName: string,
  input: Record<string, unknown>,
  agent: string,
): ReturnType<typeof toolPresentation> | null {
  if (!toolName.startsWith(WORKFLOW_TOOL_PREFIX)) return null;
  const labels = workflowToolTitles(agent)[toolName.slice(WORKFLOW_TOOL_PREFIX.length)];
  if (!labels) return null; // a read tool, or one added since — fall through to the default card

  const target = String(input.workflow ?? input.name ?? input.stepId ?? '');
  const steps = Array.isArray(input.steps) ? (input.steps as Record<string, unknown>[]) : null;

  return {
    title: labels.title,
    allowLabel: labels.allowLabel,
    denyLabel: 'Deny',
    body: (
      <>
        {target && (
          <Text size="sm" fw={500}>
            {target}
          </Text>
        )}
        {typeof input.name === 'string' && input.name && target !== input.name && (
          <Text size="xs" c="dimmed">
            Name: {input.name}
          </Text>
        )}
        {steps && (
          <Box mt={6}>
            <Text size="xs" c="dimmed" mb={2}>
              {steps.length} step{steps.length === 1 ? '' : 's'} (replaces the existing list)
            </Text>
            {steps.map((step, i) => (
              <Text key={i} size="xs" ff="monospace" truncate>
                {i + 1}. {String(step.name ?? (step.kind === 'ref' ? `pinned ${step.stepId ?? ''}` : 'untitled'))}
                {step.model ? ` — ${String(step.model)}` : ''}
                {step.permissionMode ? ` / ${String(step.permissionMode)}` : ''}
              </Text>
            ))}
          </Box>
        )}
        {typeof input.promptTemplate === 'string' && (
          <Code block mt={6} style={{ fontSize: 11, maxHeight: 160, overflow: 'auto' }}>
            {input.promptTemplate}
          </Code>
        )}
        {typeof input.published === 'boolean' && (
          <Text size="xs" c="dimmed" mt={4}>
            {input.published ? 'Shared with every user on this instance' : 'Kept private'}
          </Text>
        )}
      </>
    ),
  };
}

/** File-path line + fragment diff with Monaco zoom for Edit/Write/MultiEdit requests. */
function EditPreview({ data }: { data: PermissionRequestData }) {
  const [diffOpen, setDiffOpen] = useState(false);
  // No pre-edit snapshot exists yet at permission time; computeDiff falls back
  // to content / old-vs-new fragments, which is exactly what to review here.
  const tool: ToolBlock = { type: 'tool', id: data.requestId, name: data.toolName, input: data.input };
  const diff = computeDiff(tool);
  const filePath = String(data.input.file_path ?? data.input.notebook_path ?? '');

  return (
    <>
      <Group gap="xs" justify="space-between" wrap="nowrap">
        <Text size="sm" ff="monospace" truncate style={{ minWidth: 0 }}>
          {filePath}
        </Text>
        {diff && (
          <Tooltip label="Review in Monaco">
            <ActionIcon size="sm" variant="light" onClick={() => setDiffOpen(true)}>
              <IconZoomScan size={14} />
            </ActionIcon>
          </Tooltip>
        )}
      </Group>
      {diff && (
        <ScrollArea.Autosize mah={220} type="auto" mt={4}>
          <Code block style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>
            {diff.after.length > 3000 ? diff.after.slice(0, 3000) + '…' : diff.after}
          </Code>
        </ScrollArea.Autosize>
      )}
      {diff && diffOpen && (
        <Suspense fallback={null}>
          <MonacoDiffModal
            opened={diffOpen}
            onClose={() => setDiffOpen(false)}
            filePath={diff.filePath}
            before={diff.before}
            after={diff.after}
          />
        </Suspense>
      )}
    </>
  );
}

/**
 * The typed-reply path wraps the user's own words after the shared prefix; show
 * only those words back, so the card reads as what the user actually said.
 */
function planReplyText(data: PermissionRequestData): string | undefined {
  const msg = data.denyMessage;
  if (!msg || !(msg.startsWith(KEEP_PLANNING_MESSAGE) || msg.startsWith(DECLINE_PLAN_MESSAGE))) return undefined;
  const at = msg.indexOf(PLAN_REPLY_MARKER);
  return at === -1 ? undefined : msg.slice(at + PLAN_REPLY_MARKER.length).trim() || undefined;
}

/** First non-empty plan line, markdown decoration stripped — the collapsed card's headline. */
function planHeadline(plan: string): string {
  const line = plan.split('\n').find((l) => l.trim().length > 0)?.replace(/^[#*\s>-]+/, '').trim() ?? '';
  return line.length > 100 ? line.slice(0, 100) + '…' : line;
}

// ---------------------------------------------------------------------------
// Painting commented passages back onto the plan
//
// Registered with the CSS Custom Highlight API (styled in index.css), never by
// mutating the DOM: the plan body is React-rendered markdown that re-renders on
// mount and again on every live re-read of the plan file, so injected <mark>
// wrappers would be reconciled away — and mutating it from an observer would
// re-trigger the observer. A Highlight is a set of Ranges held outside the DOM,
// so a re-render costs a recomputation and nothing else.
// ---------------------------------------------------------------------------

const HIGHLIGHT_ALL = 'lines-plan-comment';
const HIGHLIGHT_ACTIVE = 'lines-plan-comment-active';

/**
 * Ranges by plan-body instance. The registry is global while the card renders the
 * plan twice — inline and in focus mode — so the two contribute to one Highlight
 * instead of overwriting each other's. Ranges in a hidden copy simply paint nothing.
 */
const planHighlights = new Map<string, { all: Range[]; active: Range[] }>();

function republishPlanHighlights() {
  // Firefox <140, Safari <17.2 and any non-browser test environment.
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  const sets = [...planHighlights.values()];
  const all = sets.flatMap((s) => s.all);
  const active = sets.flatMap((s) => s.active);
  if (all.length) CSS.highlights.set(HIGHLIGHT_ALL, new Highlight(...all));
  else CSS.highlights.delete(HIGHLIGHT_ALL);
  if (active.length) CSS.highlights.set(HIGHLIGHT_ACTIVE, new Highlight(...active));
  else CSS.highlights.delete(HIGHLIGHT_ACTIVE);
}

/** Block-level ancestor of a text node, for deciding where a line break belongs. */
function blockOf(node: Text): Element | null {
  return node.parentElement?.closest('p,li,h1,h2,h3,h4,h5,h6,pre,blockquote,td,th,figcaption') ?? null;
}

/**
 * The rendered text of `root`, whitespace-collapsed, alongside the (node, offset)
 * every surviving character came from — enough to turn a string match back into a
 * DOM Range.
 *
 * Collapsing is what makes a stored quote findable at all. `selection.toString()`
 * reports a line break between two block elements; the concatenated text nodes
 * have nothing between them. Normalizing both sides to single spaces (and
 * inserting one wherever a block boundary is crossed) puts them in the same shape.
 */
function flattenText(root: HTMLElement): { text: string; at: { node: Text; offset: number }[] } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  const at: { node: Text; offset: number }[] = [];
  // Leading whitespace has nothing to separate, so it starts suppressed.
  let pendingSpace = false;
  let started = false;
  let prevBlock: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    // The floating comment icon and its overlay are inside the wrapper too; their
    // text is chrome, not plan.
    if (node.parentElement?.closest('[data-plan-chrome]')) continue;
    const block = blockOf(node);
    if (started && block !== prevBlock) pendingSpace = true;
    prevBlock = block;
    const raw = node.nodeValue ?? '';
    for (let i = 0; i < raw.length; i++) {
      if (/\s/.test(raw[i])) {
        if (started) pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        // Anchored to the character it precedes, so a Range never starts on a
        // separator that has no node of its own.
        text += ' ';
        at.push({ node, offset: i });
        pendingSpace = false;
      }
      text += raw[i];
      at.push({ node, offset: i });
      started = true;
    }
  }
  return { text, at };
}

/** The same collapse `flattenText` applies, for the stored quote. */
function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Locate each comment's quote in the rendered plan.
 *
 * Best-effort by design: the plan file is re-read from disk while the card is
 * open, so a passage the agent has since rewritten is simply not found and not
 * painted. The comment still rides in the list below and still reaches the model
 * — losing the highlight is the whole of the degradation.
 *
 * Occurrences are claimed left to right, so two comments on the same repeated
 * phrase land on different instances of it rather than stacking on the first.
 */
function locateQuotes(
  root: HTMLElement,
  comments: PlanComment[],
): Map<string, Range> {
  const found = new Map<string, Range>();
  if (comments.length === 0) return found;
  const { text, at } = flattenText(root);
  if (!text) return found;
  let claimedTo = 0;
  for (const c of comments) {
    const needle = collapseWhitespace(c.quote);
    if (!needle) continue;
    // Retry from the top: comments are stored in the order they were written,
    // which need not be the order the passages appear in.
    let start = text.indexOf(needle, claimedTo);
    if (start === -1) start = text.indexOf(needle);
    if (start === -1) continue;
    const end = start + needle.length - 1;
    const from = at[start];
    const to = at[end];
    if (!from || !to) continue;
    const range = document.createRange();
    try {
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset + 1);
    } catch {
      // A node detached between the walk and here (a re-render mid-loop). The
      // observer that scheduled this run will schedule another.
      continue;
    }
    found.set(c.id, range);
    claimedTo = end + 1;
  }
  return found;
}

/**
 * The plan body, with a select-to-comment affordance over it.
 *
 * Own component rather than a helper because the card renders the plan twice —
 * inline and in focus mode — and each copy needs its own selection, its own
 * floating icon and its own overlay. Sharing one piece of state between them
 * would put the icon of one over the text of the other.
 *
 * All coordinates are wrapper-relative, never viewport: the inline copy sits
 * inside a `ScrollArea`, so a viewport offset would slide off the passage it
 * points at the moment the user scrolls.
 */
function CommentablePlan({
  sessionId,
  text,
  readOnly,
  onAdd,
  comments,
  activeId,
  onHover,
  onEditComment,
  onDeleteComment,
  scrollRequest,
  fz,
  onAsk,
}: {
  /** Whose machine transcribes a dictated note. */
  sessionId: string;
  text: string;
  /** A resolved card is a record, not a review — no affordance on it. */
  readOnly?: boolean;
  onAdd: (quote: string, note: string) => void;
  /** Painted onto the plan body wherever their quotes can still be found. */
  comments: PlanComment[];
  /** The comment to emphasize, whether its row or its passage is under the pointer. */
  activeId?: string | null;
  /** Reports the passage the pointer is over, so the matching row lights up too. */
  onHover?: (id: string | null) => void;
  /** Rewrite a note from the hover bubble; same handler the list row uses. */
  onEditComment?: (id: string, note: string) => void;
  onDeleteComment?: (id: string) => void;
  /**
   * Scroll this comment's passage into view. Sent only by a click on a comment
   * row, and only to the copy the user is looking at; the nonce lets a second
   * click on the same row scroll again.
   */
  scrollRequest?: { id: string; nonce: number } | null;
  fz?: string;
  /**
   * Ask the plan side-chat about the selected passage. Absent where asking is
   * not available (a guest without the right, a codex session), which hides the
   * action entirely.
   */
  onAsk?: (quote: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<{ quote: string; left: number; top: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  // Identifies this copy's contribution to the shared highlight registry.
  const instanceId = useId();
  /** Where each comment's quote currently sits, refreshed on every paint. */
  const locatedRef = useRef<Map<string, Range>>(new Map());
  /** The comment whose passage the pointer is over, with its anchor. */
  const [peek, setPeek] = useState<{ comment: PlanComment; left: number; top: number } | null>(null);
  /** The bubble has been switched from reading the note to rewriting it. */
  const [peekEditing, setPeekEditing] = useState(false);
  const [peekDraft, setPeekDraft] = useState('');
  /** Grace period before the bubble closes, so it can be moved onto. */
  const hideTimer = useRef<number | null>(null);
  // Read by the close timer, which captured `peekEditing` when it was scheduled —
  // an edit started *after* that would otherwise be closed out from under itself.
  const peekEditingRef = useRef(false);
  peekEditingRef.current = peekEditing;
  useEffect(() => () => cancelHide(), []);

  // One mic for whichever note is open — the new one or the bubble's rewrite;
  // the bubble never opens while a new note is being written. The transcript
  // only appends: saving stays the user's call.
  const canDictate = useCanOnSession(sessionId, 'prompt') && !readOnly;
  const dictation = useVoiceDictation(sessionId, (text) => {
    if (editing) setNote((prev) => appendTranscript(prev, text));
    else if (peekEditing) setPeekDraft((prev) => appendTranscript(prev, text));
  });
  // Closing the note (Save, Cancel, Esc) ends any recording for it.
  useEffect(() => {
    if (!editing && !peekEditing) dictation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, peekEditing]);
  const dictateSection = canDictate
    ? {
        rightSection: <DictateButton dictation={dictation} iconSize={14} size="sm" showTimer keepFocus />,
        rightSectionWidth: dictateSectionWidth(dictation, true),
        rightSectionPointerEvents: 'all' as const,
      }
    : {};

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const paint = () => {
      const found = locateQuotes(wrap, comments);
      const active = activeId ? found.get(activeId) : undefined;
      planHighlights.set(instanceId, {
        // The active one is painted by its own rule; leaving it in both would
        // stack two translucent fills on the same text.
        all: [...found.entries()].filter(([id]) => id !== activeId).map(([, r]) => r),
        active: active ? [active] : [],
      });
      republishPlanHighlights();
      // Kept for the pointer hit-test below. A Range is live, so the rects it
      // reports stay correct as the card scrolls or reflows.
      locatedRef.current = found;
    };
    paint();
    // The markdown re-renders after mount (lite -> full plugins) and again on
    // every live re-read of the plan file, replacing the nodes the Ranges point
    // at. Painting mutates no DOM, so watching for that cannot loop.
    const observer = new MutationObserver(paint);
    observer.observe(wrap, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      planHighlights.delete(instanceId);
      republishPlanHighlights();
    };
  }, [text, comments, activeId, instanceId]);

  // Declared after the paint effect so `locatedRef` is already fresh when both
  // run in the same commit. Hover never gets here — only a deliberate click on
  // a comment row does, so a passage near the bottom no longer drags the view.
  useEffect(() => {
    if (!scrollRequest) return;
    const range = locatedRef.current.get(scrollRequest.id);
    // 'nearest' is a no-op when the passage is already on screen, so clicking a
    // comment whose text is visible never jolts the view.
    range?.startContainer.parentElement?.scrollIntoView({ block: 'nearest' });
  }, [scrollRequest]);

  // Deleting a comment from its list row never runs clearHover, so a bubble
  // left open on it (and, worse, `peekEditing`) would outlive the comment and
  // block every later selection.
  useEffect(() => {
    if (peek && !comments.some((c) => c.id === peek.comment.id)) clearHover();
  }, [comments]);

  const close = () => {
    setEditing(false);
    setPending(null);
    setNote('');
  };

  const captureSelection = () => {
    // While the overlay is open the selection is stale by definition — clicking
    // into the textarea collapses it — so nothing may clear the anchor it is
    // positioned against.
    // peekEditing included: dragging a selection while a note is open would
    // otherwise throw the half-written note away to make room for a new one.
    if (readOnly || editing || peekEditing) return;
    const wrap = wrapRef.current;
    const sel = window.getSelection();
    if (!wrap || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPending(null);
      return;
    }
    const range = sel.getRangeAt(0);
    // Another copy of the plan, or something else on the page entirely.
    if (!wrap.contains(range.commonAncestorContainer)) {
      setPending(null);
      return;
    }
    const quote = sel.toString().trim();
    if (!quote) {
      setPending(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    // A selection that started on an existing highlight would otherwise leave its
    // bubble sitting under the comment icon.
    clearHover();
    setPending({
      quote,
      left: rect.right - wrapRect.left,
      top: rect.bottom - wrapRect.top,
    });
  };
  // The document listener below is registered once; it reads the latest
  // closure (readOnly, editing, peekEditing) through this ref.
  const captureRef = useRef(captureSelection);
  captureRef.current = captureSelection;

  // Listened for on the document, not the wrapper: a drag that overshoots the
  // text and is released in the card's padding, below the last line or off the
  // card entirely never reaches a wrapper handler, leaving a selection with no
  // icon. The read waits a frame because a click inside an existing selection
  // collapses it only after mouseup handlers run. Selections outside this copy
  // are filtered by the `contains` check in captureSelection.
  useEffect(() => {
    let frame: number | null = null;
    const onUp = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = null;
        captureRef.current();
      });
    };
    document.addEventListener('mouseup', onUp);
    // Keyboard selection (shift+arrows) never fires a mouseup.
    document.addEventListener('keyup', onUp);
    return () => {
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keyup', onUp);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);

  /**
   * Which commented passage is under the pointer, resolved geometrically.
   *
   * A CSS Highlight is not an element — it has no box and receives no events — so
   * hovering it has to be hit-tested against the Ranges' client rects. Same
   * approach MentionInput uses for its pill mirror, and one rect per wrapped line
   * for the same reason.
   */
  const trackHover = (e: React.MouseEvent) => {
    const wrap = wrapRef.current;
    // Mid-selection or mid-write, a bubble under the cursor is in the way. And
    // while a note is being rewritten, drifting over a *different* passage must
    // not swap the bubble out and discard it.
    if (!wrap || editing || pending || peekEditing) return;
    // The pointer is on the bubble itself, which sits over the very passage that
    // opened it. Hit-testing here would miss and close the thing being reached for.
    if ((e.target as Element | null)?.closest?.('[data-plan-peek]')) return;
    const { clientX, clientY } = e;
    const wrapRect = wrap.getBoundingClientRect();
    for (const [id, range] of locatedRef.current) {
      for (const rect of range.getClientRects()) {
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const comment = comments.find((c) => c.id === id);
          if (!comment) continue;
          cancelHide();
          const left = rect.left - wrapRect.left;
          const top = rect.bottom - wrapRect.top;
          setPeek((p) =>
            p && p.comment.id === id && p.left === left && p.top === top
              ? p
              : { comment, left, top },
          );
          onHover?.(id);
          return;
        }
      }
    }
    scheduleHide();
  };

  const cancelHide = () => {
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  };

  /**
   * Close the bubble, but not instantly.
   *
   * Reaching the bubble means crossing the few pixels of uncommented text between
   * the passage and it — a hit-test miss that, closed eagerly, would snatch the
   * bubble away every time somebody tried to press one of its buttons.
   */
  const scheduleHide = () => {
    // An open editor is dismissed by Save, Cancel or Esc, never by the pointer
    // wandering off the half-written note.
    if (peekEditing) return;
    if (hideTimer.current !== null) return;
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = null;
      if (peekEditingRef.current) return;
      setPeek(null);
      onHover?.(null);
    }, 220);
  };

  const clearHover = () => {
    cancelHide();
    setPeek(null);
    setPeekEditing(false);
    onHover?.(null);
  };

  const savePeek = () => {
    const body = peekDraft.trim();
    if (!peek || !body) return;
    onEditComment?.(peek.comment.id, body);
    setPeekEditing(false);
    // The note in `peek` is a snapshot taken when the bubble opened; the next
    // paint re-reads it from the updated list.
    setPeek((p) => (p ? { ...p, comment: { ...p.comment, note: body } } : p));
  };

  const save = () => {
    const body = note.trim();
    if (!pending || !body) return;
    onAdd(pending.quote, body);
    // The passage has been captured — leaving it highlighted would suggest a
    // second comment is being written against it.
    window.getSelection()?.removeAllRanges();
    close();
  };

  return (
    <Box
      ref={wrapRef}
      style={{ position: 'relative' }}
      fz={fz}
      onMouseMove={trackHover}
      onMouseLeave={scheduleHide}
    >
      <Markdown text={text} />
      {peek && (
        <Paper
          withBorder
          shadow="md"
          radius="sm"
          p={8}
          data-plan-chrome
          data-plan-peek
          onMouseEnter={cancelHide}
          onMouseLeave={scheduleHide}
          style={{
            position: 'absolute',
            left: peek.left,
            // Butted right up against the passage: every pixel of gap is a place
            // the pointer can land and start the close timer.
            top: peek.top + 2,
            zIndex: 5,
            width: peekEditing ? 300 : undefined,
            maxWidth: 320,
          }}
        >
          <Group gap={6} wrap="nowrap" mb={2} justify="space-between">
            <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
              <IconMessagePlus size={12} color="var(--mantine-color-orange-6)" />
              <Text size="10px" c="dimmed" tt="uppercase" fw={700}>
                Your comment
              </Text>
            </Group>
            {!peekEditing && (
              <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Edit comment"
                  onClick={() => {
                    cancelHide();
                    setPeekDraft(peek.comment.note);
                    setPeekEditing(true);
                  }}
                >
                  <IconPencil size={12} />
                </ActionIcon>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  aria-label="Delete comment"
                  onClick={() => {
                    onDeleteComment?.(peek.comment.id);
                    // Its passage is about to stop being highlighted, so the
                    // bubble anchored to it has nothing left to point at.
                    clearHover();
                  }}
                >
                  <IconTrash size={12} />
                </ActionIcon>
              </Group>
            )}
          </Group>
          {peekEditing ? (
            <>
              <Textarea
                autosize
                minRows={2}
                maxRows={6}
                size="xs"
                autoFocus
                value={peekDraft}
                onChange={(e) => setPeekDraft(e.currentTarget.value)}
                {...dictateSection}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setPeekEditing(false);
                  }
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    savePeek();
                  }
                }}
              />
              <DictationError dictation={dictation} />
              <Group gap="xs" justify="flex-end" mt={6}>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => setPeekEditing(false)}
                >
                  Cancel
                </Button>
                <Button size="compact-xs" disabled={!peekDraft.trim()} onClick={savePeek}>
                  Save
                </Button>
              </Group>
            </>
          ) : (
            <Text size="xs" style={{ whiteSpace: 'pre-wrap' }}>
              {peek.comment.note}
            </Text>
          )}
        </Paper>
      )}
      {pending && !editing && (
        <Group
          gap={4}
          wrap="nowrap"
          data-plan-chrome
          style={{ position: 'absolute', left: pending.left, top: pending.top + 4, zIndex: 3 }}
        >
          <Tooltip label="Comment on this passage">
            <ActionIcon
              size="sm"
              variant="filled"
              // The click must not collapse the selection before we have read it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setEditing(true)}
              aria-label="Comment on this passage"
            >
              <IconMessagePlus size={14} />
            </ActionIcon>
          </Tooltip>
          {onAsk && (
            <Tooltip label="Ask about this">
              <ActionIcon
                size="sm"
                variant="filled"
                color="violet"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onAsk(pending.quote);
                  window.getSelection()?.removeAllRanges();
                  close();
                }}
                aria-label="Ask about this passage"
              >
                <IconMessageQuestion size={14} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      )}
      {pending && editing && (
        <Paper
          withBorder
          shadow="md"
          radius="sm"
          p={8}
          data-plan-chrome
          style={{
            position: 'absolute',
            // Pulled back from the anchor so a selection ending at the right
            // edge does not push the overlay outside the card.
            left: Math.max(0, pending.left - 240),
            top: pending.top + 4,
            zIndex: 4,
            width: 280,
          }}
        >
          <Text size="10px" c="dimmed" lineClamp={2}>
            “{pending.quote}”
          </Text>
          <Textarea
            autosize
            minRows={2}
            maxRows={6}
            size="xs"
            mt={4}
            data-autofocus
            autoFocus
            placeholder="What should change here?"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            {...dictateSection}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                close();
              }
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                save();
              }
            }}
          />
          <DictationError dictation={dictation} />
          <Group gap="xs" justify="flex-end" mt={6}>
            <Button size="compact-xs" variant="subtle" color="gray" onClick={close}>
              Cancel
            </Button>
            <Button size="compact-xs" disabled={!note.trim()} onClick={save}>
              Save
            </Button>
          </Group>
        </Paper>
      )}
    </Box>
  );
}

// Plans whose focus mode the user closed, by requestId. Module-level so it survives the
// SessionView remount on a tab switch; asking or re-opening focus clears the entry.
const dismissedPlanFocus = new Set<string>();

/**
 * Plan review with a distraction-free focus mode (the session card on desktop, the screen on a phone) (auto-opens while pending).
 * A resolved plan stays readable: collapsed by default, one click from full text, but
 * with no action buttons — its requestId is dead.
 */
function PlanApproval({
  sessionId,
  data,
  resolution,
  resolvedTs,
  planChat,
  planComments,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: Resolution;
  resolvedTs?: number;
  planChat?: PlanChatEventData[];
  planComments?: number;
}) {
  const agent = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? agentLabel(meta) : 'The agent';
  });
  // A mode picked while the card is up is held until the card is answered, so
  // say where approving lands.
  const pickedMode = useStore((s) => {
    const mode = s.sessions[sessionId]?.permissionMode;
    return mode && mode !== 'plan' ? mode : undefined;
  });
  // Auto-open fullscreen only if this tab is focused now; a background tab must not steal focus
  // when the user later switches to it (precedent: alerts.ts document.hasFocus() guard).
  // A dismissal outlives the remount a tab switch causes, so a closed plan stays closed.
  // Design mode (Plan's Kubi sub-mode) never auto-opens it: see shouldAutoOpenPlanFocus.
  const designing = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta?.permissionMode === 'plan' && meta.planDesign === true;
  });
  const [focus, setFocus] = useState(() =>
    shouldAutoOpenPlanFocus({
      tabFocused: document.hasFocus(),
      dismissed: dismissedPlanFocus.has(data.requestId),
      designing,
    }),
  );
  // Pending cards render open as before; one loaded from history renders collapsed.
  const [expanded, setExpanded] = useState(!resolution);
  const plan = String(data.input.plan ?? '');
  // Set by withPlanFileText whenever the turn (or session) saw a plan-file write.
  const planPath = String(data.input.planPath ?? '') || undefined;
  const hasPlan = plan.trim().length > 0 || Boolean(planPath);

  // The captured text is a snapshot; the agent keeps revising the file across
  // "keep planning" rounds. Re-read it whenever the card opens — the snapshot
  // renders immediately (no empty flash) and live content swaps in on arrival.
  // A failed read (deleted plan, 403) silently keeps the snapshot.
  const open = expanded || focus;
  const [reloadKey, setReloadKey] = useState(0);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current) setReloadKey((k) => k + 1);
    wasOpen.current = open;
  }, [open]);
  // A side-chat answer that edited the plan file: re-read it now, so the open
  // card (inline and fullscreen) shows the revision for every viewer.
  const planEdits = (planChat ?? []).filter((entry) => entry.role === 'answer' && entry.planEdited).length;
  const seenPlanEdits = useRef(planEdits);
  useEffect(() => {
    if (planEdits !== seenPlanEdits.current) setReloadKey((k) => k + 1);
    seenPlanEdits.current = planEdits;
  }, [planEdits]);
  const { content } = useFileContent(open ? planPath : undefined, reloadKey);
  const shown = content ?? plan;
  const revised = Boolean(content && content !== plan);

  // If the plan arrived while this tab was in the background, open focus mode once when the tab
  // regains focus — unless the user has already dismissed it.
  useEffect(() => {
    if (focus || resolution || designing) return;
    const onFocus = () => {
      if (shouldAutoOpenPlanFocus({ tabFocused: true, dismissed: dismissedPlanFocus.has(data.requestId), designing })) {
        setFocus(true);
      }
    };
    window.addEventListener('focus', onFocus, { once: true });
    return () => window.removeEventListener('focus', onFocus);
  }, [focus, resolution, data.requestId, designing]);

  // Resolving closes focus mode and collapses the card in place, so an approved plan stops
  // dominating live scrollback. Also fires when another client resolves it. Deps are
  // [resolution] only, so re-expanding a resolved card does not re-collapse it.
  useEffect(() => {
    if (!resolution) return;
    setFocus(false);
    setExpanded(false);
  }, [resolution]);

  const dismissFocus = () => {
    dismissedPlanFocus.add(data.requestId);
    setFocus(false);
  };

  // The plan side-chat. Asking needs what a plan comment needs — `prompt` and
  // `approvePermissions`, without prompts held for the owner's approval — plus a
  // provider that can fork without touching the live turn. The history stays
  // readable to everyone once it exists, and after the card is answered.
  const mayPrompt = useCanOnSession(sessionId, 'prompt');
  const mayApprove = useCanOnSession(sessionId, 'approvePermissions');
  const guest = useIsGuestOnSession(sessionId);
  const needsApproval = useCanOnSession(sessionId, 'promptNeedsApproval') && guest;
  const sideChatCap = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? sessionCaps(meta).planSideChat : false;
  });
  const canAsk = !resolution && sideChatCap && mayPrompt && mayApprove && !needsApproval;
  const chatEntries = planChat ?? [];
  const [chat, setChat] = useState<{ open: boolean; quote?: string }>({ open: false });
  const openChat = (quote?: string) => {
    dismissedPlanFocus.delete(data.requestId);
    setFocus(true);
    setChat((c) => ({ open: true, quote: quote ?? c.quote }));
  };
  const onAsk = canAsk ? (quote: string) => openChat(quote) : undefined;
  const chatOpen = chat.open && (canAsk || chatEntries.length > 0);
  const isPhone = useIsPhone();
  // On a phone the open chat takes over the whole focus body; `← Plan` returns.
  const chatTakeover = isPhone && chatOpen;

  const toggle = () => {
    if (hasPlan) setExpanded((v) => !v);
  };

  // Seeded from localStorage and written back on every change: this card is
  // unmounted and remounted freely as the transcript windows its tail, so
  // component-local state would lose a half-finished review to a scroll.
  const [comments, setComments] = useState<PlanComment[]>(() =>
    resolution ? [] : readPlanComments(sessionId, data.requestId),
  );
  useEffect(() => {
    // A resolved card's requestId is dead — drop its draft rather than
    // persisting comments no button can send any more.
    writePlanComments(sessionId, data.requestId, resolution ? [] : comments);
  }, [comments, resolution, sessionId, data.requestId]);

  // Which comment's passage to emphasize in the plan body. Hovering the row is
  // the whole interaction: the list says what was said, the highlight says where.
  const [activeId, setActiveId] = useState<string | null>(null);
  // Hover only highlights; clicking a row asks the visible copy to scroll its
  // passage into view. The nonce makes a repeat click on the same row a new
  // request; `focus` pins it to the copy that was visible when clicked, so
  // toggling focus mode never hands a stale request to the other copy.
  const [scrollRequest, setScrollRequest] = useState<{
    id: string;
    nonce: number;
    focus: boolean;
  } | null>(null);
  // The comment row currently open for rewriting, and the text in its box.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  // The comment list's own mic: it appends to the row being rewritten.
  const canDictate = mayPrompt && !resolution;
  const editDictation = useVoiceDictation(sessionId, (text) =>
    setEditDraft((prev) => appendTranscript(prev, text)),
  );
  // Save, Cancel, Esc or opening another row ends the recording for this one.
  useEffect(() => {
    editDictation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  const addComment = (quote: string, note: string) =>
    // The same gate the server runs, so the cap and the truncation the model
    // will see are the ones the user sees on the card.
    setComments((prev) => normalizePlanComments([...prev, { id: crypto.randomUUID(), quote, note }]));
  const removeComment = (id: string) => setComments((prev) => prev.filter((c) => c.id !== id));
  /**
   * Rewrite one comment's note in place.
   *
   * The quote is deliberately not editable: it is the anchor the highlight is
   * located by, and it is the record of what the user actually selected. Editing
   * it would either unmoor the highlight or quietly misattribute a passage. To
   * comment on different text, select that text.
   */
  const updateComment = (id: string, note: string) =>
    setComments((prev) =>
      normalizePlanComments(prev.map((c) => (c.id === id ? { ...c, note } : c))),
    );

  const startEdit = (c: PlanComment) => {
    setEditingId(c.id);
    setEditDraft(c.note);
  };
  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft('');
  };
  const saveEdit = (id: string) => {
    const body = editDraft.trim();
    // Matches the create overlay: an empty note is not a comment, so Save is
    // disabled rather than silently deleting the row out from under the user.
    if (!body) return;
    updateComment(id, body);
    cancelEdit();
  };

  /**
   * Which passage the plan body emphasizes. Editing outranks hovering: with the
   * caret in a Textarea the pointer is somewhere else entirely, and losing the
   * highlight would leave you rewriting a note with no idea which passage it is on.
   */
  const emphasizedId = editingId ?? activeId;

  const commented = comments.length > 0;
  // Only when there are comments: with none this is exactly the message the card
  // sent before this feature existed.
  const payload = commented ? comments : undefined;
  const approve = () => respond(sessionId, data.requestId, true, undefined, payload);
  const keepPlanning = () =>
    respond(sessionId, data.requestId, false, KEEP_PLANNING_MESSAGE, payload);
  const reply = planReplyText(data);

  /**
   * The plan card's keys, live once the card has focus: Enter approves, Esc
   * keeps planning. Never from a field or a button (their own keys), and never
   * while plan text is selected — that is a comment being made.
   */
  const onPlanKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (resolution || !mayApprove || e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (el.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.anchorNode && e.currentTarget.contains(sel.anchorNode)) return;
    const action = askKeyAction(e.key, {
      count: 0,
      typing: isTyping(el),
      modifiers: e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing,
    });
    if (action?.type === 'enter') {
      e.preventDefault();
      approve();
    } else if (action?.type === 'back') {
      e.preventDefault();
      keepPlanning();
    }
  };
  const verdict = resolution ? planVerdict(resolution, data.denyMessage) : null;
  const sections = planSections(shown);
  const owner = useSessionOwner(sessionId);

  // One definition for the card and the full-screen view, so the two cannot drift.
  const actions = (
    <>
      <UnstyledButton className={cs.ghostButton} onClick={keepPlanning}>
        {commented ? `Refine with comments (${comments.length})` : 'Keep planning'}
      </UnstyledButton>
      {/* Approving starts the work: not routine, so in the plan's violet. */}
      <UnstyledButton className={`${cs.primaryButton} ${askStyles.planButton}`} onClick={approve}>
        {commented ? `Approve with comments (${comments.length})` : 'Approve'}
      </UnstyledButton>
    </>
  );
  const continuesIn = pickedMode && (
    <div className={askStyles.note}>Approving continues in {permissionModeLabel(pickedMode)}.</div>
  );

  const commentList = commented ? (
    <Box mt="sm">
      <Text size="xs" fw={600} c="dimmed" mb={4}>
        {comments.length} comment{comments.length === 1 ? '' : 's'}
      </Text>
      <Stack gap={6}>
        {comments.map((c) => (
          <Group
            key={c.id}
            gap="xs"
            wrap="nowrap"
            align="flex-start"
            // Touch has no hover precursor, so the comment↔passage pairing was
            // unreachable with a finger: a pointer press (and a keyboard focus)
            // does what a mouse-over does.
            onMouseEnter={() => setActiveId(c.id)}
            onPointerDown={() => setActiveId(c.id)}
            onFocusCapture={() => setActiveId(c.id)}
            onMouseLeave={() => setActiveId((id) => (id === c.id ? null : id))}
            onClick={(e) => {
              // Placing the caret while rewriting the note must not re-scroll.
              // Nor may dictating into it.
              if ((e.target as Element | null)?.closest?.('textarea, [data-dictate]')) return;
              setScrollRequest((r) => ({ id: c.id, nonce: (r?.nonce ?? 0) + 1, focus }));
            }}
          >
            <Box
              style={{
                minWidth: 0,
                flex: 1,
                paddingLeft: 8,
                // Matches ::highlight(lines-plan-comment-active) in index.css, so
                // the row and the passage it points at read as one thing.
                borderLeft: `2px solid ${
                  emphasizedId === c.id
                    ? 'var(--mantine-color-orange-5)'
                    : 'var(--mantine-color-default-border)'
                }`,
              }}
            >
              {c.quote && (
                <Text size="10px" c="dimmed" lineClamp={1}>
                  “{c.quote}”
                </Text>
              )}
              {editingId === c.id ? (
                <>
                  <Textarea
                    autosize
                    minRows={2}
                    maxRows={6}
                    size="xs"
                    mt={2}
                    autoFocus
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.currentTarget.value)}
                    {...(canDictate
                      ? {
                          rightSection: (
                            <DictateButton dictation={editDictation} iconSize={14} size="sm" showTimer keepFocus />
                          ),
                          rightSectionWidth: dictateSectionWidth(editDictation, true),
                          rightSectionPointerEvents: 'all' as const,
                        }
                      : {})}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelEdit();
                      }
                      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        saveEdit(c.id);
                      }
                    }}
                  />
                  <DictationError dictation={editDictation} />
                  <Group gap="xs" justify="flex-end" mt={4}>
                    <Button size="compact-xs" variant="subtle" color="gray" onClick={cancelEdit}>
                      Cancel
                    </Button>
                    <Button
                      size="compact-xs"
                      disabled={!editDraft.trim()}
                      onClick={() => saveEdit(c.id)}
                    >
                      Save
                    </Button>
                  </Group>
                </>
              ) : (
                <Text
                  size="xs"
                  style={{ whiteSpace: 'pre-wrap', cursor: 'text' }}
                  // The text itself is the target most people reach for; the
                  // pencil is there for the ones who look for a control.
                  onClick={() => startEdit(c)}
                >
                  {c.note}
                </Text>
              )}
            </Box>
            {editingId !== c.id && (
              <>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => startEdit(c)}
                  aria-label="Edit comment"
                >
                  <IconPencil size={12} />
                </ActionIcon>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => removeComment(c.id)}
                  aria-label="Delete comment"
                >
                  <IconTrash size={12} />
                </ActionIcon>
              </>
            )}
          </Group>
        ))}
      </Stack>
    </Box>
  ) : null;

  return (
    <>
      {resolution ? (
        // Laid out like an answered question: the plan's title as the header,
        // the verdict as the answer under it, who and when across from it.
        <AskCard phone={isPhone} testId="plan-log" label={`Plan: ${PLAN_VERDICT_LABEL[verdict!]}`}>
          <div className={askStyles.qSection} data-state="collapsed">
            <AskHeader
              mark="none"
              wrap
              dim
              title={hasPlan ? planHeadline(shown) : `${agent} finished planning`}
              aside={['Plan', sections > 0 ? `${sections} section${sections === 1 ? '' : 's'}` : '']
                .filter(Boolean)
                .join(' · ')}
              chevron={hasPlan ? (expanded ? 'open' : 'closed') : undefined}
              onToggle={hasPlan ? toggle : undefined}
            />
            <div className={askStyles.rows}>
              <AskRow
                readOnly
                picked
                indicator={
                  verdict === 'approved' ? (
                    <Indicator kind="radio" on />
                  ) : (
                    <Indicator
                      kind="glyph"
                      glyph={verdict === 'kept-planning' ? '↺' : verdict === 'declined' ? '✕' : '!'}
                      tone={verdict === 'declined' ? 'danger' : undefined}
                    />
                  )
                }
                label={`${PLAN_VERDICT_LABEL[verdict!]}${
                  verdict === 'approved' && planComments
                    ? ` · ${planComments} comment${planComments === 1 ? '' : 's'}`
                    : ''
                }`}
                aside={
                  resolution !== 'expired' && (
                    <>
                      <ByWhom actor={data.resolvedActor} verb="Answered" />
                      {clockTime(resolvedTs) ? ` · ${clockTime(resolvedTs)}` : ''}
                    </>
                  )
                }
                description={reply ? `“${reply}”` : revised ? 'The plan was updated since' : undefined}
              />
            </div>
            <Collapse expanded={expanded} transitionDuration={150}>
              <div className={askStyles.planBody}>
                <CommentablePlan
                  sessionId={sessionId}
                  text={shown}
                  readOnly
                  onAdd={addComment}
                  comments={comments}
                  activeId={emphasizedId}
                  onHover={setActiveId}
                  onEditComment={updateComment}
                  onDeleteComment={removeComment}
                  scrollRequest={scrollRequest?.focus === false ? scrollRequest : null}
                  onAsk={onAsk}
                />
              </div>
              <Group gap={6} px={6}>
                <UnstyledButton
                  className={askStyles.asideButton}
                  style={{ marginLeft: 0 }}
                  onClick={() => {
                    dismissedPlanFocus.delete(data.requestId);
                    setFocus(true);
                  }}
                >
                  <IconArrowsMaximize size={14} stroke={1.75} />
                  Full screen
                </UnstyledButton>
                {chatEntries.length > 0 && (
                  <UnstyledButton className={askStyles.asideButton} style={{ marginLeft: 0 }} onClick={() => openChat()}>
                    {chatEntries.filter((e) => e.role === 'question').length} question
                    {chatEntries.filter((e) => e.role === 'question').length === 1 ? '' : 's'} about this plan
                  </UnstyledButton>
                )}
              </Group>
            </Collapse>
          </div>
          {resolution === 'expired' && (
            <div className={askStyles.logFoot}>No longer active — the turn ended or the server restarted.</div>
          )}
        </AskCard>
      ) : (
        <AskCard
          phone={isPhone}
          testId="plan-card"
          label="Plan ready"
          // Clicking into the card makes its keys live; nothing focuses it on
          // its own, so a stray Enter elsewhere can never approve a plan.
          focusable={mayApprove}
          onKeyDown={onPlanKey}
        >
          <AskHeader
            mark="plan"
            title="Plan ready"
            sub={sections > 0 ? `${sections} section${sections === 1 ? '' : 's'}` : undefined}
            aside={
              <UnstyledButton
                className={askStyles.asideButton}
                disabled={!hasPlan}
                title={hasPlan ? 'Read and comment on the plan full screen' : 'Plan text unavailable'}
                onClick={() => {
                  dismissedPlanFocus.delete(data.requestId);
                  setFocus(true);
                }}
              >
                <IconArrowsMaximize size={14} stroke={1.75} />
                Full screen
              </UnstyledButton>
            }
          />
          {hasPlan && (
            <div className={askStyles.planBody}>
              <CommentablePlan
                sessionId={sessionId}
                text={shown}
                readOnly={false}
                onAdd={addComment}
                comments={comments}
                activeId={emphasizedId}
                onHover={setActiveId}
                onEditComment={updateComment}
                onDeleteComment={removeComment}
                // The focus-mode copy is on top when it is open; only the one the
                // user can actually see may scroll itself.
                scrollRequest={scrollRequest?.focus === false ? scrollRequest : null}
                onAsk={onAsk}
              />
            </div>
          )}
          {chatEntries.length > 0 && (
            <div className={askStyles.slot}>
              <UnstyledButton className={askStyles.asideButton} style={{ marginLeft: 0 }} onClick={() => openChat()}>
                {chatEntries.filter((e) => e.role === 'question').length} question
                {chatEntries.filter((e) => e.role === 'question').length === 1 ? '' : 's'} about this plan
              </UnstyledButton>
            </div>
          )}
          {commentList && <div className={askStyles.slot}>{commentList}</div>}
          {mayApprove ? (
            <>
              {continuesIn}
              <AskFooter
                hints={
                  isPhone ? undefined : (
                    <>
                      <span className={askStyles.hint}>
                        <Keycap>↵</Keycap>
                        approve
                      </span>
                      <span className={askStyles.hint}>
                        <Keycap small>esc</Keycap>
                        keep planning
                      </span>
                    </>
                  )
                }
              >
                {actions}
              </AskFooter>
            </>
          ) : (
            <div className={askStyles.note}>
              Waiting for {owner?.name ?? owner?.email ?? 'the owner'} to approve this.
            </div>
          )}
        </AskCard>
      )}

      <Modal
        opened={focus}
        onClose={dismissFocus}
        fullScreen
        // Desktop: focus mode fills the session card only, so the rail, the projects
        // panel and the tab strip stay usable. The page does not scroll there, so no
        // body scroll lock (it would pad the shell). The phone keeps the whole screen.
        {...(isPhone
          ? {}
          : {
              portalProps: { target: document.getElementById('lines-session-card') ?? undefined },
              lockScroll: false,
              classNames: { root: 'lines-plan-focus' },
            })}
        padding={0}
        withCloseButton={false}
        transitionProps={{ transition: 'fade', duration: 150 }}
        // Height comes from the full-screen content rule in index.css (the
        // screen, not `dvh`); the chain flexes down to the ScrollArea so the
        // footer always stays on screen.
        styles={{
          content: { display: 'flex', flexDirection: 'column' },
          body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' },
        }}
      >
        <Box
          className="lines-safe-top"
          style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
        >
          {chatTakeover ? (
            <Group
              px="sm"
              py="xs"
              justify="space-between"
              wrap="nowrap"
              style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
            >
              <Button
                variant="subtle"
                color="violet"
                size="xs"
                leftSection={<IconArrowLeft size={14} />}
                onClick={() => setChat({ open: false })}
              >
                Plan
              </Button>
              <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                <IconMessageQuestion size={16} color="var(--mantine-color-violet-5)" style={{ flexShrink: 0 }} />
                <Text size="sm" fw={600} truncate>
                  Ask about the plan
                </Text>
              </Group>
              <Button variant="subtle" color="gray" size="xs" onClick={dismissFocus}>
                Exit focus
              </Button>
            </Group>
          ) : (
          <Group px="xl" py="md" justify="space-between">
            <Group gap="xs">
              <IconMap size={18} color="var(--mantine-color-violet-5)" />
              <Text fw={700}>Plan review</Text>
            </Group>
            <Group gap="xs">
              {(canAsk || chatEntries.length > 0) && !chatOpen && (
                <Button
                  variant="light"
                  color="violet"
                  size="xs"
                  leftSection={<IconMessageQuestion size={14} />}
                  onClick={() => openChat()}
                >
                  Ask{chatEntries.length > 0 ? ` (${chatEntries.filter((e) => e.role === 'question').length})` : ''}
                </Button>
              )}
              <Button variant="subtle" color="gray" size="xs" onClick={dismissFocus}>
                {isPhone ? 'Exit focus' : 'Exit focus (Esc)'}
              </Button>
            </Group>
          </Group>
          )}
          <Box
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              // The plan moves aside for the chat; on a phone it moves up instead.
              flexDirection: isPhone ? 'column' : 'row',
            }}
          >
          {/* Hidden, not unmounted, under the phone chat: scroll position, a
              half-typed comment and the selection survive the round trip. */}
          <ScrollArea style={{ flex: 1, minHeight: 0, display: chatTakeover ? 'none' : undefined }}>
            <Box maw={760} mx="auto" px="xl" pb="xl">
              <CommentablePlan
                sessionId={sessionId}
                text={shown}
                readOnly={!!resolution}
                onAdd={addComment}
                comments={comments}
                activeId={emphasizedId}
                onHover={setActiveId}

                onEditComment={updateComment}

                onDeleteComment={removeComment}
                scrollRequest={scrollRequest?.focus ? scrollRequest : null}
                fz="md"
                onAsk={onAsk}
              />
              {!resolution && commentList}
            </Box>
          </ScrollArea>
          {chatOpen && (
            <Box
              style={
                isPhone
                  ? { flex: 1, minHeight: 0 }
                  : {
                      width: 420,
                      flexShrink: 0,
                      minHeight: 0,
                      borderLeft: '1px solid var(--mantine-color-default-border)',
                    }
              }
            >
              <PlanChat
                sessionId={sessionId}
                requestId={data.requestId}
                entries={chatEntries}
                canAsk={canAsk}
                quote={chat.quote}
                onClearQuote={() => setChat((c) => ({ ...c, quote: undefined }))}
                onAddComment={resolution ? undefined : addComment}
                onClose={() => setChat({ open: false })}
                hideHeader={isPhone}
              />
            </Box>
          )}
          </Box>
          {/* A resolved plan opens read-only — the footer and its border go with the buttons. */}
          {!resolution && !chatTakeover && (
            <Box
              className={cs.palette}
              data-phone={isPhone || undefined}
              style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
            >
              {/* On the plan's own column, so Approve sits at its right edge. */}
              <Box maw={760} mx="auto" px="xl" py="sm">
                {continuesIn}
                <span className={askStyles.actions}>{actions}</span>
              </Box>
            </Box>
          )}
        </Box>
      </Modal>
    </>
  );
}

export function PermissionPrompt({
  sessionId,
  data,
  resolution,
  resolvedTs,
  planChat,
  planComments,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: Resolution;
  /** When the resolution landed: the decision log's time. */
  resolvedTs?: number;
  /** ExitPlanMode only: the plan side-chat's history (see PlanChat). */
  planChat?: PlanChatEventData[];
  /** ExitPlanMode only: how many comments an approval carried. */
  planComments?: number;
  /** A card with no keys of its own, whose answer stays in view: above a phone's composer (SessionView), with
   *  how many more wait behind it, and in the inbox. */
  docked?: { more: number };
}) {
  // What to call the agent in this card's copy. A primitive from the selector, so
  // a card does not re-render on unrelated session changes.
  const agent = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? agentLabel(meta) : 'The agent';
  });

  // Clarifying questions get a dedicated interactive card instead of raw JSON.
  if (data.toolName === 'AskUserQuestion') {
    return (
      <QuestionPrompt
        sessionId={sessionId}
        data={data}
        resolution={resolution}
        resolvedTs={resolvedTs}
        docked={!!docked}
      />
    );
  }
  // Plans get a full-screen distraction-free review mode.
  if (data.toolName === 'ExitPlanMode') {
    return (
      <PlanApproval
        sessionId={sessionId}
        data={data}
        resolution={resolution}
        resolvedTs={resolvedTs}
        planChat={planChat}
        planComments={planComments}
      />
    );
  }

  if (data.toolName === START_SESSION_TOOL) {
    return (
      <StartSessionPrompt
        sessionId={sessionId}
        data={data}
        resolution={resolution}
        resolvedTs={resolvedTs}
        docked={docked}
      />
    );
  }

  if (data.toolName === MESSAGE_SESSION_TOOL || data.toolName === STOP_SESSION_TOOL) {
    return <LinesToolPrompt sessionId={sessionId} data={data} resolution={resolution} resolvedTs={resolvedTs} docked={docked} />;
  }

  const p = toolPresentation(data, agent);

  return (
    <PermissionCard
      sessionId={sessionId}
      data={data}
      resolution={resolution}
      resolvedTs={resolvedTs}
      p={p}
      docked={docked}
    />
  );
}

/** How long a card that has just appeared under the thumb takes no answer. */
const TAP_GUARD_MS = 300;

/**
 * The docked card comes up where the thumb may already be, on its way to the
 * composer: a tap that lands as it appears was meant for what was there.
 */
function TapGuard({ children }: { children: React.ReactNode }) {
  const [shownAt] = useState(() => performance.now());
  return (
    <div
      onClickCapture={(e) => {
        if (e.timeStamp - shownAt >= TAP_GUARD_MS) return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children}
    </div>
  );
}

/**
 * Why a card has no "Always allow" (`alwaysAllowEntry: null`), shown where the
 * row would be. The bridge only says that no entry is safe, not which rule
 * said so, so this names the cases rather than guessing at one.
 */
function noAlwaysAllowNote(toolName: string): string {
  return toolName === 'Bash'
    ? 'Always allow isn’t offered for this command: pipes, redirects, several risky commands at once, shells and interpreters, and commands like rm -rf or sudo can’t be allowlisted.'
    : `Always allow isn’t offered here: an entry for ${toolName} would cover every ${toolName} call, not just this one.`;
}

/** One decision on a permission card, as a button. */
interface Decision {
  key: string;
  label: React.ReactNode;
  description?: string;
  run: () => void;
}

/**
 * The decisions a card offers, in the order they show (and are numbered). Each
 * appears only where it always has: "Always allow" and "Allow as read" write
 * the host's allowlist, so never for a guest; "Always allow" only when the
 * guard flagged the call and an entry can cover it. "Allow all" is the owner's
 * too, for the scopes the bridge put on the card.
 */
function decisionsFor(
  sessionId: string,
  data: PermissionRequestData,
  p: ReturnType<typeof toolPresentation>,
  guest: boolean,
): Decision[] {
  const out: Decision[] = p.allowLabel
    ? [{ key: 'allow', label: p.allowLabel, run: () => respond(sessionId, data.requestId, true, undefined, undefined, p.startWith) }]
    : [];
  if (!guest && data.guardReason && data.alwaysAllowEntry !== null) {
    const entry = data.alwaysAllowEntry;
    const covers = entry ? (entry.prefix ? `${entry.prefix} …` : entry.tool) : null;
    out.push({
      key: 'always',
      label: (
        <>
          Always allow
          {covers && (
            <>
              {' '}
              <span className={askStyles.code}>{covers}</span>
            </>
          )}
        </>
      ),
      description: !entry
        ? 'Allow now and add this pattern to the auto-mode allowlist'
        : entry.prefix
          ? `Allow now, and stop asking in auto mode about every command starting “${entry.prefix}”`
          : `Allow now, and stop asking in auto mode about every ${entry.tool} call`,
      run: () =>
        send({ type: 'permissionResponse', sessionId, requestId: data.requestId, allow: true, alwaysAllow: true }),
    });
  }
  if (!guest && data.planRead?.prefix) {
    out.push({
      key: 'read',
      label: 'Allow as read',
      description: `Allow now, and treat every "${data.planRead.prefix} …" command as read-only in plan mode`,
      run: () =>
        send({ type: 'permissionResponse', sessionId, requestId: data.requestId, allow: true, allowAsRead: true }),
    });
  }
  for (const scope of guest ? [] : (data.allowAllOffer ?? [])) {
    out.push({
      key: `all-${scope}`,
      label: `Allow all in ${scope}`,
      description:
        'Stops asking in plan mode, project edits included. Deletes, pushes, installs and credentials still ask.',
      run: () =>
        send({ type: 'permissionResponse', sessionId, requestId: data.requestId, allow: true, allowAll: scope }),
    });
  }
  out.push({
    key: 'deny',
    label: p.denyLabel,
    run: () => respond(sessionId, data.requestId, false, p.denyMessage),
  });
  return out;
}

/**
 * The decisions as the plan card's buttons: Deny quiet on the left (saying no
 * is never the risky choice), the allowlist choices beside it, the allow itself
 * as the primary on the right.
 */
function DecisionButtons({
  decisions,
  risk,
  phone,
}: {
  decisions: Decision[];
  risk: PermissionRisk | null;
  phone?: boolean;
}) {
  const allow = decisions.find((d) => d.key === 'allow');
  const deny = decisions.find((d) => d.key === 'deny');
  const extra = decisions
    .filter((d) => d.key !== 'allow' && d.key !== 'deny')
    .map((d) => (
      <Tooltip key={d.key} label={d.description} multiline maw={320} disabled={!d.description}>
        <UnstyledButton className={cs.ghostButton} onClick={d.run} data-testid={`permission-${d.key}`}>
          {d.label}
        </UnstyledButton>
      </Tooltip>
    ));
  return (
    <>
      {phone && extra.length > 0 && <span className={askStyles.extras}>{extra}</span>}
      {deny && (
        <UnstyledButton
          className={cs.ghostButton}
          onClick={deny.run}
          data-testid="permission-deny"
        >
          {deny.label}
        </UnstyledButton>
      )}
      {!phone && extra}
      {allow && (
        <UnstyledButton
          // The one choice here that can do harm, marked as such: red when it
          // deletes something, orange when the card carries a warning sign.
          className={`${cs.primaryButton}${risk ? ` ${askStyles.riskButton}` : ''}`}
          onClick={allow.run}
          data-testid="permission-allow"
          data-risk={risk ?? undefined}
        >
          {allow.label}
        </UnstyledButton>
      )}
    </>
  );
}

/** The resolved card's explanation of an automatic decision, as it always read. */
function ResolvedExplanation({ data }: { data: PermissionRequestData }) {
  if (data.resolvedBy === 'plan-readonly') {
    return (
      <div className={askStyles.note}>
        Rejected automatically because plan mode is read-only
        {data.guardReason ? `: ${data.guardReason}` : ''}. Turn off <em>Auto-reject writes in plan mode</em> in
        Settings → Sessions to review these yourself.
      </div>
    );
  }
  if (data.resolvedBy === 'plan-ai-read') {
    return (
      <div className={askStyles.note}>
        Approved automatically because Claude Haiku judged this command read-only
        {data.guardReason ? `: ${data.guardReason}` : ''}. Turn off{' '}
        <em>Verify unrecognised commands with Claude Haiku</em> in Settings → Sessions to review these yourself.
      </div>
    );
  }
  if (data.resolvedBy === 'ai-judge') {
    return (
      <div className={askStyles.note}>
        {data.resolution === 'deny' ? 'Blocked' : 'Approved'} automatically by your AI permission judge
        {data.guardReason ? `: ${data.guardReason}` : ''}. Turn off <em>Let an AI judge decide permission cards</em> in
        Settings → Sessions to review these yourself.
      </div>
    );
  }
  return null;
}

/** An automatic decision the card explains at length, with the setting that made it. */
function hasAutoExplanation(data: PermissionRequestData): boolean {
  return data.resolvedBy === 'plan-readonly' || data.resolvedBy === 'plan-ai-read' || data.resolvedBy === 'ai-judge';
}

/**
 * The card body, split out so the guest branch is a single early return rather
 * than a conditional threaded through every row.
 */
function PermissionCard({
  sessionId,
  data,
  resolution,
  resolvedTs,
  p,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: Resolution;
  resolvedTs?: number;
  p: ReturnType<typeof toolPresentation>;
  docked?: { more: number };
}) {
  // A guest without `approvePermissions` sees the request read-only. Answering it
  // runs a command on the host's machine, as them, so no preset below
  // Collaborator reaches it — and a row that always errors is worse than none.
  const canApprove = useCanOnSession(sessionId, 'approvePermissions');
  const guest = useIsGuestOnSession(sessionId);
  const owner = useSessionOwner(sessionId);
  const isPhone = useIsPhone();
  // A resolved row starts folded; opening it shows what was asked. Never any
  // decisions in there — the requestId is dead.
  const [expanded, setExpanded] = useState(false);
  // An open card leads with why it asks; a file's code or the raw input waits behind a toggle.
  const codeBehindToggle = isEditTool(data.toolName) || p.rawInput === true;
  const [showCode, setShowCode] = useState(false);
  const headline = p.headline ?? p.title;

  if (resolution) {
    // Laid out like an answered question or plan: what was asked as the
    // header, the verdict as the answer under it, with who or what decided. Opening it shows what ran (or would have) and why it went that way.
    const verdict = p.verdict ?? permissionVerdict(resolution).label;
    const detailed = hasAutoExplanation(data);
    const expandable = hasResolvedDetail(data, p) || detailed;
    const time = clockTime(resolvedTs);
    const note = resolutionNote(data);
    const byPerson = !note || data.resolvedBy === 'plan-reply';
    // The words the agent was told on a deny, when they are not the card's
    // own canned reason: a reason the user gave (said, or typed).
    const said = resolution === 'deny' && data.denyMessage && data.denyMessage !== p.denyMessage ? data.denyMessage : null;
    // A person's answer reads on the verdict's own line; a longer note (why it
    // was decided for them, or expired) keeps a line under it.
    const answeredBy = byPerson && resolution !== 'expired' && (
      <>
        <ByWhom actor={data.resolvedActor} verb="Answered" />
        {time ? ` · ${time}` : ''}
      </>
    );
    return (
      <AskCard phone={isPhone} testId="permission-log" label={`${headline}: ${verdict}`}>
        <div className={askStyles.qSection} data-state="collapsed">
          <AskHeader
            mark="none"
            wrap
            dim
            title={headline}
            chevron={expandable ? (expanded ? 'open' : 'closed') : undefined}
            onToggle={expandable ? () => setExpanded((v) => !v) : undefined}
          />
          <div className={askStyles.rows}>
            <AskRow
              readOnly
              picked
              indicator={
                resolution === 'allow' ? (
                  <Indicator kind="radio" on />
                ) : (
                  <Indicator kind="glyph" glyph={resolution === 'deny' ? '✕' : '!'} />
                )
              }
              label={verdict}
              aside={answeredBy}
              description={said ? `“${said}”` : undefined}
            />
          </div>
          <Collapse expanded={expandable && expanded} transitionDuration={150}>
            {data.toolName === 'Bash' ? p.body : p.body && <div className={askStyles.slot}>{p.body}</div>}
            {detailed && <ResolvedExplanation data={data} />}
          </Collapse>
        </div>
        {!answeredBy && (
          <div className={askStyles.logFoot}>
            {resolution === 'expired'
              ? 'No longer active — the turn ended or the server restarted. Re-send your prompt to continue.'
              : `${note![0].toUpperCase()}${note!.slice(1)}${time ? ` · ${time}` : ''}`}
          </div>
        )}
      </AskCard>
    );
  }

  // The question itself is the header: what will run, said plainly. The tool,
  // the folder and a "needs your OK" banner said nothing the card does not.
  const code = codeBehindToggle && p.body ? (isEditTool(data.toolName) ? 'change' : 'input') : null;
  const header = (
    <AskHeader
      mark="none"
      wrap
      title={headline}
      {...(code && {
        aside: (
          <span className={`${askStyles.aside} ${askStyles.asideAction}`}>
            {showCode ? 'Hide' : 'Show'} {code}
          </span>
        ),
        chevron: showCode ? 'open' : 'closed',
        onToggle: () => setShowCode((v) => !v),
      })}
    />
  );
  const notes = (
    <>
      {data.askReason && (
        <div className={askStyles.reason} data-testid="permission-ask-reason">
          {data.askReason}
        </div>
      )}
      {data.guardReason && (
        <div className={`${askStyles.note} ${askStyles.warn}`}>⚠ Flagged by auto-mode guard: {data.guardReason}</div>
      )}
      {data.judgePaused && (
        <div className={askStyles.note}>AI judge paused after 3 denials. It resumes once you answer a card.</div>
      )}
      {data.planRead && (
        <div className={askStyles.note}>Plan mode couldn't confirm this is read-only: {data.planRead.reason}</div>
      )}
    </>
  );
  const body =
    code ? (
      <Collapse expanded={showCode} transitionDuration={150}>
        <div className={askStyles.slot}>{p.body}</div>
      </Collapse>
    ) : data.toolName === 'Bash' ? (
      p.body
    ) : p.body ? (
      <div className={askStyles.slot}>{p.body}</div>
    ) : null;
  if (!canApprove || p.readOnly) {
    // Whoever may approve other cards has this one docked on a phone.
    if (canApprove && isPhone && !docked) return null;
    return (
      <AskCard phone={isPhone} testId="permission-card" label={headline}>
        {header}
        {body}
        <div className={askStyles.note}>
          Waiting for {owner?.name ?? owner?.email ?? 'the owner'} to approve this.
        </div>
      </AskCard>
    );
  }

  // Pending and answerable, on a phone: the answer belongs where the thumb is,
  // not wherever the transcript happens to have scrolled to. SessionView docks
  // this same card above the composer, so its row here is empty. Going away from
  // it answers nothing: only Deny denies.
  if (isPhone && !docked) return null;

  // Exactly one decision path: the same rows, in a different container. A
  // phone-shaped approval card with its own logic is how two answers to "may
  // this run?" would drift apart, and here that would be a security bug.
  const decisions = decisionsFor(sessionId, data, p, guest);
  /**
   * Enter allows, Esc denies — once the card has focus (a click into it). Never
   * from a field or a button (their own keys), nor while text in it is
   * selected. Nothing focuses the card on its own, so a stray Enter elsewhere
   * can never allow.
   */
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (el.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.anchorNode && e.currentTarget.contains(sel.anchorNode)) return;
    const action = askKeyAction(e.key, {
      count: 0,
      typing: isTyping(el),
      modifiers: e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing,
    });
    if (action?.type === 'enter') {
      e.preventDefault();
      decisions.find((d) => d.key === 'allow')?.run();
    } else if (action?.type === 'back') {
      e.preventDefault();
      decisions.find((d) => d.key === 'deny')?.run();
    }
  };
  const content = (
    <>
      {header}
      {body}
      {notes}
      {!guest && data.guardReason && data.alwaysAllowEntry === null && (
        <div className={askStyles.note}>{noAlwaysAllowNote(data.toolName)}</div>
      )}
    </>
  );
  const buttons = <DecisionButtons decisions={decisions} risk={permissionRisk(data)} phone={isPhone} />;

  if (docked) {
    return (
      <TapGuard>
        <AskCard phone={isPhone} testId="permission-card" label={headline} className={askStyles.docked}>
          {/* However long the command, its answer stays in view. */}
          <div className={askStyles.dockedBody}>{content}</div>
          <AskFooter hints={docked.more > 0 ? <span className={askStyles.hint}>{docked.more} more</span> : undefined}>
            {buttons}
          </AskFooter>
        </AskCard>
      </TapGuard>
    );
  }

  return (
    <AskCard phone={isPhone} testId="permission-card" label={headline} focusable onKeyDown={onKey}>
      {content}
      <AskFooter
        hints={
          <>
            {p.allowLabel && (
              <span className={askStyles.hint}>
                <Keycap>↵</Keycap>
                {p.hints?.allow ?? 'allow'}
              </span>
            )}
            <span className={askStyles.hint}>
              <Keycap small>esc</Keycap>
              {p.hints?.deny ?? 'deny'}
            </span>
          </>
        }
      >
        {buttons}
      </AskFooter>
    </AskCard>
  );
}
