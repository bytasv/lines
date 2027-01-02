import { isImageGenerationTool } from '@lines/shared';
import type {
  LinesEventData,
  MessageVia,
  Actor,
  Attachment,
  ContextCompactData,
  FileSnapshotData,
  GenEventData,
  GoalMarkerData,
  ParallelOverlapData,
  PermissionRequestData,
  PlanApprovedData,
  PlanChatEventData,
  PromptMention,
  ProviderSwitchData,
  QuickReply,
  StepPromptInfo,
  TranscriptEvent,
  TurnSource,
  WorkflowMarkerData,
} from '@lines/shared';
import {
  CostLineage,
  GEN_PROPOSE_TOOL,
  isPlanFilePath,
  isRecoveringResult,
  isStoppedResult,
  resultErrorText,
  storedQuick,
  subagentParentId,
  takeQuick,
  type Annotation,
} from '@lines/shared';
import type { ResultSpendPayload } from '@lines/shared';
import { START_SESSION_TOOL } from './startSession.ts';
import { genRowKey, type GenRun } from './genCard.ts';
import { mcpGroupKey, mcpToolTitle } from './mcpTools.ts';
import { answersFromResult, approvalCommentCount } from './askLog.ts';
import { patchChanges } from './toolFields.ts';

export interface ToolBlock {
  type: 'tool';
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: string;
  isError?: boolean;
  snapshot?: FileSnapshotData;
  /** Items built from messages whose `parent_tool_use_id` is this block's id — i.e.
   *  the transcript of the subagent this `Task` call spawned. */
  children?: TranscriptItem[];
  /** This call was backgrounded: its `system/task_started` / `task_notification`,
   *  matched to this block by `tool_use_id`. The card owns the state — no separate
   *  row is pushed when this is set. The tool's own `result` says nothing here: a
   *  backgrounded Agent gets "Async agent launched successfully" the instant it starts. */
  background?: { taskId: string; status: 'running' | 'completed' | 'failed' | 'stopped' };
  /**
   * `AskUserQuestion` only: the permission request that asked it. The card
   * (live or the decision log) is the question's one rendering, so the tool row
   * stays out of the way while this is set.
   */
  askRequestId?: string;
}

export type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string };

export interface ToolGroupItem {
  kind: 'tool-group';
  key: string; // `g${firstToolUseId}` — stable across rebuilds
  tools: ToolBlock[];
  labelText?: string; // preceding text block, trimmed
}

export interface AgentTurnItem {
  kind: 'agent-turn';
  key: string; // `t${firstChild.key}` — stable
  items: TranscriptItem[]; // the agent's assistant/tool-group/permission/result items
}

/** Quick view: a reply that has a short version, with the work that led to it (see quickView.ts). */
export interface QuickTurnItem {
  kind: 'quick-turn';
  /** `q` and the key of the row the stretch of work began under: the same while its reply streams and after. */
  key: string;
  quick: QuickReply;
  /** What "Full reply" opens, unfolded. */
  items: TranscriptItem[];
  /** It introduces a plan, which has the same short version where it is approved: still open there, or answered. */
  plan?: 'open' | 'answered';
}

export interface ResultItem {
  kind: 'result';
  key: string;
  /** This turn's own cost: the billed delta, not the raw cumulative
   *  `total_cost_usd` the result carries (see shared/resultSpend.ts). */
  costUsd?: number;
  durationMs?: number;
  isError: boolean;
  /** The user stopped this turn. Mutually exclusive with `isError`: a stop arrives in
   *  the same shape as a failure, and the row reads neutrally rather than red. */
  stopped: boolean;
  /** This turn failed recoverably and the bridge is re-sending it. Renders nothing:
   *  the turn is still running, and the activity row says what it waits for. Kept
   *  in the list because the attempt's cost and time are read from it. */
  recovering: boolean;
  /** Why the turn failed, kept only for failures so the row can say so — from the
   *  result text, or from `errors[]` when the SDK carried no `result` at all. */
  error?: string;
}

/** What the agent is doing right now, derived from unconsumed stream events. */
export interface LiveActivity {
  phase: 'responding' | 'thinking' | 'writing' | 'tool-prep';
  /** Tool being prepared (tool-prep). */
  toolName?: string;
  /** Bounded tail (~200 chars) of streamed thinking. */
  thinkingPreview?: string;
  /** Accumulated input_json_delta length — proxy for tool-arg size (e.g. a plan). */
  inputBytes?: number;
  /** The activity belongs to a subagent (parent_tool_use_id set). */
  subagent?: boolean;
  /** The subagent's type (`Task` input `subagent_type`), when its Task call is known. */
  subagentType?: string;
}

export type TranscriptItem =
  | {
      kind: 'user';
      key: string;
      text: string;
      source: TurnSource;
      attachments?: Attachment[];
      mentions?: PromptMention[];
      /** What was drawn on a design with it. */
      annotations?: Annotation[];
      /** Who sent it. Absent on every row written before sharing existed, and on
       *  the owner's own prompts — both read as the session's host. */
      actor?: Actor;
      /** Set on a workflow step's opening prompt: the bubble shows only
       *  `step.userText` and folds the step's instructions away. */
      step?: StepPromptInfo;
      /** Spoken in conversation mode (see `spokenView`). */
      voice?: boolean;
      /** ms epoch, for the hover detail on an authored bubble. */
      ts: number;
      /** Sent by the coordinator: in its own words, or passing on the user's. */
      via?: MessageVia;
      /** The coordinator's own turn: these sessions came to rest, and it was waiting for them. */
      watch?: string[];
    }
  /** A queued prompt released into the running turn ("Send now"). Human-authored
   *  like `user`, but it opens no turn and is not a rewind anchor. */
  | {
      kind: 'interject';
      key: string;
      text: string;
      attachments?: Attachment[];
      mentions?: PromptMention[];
      annotations?: Annotation[];
      actor?: Actor;
      /** Spoken in conversation mode. */
      voice?: boolean;
      ts: number;
      via?: MessageVia;
    }
  | {
      kind: 'assistant';
      key: string;
      blocks: AssistantBlock[];
      isAnswer?: boolean;
      /** The reply's short version, for Quick view and conversation mode. */
      quick?: QuickReply;
      /** Conversation mode: what is left of a reply in a spoken turn, the lines read aloud (see spokenView). */
      spoken?: boolean;
    }
  | ToolGroupItem
  | AgentTurnItem
  | QuickTurnItem
  | { kind: 'streaming'; key: string; text: string; quick?: QuickReply; spoken?: boolean }
  /** Pictures the agent made in a turn whose reply names none of them, under that reply. */
  | { kind: 'made-files'; key: string; files: string[] }
  /** Only pushed when the model differs from the previous init (see buildTranscript):
   *  the CLI restarts per turn, so an undeduped row would repeat every turn.
   *  `changed` marks a later one — a mid-session model switch, not a session start —
   *  and `from` is the model it switched away from. */
  | { kind: 'system-init'; key: string; model: string; changed?: boolean; from?: string }
  | ResultItem
  | {
      kind: 'permission';
      key: string;
      data: PermissionRequestData;
      resolution?: 'allow' | 'deny' | 'expired';
      /** When the resolution landed (ms epoch); the decision log's time. */
      resolvedTs?: number;
      /** ExitPlanMode only: the side chat asked about this plan, oldest first. */
      planChat?: PlanChatEventData[];
      /** ExitPlanMode only: how many comments an approval carried. */
      planComments?: number;
      /** ExitPlanMode only: the agent wrote to the plan's file after proposing it. */
      planEdited?: boolean;
      /** `gen_propose` only: the run this card became. */
      run?: GenRun;
    }
  /** A run from the Gen AI tab: the agent's own are drawn on its card. */
  | { kind: 'gen'; key: string; run: GenRun }
  | { kind: 'workflow'; key: string; data: WorkflowMarkerData }
  | { kind: 'goal'; key: string; data: GoalMarkerData }
  | ContextCompactItem
  | ProviderSwitchItem
  | { kind: 'parallel-overlap'; key: string; data: ParallelOverlapData }
  | { kind: 'lines'; key: string; data: LinesEventData }
  | TaskItem;

/**
 * One provider switch, with the hand-off prompt it seeded folded in.
 *
 * The seed really is a user turn on the wire — it is what the new model was
 * asked — but rendering it as one put a wall of generated summary in the middle
 * of the transcript, above the reply, as if the person had typed it. So the row
 * is the marker, and the text is behind a disclosure on it.
 */
export interface ProviderSwitchItem {
  kind: 'provider-switch';
  key: string;
  data: ProviderSwitchData;
  /** The seed prompt, when it has arrived. Absent for the moment between the
   *  marker and the prompt, and on a switch whose seed never landed. */
  handoff?: string;
}

