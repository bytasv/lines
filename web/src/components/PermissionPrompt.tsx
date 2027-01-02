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
  isKeepPlanningReason,
  PLAN_REPLY_MARKER,
  saidOf,
  resolveModelId,
  ASSET_DELETE_TOOL,
  assetsToDelete,
  GEN_PROPOSE_TOOL,
} from '@lines/shared';
import { send } from '../ws';
import { readPlanComments, useStore } from '../store';
import { agentLabel } from '../lib/capabilities';
import { modelName } from '../lib/format';
import { permissionModeLabel } from '../lib/permissionModes';
import { useCanOnSession, useIsGuestOnSession, useSessionOwner } from '../lib/can';
import { appendTranscript, useVoiceDictation } from '../lib/useVoiceDictation';
import { DictateButton, DictationError, dictateSectionWidth } from './DictateButton';
import { useIsPhone } from '../lib/layout';
import { QuestionPrompt } from './QuestionPrompt';
import { planParts } from './PlanAsk';
import { QuickAnswer } from './QuickAnswer';
import { PlanChat } from './PlanChat';
import { Markdown } from './Markdown';
import { computeDiff, isEditTool, type ToolBlock } from '../lib/transcript';
import { patchChanges } from '../lib/toolFields';
import { ToolFields } from './ToolCallCard';
import { useFileContent } from '../lib/files';
import { usePlanActions } from '../lib/planActions';
import { openPlan, usePaneView } from '../lib/sessionPane';
import { planHeadline, shortPlan } from '../lib/sessionPlans';
import { useSessionPlans } from '../lib/useSessionPlans';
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
import type { GenRun } from '../lib/genCard';
import { AssetsGoing } from './assets/AssetsGoing';
import { GenProposalCard } from './gen/GenProposalCard';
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
function toolPresentation(data: PermissionRequestData, agent: string, resolution?: Resolution): {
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

    case ASSET_DELETE_TOOL: {
      const going = assetsToDelete(input);
      return {
        title: `Delete ${going.length === 1 ? going[0].name : `${going.length} assets`}?`,
        allowLabel: 'Delete',
        denyLabel: 'Keep',
        denyMessage: 'The user keeps them. Nothing was deleted.',
        hints: { allow: 'delete', deny: 'keep' },
        ...(resolution === 'allow' ? { verdict: 'Deleted' } : resolution === 'deny' ? { verdict: 'Kept' } : {}),
        body: <AssetsGoing items={going} why={typeof input.why === 'string' ? input.why : undefined} />,
      };
    }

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
      // Codex's own edit, of one file or several.
      const call: ToolBlock = { type: 'tool', id: data.requestId, name: data.toolName, input };
      const changed = patchChanges(call).length;
      if (changed) {
        return {
          title: `${agent} wants to edit ${changed === 1 ? 'a file' : `${changed} files`}`,
          allowLabel: 'Apply edit',
          denyLabel: 'Deny',
          body: <ToolFields tool={call} />,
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
  /** The model it would run on, or ran on, where the coordinator named one. */
  model?: string | null,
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
          <div className={askStyles.label}>{[text('title'), text('project'), model].filter(Boolean).join(' · ')}</div>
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

/** The model the coordinator named for the session, because the user did. A workflow's steps name their own instead. */
function useNamedModel({ input, updatedInput }: PermissionRequestData): string | null {
  const { model, workflow } = updatedInput ?? input;
  return useStore((s) => (typeof model === 'string' && model && !workflow ? modelName(resolveModelId(model), s.models) : null));
}

/** Open and answerable: the offer with its picker. */
function StartSessionOffer(props: StartSessionProps) {
  const state = useStartWith(props.sessionId, props.data);
  const own = useCoordinatorOffer(props.sessionId);
  // Whatever workflow was suggested: picking the chat card is what starts on it.
  const named = useNamedModel({ ...props.data, input: { ...props.data.input, workflow: undefined } });
  return (
    <PermissionCard
      {...props}
      p={startSessionPresentation(
        props.data,
        { startWith: { workflowId: state.workflowId }, ...own },
        <StartWithPicker state={state} docked={!!props.docked} chatNote={named ? `On ${named}` : undefined} />,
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
  const named = useNamedModel(data);
  if (resolution) {
    const no = resolution === 'deny' && own.denyLabel ? 'Not started' : verdict;
    return <PermissionCard {...props} p={startSessionPresentation(data, { ...own, verdict: no }, undefined, named)} />;
  }
  if (!canAnswer || !canCreate || held) {
    return <PermissionCard {...props} p={startSessionPresentation(data, { readOnly: true }, undefined, named)} />;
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
  if (!msg || !(isKeepPlanningReason(msg) || msg.startsWith(DECLINE_PLAN_MESSAGE))) return undefined;
  const at = msg.indexOf(PLAN_REPLY_MARKER);
  return at === -1 ? undefined : saidOf(msg.slice(at + PLAN_REPLY_MARKER.length)).trim() || undefined;
}

/** The questions once asked about a plan in its side chat, under the plan's own record. */
function PlanQuestions({ entries }: { entries: PlanChatEventData[] }) {
  const [open, setOpen] = useState(false);
  const asked = entries.filter((e) => e.role === 'question').length;
  if (!asked) return null;
  return (
    <>
      <Group gap={6} px={6}>
        <UnstyledButton
          className={askStyles.asideButton}
          style={{ marginLeft: 0 }}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {asked} question{asked === 1 ? '' : 's'} about this plan
        </UnstyledButton>
      </Group>
      {open && (
        <div className={askStyles.slot}>
          <PlanChat entries={entries} />
        </div>
      )}
    </>
  );
}

/**
 * A plan waiting in the chat: its title, a preview and its approval. Reading it in
 * full, commenting and asking are the pane's (PlanPane), beside the chat; while it is
 * open there, the card is one line. A phone has it docked above the composer instead
 * (PlanDock).
 */
function PendingPlan({
  sessionId,
  data,
  planChat,
}: {
  sessionId: string;
  data: PermissionRequestData;
  planChat?: PlanChatEventData[];
}) {
  const isPhone = useIsPhone();
  // A mode picked while the card is up is held until the card is answered, so
  // say where approving lands.
  const pickedMode = useStore((s) => {
    const mode = s.sessions[sessionId]?.permissionMode;
    return mode && mode !== 'plan' ? mode : undefined;
  });
  const owner = useSessionOwner(sessionId);
  const plan = useSessionPlans(sessionId).find((p) => p.requestId === data.requestId);
  const { mayApprove, canApprove, busy, approve } = usePlanActions(
    sessionId,
    plan ?? { requestId: data.requestId, pending: true, approvable: true },
  );
  const beside = usePaneView(sessionId) === 'plan' && !!plan;
  const proposed = String(data.input.plan ?? '');
  // Edited in the side chat an older client still has: the file is the plan then.
  const edits = (planChat ?? []).filter((entry) => entry.role === 'answer' && entry.planEdited).length;
  const planPath = String(data.input.planPath ?? '') || undefined;
  const { content } = useFileContent(beside || isPhone ? undefined : planPath, edits);
  const quickReplies = useStore((s) => s.quickReplies);
  if (isPhone) return null;
  const text = content ?? proposed;
  const quick = quickReplies ? shortPlan(plan, text) : undefined;
  // The heading is the card's title already.
  const preview = planParts(text).body;
  const hasPlan = text.trim().length > 0 || !!planPath;
  const approveNow = () => approve(readPlanComments(sessionId, data.requestId));

  /**
   * Enter approves, once the card has focus. Never from a field or a button (their own
   * keys), and never while plan text is selected.
   */
  const onPlanKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (beside || !canApprove || busy || e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (el.closest('button, a, input, textarea, select, [contenteditable="true"], [role="button"]')) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.anchorNode && e.currentTarget.contains(sel.anchorNode)) return;
    const action = askKeyAction(e.key, {
      count: 0,
      typing: isTyping(el),
      modifiers: e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing,
    });
    if (action?.type !== 'enter') return;
    e.preventDefault();
    approveNow();
  };

  return (
    <AskCard
      testId="plan-card"
      label="Plan ready"
      // Clicking into the card makes its key live; nothing focuses it on
      // its own, so a stray Enter elsewhere can never approve a plan.
      focusable={mayApprove}
      onKeyDown={onPlanKey}
    >
      <AskHeader
        mark="plan"
        title={planHeadline(text) || 'Plan ready'}
        aside={
          beside ? (
            'Open'
          ) : (
            <UnstyledButton
              className={askStyles.asideButton}
              disabled={!hasPlan || !plan}
              title={hasPlan ? 'Read, comment on and ask about the plan beside the chat' : 'Plan text unavailable'}
              onClick={() => openPlan(sessionId)}
            >
              Open plan
            </UnstyledButton>
          )
        }
      />
      {!beside && (
        <>
          {quick ? (
            // Its title and sentence are the reply right above, and "Open plan" has the rest.
            <QuickAnswer quick={quick} plan="brief" only="list" />
          ) : (
            preview && (
              <div className={askStyles.planBody}>
                <Markdown text={preview} />
              </div>
            )
          )}
          <PlanQuestions entries={planChat ?? []} />
          {mayApprove ? (
            <>
              {pickedMode && (
                <div className={askStyles.note}>Approving continues in {permissionModeLabel(pickedMode)}.</div>
              )}
              <AskFooter
                hints={
                  <span className={askStyles.hint}>
                    <Keycap>↵</Keycap>
                    approve
                  </span>
                }
              >
                {/* Approving starts the work: not routine, so in the plan's violet. */}
                <UnstyledButton
                  className={`${cs.primaryButton} ${askStyles.planButton}`}
                  disabled={!canApprove || busy}
                  onClick={approveNow}
                >
                  Approve
                </UnstyledButton>
              </AskFooter>
            </>
          ) : (
            <div className={askStyles.note}>
              Waiting for {owner?.name ?? owner?.email ?? 'the owner'} to approve this.
            </div>
          )}
        </>
      )}
    </AskCard>
  );
}

/**
 * A plan's record in the chat once it is answered: collapsed, one click from its text.
 * Laid out like an answered question: the plan's title as the header, the verdict as
 * the answer under it, who and when across from it.
 */
function PlanLog({
  sessionId,
  data,
  resolution,
  resolvedTs,
  planChat,
  planComments,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution: Resolution;
  resolvedTs?: number;
  planChat?: PlanChatEventData[];
  planComments?: number;
}) {
  const agent = useStore((s) => {
    const meta = s.sessions[sessionId];
    return meta ? agentLabel(meta) : 'The agent';
  });
  const isPhone = useIsPhone();
  const [expanded, setExpanded] = useState(false);
  const proposed = String(data.input.plan ?? '');
  const planPath = String(data.input.planPath ?? '') || undefined;
  // As it was proposed. Its file may hold a later plan by now, so only without a text of its own.
  const { content } = useFileContent(expanded && !proposed.trim() ? planPath : undefined);
  const text = proposed.trim() ? proposed : (content ?? '');
  const hasPlan = text.trim().length > 0 || !!planPath;
  const sections = planSections(text);
  const verdict = planVerdict(resolution, data.denyMessage);
  const reply = planReplyText(data);
  return (
    <AskCard phone={isPhone} testId="plan-log" label={`Plan: ${PLAN_VERDICT_LABEL[verdict]}`}>
      <div className={askStyles.qSection} data-state="collapsed">
        <AskHeader
          mark="none"
          wrap
          dim
          title={planHeadline(text) || `${agent} finished planning`}
          aside={['Plan', sections > 0 ? `${sections} section${sections === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}
          chevron={hasPlan ? (expanded ? 'open' : 'closed') : undefined}
          onToggle={hasPlan ? () => setExpanded((v) => !v) : undefined}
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
            label={`${PLAN_VERDICT_LABEL[verdict]}${
              verdict === 'approved' && planComments ? ` · ${planComments} comment${planComments === 1 ? '' : 's'}` : ''
            }`}
            aside={
              resolution !== 'expired' && (
                <>
                  <ByWhom actor={data.resolvedActor} verb="Answered" />
                  {clockTime(resolvedTs) ? ` · ${clockTime(resolvedTs)}` : ''}
                </>
              )
            }
            description={reply ? `“${reply}”` : undefined}
          />
        </div>
        <Collapse expanded={expanded} transitionDuration={150}>
          <div className={askStyles.planBody}>
            <Markdown text={text} />
          </div>
          <Group gap={6} px={6}>
            <UnstyledButton
              className={askStyles.asideButton}
              style={{ marginLeft: 0 }}
              onClick={() => openPlan(sessionId, data.requestId)}
            >
              Open plan
            </UnstyledButton>
          </Group>
          <PlanQuestions entries={planChat ?? []} />
        </Collapse>
      </div>
      {resolution === 'expired' && (
        <div className={askStyles.logFoot}>No longer active — the turn ended or the server restarted.</div>
      )}
    </AskCard>
  );
}

export function PermissionPrompt({
  sessionId,
  data,
  resolution,
  resolvedTs,
  planChat,
  planComments,
  run,
  docked,
}: {
  sessionId: string;
  data: PermissionRequestData;
  resolution?: Resolution;
  /** When the resolution landed: the decision log's time. */
  resolvedTs?: number;
  /** ExitPlanMode only: the questions asked in its side chat, before the chat took them over (see PlanChat). */
  planChat?: PlanChatEventData[];
  /** ExitPlanMode only: how many comments an approval carried. */
  planComments?: number;
  /** `gen_propose` only: the run it became. */
  run?: GenRun;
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
  // Plans are read in the pane beside the chat.
  if (data.toolName === 'ExitPlanMode') {
    if (!resolution) return <PendingPlan sessionId={sessionId} data={data} planChat={planChat} />;
    return (
      <PlanLog
        sessionId={sessionId}
        data={data}
        resolution={resolution}
        resolvedTs={resolvedTs}
        planChat={planChat}
        planComments={planComments}
      />
    );
  }

  if (data.toolName === GEN_PROPOSE_TOOL) {
    return <GenProposalCard sessionId={sessionId} data={data} resolution={resolution} resolvedTs={resolvedTs} run={run} docked={docked} />;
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

  const p = toolPresentation(data, agent, resolution);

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
export function TapGuard({ children }: { children: React.ReactNode }) {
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