/**
 * One background task (a backgrounded subagent or Bash command). `task_started`
 * opens it and `task_notification` resolves it in place — same idiom as the
 * compaction span above, so a task is one row rather than two.
 */
export interface TaskItem {
  kind: 'task';
  key: string;
  taskId: string;
  description: string;
  subagentType?: string;
  /** Set by the task's `task_notification`; absent while it is still running. */
  outcome?: { status: 'completed' | 'failed' | 'stopped'; summary: string };
}

/** One compaction. A 'requested' marker renders as "Compacting…" and is upgraded
 *  in place when its 'done' arrives, so a span is one line, not two. */
export interface ContextCompactItem {
  kind: 'context-compact';
  key: string;
  data: ContextCompactData;
}

function pictureSource(input: Record<string, unknown>): string | undefined {
  const args = input.arguments && typeof input.arguments === 'object'
    ? input.arguments as Record<string, unknown> : input;
  const paths = args.referenced_image_paths;
  const path = Array.isArray(paths) ? paths[0] : args.image_path;
  return typeof path === 'string' && !path.includes('://') ? path : undefined;
}

interface SdkContentBlock {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

/**
 * Tool-result strings, memoized per content object. buildTranscript re-runs from
 * scratch on every rebuild and a long session's results are most of its bytes,
 * so re-serializing them per pass was the bulk of the churn. Keyed on the SDK
 * content object, which lives in the event log and is never mutated.
 */
const contentStringCache = new WeakMap<object, string>();

function contentToString(content: unknown): string {
  if (typeof content === 'string') return content;
  if (content == null) return '';
  if (typeof content !== 'object') return JSON.stringify(content, null, 2);
  const cached = contentStringCache.get(content);
  if (cached !== undefined) return cached;
  const out = Array.isArray(content)
    ? content.map((b: SdkContentBlock) => (b?.type === 'text' ? (b.text ?? '') : '')).join('')
    : JSON.stringify(content, null, 2);
  contentStringCache.set(content, out);
  return out;
}

/**
 * An ExitPlanMode request with no inline `plan` argument gets the text of the turn's
 * last plan-file write, resolved through computeDiff so an Edit-revised plan
 * reconstructs from its snapshot. A real inline plan always wins.
 *
 * The write's path also rides along as `planPath` whenever one is known — even when
 * the inline plan won the text — so the card can re-read the file and show the plan
 * as it stands now, not as it was captured.
 */
function withPlanFileText(
  data: PermissionRequestData,
  planWrite: ToolBlock | null,
): PermissionRequestData {
  if (data.toolName !== 'ExitPlanMode' || !planWrite) return data;
  const planPath = String(planWrite.input.file_path ?? planWrite.input.notebook_path ?? '');
  const input = planPath ? { ...data.input, planPath } : { ...data.input };
  if (String(data.input.plan ?? '').trim()) return { ...data, input };
  const text = computeDiff(planWrite)?.after ?? '';
  if (!text.trim()) return { ...data, input };
  return { ...data, input: { ...input, plan: text } };
}

/** A `result` that ended its turn in failure — the shape both the rendered result
 *  item and the compaction-span escape key off. A turn the user stopped is reported
 *  by the SDK in the same shape but is not a failure; the bridge's `stopped` stamp
 *  is what tells the two apart. A `recovering` stamp says the same thing for a
 *  different reason: the bridge is re-driving the turn, so it did not end here. */
function isFailedResult(r: {
  is_error?: boolean;
  subtype?: string;
  stopped?: unknown;
  recovering?: unknown;
}): boolean {
  if (isStoppedResult(r)) return false;
  if (isRecoveringResult(r)) return false;
  return Boolean(r.is_error) || (r.subtype != null && r.subtype !== 'success');
}

/** Where one agent's assistant output accumulates: the main transcript, or a
 *  subagent's slice of its parent Task block. */
interface Sink {
  items: TranscriptItem[];
  openGroup: ToolGroupItem | null;
  lastText: string;
}

/**
 * Single pass over the event log:
 * - complete assistant messages become items with text/thinking/tool blocks
 * - tool_result blocks (arriving as SDK user messages) attach to their tool blocks
 * - file snapshots attach to their tool blocks by tool_use_id / file path
 * - stream_event deltas build a live "streaming" tail item, dropped once the
 *   complete assistant message lands
 * - stream events also drive `live`, the agent's current phase (thinking,
 *   preparing a tool, writing) for the standalone activity row
 *
 * Subagent messages (`parent_tool_use_id` set) are routed into their `Task` block's
 * `children` instead of the top-level list, each parent getting its own item/group/text
 * state so parallel subagents can't merge into one group.
 */
export function buildTranscript(
  events: TranscriptEvent[],
  groupTools = true,
): { items: TranscriptItem[]; live: LiveActivity | null; pictures: Map<string, string | undefined> } {
  const pictures = new Map<string, string | undefined>();
  /** What codex's own image tool saved in the turn so far, and what the agent said in it. */
  let made: string[] = [];
  let said = '';
  const items: TranscriptItem[] = [];
  const toolBlocks = new Map<string, ToolBlock>();
  const snapshots: FileSnapshotData[] = [];
  const permissionItems = new Map<string, { kind: 'permission' } & TranscriptItem>();
  // AskUserQuestion: its permission request and its tool call, paired by order.
  // Only one question can be pending per session, so the newest unpaired one on
  // either side is the match.
  const askTools = new Map<string, ToolBlock>();
  const unpairedAsks: string[] = [];
  const pairAsk = (requestId: string, tool: ToolBlock) => {
    tool.askRequestId = requestId;
    askTools.set(requestId, tool);
  };
  // Every cost reading so far. `total_cost_usd` is a running total, so each card
  // shows its growth over the reading it continues — the same rule, over the
  // same results, that `accumulateResultSpend` bills by (shared/resultSpend.ts).
  const lineage = new CostLineage();
  let streamingText = '';
  let streamingActive = false;
  let live: LiveActivity | null = null;
  // Live-phase accumulators, reset when a new content block starts.
  let liveThinking = '';
  let liveInputBytes = 0;
  let liveToolName: string | undefined;
  // Per-agent assistant state. The main agent owns the top-level list; each subagent
  // gets its own sink writing into its Task block's children.
  const main: Sink = { items, openGroup: null, lastText: '' };
  const sinks = new Map<string, Sink>();
  const sinkFor = (parentId: string | null): Sink => {
    if (!parentId) return main;
    let sink = sinks.get(parentId);
    if (!sink) {
      const parent = toolBlocks.get(parentId);
      // Unknown parent (truncated transcript, compaction dropped the Task call):
      // fall back to the main list rather than lose the item.
      if (!parent) return main;
      parent.children ??= [];
      sink = { items: parent.children, openGroup: null, lastText: '' };
      sinks.set(parentId, sink);
    }
    return sink;
  };
  // The current harness passes no `plan` argument to ExitPlanMode — it writes the plan
  // to a file under .claude/plans/ instead. Keep the turn's last such write (the block,
  // not its text: its file snapshot can still be arriving) to stitch onto the card.
  let lastPlanWrite: ToolBlock | null = null;
  // Same tracking, never reset on a turn boundary: an ExitPlanMode that lands in a
  // later turn than the write still resolves to the session's plan instead of
  // rendering an empty card. Only consulted when the turn-scoped write is absent.
  let sessionPlanWrite: ToolBlock | null = null;
  /** Compaction whose 'done' hasn't landed yet, so it can be upgraded in place. */
  let openCompact: ContextCompactItem | null = null;
  /** A provider switch whose seed prompt has not arrived yet (see the case below). */
  let openSwitch: ProviderSwitchItem | null = null;
  /** The model the last `system`/`init` reported. The CLI process restarts for every
   *  turn (resumed by session id) and emits a fresh init each time, so an undeduped
   *  row says "session started" once per turn. Only a model change is news. */
  let lastInitModel: string | null = null;
  /** The CLI's own stand-in for a failed API call, while it is the newest message:
   *  its text is the error the `result` right after it repeats. */
  let syntheticError: { item: TranscriptItem; text: string } | null = null;
  /** Gen AI runs by job, for the end that comes later. */
  const genRuns = new Map<string, GenRun>();
  /** Unresolved background tasks by task_id — a map, not a single slot like
   *  openCompact, because tasks can overlap. The value is the launching tool card
   *  whenever the task named one (the common case), and a standalone `TaskItem`
   *  only for a genuine orphan. */
  const openTasks = new Map<string, TaskItem | ToolBlock>();

  /** Last snapshot of `file`, scanning back — no array copy per lookup. */
  const lastSnapshotFor = (file: string, unclaimedOnly: boolean): FileSnapshotData | undefined => {
    for (let i = snapshots.length - 1; i >= 0; i--) {
      const s = snapshots[i];
      if (s.filePath === file && (!unclaimedOnly || !s.toolUseId)) return s;
    }
    return undefined;
  };

  const attachSnapshot = (tool: ToolBlock) => {
    // Prefer exact tool_use_id match, fall back to file path (hook input ids can be absent).
    let snap = snapshots.find((s) => s.toolUseId && s.toolUseId === tool.id);
    if (!snap) {
      const file = String(tool.input.file_path ?? tool.input.notebook_path ?? '');
      snap = lastSnapshotFor(file, true) ?? lastSnapshotFor(file, false);
    }
    if (snap) tool.snapshot = snap;
  };

  for (const event of events) {
    // Every result joins the lineage, including one a compaction span hides
    // below — skipping it would fold the compaction's cost into the next card's.
    const resultCostUsd =
      event.kind === 'sdk' && (event.data as { type?: string }).type === 'result'
        ? lineage.bill(event.data as ResultSpendPayload)?.billed
        : undefined;
    // Everything between a compaction's 'requested' and its 'done' belongs to the
    // compaction, not to the conversation: `/compact` rides ordinary prompt text,
    // so a CLI that doesn't dispatch it lets the model answer the literal string.
    // Mirrors the server's withoutCompactSpans, including its bound — the next
    // 'user' event closes an orphan span, so a crash mid-compaction can't swallow
    // the rest of the transcript.
    // 'plan-chat' and 'plan-approved' are exempt: they belong to a plan card, not to
    // the compaction, and must neither be swallowed nor close the span. So is a Gen AI
    // run, which starts and ends outside any turn.
    if (
      openCompact &&
      event.kind !== 'context-compact' &&
      event.kind !== 'plan-chat' &&
      event.kind !== 'plan-approved' &&
      event.kind !== 'gen'
    ) {
      // A failed `result` is the turn dying mid-compaction — the server has already
      // abandoned the span (the result is emitted before the abandon event that
      // would close it), so let it through rather than swallowing the only failure
      // row the Retry button can key off.
      const failed =
        event.kind === 'sdk' &&
        (event.data as { type?: string }).type === 'result' &&
        isFailedResult(event.data as { is_error?: boolean; subtype?: string });
      // Only 'user' closes an orphan span, never 'interject': the server refuses
      // to interject while `compacting` (see canInterject), so one cannot appear
      // inside a span in the first place. Do not "fix" this by adding it here.
      if (event.kind !== 'user' && !failed) continue;
      openCompact = null;
    }
    switch (event.kind) {
      case 'user': {
        pictures.clear();
        made = [];
        said = '';
        if (openSwitch) {
          // Folded into the marker above instead of becoming a bubble of its own.
          openSwitch.handoff = (event.data as { text?: string }).text ?? '';
          openSwitch = null;
          break;
        }
        main.openGroup = null;
        main.lastText = '';
        sinks.clear();
        lastPlanWrite = null;
        const data = event.data as {
          text: string;
          source?: TurnSource;
          attachments?: Attachment[];
          mentions?: PromptMention[];
          annotations?: Annotation[];
          actor?: Actor;
          step?: StepPromptInfo;
          voice?: boolean;
          via?: MessageVia;
          watch?: string[];
        };
        items.push({
          kind: 'user',
          key: `u${event.seq}`,
          text: data.text,
          source: data.source ?? 'user',
          attachments: data.attachments,
          mentions: data.mentions,
          annotations: data.annotations ?? data.step?.annotations,
          actor: data.actor,
          ...(data.watch ? { watch: data.watch } : {}),
          ...(data.step ? { step: data.step } : {}),
          ...(data.voice ? { voice: true } : {}),
          ...(data.via ? { via: data.via } : {}),
          ts: event.ts,
        });
        break;
      }
      case 'interject': {
        // Written fresh, deliberately not a copy of the 'user' case's four resets.
        // The group is closed so the row lands between tool cards rather than
        // inside one — but the sinks stay open (clearing them would strand a live
        // subagent's remaining output inline instead of under its Task card, and
        // long subagent-heavy turns are exactly the ones people hurry along),
        // `main.lastText` stays (it is the next group's labelText), and
        // `lastPlanWrite` stays (an earlier plan write must still stitch onto a
        // later ExitPlanMode card).
        main.openGroup = null;
        const data = event.data as {
          text: string;
          attachments?: Attachment[];
          mentions?: PromptMention[];
          annotations?: Annotation[];
          actor?: Actor;
          voice?: boolean;
          via?: MessageVia;
        };
        // A plan approved with comments: the note it delivers says how many.
        const approvalComments = approvalCommentCount(data.text ?? '');
        if (approvalComments !== null) {
          const plan = [...permissionItems.values()]
            .reverse()
            .find((it) => it.data.toolName === 'ExitPlanMode' && it.resolution === 'allow');
          if (plan) plan.planComments = approvalComments;
        }
        items.push({
          kind: 'interject',
          key: `i${event.seq}`,
          text: data.text,
          attachments: data.attachments,
          mentions: data.mentions,
          annotations: data.annotations,
          actor: data.actor,
          ...(data.voice ? { voice: true } : {}),
          ...(data.via ? { via: data.via } : {}),
          ts: event.ts,
        });
        break;
      }
      case 'file-snapshot': {
        const snap = event.data as FileSnapshotData;
        snapshots.push(snap);
        // The assistant message with this tool_use may already be rendered.
        const tool = snap.toolUseId ? toolBlocks.get(snap.toolUseId) : undefined;
        if (tool) tool.snapshot = snap;
        break;
      }
      case 'permission': {
        const data = event.data as PermissionRequestData;
        const existing = permissionItems.get(data.requestId);
        if (existing) {
          existing.resolution = data.resolution;
          existing.resolvedTs = event.ts;
          // Provenance rides the resolution event, not the request.
          if (data.resolvedBy) existing.data = { ...existing.data, resolvedBy: data.resolvedBy };
          if (data.resolvedActor) existing.data = { ...existing.data, resolvedActor: data.resolvedActor };
          if (data.answers) existing.data = { ...existing.data, answers: data.answers };
          // The workflow the user picked on a new-session card.
          // …and the settings a generation card was left at, or ran with.
          if (data.updatedInput && (existing.data.toolName === START_SESSION_TOOL || existing.data.toolName === GEN_PROPOSE_TOOL)) {
            existing.data = { ...existing.data, updatedInput: data.updatedInput };
          }
          // The deny reason arrives on the resolution event, not the request.
          if (data.denyMessage) existing.data = { ...existing.data, denyMessage: data.denyMessage };
        } else {
          const asked = data.quick ? { ...data, quick: storedQuick(data.quick) } : data;
          const item: TranscriptItem = {
            kind: 'permission',
            key: `p${event.seq}`,
            data: withPlanFileText(asked, lastPlanWrite ?? sessionPlanWrite),
            resolution: data.resolution,
          };
          permissionItems.set(data.requestId, item as never);
          items.push(item);
          if (isQuestionTool(data.toolName) && !data.resolution) {
            let tool: ToolBlock | undefined;
            for (const t of [...toolBlocks.values()].reverse()) {
              if (isQuestionTool(t.name) && t.result === undefined && !t.askRequestId) {
                tool = t;
                break;
              }
            }
            if (tool) pairAsk(data.requestId, tool);
            else unpairedAsks.push(data.requestId);
          }
        }
        break;
      }
      case 'plan-chat': {
        // No row of its own: it rides the plan card it is about, the way a
        // resolution does.
        const data = event.data as PlanChatEventData;
        const card = permissionItems.get(data.requestId);
        if (!card) break;
        // A partial is superseded by the next one and by the final answer, so
        // at most one per question survives, and none once it is answered.
        const kept = (card.planChat ?? []).filter(
          (entry) => !(entry.role === 'partial' && entry.askId === data.askId),
        );
        card.planChat = [...kept, data];
        break;
      }
      case 'plan-approved': {
        // Approved after a message had answered the card: the approval is what came of it.
        const data = event.data as PlanApprovedData;
        const card = permissionItems.get(data.requestId);
        if (!card) break;
        card.resolution = 'allow';
        card.resolvedTs = event.ts;
        card.data = { ...card.data, resolvedBy: 'user', resolvedActor: data.actor, denyMessage: undefined };
        break;
      }
      case 'gen': {
        const data = event.data as GenEventData;
        if (data.phase === 'end') {
          const run = genRuns.get(data.jobId);
          if (!run) break;
          run.end = data;
          run.endedTs = event.ts;
          break;
        }
        const run: GenRun = { start: data, startedTs: event.ts };
        genRuns.set(data.jobId, run);
        // The agent's card becomes the run, where it stands.
        const card = data.requestId ? permissionItems.get(data.requestId) : undefined;
        if (card) {
          card.run = run;
          break;
        }
        // The row is a boundary, so tools after it start a group of their own.
        main.openGroup = null;
        items.push({ kind: 'gen', key: data.clientKey ? genRowKey(data.clientKey) : `gn${event.seq}`, run });
        break;
      }
      case 'workflow':
        main.openGroup = null;
        main.lastText = '';
        sinks.clear();
        lastPlanWrite = null;
        items.push({ kind: 'workflow', key: `w${event.seq}`, data: event.data as WorkflowMarkerData });
        break;
      case 'goal':
        main.openGroup = null;
        main.lastText = '';
        sinks.clear();
        lastPlanWrite = null;
        items.push({ kind: 'goal', key: `g${event.seq}`, data: event.data as GoalMarkerData });
        break;
      case 'parallel-overlap': {
        const data = event.data as ParallelOverlapData;
        // One row per session and turn: later files join the row already there.
        let row: Extract<TranscriptItem, { kind: 'parallel-overlap' }> | undefined;
        for (let i = items.length - 1; i >= 0 && items[i].kind !== 'user'; i--) {
          const item = items[i];
          if (item.kind === 'parallel-overlap' && item.data.siblingId === data.siblingId) {
            row = item;
            break;
          }
        }
        if (row) {
          row.data = { ...data, files: [...new Set([...row.data.files, ...data.files])] };
          break;
        }
        // The row is a boundary, so tools after it start a group of their own.
        main.openGroup = null;
        items.push({ kind: 'parallel-overlap', key: `po${event.seq}`, data });
        break;
      }
      case 'lines':
        // Like an interjection it breaks the group, and nothing else: it opens no turn.
        main.openGroup = null;
        items.push({ kind: 'lines', key: `l${event.seq}`, data: event.data as LinesEventData });
        break;
      case 'context-compact': {
        const data = event.data as ContextCompactData;
        // An auto-compaction only ever emits 'done', so a 'done' with nothing open
        // stands on its own.
        if (data.phase === 'done' && openCompact) {
          openCompact.data = data;
          openCompact = null;
          break;
        }
        const item: ContextCompactItem = { kind: 'context-compact', key: `c${event.seq}`, data };
        openCompact = data.phase === 'requested' ? item : null;
        // Calls after the marker must not join the group above it.
        main.openGroup = null;
        items.push(item);
        break;
      }
      case 'provider-switch': {
        // The same four resets a 'workflow' marker does: everything above this
        // line belongs to a conversation the model below it cannot see, so no
        // group, text or plan write may stitch across it.
        main.openGroup = null;
        main.lastText = '';
        sinks.clear();
        lastPlanWrite = null;
        const item: ProviderSwitchItem = {
          kind: 'provider-switch',
          key: `ps${event.seq}`,
          data: event.data as ProviderSwitchData,
        };
        // The next 'user' event is this switch's seed, and belongs to the marker
        // rather than to the conversation — the same span the server strips from
        // its turn scans (withoutProviderSwitchSpans).
        openSwitch = item;
        items.push(item);
        break;
      }
      case 'sdk': {
        const msg = event.data as Record<string, unknown> & { type: string };
        switch (msg.type) {
          case 'system': {
            const subtype = (msg as { subtype?: string }).subtype;
            if (subtype === 'init') {
              const model = String((msg as { model?: string }).model ?? '');
              // The first init opens the session; a later one is only worth a row
              // when the model actually moved (a same-provider setModel — a
              // cross-provider switch has its own marker).
              if (model !== lastInitModel) {
                const item: TranscriptItem = {
                  kind: 'system-init',
                  key: `s${event.seq}`,
                  model,
                  ...(lastInitModel !== null ? { changed: true, from: lastInitModel } : {}),
                };
                // The init lands after the prompt that started the turn, but the
                // switch happened before it: a change goes above that prompt, so it
                // reads as "from here on". Only when the prompt is the last row —
                // anything after it means this init is not the turn's opener.
                if (item.changed && items.at(-1)?.kind === 'user') items.splice(items.length - 1, 0, item);
                else items.push(item);
              }
              lastInitModel = model;
              break;
            }
            // Ambient/housekeeping tasks are hidden from the inline transcript on
            // the SDK's own instruction.
            if ((msg as { skip_transcript?: boolean }).skip_transcript) break;
            if (subtype === 'task_started') {
              const t = msg as {
                task_id?: string;
                description?: string;
                subagent_type?: string;
                tool_use_id?: string;
              };
              const taskId = String(t.task_id ?? '');
              // The launching `tool_use` block always precedes its task, so the card
              // is already built and can own the state — no second surface for the
              // same fact. A miss degrades to the standalone row below.
              const card = toolBlocks.get(String(t.tool_use_id ?? ''));
              if (card) {
                card.background = { taskId, status: 'running' };
                openTasks.set(taskId, card);
                break;
              }
              const item: TaskItem = {
                kind: 'task',
                key: `t${event.seq}`,
                taskId,
                description: String(t.description ?? ''),
                subagentType: t.subagent_type,
              };
              openTasks.set(taskId, item);
              items.push(item);
              break;
            }
            if (subtype === 'task_notification') {
              const t = msg as {
                task_id?: string;
                status?: 'completed' | 'failed' | 'stopped';
                summary?: string;
                tool_use_id?: string;
              };
              const taskId = String(t.task_id ?? '');
              const outcome = {
                status: t.status ?? 'completed',
                summary: String(t.summary ?? ''),
              } as const;
              // The second lookup matters: a backgrounded Bash can send a
              // notification with no `task_started` of its own.
              const open = openTasks.get(taskId) ?? toolBlocks.get(String(t.tool_use_id ?? ''));
              if (open) {
                if ('kind' in open) open.outcome = outcome;
                // The summary is deliberately dropped: it is either the verbatim
                // script the card already shows or its own description.
                else open.background = { taskId, status: outcome.status };
                openTasks.delete(taskId);
                break;
              }
              // Its `task_started` was skipped or truncated away and no tool block
              // claims it — a standalone resolved row beats dropping the only trace
              // the task left.
              items.push({
                kind: 'task',
                key: `t${event.seq}`,
                taskId,
                description: '',
                outcome,
              });
            }
            // task_progress / task_updated are too chatty for the inline transcript.
            break;
          }
          case 'assistant': {
            const sink = sinkFor(subagentParentId(msg));
            // A subagent's completed message says nothing about the main agent's
            // streaming tail, which is parked inside the Task tool.
            if (sink === main) {
              streamingText = '';
              streamingActive = false;
            }
            live = null;
            const message = (msg as { message?: { model?: string; content?: SdkContentBlock[] } }).message;
            let pending: AssistantBlock[] = [];
            let flushCount = 0;
            let quickPlaced = false;
            const flush = () => {
              if (pending.length === 0) return;
              const key = flushCount === 0 ? `a${event.seq}` : `a${event.seq}.${flushCount}`;
              const quick = storedQuick((msg as { quick?: unknown }).quick);
              // The bridge took it off the message's first text: that is the row it belongs to.
              const quicked = quick && !quickPlaced && pending.some((b) => b.type === 'text');
              if (quicked) quickPlaced = true;
              sink.items.push({ kind: 'assistant', key, blocks: pending, ...(quicked ? { quick } : {}) });
              pending = [];
              flushCount++;
            };
            for (const block of message?.content ?? []) {
              if (block.type === 'text' && block.text) {
                pending.push({ type: 'text', text: block.text });
                said += `${block.text}\n`;
                sink.lastText = block.text;
                sink.openGroup = null;
              } else if (block.type === 'thinking' && block.thinking) {
                pending.push({ type: 'thinking', text: block.thinking });
                sink.lastText = '';
                sink.openGroup = null;
              } else if (block.type === 'tool_use' && block.id && block.name) {
                flush();
                const tool: ToolBlock = {
                  type: 'tool',
                  id: block.id,
                  name: block.name,
                  input: block.input ?? {},
                };
                if (isImageGenerationTool(tool.name)) pictures.set(tool.id, pictureSource(tool.input));
                toolBlocks.set(block.id, tool);
                if (isQuestionTool(tool.name) && unpairedAsks.length) pairAsk(unpairedAsks.pop()!, tool);
                attachSnapshot(tool);
                if (
                  isEditTool(tool.name) &&
                  isPlanFilePath(String(tool.input.file_path ?? tool.input.notebook_path ?? ''))
                ) {
                  // A revised plan resolves to the final write, matching the server's turn scan.
                  // Unscoped by agent: a Plan subagent's write must still stitch onto the
                  // main agent's ExitPlanMode card.
                  lastPlanWrite = tool;
                  sessionPlanWrite = tool;
                  const path = tool.input.file_path;
                  for (const card of permissionItems.values()) if (path && card.data.input?.planPath === path) card.planEdited = true;
                }
                // A question always gets its own card, even when adjacent tools share a group.
                const isolated = !groupTools || isQuestionTool(tool.name);
                if (isolated) sink.openGroup = null;
                if (!sink.openGroup) {
                  sink.openGroup = {
                    kind: 'tool-group',
                    key: `g${block.id}`,
                    tools: [],
                    labelText: sink.lastText ? sink.lastText.slice(0, 100) : undefined,
                  };
                  sink.items.push(sink.openGroup);
                }
                sink.openGroup.tools.push(tool);
                if (isolated) sink.openGroup = null;
              }
            }
            flush();
            const added = sink === main && message?.model === '<synthetic>' ? items.at(-1) : undefined;
            syntheticError =
              added?.kind === 'assistant' && added.key === `a${event.seq}`
                ? { item: added, text: added.blocks.map((b) => b.text).join('\n').trim() }
                : null;
            break;
          }
          case 'user': {
            // SDK-generated user messages carry tool results.
            const message = (msg as { message?: { content?: unknown } }).message;
            const content = message?.content;
            if (Array.isArray(content)) {
              for (const block of content as SdkContentBlock[]) {
                if (block.type === 'tool_result' && block.tool_use_id) {
                  pictures.delete(block.tool_use_id);
                  const tool = toolBlocks.get(block.tool_use_id);
                  if (tool) {
                    tool.result = contentToString(block.content);
                    tool.isError = Boolean(block.is_error);
                    if (tool.name === 'ImageGeneration' && !tool.isError && /^(?:\/|[A-Za-z]:\\)/.test(tool.result)) made.push(tool.result);
                  }
                }
              }
            }
            break;
          }
          case 'result': {
            pictures.clear();
            streamingText = '';
            streamingActive = false;
            live = null;
            main.openGroup = null;
            main.lastText = '';
            sinks.clear();
            const r = msg as {
              duration_ms?: number;
              is_error?: boolean;
              subtype?: string;
              result?: unknown;
              errors?: unknown;
              stopped?: unknown;
              recovering?: unknown;
            };
            const isError = isFailedResult(r);
            const errorText = resultErrorText(r);
            // The result keeps the record; the message would only say it twice, and
            // read as a finished step of the turn.
            if (
              (isError || isRecoveringResult(r)) &&
              syntheticError &&
              syntheticError.item === items.at(-1) &&
              syntheticError.text === errorText.trim()
            ) {
              items.pop();
            }
            syntheticError = null;
            // Ahead of a failure, whose Retry looks for it at the end.
            const unnamed = made.filter((file) => !said.includes(file.split(/[\\/]/).pop()!));
            const madeFiles: TranscriptItem | null = unnamed.length ? { kind: 'made-files', key: `f${event.seq}`, files: unnamed } : null;
            if (!isRecoveringResult(r)) {
              made = [];
              said = '';
              if (madeFiles && isError) items.push(madeFiles);
            }
            items.push({
              kind: 'result',
              key: `r${event.seq}`,
              costUsd: resultCostUsd,
              durationMs: r.duration_ms,
              isError,
              stopped: isStoppedResult(r),
              recovering: isRecoveringResult(r),
              // Only on failures: a successful turn's `result` is the assistant's
              // own final text, already rendered above.
              ...(isError && errorText ? { error: errorText } : {}),
            });
            if (madeFiles && !isError && !isRecoveringResult(r)) items.push(madeFiles);
            break;
          }
          case 'stream_event': {
            // Subagent deltas (parent_tool_use_id set) drive `live` but must not
            // clobber the main agent's streaming tail.
            const parentId = subagentParentId(msg);
            const subagent = parentId !== null;
            // A backgrounded subagent's phase is not the foreground turn's phase. Letting it
            // drive `live` clobbers the main agent's row, and two background agents flip
            // between each other. Their progress lives in their own Task cards and in the
            // strip above the composer. If `task_started` hasn't landed yet this degrades to
            // today's behaviour, which is safe.
            if (parentId && toolBlocks.get(parentId)?.background) break;
            // The Task call names which agent this is, so the row can say "Explore: …".
            const type = parentId ? toolBlocks.get(parentId)?.input.subagent_type : undefined;
            const who = {
              subagent,
              subagentType: typeof type === 'string' && type ? type : undefined,
            };
            const streamEvent = (
              msg as {
                event?: {
                  type?: string;
                  content_block?: SdkContentBlock;
                  delta?: { type?: string; text?: string; thinking?: string; partial_json?: string };
                };
              }
            ).event;
            if (streamEvent?.type === 'message_start') {
              if (!subagent) {
                streamingText = '';
                streamingActive = true;
              }
              liveThinking = '';
              liveInputBytes = 0;
              liveToolName = undefined;
              live = { phase: 'responding', ...who };
            } else if (streamEvent?.type === 'content_block_start') {
              const block = streamEvent.content_block;
              liveThinking = '';
              liveInputBytes = 0;
              liveToolName = undefined;
              if (block?.type === 'thinking') live = { phase: 'thinking', ...who };
              else if (block?.type === 'tool_use') {
                // Codex sends the durable tool pair only on completion.
                if (block.id && block.name && isImageGenerationTool(block.name) && msg._engine === 'codex') {
                  pictures.set(block.id, pictureSource(block.input ?? {}));
                }
                liveToolName = block.name;
                live = { phase: 'tool-prep', toolName: liveToolName, ...who };
              } else if (block?.type === 'text') live = { phase: 'writing', ...who };
            } else if (streamEvent?.type === 'content_block_delta') {
              const delta = streamEvent.delta;
              if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
                if (!subagent) {
                  streamingText += delta.text;
                  streamingActive = true;
                }
                live = { phase: 'writing', ...who };
              } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
                liveThinking = (liveThinking + delta.thinking).slice(-200);
                live = { phase: 'thinking', thinkingPreview: liveThinking, ...who };
              } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
                liveInputBytes += delta.partial_json.length;
                live = { phase: 'tool-prep', toolName: liveToolName, inputBytes: liveInputBytes, ...who };
              }
            }
            break;
          }
        }
        break;
      }
    }
  }

  if (streamingActive && streamingText) {
    // The short version is on its way in ahead of the reply: its block is never shown as text.
    const { text, quick } = takeQuick(streamingText, true);
    if (text || quick) items.push({ kind: 'streaming', key: 'streaming', text, ...(quick ? { quick } : {}) });
  }

  // Answers an older question card never recorded come from its tool's result.
  for (const [requestId, tool] of askTools) {
    const item = permissionItems.get(requestId);
    if (!item || item.resolution !== 'allow' || item.data.answers || tool.result === undefined) continue;
    const answers = answersFromResult(tool.input, tool.result);
    if (Object.keys(answers).length) item.data = { ...item.data, answers };
  }

  return { items, live, pictures };
}

/**
 * Structural sharing across rebuilds: every item in `next` that is content-equal
 * to its `prev` twin is replaced by the `prev` object, so an unchanged row keeps
 * its identity. Two things depend on that identity:
 *
 * - the memoized row components (`Item`, `AgentTurn`, `ToolGroup`, `ToolCallCard`)
 *   can only skip a subtree whose props are referentially equal;
 * - {@link toolDiffCache} is a WeakMap on `ToolBlock` objects, so a reused block
 *   keeps its computed diff instead of recomputing a whole-file diff per event.
 *
 * Neither can serve stale content: the equality checks below cover every field
 * buildTranscript writes *after* creating an item (tool `result`/`isError`/
 * `snapshot`/`children`, permission `resolution`/`data`,
 * streaming/assistant text), so a changed item is never reused.
 *
 * Returns `prev` itself when nothing moved, keeping the caller's memo stable too.
 */
export function reconcileItems(prev: TranscriptItem[], next: TranscriptItem[]): TranscriptItem[] {
  if (prev === next || prev.length === 0) return next;
  const byKey = new Map<string, TranscriptItem>();
  for (const it of prev) byKey.set(it.key, it);
  let unchanged = prev.length === next.length;
  const out = next.map((item, i) => {
    const old = byKey.get(item.key);
    const reused = old ? reuseItem(old, item) : item;
    if (reused !== prev[i]) unchanged = false;
    return reused;
  });
  return unchanged ? prev : out;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function shallowEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const k of keys) if (a[k] !== b[k]) return false;
  return true;
}

/**
 * Permission data is respread whenever a resolution lands (and for ExitPlanMode,
 * when the plan text is stitched in), so referential equality alone would never
 * reuse those rows. One level, plus `input` — a false negative here only costs a
 * re-render.
 */
function samePermissionData(a: PermissionRequestData, b: PermissionRequestData): boolean {
  if (a === b) return true;
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  const keys = Object.keys(ra);
  if (keys.length !== Object.keys(rb).length) return false;
  for (const k of keys) {
    if (ra[k] === rb[k]) continue;
    if (k === 'input' && isRecord(ra[k]) && isRecord(rb[k]) && shallowEqual(ra[k], rb[k])) continue;
    return false;
  }
  return true;
}

/** Plan side-chat entries come straight off event data, so identity per entry is enough. */
function samePlanChat(a?: PlanChatEventData[], b?: PlanChatEventData[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((entry, i) => entry === b[i]);
}

/** A streaming reply's is read anew on every rebuild, so identity is not enough. */
const sameQuick = (a: QuickReply | undefined, b: QuickReply | undefined): boolean =>
  a === b || (!!a && !!b && JSON.stringify(a) === JSON.stringify(b));

/** The previous object when content-equal, else the fresh one (nested reuse applied). */
function reuseItem(old: TranscriptItem, next: TranscriptItem): TranscriptItem {
  if (old === next) return old;
  if (old.kind !== next.kind) return next;
  switch (next.kind) {
    case 'user': {
      const o = old as typeof next;
      // attachments/mentions/actor come straight off the event data, so they keep
      // their identity across rebuilds.
      return o.text === next.text &&
        o.source === next.source &&
        o.ts === next.ts &&
        o.attachments === next.attachments &&
        o.mentions === next.mentions &&
        o.annotations === next.annotations &&
        o.actor === next.actor &&
        o.via === next.via &&
        o.watch === next.watch
        ? o
        : next;
    }
    case 'interject': {
      const o = old as typeof next;
      return o.text === next.text &&
        o.ts === next.ts &&
        o.attachments === next.attachments &&
        o.mentions === next.mentions &&
        o.annotations === next.annotations &&
        o.actor === next.actor &&
        o.via === next.via
        ? o
        : next;
    }
    case 'assistant': {
      const o = old as typeof next;
      if (o.isAnswer !== next.isAnswer || o.blocks.length !== next.blocks.length || !sameQuick(o.quick, next.quick)) return next;
      for (let i = 0; i < next.blocks.length; i++) {
        if (o.blocks[i].type !== next.blocks[i].type || o.blocks[i].text !== next.blocks[i].text) {
          return next;
        }
      }
      return o;
    }
    case 'lines':
      return (old as typeof next).data === next.data ? old : next;
    case 'gen':
      return sameRun((old as typeof next).run, next.run) ? old : next;
    case 'parallel-overlap': {
      const o = old as typeof next;
      return o.data.siblingId === next.data.siblingId && o.data.files.join('\n') === next.data.files.join('\n')
        ? o
        : next;
    }
    case 'made-files':
      return (old as typeof next).files.join('\n') === next.files.join('\n') ? old : next;
    case 'streaming':
      if (!sameQuick((old as typeof next).quick, next.quick)) return next;
      return (old as typeof next).text === next.text ? old : { ...next, quick: (old as typeof next).quick };
    case 'system-init': {
      const o = old as typeof next;
      return o.model === next.model && o.changed === next.changed && o.from === next.from ? o : next;
    }
    case 'result': {
      const o = old as ResultItem;
      return o.costUsd === next.costUsd &&
        o.durationMs === next.durationMs &&
        o.isError === next.isError &&
        o.stopped === next.stopped &&
        o.recovering === next.recovering &&
        o.error === next.error
        ? o
        : next;
    }
    case 'permission': {
      const o = old as typeof next;
      return o.resolution === next.resolution &&
        o.resolvedTs === next.resolvedTs &&
        o.planComments === next.planComments &&
        o.planEdited === next.planEdited &&
        samePermissionData(o.data, next.data) &&
        samePlanChat(o.planChat, next.planChat) &&
        sameRun(o.run, next.run)
        ? o
        : next;
    }
    case 'workflow':
      return (old as typeof next).data === next.data ? old : next;
    case 'goal':
      return (old as typeof next).data === next.data ? old : next;
    case 'context-compact':
      return (old as ContextCompactItem).data === next.data ? old : next;
    case 'provider-switch': {
      const o = old as ProviderSwitchItem;
      return o.data === next.data && o.handoff === next.handoff ? o : next;
    }
    case 'task': {
      const o = old as TaskItem;
      return o.description === next.description &&
        o.outcome?.status === next.outcome?.status &&
        o.outcome?.summary === next.outcome?.summary
        ? o
        : next;
    }
    case 'tool-group': {
      const o = old as ToolGroupItem;
      if (o.labelText !== next.labelText) return next;
      const tools = reuseTools(o.tools, next.tools);
      return tools === o.tools ? o : { ...next, tools };
    }
    case 'agent-turn': {
      const o = old as AgentTurnItem;
      const items = reconcileItems(o.items, next.items);
      return items === o.items ? o : { ...next, items };
    }
    case 'quick-turn': {
      const o = old as QuickTurnItem;
      const items = reconcileItems(o.items, next.items);
      const quick = sameQuick(o.quick, next.quick) ? o.quick : next.quick;
      return items === o.items && quick === o.quick && o.plan === next.plan ? o : { ...next, items, quick };
    }
  }
}

/** Events are kept as they came: the same run is the same two of them. */
const sameRun = (a: GenRun | undefined, b: GenRun | undefined) => a?.start === b?.start && a?.end === b?.end && a?.refused === b?.refused;

function reuseTools(prev: ToolBlock[], next: ToolBlock[]): ToolBlock[] {
  const byId = new Map<string, ToolBlock>();
  for (const t of prev) byId.set(t.id, t);
  let unchanged = prev.length === next.length;
  const out = next.map((tool, i) => {
    const old = byId.get(tool.id);
    const reused = old ? reuseTool(old, tool) : tool;
    if (reused !== prev[i]) unchanged = false;
    return reused;
  });
  return unchanged ? prev : out;
}

function reuseTool(old: ToolBlock, next: ToolBlock): ToolBlock {
  if (old === next) return old;
  if (
    old.name !== next.name ||
    old.result !== next.result ||
    old.isError !== next.isError ||
    old.snapshot !== next.snapshot ||
    old.askRequestId !== next.askRequestId ||
    // A backgrounded call's status is the only field that moves once its result
    // has landed — without this the card would never leave `running` on a live
    // session, while reading correctly after a reload.
    old.background?.status !== next.background?.status ||
    old.background?.taskId !== next.background?.taskId
  ) {
    return next;
  }
  // Normally the same SDK block object; the shallow compare covers a tool_use with
  // no input at all, where buildTranscript substitutes a fresh `{}` each pass.
  if (old.input !== next.input && !shallowEqual(old.input, next.input)) return next;
  if (!old.children && !next.children) return old;
  if (!old.children || !next.children) return next;
  const children = reconcileItems(old.children, next.children);
  return children === old.children ? old : { ...next, children };
}

/** A row that stands on its own between two stretches of the agent's work. */
export function isTurnBoundary(it: TranscriptItem): boolean {
  return (
    it.kind === 'user' ||
    // Not a turn boundary, but a rendering one: an interjection folded into the
    // agent-turn card above it would appear to have happened before itself.
    it.kind === 'interject' ||
    it.kind === 'system-init' ||
    it.kind === 'workflow' ||
    it.kind === 'goal' ||
    it.kind === 'context-compact' ||
    it.kind === 'provider-switch' ||
    // A warning for the user: folded into the turn it would go unseen.
    it.kind === 'parallel-overlap' ||
    it.kind === 'lines' ||
    it.kind === 'gen' ||
    it.kind === 'made-files' ||
    (it.kind === 'permission' && it.data.toolName === 'ExitPlanMode') ||
    // A generation's card is what was made, not a step on the way.
    (it.kind === 'permission' && it.data.toolName === GEN_PROPOSE_TOOL) ||
    // A question's card is the question and, once answered, its decision log:
    // the tool row it replaces was a boundary, so the card is one too.
    (it.kind === 'permission' && isQuestionTool(it.data.toolName)) ||
    // An MCP authorization request is the same kind of thing: the turn cannot
    // continue until the user acts on it, so it must not fold away.
    (it.kind === 'permission' && !!it.data.elicitation && !it.resolution) ||
    (it.kind === 'tool-group' && it.tools.length === 1 && isQuestionTool(it.tools[0].name)) ||
    it.kind === 'quick-turn'
  );
}

/**
 * An automatic compaction while the turn whose `work` so far is given still runs. The
 * agent carries on with the same task list, so the marker belongs inside the turn
 * instead of ending it. One after a settled result, or asked for by hand, is a row of
 * its own.
 */
export function compactsMidTurn(item: TranscriptItem, work: readonly TranscriptItem[]): boolean {
  return (
    item.kind === 'context-compact' &&
    item.data.phase === 'done' &&
    item.data.trigger !== 'manual' &&
    work.length > 0 &&
    !work.some((i) => i.kind === 'result' && !i.recovering)
  );
}

/**
 * Fold each agent turn (everything the agent produced between one
 * user prompt and the next boundary) into a single collapsible `agent-turn` item.
 * User prompts, session-init, and workflow dividers are boundaries that stay visible.
 * A lone agent item passes through un-wrapped (avoids chrome around a single answer),
 * except a tool group, which is a turn's first step.
 * The plan-review card is also a boundary so a pending plan is always presented
 * as its own item — exploration folds away, the plan stays visible. An
 * AskUserQuestion card gets the same treatment: the question and the answer are a
 * decision the reader comes back to, not a step inside a turn. A compaction in the
 * middle of a turn is no boundary ({@link compactsMidTurn}).
 */
export function foldAgentTurns(items: TranscriptItem[]): TranscriptItem[] {
  const out: TranscriptItem[] = [];
  let buf: TranscriptItem[] = [];
  const emitFolded = (turn: TranscriptItem[]) => {
    if (turn.length === 0) return;
    // A lone tool group still folds: the turn card's checklist is how a turn shows
    // progress, and a live turn starts as exactly one group. Attempts the bridge
    // re-sent render nothing, so they don't make a turn worth a card either. Nor does
    // a compaction marker: beside a text-only answer the card would be empty.
    const shown = turn.filter((i) => !(i.kind === 'result' && i.recovering) && i.kind !== 'context-compact');
    if (shown.length === 0 || (shown.length === 1 && shown[0].kind !== 'tool-group')) out.push(...turn);
    else out.push({ kind: 'agent-turn', key: `t${turn[0].key}`, items: turn });
  };
  const flush = () => {
    if (buf.length === 0) return;
    // A turn's terminal answer (last assistant text not followed by a tool call) always shows
    // standalone — folding it away hides the analysis/conclusion. Scan from the end, skipping
    // trailing non-text items (e.g. result); stop at the first tool-group (then no answer).
    // The call that raises the plan card is not work after the answer: text right before it
    // is what the agent had to say, and shows above the card.
    // Text still streaming counts too: it renders where the finished answer will, so the
    // answer streams in place instead of filling a folded card and jumping out at the end.
    let splitIdx = -1;
    for (let i = buf.length - 1; i >= 0; i--) {
      const it = buf[i];
      if (it.kind === 'tool-group') {
        if (it.tools.every((tool) => tool.name === 'ExitPlanMode')) continue;
        break;
      }
      if ((it.kind === 'assistant' && hasText(it)) || it.kind === 'streaming') {
        splitIdx = i;
        break;
      }
    }
    if (splitIdx >= 0) {
      const answer = buf[splitIdx];
      emitFolded(buf.filter((_, i) => i !== splitIdx));
      out.push(answer.kind === 'assistant' ? { ...answer, isAnswer: true } : answer);
    } else {
      emitFolded(buf);
    }
    buf = [];
  };
  for (const it of items) {
    if (isTurnBoundary(it) && !compactsMidTurn(it, buf)) {
      flush();
      out.push(it);
    } else {
      buf.push(it);
    }
  }
  flush();
  return out;
}

/**
 * Index of the top-level item that renders the transcript event at `seq`, or -1.
 *
 * Read off the keys buildTranscript already derives from seqs (`u12`, `a12`,
 * `a12.1`, `i12`, `r12`, `p12`) rather than a seq field on every item: a new
 * field would have to be threaded through reconcileItems' equality checks to
 * keep rows referentially stable. Tool cards are keyed by tool-use id instead,
 * so a hit inside a tool call carries `toolUseId`. A generation, on its own row or on the
 * agent's card, goes by its job id there, and a 3D scene by the id of the asset that
 * `edit_3d` or `asset_add` said it is. Nested items — a folded
 * turn's children, a subagent's transcript under its Task card — count as the
 * top-level item that contains them, since that is what is on screen.
 */
export function findItemIndexForSeq(items: TranscriptItem[], seq: number, toolUseId?: string): number {
  const direct = new Set([`u${seq}`, `i${seq}`, `a${seq}`, `r${seq}`, `p${seq}`]);
  const assistantPrefix = `a${seq}.`;
  const contains = (item: TranscriptItem): boolean => {
    if (direct.has(item.key) || item.key.startsWith(assistantPrefix)) return true;
    if (item.kind === 'agent-turn' || item.kind === 'quick-turn') return item.items.some(contains);
    if (item.kind === 'gen' || item.kind === 'permission') return toolUseId !== undefined && item.run?.start.jobId === toolUseId;
    if (item.kind === 'tool-group') {
      return item.tools.some(
        (tool) =>
          (toolUseId !== undefined && (tool.id === toolUseId || (/(^|_)(edit_3d|asset_add)$/.test(tool.name) && !!tool.result?.includes(toolUseId)))) || !!tool.children?.some(contains),
      );
    }
    return false;
  };
  return items.findIndex(contains);
}

/** Every call in a row, a subagent's own included, each before the call that spawned it. */
export function toolsIn(item: TranscriptItem): ToolBlock[] {
  if (item.kind === 'agent-turn' || item.kind === 'quick-turn') return item.items.flatMap(toolsIn);
  if (item.kind !== 'tool-group') return [];
  return item.tools.flatMap((t) => [...(t.children ?? []).flatMap(toolsIn), t]);
}

/** Where a live background task came from, as far as the loaded events say. */
export interface BackgroundTaskOrigin {
  /** `task_started` ts. */
  startedAt?: number;
  /** 'Explore agent' | 'Bash' | the task type when nothing better is known. */
  kind: string;
  /** The agent type as launched, for a subagent. */
  subagentType?: string;
  /** Bash command or agent prompt. */
  runs?: string;
  /** Assistant text before the launch. */
  reason?: string;
  /** Event seq of the launching `tool_use`, for the jump. */
  seq?: number;
  toolUseId?: string;
}

const REASON_MAX = 300;

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

/** Label for a bare SDK `task_type` ('subagent', 'local_bash', ...). */
function taskTypeLabel(type: string | undefined): string {
  if (!type) return 'Task';
  if (type.includes('bash')) return 'Bash';
  if (type.includes('agent')) return 'Agent';
  return type;
}

/**
 * Details for the composer's background-tasks row, derived from events already in the
 * store: the task's `system/task_started`, the assistant `tool_use` that
 * launched it, and the narration just before that launch. One backward scan,
 * stopping once every task is resolved. Display only — which tasks exist is
 * the session's `backgroundTasks` level set, never this. A task whose start
 * event isn't loaded (history still paging in) gets just its kind.
 */
export function backgroundTaskOrigins(
  events: TranscriptEvent[],
  tasks: { id: string; type: string }[],
): Map<string, BackgroundTaskOrigin> {
  const out = new Map<string, BackgroundTaskOrigin>();
  for (const t of tasks) out.set(t.id, { kind: taskTypeLabel(t.type) });
  const unstarted = new Set(tasks.map((t) => t.id));
  // Launching tool_use id → origin still missing its tool card.
  const unlaunched = new Map<string, BackgroundTaskOrigin>();
  // Launched with no narration in the same message: take the nearest earlier
  // main-thread text in the same turn.
  let unreasoned: BackgroundTaskOrigin[] = [];

  for (let i = events.length - 1; i >= 0; i--) {
    if (!unstarted.size && !unlaunched.size && !unreasoned.length) break;
    const event = events[i];
    if (event.kind === 'user') {
      // Turn boundary: narration before this belongs to another turn.
      unreasoned = [];
      continue;
    }
    if (event.kind !== 'sdk') continue;
    const msg = event.data as Record<string, unknown> & { type?: string };
    if (msg.type === 'system' && (msg as { subtype?: string }).subtype === 'task_started') {
      if ((msg as { skip_transcript?: boolean }).skip_transcript) continue;
      const t = msg as {
        task_id?: string;
        task_type?: string;
        subagent_type?: string;
        prompt?: string;
        tool_use_id?: string;
      };
      const taskId = String(t.task_id ?? '');
      const origin = out.get(taskId);
      if (!origin || !unstarted.has(taskId)) continue;
      unstarted.delete(taskId);
      origin.startedAt = event.ts;
      if (t.subagent_type) {
        origin.kind = `${t.subagent_type} agent`;
        origin.subagentType = t.subagent_type;
      } else if (t.task_type) origin.kind = taskTypeLabel(t.task_type);
      if (t.prompt) origin.runs = t.prompt;
      if (t.tool_use_id) {
        origin.toolUseId = t.tool_use_id;
        unlaunched.set(t.tool_use_id, origin);
      }
      continue;
    }
    if (msg.type !== 'assistant') continue;
    const content = (msg as { message?: { content?: SdkContentBlock[] } }).message?.content ?? [];
    // Narration for launches in later messages of this turn that had none of
    // their own — resolved before this message's own launches join the list.
    if (unreasoned.length && subagentParentId(msg) === null) {
      const text = content
        .filter((x) => x.type === 'text' && x.text)
        .map((x) => x.text)
        .join('\n');
      if (text.trim()) {
        for (const origin of unreasoned) origin.reason = clip(text, REASON_MAX);
        unreasoned = [];
      }
    }
    for (let b = 0; b < content.length; b++) {
      const block = content[b];
      if (block.type !== 'tool_use' || !block.id) continue;
      const origin = unlaunched.get(block.id);
      if (!origin) continue;
      unlaunched.delete(block.id);
      origin.seq = event.seq;
      const input = block.input ?? {};
      if (block.name === 'Bash') {
        origin.kind = 'Bash';
        if (typeof input.command === 'string') origin.runs = input.command;
      } else {
        if (typeof input.prompt === 'string') origin.runs ??= input.prompt;
        if (typeof input.subagent_type === 'string' && !origin.kind.endsWith(' agent')) {
          origin.kind = `${input.subagent_type} agent`;
          origin.subagentType = input.subagent_type;
        }
      }
      const before = content
        .slice(0, b)
        .filter((x) => x.type === 'text' && x.text)
        .map((x) => x.text)
        .join('\n');
      if (before.trim()) origin.reason = clip(before, REASON_MAX);
      else unreasoned.push(origin);
    }
  }
  return out;
}

/** True when an assistant item carries a non-empty text block (not thinking-only). */
export function hasText(item: Extract<TranscriptItem, { kind: 'assistant' }>): boolean {
  return item.blocks.some((b) => b.type === 'text' && b.text.trim().length > 0);
}

/** The agent's own text, in order, across a folded turn — free (no LLM call). */
function turnNarration(items: TranscriptItem[]): string | null {
  const text = items
    .filter((i): i is Extract<TranscriptItem, { kind: 'assistant' }> => i.kind === 'assistant')
    .flatMap((a) => a.blocks)
    .filter((b): b is Extract<AssistantBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join(' ')
    .trim();
  return text ? (text.length > 200 ? text.slice(0, 200) + '…' : text) : null;
}

/** Aggregate summary of what an agent did in a folded turn, for the collapsed header. */
export function turnToolStats(items: TranscriptItem[]): {
  /** The agent's own text from the turn. */
  narration: string | null;
  /** Action count, e.g. "8 actions", used as the headline without narration. */
  summary: string | null;
  totals: { added: number; removed: number } | null;
  /** Summed over every attempt of a turn the bridge re-sent. `settled` is false
   *  while only lost attempts have reported. */
  result?: { durationMs?: number; costUsd?: number; settled: boolean };
} {
  const tools = items
    .filter((i): i is ToolGroupItem => i.kind === 'tool-group')
    .flatMap((g) => g.tools);
  const results = items.filter((i): i is ResultItem => i.kind === 'result');
  const sum = (values: (number | undefined)[]) =>
    values.reduce((a, b) => (a === undefined ? b : a + (b ?? 0)), undefined);
  return {
    narration: turnNarration(items),
    summary: tools.length > 0 ? actionCount(tools) : null,
    totals: groupDiffTotals(tools),
    result:
      results.length > 0
        ? {
            durationMs: sum(results.map((r) => r.durationMs)),
            costUsd: sum(results.map((r) => r.costUsd)),
            settled: results.some((r) => !r.recovering),
          }
        : undefined,
  };
}

/** Compute before/after file contents for an edit-type tool call, for the Monaco diff. */
export function computeDiff(tool: ToolBlock): { filePath: string; before: string; after: string } | null {
  const input = tool.input;
  const filePath = String(input.file_path ?? input.notebook_path ?? '');

  if (tool.name === 'Write') {
    return {
      filePath,
      before: tool.snapshot?.before ?? '',
      after: String(input.content ?? ''),
    };
  }

  if (tool.name === 'Edit') {
    const oldStr = String(input.old_string ?? '');
    const newStr = String(input.new_string ?? '');
    const before = tool.snapshot?.before;
    if (before != null && before.includes(oldStr)) {
      const after = input.replace_all
        ? before.split(oldStr).join(newStr)
        : before.replace(oldStr, newStr);
      return { filePath, before, after };
    }
    // No snapshot — show the fragment-level diff.
    return { filePath, before: oldStr, after: newStr };
  }

  if (tool.name === 'MultiEdit') {
    const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [];
    let before = tool.snapshot?.before;
    if (before != null) {
      let after = before;
      for (const edit of edits) {
        const oldStr = String(edit.old_string ?? '');
        const newStr = String(edit.new_string ?? '');
        after = edit.replace_all ? after.split(oldStr).join(newStr) : after.replace(oldStr, newStr);
      }
      return { filePath, before, after };
    }
    return {
      filePath,
      before: edits.map((e) => String(e.old_string ?? '')).join('\n\n/* ... */\n\n'),
      after: edits.map((e) => String(e.new_string ?? '')).join('\n\n/* ... */\n\n'),
    };
  }

  return null;
}

export function isEditTool(name: string): boolean {
  return name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'NotebookEdit';
}

/** Its own card, its own turn boundary — a question is a decision, not a step. */
export function isQuestionTool(name: string): boolean {
  return name === 'AskUserQuestion';
}

export interface ToolDiff {
  diff: { filePath: string; before: string; after: string };
  stats: { added: number; removed: number };
}

/**
 * Diff + line stats for one edit tool call, memoized per ToolBlock. The same
 * block is asked for its diff several times per commit — the card, its group's
 * +N/−N total, and the folded turn's total — and every one of those recomputes
 * a whole-file diff. Keyed on the object: {@link reconcileItems} hands an
 * unchanged block back across rebuilds so the entry survives, and a block whose
 * `input` or `snapshot` moved is never reused — so this can't serve a stale diff.
 */
const toolDiffCache = new WeakMap<ToolBlock, ToolDiff | null>();

export function toolDiff(tool: ToolBlock): ToolDiff | null {
  const cached = toolDiffCache.get(tool);
  if (cached !== undefined) return cached;
  const diff = isEditTool(tool.name) ? computeDiff(tool) : null;
  const entry = diff ? { diff, stats: diffStats(diff.before, diff.after) } : null;
  toolDiffCache.set(tool, entry);
  return entry;
}

/** What a row shows of the calls behind it: "22 actions". {@link groupSummary} is its tooltip. */
export function actionCount(tools: ToolBlock[]): string {
  return `${tools.length} action${tools.length === 1 ? '' : 's'}`;
}

/** The full breakdown, for tooltips: "8 actions · Read ×3, Edit ×2, Bash ×3" (first-seen order). */
export function groupSummary(tools: ToolBlock[]): string {
  const counts = new Map<string, number>();
  // An MCP tool reads by its humanized name (`Linear · Create issue`), not `mcp__linear__create_issue`.
  for (const t of tools) {
    const name = mcpToolTitle(t.name) ?? mcpGroupKey(t.name).label;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const parts = [...counts.entries()].map(([name, n]) => `${name} ×${n}`);
  return `${actionCount(tools)} · ${parts.join(', ')}`;
}

/** +N/−N of a codex patch, counted off its diffs. Null for any other call. */
function patchStats(tool: ToolBlock): { added: number; removed: number } | null {
  const changes = patchChanges(tool);
  if (changes.length === 0) return null;
  const count = (text: string, line: RegExp) => text.match(line)?.length ?? 0;
  let added = 0;
  let removed = 0;
  for (const { type, diff } of changes) {
    // An added or deleted file comes as its whole content, with no marks.
    if (type === 'add') added += count(diff, /^.*\n|.+$/gm);
    else if (type === 'delete') removed += count(diff, /^.*\n|.+$/gm);
    else {
      added += count(diff, /^\+/gm);
      removed += count(diff, /^-/gm);
    }
  }
  return { added, removed };
}

/** Aggregate +N/−N over edit tools and codex patches in a group, or null if none. */
export function groupDiffTotals(tools: ToolBlock[]): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  let any = false;
  for (const t of tools) {
    const stats = toolDiff(t)?.stats ?? patchStats(t);
    if (!stats) continue;
    added += stats.added;
    removed += stats.removed;
    any = true;
  }
  return any ? { added, removed } : null;
}

/** Rough +N/−N line stats for the compact diff card. */
export function diffStats(before: string, after: string): { added: number; removed: number } {
  const beforeLines = new Set(before.split('\n'));
  const afterLines = new Set(after.split('\n'));
  let added = 0;
  let removed = 0;
  for (const line of afterLines) if (!beforeLines.has(line)) added++;
  for (const line of beforeLines) if (!afterLines.has(line)) removed++;
  return { added, removed };
}
