# Permissions and plan mode

Covers: `permission-mode-selector`, `permission-resolution-provenance`, `guard-allowlist`,
`plan-file-auto-approve`, `plan-mode-reads`, `plan-mode-write-rejection`, `plan-allow-all`, `plan-review-card`,
`plan-reply-keeps-planning`, `plan-comments`, `plan-side-chat`, `ai-permission-judge`,
`kubi-design-scaffold-writes`.

## Purpose

Everything that decides whether a tool call runs, who decided it, and how plan mode's
deliverable is written and reviewed.

- **Mode selector** — pick how much a session or workflow step's tool calls are gated by the
  permission guard. The shared list holds five modes and their descriptions; the composer/settings
  segmented controls and every `Select` (workflow step editor, recipe run modal, MCP `save_step`)
  offer the same three (Plan, Assist, Full Auto) as an escalating scale. A step already holding a
  legacy value (`default`, `acceptEdits`) shows it as an extra option so the field is not blank.
- **Resolution provenance** — close every path by which an `ALWAYS_ASK_TOOLS` request
  (`ExitPlanMode`, `AskUserQuestion`) could be resolved without a human clicking a card, and
  record *how* every permission resolution happened so a report like "I never approved that
  plan" is answerable from the transcript instead of unprovable. Before this, a worker restart's
  auto-continue could nudge a session with a plan card still open, a hook-level `continue: true`
  for these tools let `bypassPermissions` or a `settings.json` `permissions.allow` entry resolve
  the tool before it ever reached a user prompt, a duplicate/stale `permissionResponse` could
  re-resolve an already-answered request, and a model-initiated `EnterPlanMode` was invisible to
  the server, so a query restart silently dropped plan-mode gating.
- **Guard allowlist** — make the auto-mode guard's "Always allow" exceptions visible and
  editable in Settings instead of an invisible, append-only local file, and sync the list across
  a user's machines through the storage server — without ever letting a remote change apply
  silently, since the list controls what Auto mode is allowed to run without asking.
- **What the guard checks, and what an entry covers** — auto mode reads every chained command
  (`&&`, `||`, `;`, line breaks) the way the shell would, judges a file path where it really lands
  once symlinks are followed, and always asks before a write to a file that runs code later
  (Claude Code settings and hooks, MCP configs, git hooks and config, shell startup files, ssh) —
  which no allowlist entry disarms, and which the other gated modes now ask about too. "Always
  allow" names on the card the exact entry it saves, and offers none when no entry could cover the
  call without also covering calls the user never saw. An approval approves the call that was
  asked about: the client can no longer rewrite its input.
- **Plan-file auto-approve** — let plan mode's deliverable (a Markdown file under a
  `.claude/plans/` directory) get written, edited, and re-read without a permission card on
  every call, even though the file lives outside the session `cwd` (which the guard otherwise
  escalates as "file access outside the working directory"). `isPlanPath` is also exported and
  reused by the bridge's `file` request handler, so the plan review card can read a plan file
  live even though it lives outside every project/session root.
- **Plan-mode reads** — auto-approve every observation call in plan mode, not just file reads:
  read-only `Bash`, `WebFetch`/`WebSearch`, subagent/skill calls, and read-shaped MCP tools all
  run without a card, so a research-heavy plan step doesn't stop for allow/deny on every `ls`,
  `grep`, or `Agent` call the way it did before.
- **Plan-mode write rejection** — an opt-in setting that, instead of raising a card, denies
  outright any plan-mode call that the read allowlist above didn't already approve — an edit, a
  writing shell command, a Lines workflow write. The agent gets a deny message telling it to stay
  read-only and keeps researching instead of stalling on an unanswered card.
- **Plan review card** — an approved or denied `ExitPlanMode` plan card used to collapse to a
  header + badge with the plan markdown and Focus-mode button gone/inert. The card is now
  collapsed-but-reopenable, falls back to the plan file's text when the harness passes no inline
  `plan` argument, and re-reads that file from disk each time it's opened so it is never frozen
  at whatever text it first captured.
- **Typed reply keeps planning** — while a session sits at `waiting-permission` with an
  `ExitPlanMode` card up, the SDK query is blocked inside `canUseTool` waiting on that one
  decision. If the user types a message instead of clicking a button, the old behavior queued it
  behind a promise nothing could ever resolve — the session deadlocked until the user noticed
  and clicked "Keep planning". The typed message itself now counts as "Keep planning": it denies
  the pending `ExitPlanMode` request with the user's own text as the reason, unblocking the
  query.
- **Plan comments** — select a passage inside the plan card, attach a note to it instead of
  abandoning the card to retype the whole thing in the composer. With at least one comment
  attached, the card's two actions become **Approve with comments** (a real allow; the comments
  are delivered into the turn the approval starts, since the SDK's allow arm carries no message)
  and **Refine with comments** (a deny built server-side from the comments, ignoring whatever the
  client sent as `denyMessage`). With zero comments the card is unchanged from before this existed.

- **Plan side-chat** — ask a question about a pending plan card, or about one highlighted passage,
  and get an answer from a forked copy of the session's conversation. The fork is read-only, except
  that it may revise the card's own plan file when the user asks for a change. The live turn stays
  blocked on the card, and nothing in the question writes to the conversation. An answer can be
  turned into a normal plan comment.

## Entry points

- Session composer permission-mode segmented control
- New-session defaults in the settings modal's Sessions pane
- Workflow step editor and step library permission-mode dropdowns
- Every permission resolution site in `server/src/sessions.ts`: `resolvePermission`,
  `recoverOrphanedPermission`, `expireUnresolvedPermissions`, `flushPending`, `handleRpcCancel`,
  and the auto-approve branches of `handlePreToolUse` / `handleCanUseTool`
- `server/src/sessions.ts` `handlePreToolUse` — the `ALWAYS_ASK_TOOLS` and `EnterPlanMode`
  branches, and the persistent-file `'ask'` outside auto mode
- `web/src/components/PermissionPrompt.tsx` — the resolution badge tooltip; `PermissionPrompt`
  rendering an `ExitPlanMode` permission item (live or replayed from a persisted transcript)
- Settings modal, "Auto-mode allowlist" pane (nav rail item, deep-linked when a review is
  pending) — list, remove, hand-add an entry
- Permission card "Always allow" — names the exact entry it saves (`alwaysAllowEntry`, decided by
  the bridge when the card was raised), or a note in its place saying why none is offered; never
  shown to a guest. The click goes through the same normalization and change notifications as the
  UI
- Allowlist-changed-elsewhere review modal, mounted at the app root (not inside Settings) so a
  divergence reaches the user even if they never open the gear
- `Read`/`Write`/`Edit`/`MultiEdit`/`NotebookEdit` tool calls targeting a plan file, arriving
  via `PreToolUse` and `canUseTool`
- Any tool call at all while a session sits in `plan` mode — `PreToolUse` and `canUseTool` both
  run `isSafePlanModeRead` first, and, when the "Auto-reject writes in plan mode" setting is on,
  deny what `planModeVerdict` recognises as a write; an unrecognised call still reaches a card
- "Allow as read" on a plan-mode card for an unrecognised `Bash` command —
  `permissionResponse.allowAsRead`
- Settings modal, Sessions pane — the "Auto-reject writes in plan mode" `Switch`, next to the
  plan-effort select, and the "Verify unrecognised commands with Claude Haiku" `Switch` below it
- A `file` request over the WebSocket, when the resolved path falls outside every
  project/session root but inside a plan directory
- Composer send while a plan-review card is open; "Keep planning" button on the plan card
- Selecting text inside the plan pane's rendered plan (desktop pane or phone screen) —
  the floating comment icon, its overlay, and the comment list underneath
- Hovering a highlighted (commented) passage in the plan body, or a row in the comment list
- `permissionResponse`'s `planComments` field, consumed only on an `ExitPlanMode` resolution

## Files

- `shared/types.ts` — `PermissionMode` type (`default` | `auto` | `acceptEdits` | `plan` |
  `bypassPermissions`); `PermissionResolutionSource`, `PermissionRequestData.resolvedBy`;
  guard entry/blob/review types, `normalizeAllowEntry` and the other validators, the
  `addGuardAllow`/`removeGuardAllow`/`reviewGuardAllowlist` and
  `guardAllowlist`/`guardAllowlistReview` wire messages; `PLAN_DIR_MARKER`, `isPlanFilePath`;
  `PermissionRequestData.denyMessage`, `KEEP_PLANNING_MESSAGE`, `PLAN_REPLY_MARKER`,
  `keepPlanningReason`; `PlanComment`, `normalizePlanComments`, `planCommentsBody`,
  `formatPlanComments`; `ClientMessage.permissionResponse.planComments`;
  `PermissionResolutionSource` (`'plan-readonly'`); `PLAN_MODE_REJECT_MESSAGE`,
  `planModeRejectMessage`; `PermissionRequestData.planRead`; `GuardAllowEntry.scope`
  (`'plan-read'`); `ClientMessage.permissionResponse.allowAsRead`;
  `UserUiSettings.planModeRejectWrites`; `PermissionRequestData.alwaysAllowEntry`
- `web/src/lib/permissionModes.tsx` — shared mode list, segmented-control data, dropdown render
  helper
- `web/src/lib/modelSelect.tsx` — `renderOptionWithDescription` (label + dimmed description
  renderer, shared with the effort selector), `modelComboboxProps` (popover widener, shared)
- `web/src/components/Composer.tsx`, `web/src/components/SessionsSection.tsx`
- `web/src/components/workflow/StepLibrary.tsx`
- `web/src/components/workflow/StepCard.tsx` — also shows the collapsed step's mode label
- `server/src/sessions.ts` — `'auto'` runs the SDK in `acceptEdits` while the bridge guard
  approves/prompts per tool call; all resolution sites, `hasUnresolvedAlwaysAsk`,
  `unresolvedPermissions`, `findPermissionResolution`; `handlePreToolUse`, `handleCanUseTool`,
  `collectTurns`; `resolvePermission`'s "Always allow" branch (saves the card's recorded
  `alwaysAllowEntry`) and its `updatedInput` rebuild (`questionAnswers`); `askPermission`
  recording `alwaysAllowEntry` on the card; `handlePreToolUse`'s persistent-file `'ask'`
  (`PERSISTENT_WRITE_TOOLS`); `planReplyDecision`, `userPrompt`,
  `recoverOrphanedPermission`; `pushIntoLiveTurn` (extracted from `interjectQueued`, see
  [turn-interjection](turn-interjection.md)); `resolvePermission`'s `planComments` handling
  (gate branch, allow+interject, deny wording, queue fallback); `takeQueuedPlanReply` (beside
  `takeQueuedText`) — the button's queue fold into a keep-planning deny
- `server/src/autoGuard.ts` — `GuardAllowlist` (CRUD, load-time migration, the review
  lifecycle); re-exports `ALWAYS_ASK_TOOLS`/`GuardAllowEntry` from `shared/types.ts` for
  existing importers; `isPlanPath` (exported), `isSafeReadOnly`, `isSafePlanWrite`,
  `assessToolCall`; `classifyPlanBash`, `isReadOnlyBash`, `READ_ONLY_COMMANDS`,
  `READ_ONLY_ARG_RULES`, `isSafePlanModeRead`, `PLAN_MODE_READ_TOOLS`, `planModeVerdict`;
  `alwaysAllowEntryFor` (and the deprecated, uncalled `allowEntryFor`); the Bash-line helpers
  `chainedCommands`, `ruleText`, `UNSAFE_SEGMENT`, `dangerousPrefix` (`COMMAND_RUNNERS`,
  `RUNNER_SUBCOMMANDS`), `segmentAllowed`; `realPathOf`/`isRealInside` (exported for the file
  routes); `PERSISTENT_FILES`, `persistentFileReason`, `persistentShellWrite`
- `server/src/store.ts` — `GuardSyncState`, `loadGuardSync`/`saveGuardSync`
  (`guard-allowlist-sync.json`, separate from the bare-array `guard-allowlist.json`)
- `server/src/sync.ts` — `pushGuardAllowlist`, the isolated `/guard-allowlist` pull
- `server/src/userContext.ts` — wires `guard.onChange`/`guard.onReview` to broadcast + push, and
  calls `reviewRemote` before the push block in `syncNow`
- `server/src/index.ts` — `hello` fields, the three guard message cases; the `permissionResponse`
  case's `prompt`-capability gate on `planComments` and its `permissionAnswerFor` call
- `server/src/guestWorkflows.ts` — `permissionAnswerFor` (a guest's `alwaysAllow`/`allowAsRead`
  dropped)
- `server/src/workspacePaths.ts` — `resolveWorkspacePath`, `workspaceRoots` (the
  `file`/`tree`/`find` root gate, symlink-aware through `isRealInside`; its plan-directory
  exception is `isPlanPath`)
- `storage/prisma/schema.prisma`, `storage/src/index.ts` — the `guard_allowlist` table and its
  `GET`/`PUT /guard-allowlist` endpoints
- `web/src/store.ts` — `guardAllowlist`/`guardReview` state, actions, message cases;
  `readPlanComments`/`writePlanComments`/`prunePlanComments` (per-session, per-`requestId`
  `localStorage` drafts, mirroring the composer-draft helpers)
- `web/src/components/GuardAllowlistSection.tsx`,
  `web/src/components/GuardAllowlistReviewModal.tsx`, `web/src/lib/guardEntries.ts`
- `web/src/lib/transcript.ts` — carries `resolvedBy` from the resolution event onto the merged
  transcript item; `buildTranscript` (`permission` case), `withPlanFileText`; the permission-card
  merge copies `denyMessage` onto the resolved card
- `web/src/components/PermissionPrompt.tsx` — `ResolutionBadge`, `SOURCE_NOTE`, `PermissionCard`
  (resolved-card summary and expand), `AlwaysAllowButton`/`noAlwaysAllowNote` (the recorded entry
  on the button, or why there is none), `PlanApproval`, `PlanReply` (resolved-card reply attribution); `CommentablePlan` (selection-to-comment
  affordance, the hover bubble), `locateQuotes`/`flattenText` (quote-to-`Range` anchoring for the
  CSS Custom Highlight paint)
- `web/src/lib/files.ts` — `useFileContent` (the plan card's live re-read)
- `web/src/lib/can.ts` — `useIsGuestOnSession` (hides the card's allowlist-writing buttons from a
  guest)
- `web/src/store.ts` — `planModeRejectWrites` state, `setPlanModeRejectWrites`, the
  `lines.planModeRejectWrites` `localStorage` cache and the settings save/hello-merge sync sites

## Symbols

- `PERMISSION_MODES` — `{ value, label, description }[]`, single source of truth for mode
  copy; all five entries stay in it so legacy stored values still get a label, even though pickers
  offer only three
- `permissionModeSelectData(current)` — the three picker modes plus `current` when it is a legacy
  value outside them
- `PERMISSION_MODE_SEGMENTS` — a subset of `PERMISSION_MODES` (`plan`, `auto`, `bypassPermissions`,
  in that order — an escalating scale, not `PERMISSION_MODES`' own order) mapped to Mantine
  `PillSwitch` items (the shared switch in [session-and-project-ui](session-and-project-ui.md)), each with the description as its tooltip
- `permissionModeLabel()` — label lookup by value, raw value fallback (used by the collapsed
  step card)
- `renderPermissionModeOption` — alias of `renderOptionWithDescription`, used as the workflow
  Select's `renderOption`
- `PermissionResolutionSource` — `'user' | 'plan-reply' | 'auto' | 'plan-readonly' | 'recovery' |
  'workflow-advance' | 'interrupt-expire' | 'stop' | 'cancel'`
- `PermissionRequestData.resolvedBy` — optional (absent on transcripts predating this field);
  every consumer treats a missing value as `'user'`
- `hasUnresolvedAlwaysAsk(events)` — true when an `ALWAYS_ASK_TOOLS` request has no recorded
  resolution; gates both auto-continue and card expiry (see
  [turn-recovery](turn-recovery.md))
- `unresolvedPermissions(events)` — one-pass scan returning `{requestId, toolName}` for every
  open request; `unresolvedPermissionIds` is a thin wrapper over it
- `normalizeAllowEntry(raw)` — the single validation gate every writer (permission card,
  Settings form, load migration, remote ingest) runs an entry through; returns the canonical
  entry or a `GuardEntryError`
- `diffAllowlists(local, remote)` / `sameAllowEntry` — set-based comparison used both for
  divergence detection and for the review's added/removed lists
- `GuardAllowlist.reviewRemote(remote)` — stages, updates, or clears a pending review; never
  mutates the live entries
- `GuardAllowlist.acceptReview()` / `rejectReview()` — the only two ways a pending review
  resolves. `acceptReview` re-runs `sanitizeEntries` on the pending blob before installing it,
  since the blob round-trips through disk (`loadGuardSync` is unvalidated) between `reviewRemote`
  staging it and the user accepting
- `GuardAllowlist.blob()` — entries plus the `updatedAt` that orders the storage row; distinct
  from the set-difference comparison used to detect divergence
- `isPlanPath(filePath, roots)` — true when the path is inside `~/.claude/plans` or
  `<root>/.claude/plans` for any of `roots`, both as written and once symlinks are followed
  (`isRealInside`, with neither plans directory allowed to be a link elsewhere); the actual
  permission-escalation guard. Exported so both the guard and `resolveWorkspacePath` share one
  containment check
- `isPlanFilePath(filePath)` — shared, cheap substring check (`.claude/plans/` in the normalized
  path); a hint only, used where a resolved path isn't available (transcript scans on both
  server and web)
- `isSafeReadOnly(toolName, input, roots, allowlist)` — observation-only calls (`Read`, `Glob`,
  `Grep`, …); also true for plan-file reads outside `auto` mode
- `isSafePlanWrite(toolName, input, roots)` — true for `Write`/`Edit`/`MultiEdit`/`NotebookEdit`
  targeting a plan path
- `assessToolCall(toolName, input, roots, allowlist)` — the shared guard verdict function; plan
  paths short-circuit to non-dangerous inside its out-of-root branch. Takes every root a session
  may work in (see [multi-root-projects](multi-root-projects.md)), not a single `cwd`
- `alwaysAllowEntryFor(toolName, input)` — the exact entry "Always allow" saves for a call, or
  `null` when no entry could cover it without also covering calls the user never saw (see
  [Data flow](#what-an-allowlist-entry-covers-and-what-always-allow-saves)). Replaces
  `allowEntryFor`, kept only as a deprecated, uncalled export
- `PermissionRequestData.alwaysAllowEntry` — that entry, recorded on the card when it is raised;
  `null` = this call cannot be allowlisted, absent = a card from before the field existed
- `chainedCommands` / `ruleText` / `UNSAFE_SEGMENT` / `dangerousPrefix` (over `COMMAND_RUNNERS`
  and `RUNNER_SUBCOMMANDS`) / `segmentAllowed` — how a Bash line is split into commands, read the
  way the shell reads it, and matched against the allowlist
- `realPathOf(target)` / `isRealInside(dirs, target, realDirs?)` — where a path really lands once
  every symlink is followed (a file not written yet included), and containment checked both as
  written and there; exported so the file routes, find-in-files and `guestCwdAllowed` follow links
  exactly the way the guard does
- `PERSISTENT_FILES` / `persistentFileReason(filePath)` / `persistentShellWrite(chain, primary)` —
  the files that run code later, matched as written and where a link lands, and the same writes
  made from the shell
- `questionAnswers(input, raw)` — an `AskUserQuestion` answer narrowed to the recorded card's own
  questions; the one part of a call an approval may change
- `permissionAnswerFor(access, msg)` — a guest's `alwaysAllow`/`allowAsRead` dropped server-side
- `useIsGuestOnSession(sessionId)` — `useIsGuest` judged by the machine hosting the session; hides
  "Always allow" and "Allow as read" from a guest
- `resolveWorkspacePath(ctx, raw, access?)` — the `file`/`tree`/`find` path resolver; requires the
  path inside a granted root as written and once symlinks are followed (`isRealInside`), and falls
  back — for the owner only — to `isPlanPath(abs, ctx.sessions.list().map(cwd))` when that fails
- `classifyPlanBash(command, allowlist)` — three-way, fail-closed classifier for a `Bash` (or
  `Monitor`) command: `read`; `write` (a credential path anywhere, an output redirect into the
  project, or — per command, and only for a command that isn't itself a read — a `BASH_RULES`
  match or a recognised write such as `rm`, `git commit`, `npm install`, `sed -i`); or `unknown`
  (e.g. `node -e`, a background job, a scratch file written under a temp dir). Parses quotes and
  shell operators itself (no shelling out); command substitution (`$(…)`, backticks) and process
  substitution (`<(…)`, `>(…)`) are split recursively and their commands checked like any other;
  subshell/group parentheses are treated as separators; `$((…))` arithmetic passes unless it
  substitutes a command; a heredoc body is skipped as input (an unquoted delimiter whose body
  substitutes a command is unknown). `time`, `timeout`, `env X=…` and `command` are unwrapped,
  `export`/leading assignments are stripped unless they set a steering variable (`PATH`,
  `TMPDIR`, `GIT_*`, `LD_*`, …), and a system binary by absolute path (`/usr/bin/grep`) reads as
  its bare name. A trailing `--help`/`--version` probe is a read. Every segment's first word (after shell keywords and assignments) must be
  in `READ_ONLY_COMMANDS`, pass its `READ_ONLY_ARG_RULES` entry (`git` incl. key-only `config`
  gets and filtered `tag`/`branch` listings, `find` incl. a read-only `-exec`, stream-only `sed`
  scripts, `awk` without print redirection, `xargs` of a read-only command, `curl` fetches to
  stdout, `gh` list/view/GET-`api`, `dd` without `of=`, `npm`/`pnpm`/`yarn` report subcommands,
  `tsc --noEmit`, …), or match a `plan-read`
  allowlist prefix. The compressors read only when they print or list: `zcat`/`gzcat`/`bzcat`/`xzcat`
  always, `gzip`/`gunzip`/`bzip2`/`xz` only with a stdout, list or test flag. `sh`/`bash`/`zsh -c
  '<script>'` reads exactly when its script does (nesting capped at four levels); an `xargs -I` or
  `--replace` feeding such a script stays unknown, since file names would become code.
  allowlist prefix. An `unknown` verdict names the prefix (first two words of the blamed command)
  that "Allow as read" would record. `isReadOnlyBash` is `kind === 'read'`
- `isSafePlanModeRead(toolName, input, roots, allowlist)` — the plan-mode gate: `false` for
  `ALWAYS_ASK_TOOLS`; else `true` for `isSafeReadOnly`, a `Bash` command `isReadOnlyBash` accepts,
  a `PLAN_MODE_READ_TOOLS` member (`WebFetch`, `WebSearch`, `Agent`, `Task`, `Skill`,
  `ToolSearch`, `SendMessage`, `ListAgents`, the `Task*` todo tools), or an `mcp__*` tool whose own name (after the
  `mcp__<server>__` prefix) *starts with* a read verb (`read`/`list`/`get`/`search`/`view`) — an
  anchored check, unlike auto mode's looser substring match, so a write like
  `submit_diff_review` (contains "view") is not mistaken for a read
- `PermissionPrompt` (`PendingPlan`, `PlanLog`) — the plan card in the chat: title, preview, Open plan
  and Approve while it waits; a collapsed log row once answered. The full plan is `PlanPane` beside the
  chat on desktop, or over the chat on a phone (see Plan pane below).
- `withPlanFileText(data, planWrite)` — on the permission *request* event only, fills
  `data.input.plan` from the turn's last plan-file write when the inline argument is empty, and
  always sets `data.input.planPath` to that write's path when one is known (independent of which
  text won); a real inline `plan` always wins on text
- `computeDiff(tool)` — reused to resolve the plan-file write's post-edit text, including
  `Edit`/`MultiEdit` revisions reconstructed from the file snapshot
- `useFileContent(path, reloadKey?)` — fetches `planPath` over the `/file` route whenever the
  card is open; `reloadKey` forces a refetch on each reopen
- `planReplyDecision(input)` — pure helper; decides whether a typed prompt should be treated as
  a plan-mode deny, which pending request to answer, and the wrapped reason text — keep-planning
  when `permissionMode` is `'plan'`, a decline otherwise
- `DECLINE_PLAN_MESSAGE` / `declinePlanReason(body)` — the decline counterpart of
  `KEEP_PLANNING_MESSAGE` / `keepPlanningReason`, same `PLAN_REPLY_MARKER`, used when the user
  left plan mode while the card was pending
- `KEEP_PLANNING_MESSAGE` — shared reason prefix used by both the button and the typed-reply path; carries `PLAN_TALK_RULE`
- `PLAN_REPLY_MARKER` — the `"The user's message:\n"` marker separating that prefix from the
  user's own words; exported so `planReplyText` slices on it instead of re-declaring the literal
- `keepPlanningReason(body)` — `KEEP_PLANNING_MESSAGE` + `PLAN_REPLY_MARKER` + `body`; the single
  builder of a keep-planning deny reason, called by `planReplyDecision`, `formatPlanComments`'s
  `'refine'` arm, and `resolvePermission`'s queue fold
- `planCommentsBody(comments)` — the numbered `1. On "quote": note` list, with no surrounding
  wording; `formatPlanComments` and `resolvePermission`'s queue fold both build on it
- `takeQueuedPlanReply(meta, actor?)` — pulls the leading run of queue items authored by `actor`
  into a keep-planning deny (see [Data flow](#keep-planning-button-folds-the-queue)); leaves a
  paused queue or a foreign-authored row untouched, and keeps an attachments row in place with
  its text stripped
- `PermissionRequestData.denyMessage` — the deny reason, persisted on the resolution transcript
  event so it survives reload/restart and can be replayed or displayed later
- `PermissionRequestData.elicitation` — set instead of a tool call when an MCP server (not the
  model) is asking the user for something, in practice an OAuth authorization URL. The card this
  produces reuses every mechanism on this page (resolution provenance, resend replay, dedupe of a
  second answer) rather than a parallel pending-request channel; see
  [mcp-connections](mcp-connections.md)
- `PlanComment` — `{ id, quote, note }`; anchored by the selected text itself, never by an
  offset, because the plan markdown re-renders and the card re-reads the plan file from disk
- `normalizePlanComments(raw)` — the single validation gate a plan-comment list runs through
  (drops an empty-note entry, truncates `quote`/`note`, caps the list at 20); run server-side on
  the wire payload and by the web client before it ever sends one, the same role
  `normalizeAllowEntry` plays for guard entries
- `formatPlanComments(comments, mode)` — the only place the wording of a commented plan decision
  lives; `'refine'` is `keepPlanningReason(planCommentsBody(comments))`, `'approve'` states the
  count and applies-not-replaces framing over the same `planCommentsBody`
- `pushIntoLiveTurn(meta, text)` — the `pushTurnSafely(..., { intoLiveTurn: true })` call
  extracted out of `interjectQueued` so a second caller (an approved plan carrying comments) can
  reuse it without duplicating the `priority: 'next'` reasoning; see
  [turn-interjection](turn-interjection.md)
- `readPlanComments`/`writePlanComments`/`prunePlanComments` — `localStorage` drafts keyed by
  session id *and* `requestId`, so comments belong to the plan round they were written against
- `CommentablePlan` — wraps a rendered plan copy with select-to-comment (an `ActionIcon` at the
  selection, an overlay `Textarea`) and the highlight paint/hover-bubble machinery; rendered once
  for each mounted plan copy (the desktop pane, the phone screen), each its own instance. Selection capture
  listens on the document (not the plan wrapper), so a drag released outside the text still
  surfaces the icon
- `locateQuotes(root, comments)` / `flattenText(root)` — best-effort re-location of each comment's
  stored quote inside the currently-rendered plan text, for painting the highlight; a passage the
  agent has since rewritten simply isn't found, and its highlight is silently dropped

## Data flow

### Mode selection

`PERMISSION_MODES` (`web/src/lib/permissionModes.tsx`) feeds every picker directly — there is no
server round-trip for the mode list, unlike the model selector. The composer/settings segmented
controls use `PERMISSION_MODE_SEGMENTS`, a three-item subset (Plan, Assist, Full Auto) in its own
order; the workflow Selects use `permissionModeSelectData` (the same three, plus the step's current value
when it is legacy) + `renderPermissionModeOption`.

The chosen value is UI/storage-level only. `'auto'` is a client-and-guard concept: the SDK
session actually runs in `acceptEdits`, and the bridge guard decides per tool call whether to
auto-approve or prompt (see the `PermissionMode` doc comment in `shared/types.ts`). The guard's
exceptions to that per-call decision are a user-visible, editable list — the allowlist below.

`'bypassPermissions'` is bridge-enforced too, for a different reason: the worker always registers
a `canUseTool` callback, so the SDK's own bypass fast-path never runs and *our* handlers decide
every call. Both `handlePreToolUse` and `handleCanUseTool` carry a `bypassPermissions` branch that
auto-allows outright — placed after the `ALWAYS_ASK_TOOLS` and Lines-MCP-write returns, so those
two carve-outs still prompt, and before the guard, so bypass never pays for `assessToolCall`.
Without those branches `bypassPermissions` ("Full Auto") behaved exactly like `default` ("Manual").
`buildQueryOptions` also passes `allowDangerouslySkipPermissions: true` unconditionally — the SDK
requires it before it will accept the mode at all, and setting it at spawn is what lets a
*mid-session* switch to `bypassPermissions` take effect on the running query instead of being
rejected into a `worker.ts` `console.warn`.

### Resolution provenance

`handlePreToolUse` returns an explicit `permissionDecision: 'ask'` for any `ALWAYS_ASK_TOOLS`
call, in every permission mode, instead of merely skipping its own auto-allow branch — a bare
`continue: true` would let `bypassPermissions` (whose own branch sits right below it) or a
`settings.json` `permissions.allow` entry resolve the tool before `canUseTool` runs at all. That
explicit `'ask'` is the only thing keeping plan approval and clarifying questions in front of a
human under `bypassPermissions` ("Full Auto"). The same hook mirrors a model-initiated
`EnterPlanMode` into `meta.permissionMode = 'plan'`, the inverse of the mirroring
`resolvePermission` already does on approval, so a query restart respawns still gated.

Every site that resolves a permission request stamps `resolvedBy`, logs one `[permission] …`
line, and `resolvePermission`/`recoverOrphanedPermission` both bail out (logging "duplicate
answer ignored") when `findPermissionResolution` already has an answer for that `requestId` — a
second click, a second tab, or a stale card can no longer synthesize a second decision.
`findPermissionResolution` scans the transcript backwards so the newest resolution wins.

On a worker-restart resend, `handleCanUseTool` only replays a stored resolution for an
`ALWAYS_ASK_TOOLS` request when its `resolvedBy` is `'user'` or `'plan-reply'` (or absent, for
legacy transcripts) — a synthesized `'recovery'` or `'workflow-advance'` allow is not handed to
the SDK as a real approval; the request is re-asked instead.

### Guard allowlist and its sync review

A local change (permission card "Always allow", or a Settings add/remove) calls
`GuardAllowlist.add`/`remove`, which persists, fires `onChange`, and — unless a review is
currently pending — pushes the new blob to the storage server.

On connect/reconnect, `syncNow` pulls `/guard-allowlist` and calls
`guard.reviewRemote(pulled.guardAllowlist)` *before* pushing local state up. If the remote list
(after re-validation) differs from the local one, a review is staged and broadcast as
`guardAllowlistReview`; the entries themselves are untouched. `hello` also carries the current
list and any pending review, so a fresh page load or bridge restart shows the banner/modal
immediately rather than waiting on the next pull.

The user resolves the review by accepting (installs the remote list verbatim) or rejecting
(keeps the local list, but bumps its `updatedAt` so it now wins the storage row's
last-write-wins and gets pushed back over the remote one).

### What an allowlist entry covers, and what "Always allow" saves

`assessToolCall` splits a Bash line into its chained commands (`chainedCommands`: on `&&`, `||`,
`;` and line breaks — a line ending in a pipe is joined to the next first, so `curl … |` broken
onto a second line before `bash` still meets the pipe rule) and checks each on its own, read the
way the shell reads it: `ruleText` turns `${IFS}`, `$IFS` and an escaped space into a space and
drops quotes and backslashes, so `rm${IFS}-rf` and `r''m "-rf"` meet the rules written for
`rm -rf`. Dropping characters only ever adds matches — the safe direction for a deny-list — and
both steps are quote-blind for the same reason: a split inside a quoted string only adds a piece
to check.

The rules also read a line quote- and heredoc-aware, but only once a rule has already matched the
raw text. `splitShell` records, per word, whether its quoting is load-bearing (it holds a space, a
pipe, a glob or similar; `"-rf"` and `r''m` are not), and the rule is re-tested with those words and
heredoc bodies masked. A commit message, a grep pattern or inert heredoc text therefore stops
counting. Masking never applies to a command that runs its arguments (`COMMAND_RUNNERS` and
`RUNNER_SUBCOMMANDS`, e.g. `bash -c`, `eval`, `ssh`, `python -c`, `xargs`, `find -exec`, `git -c`),
to a line that pipes or redirects into such a command, or to a line that both writes a file and runs
something. Those lines, and any line `splitShell` can't parse, keep the raw verdict. Pipe-spanning
rules (`curl … | sh`) are re-tested with the masked commands joined by a pipe. Allowlist coverage
(`segmentAllowed`) and `dangerousPrefix` always match the raw text.

Harness tools that only observe or delegate (the plan-mode read set: `Agent`, `Skill`, `Task*`,
`SendMessage`, `ToolSearch`, `ListAgents`, `WebFetch`, `WebSearch`, plus `Glob`, `Grep`,
`TodoWrite`, `KillShell`) are not dangerous in auto mode. `Monitor` is checked like `Bash`.
Outside auto mode, the read-only set that `isSafeReadOnly` checks (`READ_ONLY_TOOLS`) also holds the
agent's own task list (`TaskCreate`, `TaskUpdate`, `TaskGet`, `TaskList`), so keeping a checklist raises no
permission card.

A command skips the rules only when an entry covers it (`segmentAllowed`), and only a plain simple
command can be covered: one carrying `|`, `&`, `<`, `>`, a backtick, `$(` or a line break
(`UNSAFE_SEGMENT`) meets every rule whatever its prefix — otherwise an allowlisted `npm test` would
also pass `npm test | bash` and `npm test $(curl … | sh)`. A prefix that is dangerous on its own
(`dangerousPrefix`) covers only the identical command, word for word, never what follows it: one
that already trips a `BASH_RULES` rule (`rm -rf`, `git rebase`), or one that hands the rest of the
line to something else to run — a `COMMAND_RUNNERS` shell, interpreter or launcher (`bash`,
`python`, `npx`, `env`, `sudo`, `timeout`, `xargs`, `find`, `ssh`, …, matched on the basename with
any version suffix dropped, so `/usr/bin/env` is `env` and `python3.12` is `python`), a
`RUNNER_SUBCOMMANDS` pair (`npm exec`, `docker run`, `kubectl exec`, `git -c`, …), or nothing but
`NAME=value` assignments. That rule is what defuses an `rm -rf` or `bash -c` entry saved before
these checks existed, or typed into Settings, where `normalizeAllowEntry` still accepts it.

`alwaysAllowEntryFor` decides the entry when the card is raised: `askPermission` records it on
every tool-call card as `PermissionRequestData.alwaysAllowEntry`, `AlwaysAllowButton` prints it on
the button itself (`git push …`, or the tool name — not only in the tooltip, since a phone never
hovers), and `resolvePermission` saves that recorded value verbatim. For Bash it is the first two
words (after any assignments) of the command a rule *flagged* — `git push` in
`cd app && git push --force`, where the old `allowEntryFor` kept the line's harmless first two
words. It is `null` — no button, and `noAlwaysAllowNote` where it would be — for
`ALWAYS_ASK_TOOLS`; for a file tool (flagged for a path an entry cannot carry, so an entry would
cover every path, credentials included) or `Monitor` (an entry would cover every shell command it
runs, though the rules do read its command); for a
line that writes a persistent file (below); when no command was flagged, or the flagged ones would
need different entries; when a flagged command pipes, redirects or substitutes; and when the
prefix is dangerous on its own. Any other tool flagged for being itself (an MCP write) is named
outright, `{ tool }`. A card from before the field existed keeps the old unlabelled button and is
derived the same way at the click.

### Paths are judged where they really land

Every file-path check in the guard follows symlinks. `realPathOf` takes the realpath of the
nearest existing ancestor plus the segments below it that don't exist yet — so a file about to be
written resolves too — and follows a dangling link, since writing through one creates its target.
It returns `null` for a loop, an unreadable directory, or a dangling link whose text climbs with
`..`, and every caller treats `null` as outside. `isRealInside(dirs, target)` requires the target
inside a dir both as written and at its real location, measured against each dir's own realpath so
a root behind a link (macOS's `/var` → `/private/var`) still contains its files; a path that climbs
with `..` never counts. `assessToolCall`'s out-of-root branch runs on it (and its credential check
on both the written and the real path), so a link inside the project that points out escalates
like the file it reaches. A blanket file-tool entry no longer covers a write it can't place
either: through a climbing `..` or a link that can't be followed, it asks ("Writes through a path
whose real location can't be confirmed").

`isPlanPath` is stricter about where a plans directory may really be. `~/.claude` itself may be a
link (a dotfiles manager's), but neither `plans` directory counts if it is a link to somewhere
else, and nothing below a project root may be one: git tracks symlinks, so a cloned repo — or an
earlier auto-mode turn — could aim `.claude` or `.claude/plans` at the project's source and turn
every edit there into a plan write that never asks, plan mode included. A link planted inside a
plans directory is not a plan either.

### Files that run code later

`PERSISTENT_FILES` names the files whose contents run after this turn, under whatever mode comes
next: Claude Code settings and hooks (`.claude/settings*.json`, `.claude/hooks/`), MCP configs
(`.mcp.json`, `.claude.json`), git hooks and config (a worktree's `.git` pointer file, `hooks/` and
`config` under any `.git` — submodules and worktrees included — `.gitconfig`,
`.config/git/config`, `.husky/`), shell startup files, and `.ssh/`. `persistentFileReason` matches
them case-insensitively, as written and where a link lands (`~/.zshrc` is often a link into a
dotfiles repo; an innocent name can link to a git hook).

- **Auto mode.** `assessToolCall` checks an `Edit`/`Write`/`MultiEdit`/`NotebookEdit` right after
  `isSelfWorkerSource`, ahead of the blanket-entry short-circuit, wherever the file is — a project
  root included. A Bash line gets the same ahead of `segmentAllowed`: `persistentShellWrite`
  collects every write target on the line — output redirects (`>`, `>>`, `>|`, `&>`, `2>` …, but
  not a descriptor duplication like `>&2`) and the file operands of `FILE_WRITERS` (`tee`;
  `cp`/`install`/`ln`/`rsync`/`scp`, including each source's name inside a destination directory;
  `mv` sources and destination; `dd of=`; `sed -i`; `perl -i`; `curl -o`; `wget -O`) wherever they
  sit, the quoted script of `bash -c` included — resolving relative targets from wherever a chained
  `cd` left the line and from the primary root, and `~`/`$HOME` to the home directory.
  `gitConfigChange` counts a `git config` that writes (anything but a `--get`-style, `--list`,
  `get`/`list` or lone-key read) and a one-off `git -c`, `--config-env` or `GIT_CONFIG_*` setting
  outside `HARMLESS_GIT_CONFIG` as the same act, since config can define an alias, hook path,
  pager or helper that runs a program. An allowlisted `echo`, `cp` or `git` never disarms any of
  it.
- **Every other gated mode.** `handlePreToolUse` returns `permissionDecision: 'ask'` with the
  reason for a file-tool write to one of them, after the plan-mode checks: the CLI's own
  `acceptEdits` (or a `settings.json` allow rule) would otherwise accept an in-project edit with
  nobody asked. `bypassPermissions` returns before this branch and is unaffected.
- **Plan files.** `isSafePlanWrite` never covers one, so a git hook or settings file inside a plans
  directory (a user may keep plans in a repo) reaches a card instead of auto-approving.

### An answer approves the call that was asked about

`resolvePermission` rebuilds what an answer may change from the bridge's own record of the card
(`findPermissionRequest`) rather than taking it off the wire: nothing, except an allowed
`AskUserQuestion`'s answers — narrowed by `questionAnswers` to the recorded questions' own text,
string values only, each capped at 10,000 characters — re-attached to the recorded input. Every
other client `updatedInput` is dropped, so the SDK runs the input the card showed (an approval of
`ls` cannot come back as `curl … | sh`), and the rebuilt input is what the resolution event
persists, so a replay after a bridge restart cannot reintroduce what the live answer refused.

"Always allow" and "Allow as read" are not answers but writes to the owner's allowlist, for every
future session. `permissionAnswerFor` drops both from a guest's `permissionResponse`, leaving the
one-off approval, and `PermissionCard` hides both buttons from a guest (`useIsGuestOnSession`)
rather than offer what the click cannot do.

### Plan-file auto-approve

`handlePreToolUse`/`handleCanUseTool` check, outside `auto` and `bypassPermissions` mode:
`isSafeReadOnly(...) || isSafePlanWrite(...) || (permissionMode === 'plan' && isSafePlanModeRead(...))`
→ if any is true, auto-approve (same `resolution: 'allow', auto: true` transcript event and
`permissionDecision: 'allow'` / `{ behavior: 'allow' }` return used by the existing
observation-only path) instead of prompting. The `isSafePlanModeRead` branch is plan-mode only and
skipped for a codex session (`isCodexSession`) — codex's own plan mode is already a read-only
sandbox, so anything reaching these handlers there is an escalation the sandbox couldn't satisfy,
and should stay the user's call rather than being auto-approved as if it were an ordinary read.
The optional AI read check below can also approve an unrecognised `Bash`/`Monitor` call here.

Separately, `resolveWorkspacePath` (used by the `file`, `tree`, and `find` request routes) first
checks the requested path against every project root and session cwd, as written and once
symlinks are followed (`isRealInside`); if that fails, it additionally allows the path — for the
owner, never a guest — when `isPlanPath` holds for any of the user's session cwds (which also
covers the cwd-independent `~/.claude/plans`). Everything downstream of that resolve — the
`MAX_FILE_BYTES` cap, binary rejection, auth — is unchanged; `tree` and `find` inherit the same
widening since they share the same resolver.

### Plan-mode write rejection

With `UserUiSettings.planModeRejectWrites === true`, a plan-mode call that the read-only branch
above didn't approve *and* that `planModeVerdict` recognises as a write is denied automatically
instead of parking on a card. `planModeVerdict` is `classifyPlanBash` for `Bash`; a write for
`Edit`/`Write`/`MultiEdit`/`NotebookEdit` (unknown rather than a write when the file lands under a
temp directory and not in the project, as Bash temp-only writes already are) and for an `mcp__*` tool
whose own name starts with a change verb (`create`, `save`, `delete`, `use`, …); unknown for
everything else. An unknown call
is never rejected: with the setting on the hook returns `permissionDecision: 'ask'` (so a
`settings.json` allow can't pass it silently) and the card carries `planRead` (the reason, plus
the `Bash` prefix). Codex sessions keep rejecting every non-read plan-mode call. The check lives
in *both* permission handlers, not only `canUseTool`:

- `handlePreToolUse` checks it right after the read-allow branch, skipping `ALWAYS_ASK_TOOLS` and
  `EnterPlanMode` (denying the very call that just mirrored the session into plan mode would leave
  `meta.permissionMode` out of step with the CLI). It returns `permissionDecision: 'deny'` with
  `planModeRejectMessage(reason)` — which names what made the call a write, so the model can
  rewrite instead of guessing — and records the rejection via `recordAutoDeny` (the
  deny twin of `recordAutoAllow`, skipped on a resend the same way).
- `handleCanUseTool` repeats the same check as a fail-closed backstop, placed after the Lines-MCP
  read-allow branch so a Lines *write* (`save_step`, `update_workflow`, …) is rejected too — plan
  mode is read-only, and a saved workflow outlives the session and is visible to other users.

The hook check exists because a `settings.json` `permissions.allow` entry (e.g. `Bash(npm:*)`)
resolves *before* `canUseTool` ever runs — the same reasoning that already put the
`ALWAYS_ASK_TOOLS` 'ask' branch in the hook rather than relying on `canUseTool` alone.

`recordAutoDeny` writes `resolution: 'deny', auto: true, resolvedBy: 'plan-readonly', denyMessage`
(and the write reason as `guardReason`, shown on the expanded card) to the transcript, so the rejection is visible there exactly like every
other resolution, distinct from a human-clicked deny.

The card stays reviewable: a resolved `PermissionCard` (any tool except the plan and question
cards) shows a one-line summary of what was asked after its badge — the first line of a Bash
command, the file path of a write/edit, or the URL/query of a web call — and expands to the
original request (command, edit preview, JSON). An auto-denied card adds a note that plan mode is
read-only and names the setting that turns the rejection off. The expanded view never carries
action buttons, and an item persisted without its input has nothing to expand.

### Kubi design files

The agent writes Kubi's design files under the repo's `.kubi/` folder (component definitions,
fixtures, mocks, proposals) in plan and default mode without a card, when the write is safe
(`server/src/kubiWriteSafety.ts`). `Write`, `Edit` and `MultiEdit` qualify, and so does a codex
`ApplyPatch`, file by file: each file is judged on the content the patch would leave, with the
patch applied strictly to the file as it is now. A new file and a write over an existing one are
judged the same way. A delete, a move, a second change to the same file in one patch, or a diff
that does not apply to the file as it is always asks. The path must stay
inside `.kubi/` after resolving links, dangling links included. The file must be a design type
(`.tsx`, `.ts`, `.jsx`, `.js`, `.css`, `.scss`, `.json`, `.svg`, `.md`), not hidden, and not a
settings file (`sync.json`, `package.json`, `tsconfig*.json`, build tool configs). For code types,
the file as the write would leave it (an edit applied to the current file) must not reach the
machine: no `require`, dynamic `import()`, Node built-in imports, `process`, the global object,
`eval`/`Function`/prototype access, network APIs, decoded or escaped strings, or string-built
property names. The reason is that kubi-connect evaluates `.kubi/` definitions in Node with a real
`require` on every rebuild. Anything else, and every app file, keeps its normal gate, including
plan mode's write rejection (and, while designing, the refusal of app writes in Design mode). It needs the Kubi design feature enabled
(see [kubi-design-pane](kubi-design-pane.md)). A flagged `.kubi` write is never rejected by plan
mode: it goes to the AI judge as a design write (judged on its content only), and otherwise to the
user with the flag as the card's `askReason`.

### Design mode (Plan sub-mode)

Design mode is a sub-mode of plan for designing in Kubi (see [kubi-design-pane](kubi-design-pane.md))
before any plan exists. It is a flag on the session, meaningful only in plan mode with Kubi enabled,
on either engine. The session's mode stays `plan`, so every Lines gate keyed on the mode keeps
working. The Claude CLI runs in its default mode instead, so its plan-mode reminder no longer forces a
question or plan card at the end of each turn. A codex session runs its turns in codex's default
collaboration mode while designing, and the next turn after Settle plan is planned again.

Without the CLI's plan-mode block, Lines' own hook decides while designing:

- an app-file write is refused with the design message, whatever `planModeRejectWrites` says;
- an unrecognised call asks the user;
- a safe `.kubi/**` design write, a plan-file write and reads pass as before; a flagged `.kubi/**`
  write goes to the judge or the user;
- no path ends in a bare continue, so a `settings.json` allow rule cannot pass a write.

Design mode starts when the answer to the opening "Design it in Kubi first" question resolves, or
from the composer's Design toggle. The mode change reaches the CLI only after that answer has been
sent, and waits while another permission card is open. Matching is `picksKubiDesign` in
`shared/kubiDesign.ts`, on the answer text: any answer that names Kubi, so the follow-up after the option
("Design it in Kubi first, A few directions") starts it too, and "Skip, implement" does not. A
reworded option may miss it; the toggle is the fallback.

It ends on Settle plan (composer toolbar, phone mode menu, or a parked workflow plan step), when the
agent calls EnterPlanMode, when the session moves to another mode, and when a plan is approved.
Settle sends a prompt asking for the plan that implements the chosen design; the prompt queues or
steers like any other.

While designing, every prompt carries a design note that the transcript does not show, and a plan
does not open beside the chat by itself (its card and the Plan toggle stay). In a workflow
plan step, a reply parks the step rather than advancing it; see
[workflow-step-lifecycle](workflow-step-lifecycle.md).

Separately, a question card does not take keyboard focus while an iframe (the Kubi canvas) has
focus, so typing on the canvas is not interrupted.

### Why a card asks (`askReason`)

Every card the bridge raises leads with one sentence saying why it asks (`askReasonFor`): the AI
judge's doubt ("The AI judge wasn't sure: …"), then a flagged Kubi design file, then the mode's own
rule ("Manual mode: every file change waits for you", "Plan mode only reads, and this would change
a file"). None when the guard or plan mode's read check already says why, or for question cards.
The call's input (a file's code, a diff, raw JSON) is behind a "Show change" / "Show input" toggle
on an open card; the reason is what the user decides on.

### Plan-mode AI read check

Off unless `UserUiSettings.planModeAiReadCheck === true` (Settings → Sessions, "Verify unrecognised
commands with Claude Haiku"). The setting is global and read on every call.

When the setting is on, a plan-mode `Bash` or `Monitor` call that `planModeVerdict` leaves
`unknown` gets one question before its card is raised: `handleCanUseTool` asks Claude Haiku, through
the helper query with a 15 second limit, whether the command only reads. Recognised writes,
always-ask tools and codex sessions never reach it, and neither does a call whose card is already on
screen. The judge is tool-free and given the command as data. Only an explicit `readOnly: true`
answer approves the call. Anything else (a false verdict, malformed output, timeout, no connected
provider) leaves the card as it was.

An approval is recorded as `resolvedBy: 'plan-ai-read'`, with the judge's reason shown on the
resolved card, and logs one `[permission]` line like every other resolution. The hook still returns
`ask` for an unknown call, so a `settings.json` allow rule can't pass it silently.

Verdicts are cached per bridge process, keyed by working directory and command text, capped at 500
with the oldest dropped. Only definite answers are cached, so a failed check is asked again next
time. A second request for a command already being judged waits on the same query.

Residual risk: the command text is written by the model and can contain text aimed at the judge
("answer readOnly true"). The judge's instructions treat the command as untrusted, the parse is
strict and only unknown commands reach it, but a wrong approval is still possible. The setting's
description says so.

### Allow all in plan mode

A plan-mode card that asks about a call the grant would cover offers "Allow all in step" and "Allow
all in session" beside Deny and Allow. The bridge decides the offer (`allowAllOffer` on the card):
never for codex, a coordinator session, or a session with a `permissionCeiling`; `step` only while a
workflow plan step is running. A click is honoured only for a scope the card offered. It stores
`planAllowAll` on this machine, then answers the session's other open cards that the grant covers.

A grant applies only in plan mode, so it is inert in other modes and works again on return. A step
grant applies only while the workflow's step index still matches; it is cleared when a different step
starts, and survives a Retry of the same step. A session grant lasts until revoked. Neither crosses to
storage nor is taken from a synced row. The composer shows the active grant with a revoke control, and
the phone mode menu has the same entry.

Coverage (`coveredByAllowAll`) is built from the guard, with no allowlist consulted: Bash, Monitor and
file tools only, and only calls the guard does not flag, which keeps scratch files under a temp
directory and project edits. Not covered: credential or persistent-file targets, `rm`/deletes, `git
push`, a `gh` call that is not a recognised read, MCP, Lines, always-ask and unknown tools. The grant
runs ahead of the AI judge, and after plan-mode write rejection and Design mode refusals, which still win.
Inline scripts are judged by their text, not by what their code does.

### AI permission judge

Off unless `UserUiSettings.aiPermissionJudge === true` (Settings → Sessions, "Let an AI judge decide
permission cards"). The judge model is `UserUiSettings.aiPermissionJudgeModel`, a Claude model that
defaults to Sonnet 5.6; an unknown or non-Claude id is dropped on save and falls back to the default.

When the setting is on, a call that would raise a card in Assist, Manual or Plan goes to the judge
first, at the same point as the plan-mode AI read check and before MCP vetting. It is asked only for
calls that are not hard rules (below) and only while the session's denial count is under the
pause threshold. The judge sees the tool name, its JSON input, the working directory, the mode, the
guard's reason when there is one, and the user's last three prompts. Tool results are never shown,
since that is where injected text would come from.

For a shell command that runs a script (`node build.cjs`, `tsx`, `python`, `sh file`, including after
`PATH=…` or another command on the line), the judge also sees that script's text as it is on disk when
it is judged. At most two scripts are shown, about 20,000 characters in all. The text is marked as
untrusted data, like the call itself. A script is shown only when it resolves inside the session's
roots or a temp directory once links are followed, and it is not a secret-bearing file (`.env`, keys,
credential names) nor a call the hard rules keep from the judge. Anything else is named in the prompt
with its reason (outside the project, may hold secrets, too large, not found, not a regular file, or
written by the same line), so the judge knows what it did not see. Inline code (`-e`, `-c`) is already
on the line and needs no file.

The verdict is read strictly. Only `{"safe":true|false,…}` counts; anything else (malformed,
non-boolean, timeout, no provider) raises the card, so the failure mode is always a human prompt.

- `safe` allows the call with no card. It is recorded as `resolvedBy: 'ai-judge'`, with the reason
  shown on the resolved card.
- `unsafe` denies the call. The agent receives the judge's reason and is told to try a safer
  approach or ask the user in text. It is recorded as a `'ai-judge'` deny.
- Three consecutive judge denials pause the judge for the session. Its next card shows "AI judge
  paused after 3 denials" and the judge resumes after the user answers any card. A judge allow also
  resets the count.

Hard rules never reach the judge, and their cards stay with the user in every mode: always-ask
tools (`AskUserQuestion`, `ExitPlanMode`), MCP elicitations, `add_mcp_connection`,
Lines MCP write tools, writes to files that run code later (hooks, settings, git hooks and config,
MCP config, shell startup files), credential paths, sessions with a `permissionCeiling` (a recipe's
run), codex sessions (their approval path differs), and a card already on screen. In plan mode a
call the plan check recognises as a write is also excluded, so the judge can never approve a write.
Its plan-mode prompt asks whether the call would change project files, git, a remote or system state;
scratch files under a temp directory and in-memory builds, local preview servers and headless browsers
serving the request are safe. A file write under a temp directory therefore reaches the judge in plan
mode, where a project edit does not.

Only `safe` verdicts are cached per bridge process, keyed by mode, working directory, tool, stable
input JSON and, when scripts were shown, a hash of their text. An edited script is therefore judged
again. The same cap as the plan read check applies. An `unsafe` verdict is never cached,
since the user's prompts can change the answer.

Residual risk: the tool input is written by the model and can contain text aimed at the judge. The
hard rules keep the most dangerous targets with the user, and the setting's description says a
wrong approval is possible. A shown script can carry text aimed at the judge too; it is limited in
size and to project and temp files, and the hard rules run first. A script can still call other files
the judge does not see, and it can change between the judgement and the run. The hash narrows that gap
but does not close it.

### Risk colour on permission cards

The allow button is coloured from a fact the bridge sends with the card, `PermissionRequestData.risk`:
`destructive` (red) when the call deletes or discards something, `caution` (amber) when the guard, plan
mode, the AI judge or a trust check has a doubt. `null` is plain. The bridge sets it in `permissionRiskOf`
(`server/src/sessions.ts`) from `commandDeletes` (`autoGuard.ts`) for shell calls and from `mcpToolDeletes`
(`shared/types.ts`) for tool names. A card with no `risk` field falls back to the same facts in
`permissionRisk` (`web/src/lib/askLog.ts`). It only colours: it never changes the decision.

### Plan review card

`buildTranscript` tracks the current turn's last edit-tool call whose file path matches
`isPlanFilePath` in two accumulators: `lastPlanWrite` (reset every `user`/`workflow` boundary)
and `sessionPlanWrite` (never reset). When an `ExitPlanMode` permission *request* event arrives,
`withPlanFileText` is given `lastPlanWrite ?? sessionPlanWrite` — a same-turn write still wins,
but a request whose `ExitPlanMode` lands in a later turn than the write falls back to the
session-wide value instead of finding nothing. It resolves that write's text via
`computeDiff(...).after` for the captured snapshot and copies the write's file path onto
`data.input.planPath` regardless of which text won; the *resolution* event only stamps
`resolution`/`denyMessage` onto the already-built item, so the stitched text and path survive.

`PlanApproval` renders open (`expanded = true`) while pending; once `resolution` is set it
collapses to its log row. The header is a click target (chevron + collapsed headline)
that re-expands the card at any time. Whenever the card is open (`expanded || focus`), it calls
`useFileContent(planPath, reloadKey)` against the bridge's `/file` route; a false→true
transition of "open" bumps `reloadKey` so reopening always refetches. The captured `plan` text
renders immediately (no empty flash) and the live `content` swaps in on arrival; a fetch failure
(deleted plan, 403) silently keeps the captured text. When resolved and the live content differs
from the captured text, a dimmed "updated since approval" hint renders next to the resolution
badge.

### Typed reply as "keep planning"

`userPrompt` calls `planReplyDecision` with the session's status, `pendingPermissionTool`, the
live pending permission ids, and the transcript. A match resolves the identified `ExitPlanMode`
request through the same `resolvePermission` path the button uses (not a bulk deny), with the
reason built by `keepPlanningReason(text)` — `KEEP_PLANNING_MESSAGE` plus the `PLAN_REPLY_MARKER`
prefix around the user's text. `resolvePermission` (and `recoverOrphanedPermission`, for the case
where the original query already died) persist `denyMessage` on the `permission` resolution
event. A restart-resend of the same request replays that persisted `denyMessage` instead of a
generic denial string. The web transcript merge copies `denyMessage` from the resolution event
onto the existing card, and `PlanApproval` shows it as a quoted reply under a `kept planning`
badge (`planReplyText` slices the message on the exported `PLAN_REPLY_MARKER` constant, rather
than a re-declared copy of the literal).

`keepPlanningReason` and `planCommentsBody` (both in `shared/types.ts`) are the single builder and
single body-formatter every keep-planning deny goes through — the typed-composer path above, the
"Refine with comments" path (`formatPlanComments(..., 'refine')`, now `keepPlanningReason(planCommentsBody(comments))`),
and the button's queue fold (`takeQueuedPlanReply`, next section) all call them rather than each
assembling the wording inline.

### Talking about an open plan

A question about a plan that is not approved yet is answered as chat text, and the plan file is left alone.
A change is made only when asked, and then the agent calls `ExitPlanMode`. The wording lives in one shared
rule, `PLAN_TALK_RULE`, which `KEEP_PLANNING_MESSAGE` carries on every answer to a plan card. The Keep planning
button sends that message with no words of the user's, so it also tells the agent to wait for a message.

Normal prompts sent while an answered plan is still open carry `PLAN_TALK_PROMPT`: the same rule, plus that
"update the plan" means put in what was agreed since and call `ExitPlanMode`. `answeredPlanOpen(meta, events)`
decides it: the newest plan was answered with a message, and the session is still in plan mode, not designing.
`SessionManager.hasAnsweredPlan` wraps that check across providers. The note rides the prompt the way
the Design note does, so the transcript does not show it, and a slash command gets none.

Two older wordings still count as a keep-planning reason: `LEGACY_KEEP_PLANNING_ANSWER_MESSAGE` (the one before the rule)
and `LEGACY_KEEP_PLANNING_MESSAGE`. `isKeepPlanningReason` accepts all three, so saved cards keep their badge.

### Switching mode while a plan is pending

While an `ExitPlanMode` card is live (`waiting-permission`, `pendingPermissionTool ===
'ExitPlanMode'`, and the request is in the live pending map), `setPermissionMode` records the pick
in meta (the pill moves, synced as usual) but sends nothing to the CLI. Pushing a mode into the CLI
while its `canUseTool` request was pending left the turn spinning until Stop. The CLI stays in
plan mode; "meta mode is not `plan` while a plan card is live" is the whole deferred state, with
no extra field. How the card is then answered decides what happens to the pick:

- **Approve** — implements in the picked mode (`'auto'` only when the meta mode is still
  `'plan'`), capped by `permissionCeiling`; the same rule applies on the orphaned-approval
  recovery path and the codex plan review. A configured workflow plan step still gates and
  advances as before.
- **Typed reply** — declines rather than refines: the deny reason is `declinePlanReason(text)`
  (with attachments, `DECLINE_PLAN_MESSAGE` plus a note, the message queued as today). Only after
  the deny is resolved is the picked mode pushed to the worker, so the CLI has its tool result
  before the mode changes. The same turn continues in the picked mode.
- **Keep planning** button (`source: 'user'` deny) — meta goes back to `'plan'`; nothing is
  pushed, since the CLI never left plan mode.
- **CLI cancels the card** (`handleRpcCancel`) with the query still alive — the pick is pushed
  then. A closed query needs nothing: the next spawn reads `meta.permissionMode`.

Codex sessions are unaffected (their mode binds at thread start and nothing is pushed live).

### Keep planning (button) folds the queue

The button's deny (`source: 'user'`) reaches the *same* stranding the typed-reply's attachments
branch does: a keep-planning deny is a `tool_result` answered inside the live turn, never a turn
boundary, so `maybeFlush` — which only fires once the session settles to `idle`/`done`/`error` —
never opens on it. A message queued before the card appeared (typed while the turn was merely
`running`) would otherwise sit stranded until the plan is finally approved and the whole turn
completes.

`resolvePermission` closes that gap by calling `takeQueuedPlanReply(meta, actor)` before building
the deny reason, whenever the resolved request is `ExitPlanMode`, the answer is a deny, and
`source === 'user'` (a button click or any other user-sourced deny — not `'plan-reply'`, which
already carries its own text, and not the workflow plan-step gate, which only denies on an
*allow*). `takeQueuedPlanReply`:

- Returns `[]` immediately for an empty or `queuePaused` queue — a paused queue is a guest's
  prompt held for the owner and is never auto-released by someone else's click.
- Walks the queue from the head, folding text from the leading run whose `item.actor?.userId`
  matches the clicker's (`undefined` on both sides means the machine owner) — the same comparison
  `editQueued` already uses. The first foreign-authored item stops the walk, so a collaborator's
  queued words are never re-attributed to whoever clicked, and a guest's row is never released by
  the owner's click.
- An item with attachments has its `text` folded but its row kept (with `mentions`/`draft`
  cleared) rather than removed, since attachments can't ride a `tool_result` either; that row
  still delivers in its place once the turn does settle. The walk stops there.
- Calls `upsert` before returning whenever it changed anything, so no client ever renders a queue
  row the model has already been handed.

`resolvePermission` joins `planCommentsBody(comments)` and the folded text (in that order) into
one `keepPlanningReason(...)` body. An empty queue and no comments leaves `denyMessage` exactly as
the caller passed it — the identity path every existing deny assertion (including the codex bare-
deny branch in `reviewCodexPlan`) depends on.

### Plan comments

Comments are drafted client-side only: `CommentablePlan` writes each one to
`readPlanComments`/`writePlanComments` on every change, keyed by session id and `requestId`, so a
card that unmounts and remounts (the transcript windows its tail) never loses a half-finished
review. Nothing syncs a draft between viewers before it is sent — each reviewer sees only their
own drafts until they click one of the two buttons.

Clicking either button sends `permissionResponse` with `planComments` attached (only when the
list is non-empty; with zero comments the message is identical to before this feature). The
server re-validates with `normalizePlanComments` — the client's list is never trusted — and, since
`permissionResponse` is gated on `approvePermissions` while a text channel to the model is a
`prompt`-cap concern, drops the comments (keeping the approve/deny itself) unless the actor also
holds `prompt` and does not carry `promptNeedsApproval`.

`resolvePermission` then branches on the resolved tool and mode:

- **Workflow plan-step gate:** the comments are appended, formatted via
  `formatPlanComments(comments, 'approve')`, onto the gate's existing deny message ("do not
  implement — end your turn"). No interjection: the turn is ending so the workflow can advance,
  and a pushed message would land in a turn with nothing left to steer.
- **Ordinary allow (Approve with comments):** the resolve stays a real `{ allow: true }` — the
  SDK's allow arm has no message field, only deny carries text. If `canInterject(sessionId)`
  holds (the same gate [turn-interjection](turn-interjection.md) uses: a running, non-compacting,
  non-rewinding turn on a query this bridge knows it spawned, with the worker link open now), an
  `'interject'` transcript event is written and `pushIntoLiveTurn` delivers
  `formatPlanComments(comments, 'approve')` into the turn the approval just started — synchronous
  with the resolve, before the CLI has round-tripped the model. If `canInterject` is false (the
  turn already settled, or the worker link is down), the text is staged as an ordinary queued
  prompt instead (the same shape `userPrompt` uses) and delivered as the next turn, never dropped.
- **Deny (Refine with comments):** the deny reason is built server-side from
  `formatPlanComments(comments, 'refine')`, discarding whatever `denyMessage` the client sent, so
  "Refine with comments" and a typed composer reply read identically to the model. Reusing the
  `KEEP_PLANNING_MESSAGE` prefix and the `"The user's message:\n"` marker means `planReplyText`
  renders the comments back on the resolved card with no client-side special case.

  This stored `denyMessage`, and an `AskUserQuestion` resolution's `answers`, are also the source
  a **Retry** re-sends if the turn fails before the answer reaches the model — neither ever
  produces a `'user'` transcript event, so without this a Retry would re-send whatever opened the
  turn instead (a whole workflow step's rendered prompt, on a planning step). See
  [turn-recovery](turn-recovery.md#retry-re-sends-the-newest-human-input-not-just-the-turns-opening-prompt).
  This is deliberately a read-side fix: writing a `'user'` event when a card is answered would open
  a new turn boundary and corrupt turn-scoped bookkeeping (`collectTurns`, `permissionWaitMs`), so
  that path stays exactly as described above — no wire, store, or emitted-event change.

The plan body paints each comment's quote back onto the rendered text using the CSS Custom
Highlight API (`::highlight()` in `web/src/index.css`) rather than by injecting a `<mark>`
wrapper: a `Highlight` is a set of `Range`s held outside the DOM, so it survives the plan
markdown's own re-renders (on mount, and on every live re-read of the plan file) with nothing to
reconcile. `locateQuotes` re-finds each quote by whitespace-collapsed string match on every
re-render (via a `MutationObserver`); a quote the agent has since rewritten simply isn't found,
and only its highlight is lost — the comment itself still shows in the list and still reaches the
model. Hovering a highlighted passage is hit-tested geometrically against the `Range`s'
`getClientRects()` (a `Range` has no box and receives no native hover), and pops up the comment's
note in a small bubble with the same edit/delete actions the list row has.

Hover only highlights. Neither hovering a list row nor a highlighted passage scrolls the plan;
clicking a list row scrolls its passage into view (nearest edge, so an already-visible passage
doesn't jolt), and only in the copy the user is looking at — the plan pane on a desktop, the full-screen
plan on a phone.

### Plan pane

The plan opens beside the chat, the way the Design pane does, and the chat stays one tree whether the
pane is open or not. Two toggles sit where Design's is: **Plan** shows once the session has a plan and
opens the latest; **Design** keeps its own rule. Pressing the open one closes it, pressing the other
switches straight over. The pane's footer holds the decision: **Approve** for a waiting plan, with
**Send N comments** when comments exist; **Settle plan** under the Design canvas while the session is
designing. Typing a message keeps planning, so there is no Keep planning button.

- **Versions.** A "Latest" menu lists the session's plans, newest first, as Waiting, Approved, Replaced
  or Declined. Older ones are read-only with "Back to latest". Only the latest re-reads its plan file.
- **Auto-open.** A newly arrived plan opens by itself only on a desktop, in a focused window, outside
  Design mode, and if the user has never closed a plan in that session (`lib/planFocus.ts`). Opening one
  by hand does not turn auto-open back on. Approving closes the pane without counting as a close.
- **Saved state.** The open pane (plan or design) and the "user closed a plan" flag are kept per session
  in this browser, so they survive a reload and a session switch.
- **Approve later.** A plan answered with a message ("keep planning") can still be approved, when the
  bridge reports `BridgeInfo.planApproval` (`approvePlan` message). The server accepts only the newest
  such plan, in plan mode and not Design mode. A parked workflow plan step advances rather than
  implementing in place. Without the flag the web app offers Approve only while the card is pending.
- **Ask.** Selecting a passage and pressing Ask attaches it as a quote above the session composer; it
  goes with the next message. Comment works as before.
- **Phone.** Nothing opens by itself. A waiting plan is docked above the composer with Open plan and
  Approve; the full-screen plan has Reply, which returns to the message box.

### Plan side-chat (legacy)

The web app no longer asks side questions: questions go to the session's chat instead. The server
side below stays for older clients, and questions asked before the change are read in a read-only list
on their plan's card. The rest of this section describes that server path.

A question about a pending ExitPlanMode card is answered by a side query on the bridge, not by the
live turn. The web client sends `planChatAsk` (text, optional highlighted quote). `index.ts` checks
the actor holds `approvePermissions` and not `promptNeedsApproval`, then `SessionManager.askPlanChat`
checks the card is still pending and that no other question on it is in flight.

The first question forks the CLI conversation with `forkSession`, anchored on the last main-thread
assistant message before the ExitPlanMode `tool_use` (`planChatAnchor`). The anchor is inclusive, so
the dangling tool call stays out of the fork. The first prompt carries the plan text, because the
fork ends before the card's call. Later questions resume the same fork. After a bridge restart the
fork id is recovered from the newest answer in the transcript, so no second fork is made.

The side query (`runPlanChatTurn`) runs with plan-mode read rules. A call is allowed only when
`planChatToolDecision` accepts it, and the same decision runs both in a PreToolUse hook (which
precedes settings allow rules) and in `canUseTool`. The write tools are in `disallowedTools`, except
when the card has a plan file (`planChatPlanFile`: the newest Write or Edit into a plans directory
before the card, subagent writes included). Then Write and Edit come off that list, and the decision
allows them only on that exact file, and only when `isPlanPath` confirms it is a real plan directory
under the session's roots. Every other write, MultiEdit and NotebookEdit stays denied. An inline-plan
card with no plan file stays answer-only. No MCP servers are attached, the turn cap is 15, and a
question is abandoned after five minutes.

The system prompt tells the fork to edit only when the user asks for a change, to Read the file
first, and to change only what was asked. Edits apply immediately. The side chat compares the plan
file's text before and after each answer, so a denied or failed attempt does not count. When the text
changed, the answer is saved with `planEdited` and the plan file's path. The card re-reads that file
live for every viewer, and the answer shows a "Plan updated" marker. Resolving the card with keep
planning adds a note to the deny reason, and approving sends the same note into the turn. The note
tells the live turn to re-read the plan file, because the turn may still hold the plan it proposed.
A workflow plan step needs no note, since the next step reads the file itself. Side-chat edits also reach a workflow hand-off: approving the step passes the plan file's current text on, not the text from the time the plan was proposed.

Progress is streamed as `'plan-chat'` events with role `partial`: the whole text so far, plus the
tool or thinking phase, at most every 100 ms. Partials are broadcast only and never written to the
transcript. The final `answer` (or `error`) is the one saved record, so reloads and other viewers
see the same history. The transcript builder attaches all of these to the permission item for the
card; older side-chat questions are read in `PlanChat`, which is read only.

Resolving the card by any path aborts an in-flight question (the hook sits in `emitEvent`) and
drops the card's fork entry. A question still open after a restart is closed with an error the
next time the card is touched.

## Dependencies

- Mantine `@mantine/core` `SegmentedControl` (ReactNode label) and `Select` (`renderOption`,
  `comboboxProps`).
- Storage server `guard_allowlist` table, one JSON blob per user (see
  [agent-memory-sync](agent-memory-sync.md) for the precedent this follows and the row-per-item
  alternative it explicitly does not need at this scale).
- The plan-path guard builds on the symlink-following `isRealInside` containment helper and the
  out-of-root branch in `assessToolCall`; no new state or message type. The `file` route's use is
  a second caller of the same exported `isPlanPath`, not a parallel check.
- The plan card reuses `computeDiff` (Monaco diff support), the `.tx-row` click-target pattern
  already used by `ToolCallCard`/`ToolGroup`, and the bridge's existing `/file` route
  (`useFileContent`, shared with `MonacoPreviewModal`/`FilesView`). No new transcript event or
  message type.
- The typed-reply path reuses the existing per-request `resolvePermission` /
  `recoverOrphanedPermission` machinery — no new resolution channel.
- [turn-recovery](turn-recovery.md) — auto-continue and card expiry both defer to
  `hasUnresolvedAlwaysAsk`.
- [turn-interjection](turn-interjection.md) — plan comments' approve path reuses
  `pushIntoLiveTurn` and `canInterject` rather than building its own delivery mechanism; a second
  caller alongside "Send now", not a queue-button-only path.
- CSS Custom Highlight API (`CSS.highlights`, `::highlight()`) — no polyfill; unsupported browsers
  (pre Chrome 105 / Safari 17.2 / Firefox 140) silently render the pre-feature appearance, guarded
  by an `'highlights' in CSS` check.

## Tests

- `server/src/autoGuard.judge.test.ts` — `GuardVerdict.hard` is set on persistent-file and credential
  verdicts and not on ordinary `BASH_RULES` hits or out-of-root paths; `judgeExcluded` covers the same
  set for Manual and Plan.
- `server/src/sessions.aiJudge.test.ts` — verdict parsing (fenced, non-boolean, missing or truncated
  reason); the judge's allow, deny, pause and reset; fail-to-card on null, garbage or non-boolean
  answers; Manual and Plan behaviour; each hard rule never asked; resend replays the recorded
  resolution; only `safe` cached.

- `server/src/autoGuard.allowAll.test.ts` — what "Allow all" covers (scratch and project writes, inline
  `node -`/`python3 -` scripts) and what it never does (deletes, pushes, `gh` changes, installs,
  credential and hook paths, symlinks out of temp, MCP and Lines tools).
- `server/src/sessions.allowAll.test.ts` — step grant ends at the next step and survives Retry; session
  grant inert outside plan and kept across a restart; plan approval and questions still ask; other
  covered cards resolve and uncovered ones stay; unoffered scopes ignored; no offer for codex, ceiling or
  coordinator; reject-writes and Design mode still win; grant beats a judge decision made meanwhile.
- `server/src/autoGuard.plan.test.ts` — the hook returns `permissionDecision: 'ask'` for both
  `ALWAYS_ASK_TOOLS` in every `PermissionMode`, including `bypassPermissions`; under
  `bypassPermissions` the hook allows a `Bash` call the guard would otherwise prompt for but
  still asks for a Lines workflow write; `isPlanPath`
  containment (home plans dir, `<cwd>/.claude/plans`, out-of-tree paths, and the classic
  `.../plans/../../../.ssh/id_rsa` traversal), plus the `isSafeReadOnly`/`isSafePlanWrite`/
  `assessToolCall` cases; `isReadOnlyBash` table tests built from real transcript samples (compound
  but read-only commands allowed, including substitutions, stream `sed`, `xargs`, `find -exec` and
  `curl` from the historic auto-rejects; writes, execution, heredocs, write-capable substitutions,
  curl uploads and credential paths rejected, including the sort/tree/diff/git-branch/git-tag/env
  flag traps); `classifyPlanBash` write vs. unknown and the recorded prefix; `plan-read` entries
  extending plan mode but never the auto-mode guard; `planModeVerdict` per tool kind; `isSafePlanModeRead`
  (`ExitPlanMode`/`AskUserQuestion` false; `WebFetch`/`Agent`/`Skill` true; an `mcp__x__list_things`
  tool true and `mcp__x__create_thing`/`mcp__x__submit_diff_review` false; a `Read` of
  `~/.ssh/id_rsa` false; an in-project `Edit` false).
- `server/src/sessions.permission.test.ts` — `resolvedBy` stamped per source; a duplicate
  resolution is a no-op; `findPermissionResolution` returns the newest answer; resend replay
  re-asks a synthesized allow but replays a user/plan-reply one (and a legacy resolution with no
  `resolvedBy`); a `bypassPermissions` session resolves `Bash` straight to `allow` with no card
  and no `waiting-permission`, while `ExitPlanMode` still parks; `EnterPlanMode` mirrors
  `meta.permissionMode`; a plan-mode session resolves a read-only `Bash` call to `allow` with no
  card while a writing `Bash` command, an in-project `Edit`, and `ExitPlanMode` all still park, and
  the same read-only `Bash` still parks in `default` mode; with `planModeRejectWrites: true`, a
  plan-mode `Edit` resolves `deny` with `resolvedBy: 'plan-readonly'`, the write reason in
  `guardReason` and no card, a writing `Bash` command is denied with its reason while a read-only
  one is still allowed, an unrecognised `node -e` parks with `planRead` naming the prefix, "Allow
  as read" makes the next `node -e` auto-allow, `ExitPlanMode`/`AskUserQuestion` still
  park, a Lines MCP write (`save_step`) is denied, the setting has no effect outside plan mode, and
  leaving it off (or its default) still parks a plan-mode `Edit` as before; a hook-level test
  asserts `handlePreToolUse` itself returns `permissionDecision: 'deny'` for a plan-mode `Edit`
  with the setting on; `planReplyDecision`
  fall-through conditions, request-id selection (live vs. transcript-scan fallback), and the
  attachments/no-attachments reason-text branches; `normalizePlanComments` (empty-note drop,
  truncation, cap) and `formatPlanComments` (the refine wording still contains
  `KEEP_PLANNING_MESSAGE` and the marker `planReplyText` parses); approve-with-comments resolves
  `allow`/`resolvedBy: 'user'` with a matching `'interject'` transcript event; comments on an
  approval whose turn cannot be steered land in the queue instead of being dropped;
  refine-with-comments produces a `deny` whose `denyMessage` is server-built from the comments,
  never the client's; a workflow plan-step gate with comments still resolves
  `resolvedBy: 'workflow-advance'` with no `'interject'` event, the comments folded into the gate's
  deny message instead; an empty comment list resolves exactly as before this feature existed; a
  button Keep planning with one queued message produces a `denyMessage` byte-identical to the
  same text typed at the card; several queued messages fold in order; comments and a queued
  message compose into one `keepPlanningReason` body; an empty queue leaves `denyMessage`
  byte-identical to before this fold existed; a `'plan-reply'` deny does not also eat the queue;
  a paused queue is never released by the button; a mode switch while a plan card is pending is
  not pushed and leaves the card pending, approve then pushes the pick (Full Auto, ceiling-capped),
  a typed reply declines and pushes the mode after the rpc result, attachments decline and queue,
  Keep planning reverts to `'plan'` with no push, a configured plan step still advances, and with
  no card pending the switch is pushed at once; the folded text is persisted on the resolution
  event so Retry re-sends it; an approval cannot rewrite the call it approves (the SDK runs the
  card's own input and nothing client-supplied is recorded), a question card keeps only answers
  to the questions it asked, string-only and capped at 10,000 characters, and a restart replay
  uses the rebuilt input; `acceptEdits` still answers `'ask'` for an edit to
  `.claude/settings.json`, a git hook or `.mcp.json`, and leaves an ordinary project edit to the
  CLI.
- `server/src/sessions.queue.test.ts` — `takeQueuedPlanReply` mechanics: a single text-only item
  folded and its row removed; several items folded in order; a paused queue yields `[]` and is
  left untouched; a foreign-authored item stops the walk and the FIFO order past it is preserved;
  an unattributed item is treated as the machine owner's; an attachments-bearing item keeps its
  row with `text`/`mentions`/`draft` cleared and stops the walk there; an attachment-only row (no
  text) is left completely alone; an empty queue folds to nothing.
- `server/src/sessions.reconcile.test.ts` — an unresolved `ExitPlanMode` card blocks
  auto-continue and survives `continueTurn`'s expiry; an ordinary tool's card still expires.
- `server/src/autoGuard.allowlist.test.ts` — validator rules (through `assessToolCall`, not just
  string comparison), CRUD, and the load-time migration; what an entry covers (no payload past a
  prefix through `$(…)`, backticks, line breaks, `&` or a redirect; nothing piped, redirected or
  substituted is ever covered; a line ending in a pipe continues onto the next; `${IFS}`,
  escaped-space and stray-quote spellings still meet the rules; a dangerous prefix covers only
  itself, a harmless one what follows it); and what `alwaysAllowEntryFor` saves (the flagged
  command's prefix, assignments kept; an MCP tool by name) or refuses (rule-named prefixes,
  persistent-file writes, shells/interpreters/launchers, pipes and substitutions, two flagged
  commands, nothing flagged, always-ask/file tools/`Monitor`).
- `server/src/autoGuard.paths.test.ts` — symlink containment, with fixtures under the OS temp dir
  so every root is itself behind a link on macOS: a link out of the project escalates for read and
  write, as do a new file under a linked directory and a dangling link; in-project links and new
  files pass; a root behind a link contains its files either way; a climbing `..` or an
  unfollowable link asks even past a blanket entry. Plan directories: a planted link, or a linked
  `.claude`/`.claude/plans`, is not a plan, and a git hook inside one is not a safe plan write.
  Persistent files: every pattern asks for every write tool, inside the project and past a blanket
  entry, while reads and near misses (`.gitignore`, `.github/workflows`, `.claude/agents`) pass;
  shell writes (redirects, `tee`, `cp` into a directory, `cd`-relative targets, `bash -c` scripts,
  `curl -o`, `sed -i`, `${IFS}`) ask and an allowlisted `echo`/`cat`/`cp` does not disarm them;
  `git config` writes and program-running one-off `git -c`/`--config-env`/`GIT_CONFIG_*` ask while
  config reads and cosmetic keys pass; a link to a persistent file is caught.
- `server/src/guestAccess.test.ts` — `permissionAnswerFor`: a guest's `alwaysAllow`/`allowAsRead`
  are dropped at every preset, the owner's pass through only when set.
- `server/src/autoGuard.sync.test.ts` — the review lifecycle: staging, set-equal clearing,
  invalid-entry filtering, accept/reject, reject-remembered-by-content, and restart persistence.
- `server/src/sessions.alwaysAllow.test.ts` — the permission-card write path: the flagged
  command's prefix is saved, not the line's first; a command that cannot be allowlisted saves
  nothing; a card's recorded `alwaysAllowEntry` (`null` included) is saved verbatim, and a legacy
  card without the field is derived at the click.
- `server/src/store.test.ts` — `loadGuardSync`/`saveGuardSync` round-trip.
- `server/src/index.planFile.test.ts` — `resolveWorkspacePath` accepting a home-plans path and a
  project-local plans path, and still rejecting an arbitrary out-of-root path and plan-dir
  traversal.
- No web test infrastructure covers UI components at time of writing; `PermissionPrompt.tsx` is
  untestable here without a React renderer (matches
  [transcript-rendering](transcript-rendering.md)).

## Business rules

- **Coordinator** — the coordinator's own work ([lines-coordinator](lines-coordinator.md)) asks for every
  change it makes and never offers an always-allow entry. Messages it sends into other sessions are
  not the user's words for the AI permission judge; only what the user asked it for counts as theirs.
- Pickers offer only Plan, Assist and Full Auto. The `PermissionMode` union,
  `PERMISSION_MODE_SET` validation, the runtime mapping and the codex sandbox mapping keep all five
  values, so existing and synced steps/sessions with `default` or `acceptEdits` still validate and
  run in their stored mode; stored data is never rewritten (that would silently raise a step's
  permission level). A step holding a legacy value shows it as an extra Select option until the
  user changes it; it cannot be selected again afterwards. The MCP `save_step` enum is the same
  three.
- New steps (editor, step library, MCP default) and shipped presets default to `auto`.
- Intentionally still using `default`: the guest workflow safety cap, and the synced-session clamp
  from `bypassPermissions` to `default`.
- `default` displays as **Manual** — the stored value is unchanged, only the label differs — for
  the workflow step badge (`permissionModeLabel`) and any session outside the three pill values.
- The shipped new-session default is `'auto'` ("Assist"), and a session lands on the mode picked
  while the card was pending, else `'auto'` (not `'default'`), after a plan is approved, on every path that used to reset it to `'default'`: the
  normal `ExitPlanMode` approval, the interrupted-approval workflow-step resume, and the
  loop-guard exit path. All three go through `setPermissionMode` rather than a bare meta write, so
  the worker is told (`worker.setPermissionMode`) instead of only the stored meta changing. Where
  `'auto'` would be the target, a session carrying a legacy `permissionCeiling` (older foreign
  recipe runs set `default`; new runs set none) resumes in `'default'` instead — see
  [recipes](recipes.md).
- `ExitPlanMode` and `AskUserQuestion` always resolve to an explicit `'ask'` from the hook, in
  every permission mode — never a bare `continue: true` that a mode or settings entry could
  pre-empt. This holds regardless of the target path.
- A second answer to an already-resolved permission request is dropped; it never re-emits a
  resolution event or re-triggers `recoverOrphanedPermission`'s injected prompt.
- A resend after a bridge restart replays a stored `ALWAYS_ASK_TOOLS` resolution only when it was
  produced by a human (`resolvedBy` is `'user'`, `'plan-reply'`, or absent/legacy); any
  server-synthesized resolution is re-asked instead.
- A model-initiated `EnterPlanMode` sets `meta.permissionMode = 'plan'` immediately, so a
  subsequent worker/bridge restart resumes still gated rather than dropping back to `'default'`
  with edits ungated.
- Every resolution logs one `[permission] …` line (session, tool, allow/deny, source) — there
  was previously no server-side record of how a request was answered.
- A remote allowlist is never applied automatically; every divergence is shown to the user as an
  explicit added/removed diff before anything changes.
- Divergence is detected as a set difference between local and remote entries, not by comparing
  `updatedAt` — a fresh machine's empty list is otherwise "newer" than a populated cloud row and
  would silently erase it.
- Pushing the local list to storage is suppressed while a review is pending, so the push itself
  can't destroy the state being reviewed.
- Rejecting a review keeps the local list, remembers the rejection keyed on the remote's
  *content* (so the same proposal is never re-asked), and pushes the local list back over the
  remote row.
- `ALWAYS_ASK_TOOLS` (`AskUserQuestion`, `ExitPlanMode`) can never be allowlisted — the guard
  checks that set before consulting the allowlist at all, so such an entry would be a UI lie
  about what it does.
- A hand-typed Bash prefix is whitespace-collapsed the same way a permission card's prefix is,
  and may not contain `&`, `|`, `;` or a line break: `assessToolCall` splits a line on `&&`,
  `||`, `;` and line breaks, and a command still carrying `|` or `&` is never covered by an entry
  (`UNSAFE_SEGMENT`), so a prefix holding any of them could never match.
- Non-Bash entries never carry a `prefix`; one is silently dropped rather than rejected, matching
  the shape the guard's tool-name match actually compares.
- An entry covers a chained command only when it is a plain simple command: one carrying a pipe,
  `&`, a redirect, a backtick, `$(` or a line break meets every rule whatever its prefix. Each
  command of a line is checked on its own, read through `ruleText` (`${IFS}`, escaped spaces,
  quotes and backslashes), so no spelling of a command slips past a rule written for the plain
  one.
- A prefix that is dangerous on its own — one a `BASH_RULES` rule already matches, a shell,
  interpreter or launcher (`COMMAND_RUNNERS`, `RUNNER_SUBCOMMANDS`), or nothing but `NAME=value`
  assignments — covers only that exact command, never what follows it, whoever saved the entry
  and whenever.
- "Always allow" saves exactly the entry the card showed (`alwaysAllowEntry`, decided when the
  card was raised) and nothing when it showed none. It offers none for an always-ask tool, a file
  tool or `Monitor`, a line that writes a persistent file, a flagged command that pipes, redirects
  or substitutes, flagged commands that would need two entries, or a dangerous prefix. For Bash
  the entry is the first two words (after any assignments) of the command a rule flagged, never
  of the line's first command.
- A write to a file that runs code later (`PERSISTENT_FILES`: Claude Code settings and hooks, MCP
  configs, git hooks and config, shell startup files, ssh) always reaches the user, in every
  permission mode but `bypassPermissions` and wherever the file is. In auto mode no allowlist
  entry disarms it, and it covers `Bash` writes too — redirects, `tee`, `cp`/`mv`/`ln`/`install`/
  `rsync`/`scp`, `dd`, `sed -i`, `perl -i`, `curl -o`, `wget -O` — plus `git config` writes and
  one-off `git -c`/`--config-env`/`GIT_CONFIG_*` settings outside a cosmetic allowlist. Reading
  those files is untouched.
- A file path auto-approves only when it is inside a root both as written and once every symlink
  is followed. A path that climbs with `..`, or runs through a link that can't be followed, never
  does — and a blanket file-tool entry does not cover such a write either.
- An approval never changes the call it approves: `resolvePermission` ignores the client's
  `updatedInput`, except an `AskUserQuestion` card's answers, which are rebuilt against the
  recorded card (its own questions only, strings only, 10,000 characters each) and persisted as
  rebuilt.
- A guest's "Always allow" and "Allow as read" are dropped server-side (`permissionAnswerFor`)
  and never shown (`useIsGuestOnSession`): both write the host's allowlist, which is the owner's
  setting. A guest's click is the one-off approval and nothing more.
- Plan-directory reads and writes (`~/.claude/plans/**` or `<cwd>/.claude/plans/**`)
  auto-approve in every permission mode — judged as written and once symlinks are followed, with
  neither plans directory allowed to be a link elsewhere, and never for a persistent file inside
  one.
- `BASH_RULES` are matched per command in plan mode, and only against a command that isn't a read:
  matched over the whole line they fired on pattern text (`grep -E "deploy|launchctl"`). A rule
  that needs a pipe (`curl … | sh`) therefore no longer matches, so that command goes to the user
  rather than being rejected.
- The plan-mode read allowlist is fail-closed: an unrecognised `Bash` command, tool, or MCP name
  always still prompts rather than being guessed safe. Output redirects to a file, heredocs,
  background jobs, and interpreters (`python -c`, `node -e`, …) never auto-approve; a
  substitution's commands are checked like any other. Only a *recognised* write is auto-rejected
  by `planModeRejectWrites` — rejecting everything unrecognised starved planning agents of reads
  they needed (every historic auto-reject was a read).
- "Allow as read" records `{ tool: 'Bash', prefix, scope: 'plan-read' }` in the guard allowlist,
  using the prefix from the bridge's own record of the card, never the client's. A `plan-read`
  entry only extends `classifyPlanBash`; `assessToolCall` ignores it, and an unscoped auto-mode
  entry never counts as a plan-mode read. `BASH_RULES`, the credential check and recognised writes
  in another segment still win over it.
- `BASH_RULES` (the deny-list) is still evaluated over a command `isReadOnlyBash` would otherwise
  allow, so a credential-access or destructive-command rule always wins over the read allowlist.
- Out-of-root/credential file reads still escalate under `isSafePlanModeRead` exactly as they do
  under `isSafeReadOnly` — the plan-mode read widening only adds `Bash`, network, subagent/skill,
  and MCP-read coverage; it does not loosen the file-tool path check. `cd /other/repo && ls`
  through `Bash` does pass, though, which is a deliberate inconsistency with the `Read` tool:
  listing a directory isn't secret-bearing, and `cat ~/.ssh/*` still hits `BASH_RULES`.
- The plan-mode read branch is skipped entirely for a codex session (`isCodexSession`); its plan
  mode already runs inside a read-only sandbox, so anything reaching this branch is already an
  escalation the sandbox couldn't satisfy, and shouldn't be waved through as an ordinary read.
- `planModeRejectWrites` (`UserUiSettings`) is off unless explicitly `true`, global, and read fresh
  on every call — nothing about it is cached on the session. It never touches `ALWAYS_ASK_TOOLS`
  (`ExitPlanMode`/`AskUserQuestion` always still park) or `EnterPlanMode` itself.
- With `planModeRejectWrites` on, a Lines MCP write (e.g. `save_step`) is denied exactly like any
  other plan-mode write — plan mode shouldn't change a saved workflow regardless of the setting's
  usual "shell/file write" framing.
- An auto-deny (`resolvedBy: 'plan-readonly'`) stays visible in the transcript: `isRedundant` hides
  an auto item only when it resolved `allow`, so the user can see what plan mode rejected instead
  of every auto-approved read *and* every auto-denied write disappearing the same way.
- A resolved permission card's request body is visible to anyone who can see the transcript,
  guests included; only a *pending* body is withheld, and only because the approve buttons would
  be useless to them. Transcript tool cards already expose the same input.
- Credential paths (`~/.ssh`, `~/.aws`, `.env`) always escalate even if nested under a `plans`
  directory — the sensitive check runs before the plan check, on the path as written and on where
  a link leads.
- Any other out-of-root file access still escalates — out of root as written or once symlinks are
  followed, so a link inside the project is judged by the file it reaches.
- A `file` request (and by extension `tree`/`find`) can read any plan directory reachable from
  `isPlanPath`, not just the requesting session's own plan file — a deliberate widening of a
  route previously confined to project/session roots, scoped to plan directories only, and to the
  owner (a guest's resolve never takes the plans exception).
- A resolved plan card renders collapsed by default but is always reopenable — the plan markdown
  and the plan pane are never permanently hidden.
- Action buttons (`Approve plan & start`, `Keep planning`) never render once a request is
  resolved, in the chat card or the pane — there is no live `requestId` left to answer.
- The plan pane shows a resolved plan read-only.
- The plan pane fills only the session card beside the chat, never the window: the machine rail,
  projects panel and session tab strip stay visible. On a phone the plan is full screen.
- A plan the user closed stays closed for that session, across reloads and session switches, and new
  plans then do not open by themselves. Opening one by hand (the Plan toggle, Open plan) does not clear it.
- When the harness passes no inline `plan` argument, the card shows the turn's last plan-file
  write instead of rendering empty; an `Edit`-revised plan shows the final text, not the pre-edit
  version.
- A plan card whose only source is a plan file (no inline argument, and no same-turn write to
  stitch the text from) is still live: `hasPlan` is true whenever `planPath` is known, so the
  chevron and Focus button work and the live read supplies the text.
- Opening a plan card (expand or Open plan) re-reads its plan file from disk; the resolved card's
  text is therefore live, not frozen at whatever was captured at approval time — a plan card
  genuinely reflects the most recent plan, even across several "keep planning" rounds in later
  turns.
- The resolution badge (`allowed`/`plan approved`, `denied`/`kept planning`, `expired`) wraps a
  `Tooltip` naming the resolution source (e.g. "resolved by recovery after an interrupted turn")
  whenever `resolvedBy` is present and not `'user'`; a plain click shows no tooltip. The badge
  label itself is unchanged.
- The `plan approved` badge was already not a record of what the SDK returned — the workflow
  plan-step gate records `resolution: 'allow'` and then denies the `ExitPlanMode` tool call so
  the step stays read-only. `resolvedBy: 'workflow-advance'` makes that legible in the tooltip
  instead of changing the behavior.
- The typed-reply deny only fires when `status === 'waiting-permission'`,
  `pendingPermissionTool === 'ExitPlanMode'`, and the typed text is non-empty; any other pending
  tool (e.g. `AskUserQuestion`, `Bash`) is left alone so it can't be collaterally denied.
- No attachments: the reason is `KEEP_PLANNING_MESSAGE` plus the user's raw text, and nothing
  else is queued — the deny reason is the whole turn.
- With attachments: the reason is `KEEP_PLANNING_MESSAGE` plus a note only (no raw text, since
  attachments can't ride a `tool_result`); the real text and attachments are queued separately.
  A keep-planning deny is answered as a `tool_result` inside the *live* turn — it does not end
  the turn or emit an SDK `result` — so `maybeFlush` does not open on it; the queued item is
  only delivered once the turn genuinely settles (`idle`/`done`/`error`), which on a plan can be
  several "keep planning" rounds and the eventual approval later, not "as soon as the deny is
  sent".
- **Keep planning (button) folds the queue into the same deny reason** (`takeQueuedPlanReply`):
  because that deny never settles the turn either, a message queued before the card appeared
  would otherwise be stranded until final approval, with removing and retyping it as the only
  workaround. The click walks the queue from the head and folds the leading run authored by the
  clicker (`item.actor?.userId === actor?.userId`, matching `editQueued`'s author check) into
  `keepPlanningReason(...)`, stopping at the first foreign-authored row so a collaborator's words
  are never re-attributed to the clicker. A paused queue (a guest's prompt held for the owner) is
  never folded. A folded item with attachments keeps its row — attachments can't ride the deny
  either — with its `text`/`mentions`/`draft` cleared, so it still delivers in order once the
  plan is approved; the walk stops there. `resolvePermission` composes one `keepPlanningReason`
  body from `planCommentsBody(comments)` plus the folded text, in that order, before emitting the
  resolution event, so `PlanReply` and Retry read the same combined text. Only a `source: 'user'`
  deny on `ExitPlanMode` folds the queue — `'plan-reply'` already carries its own text, and the
  workflow plan-step gate only fires on an allow.
- The plan card's badge shows `kept planning` (not `denied`) for a denied `ExitPlanMode` request,
  or `declined` when the deny reason starts with `DECLINE_PLAN_MESSAGE`.
- A mode switch while an `ExitPlanMode` card is live is recorded in meta only, never pushed to the
  CLI; the card stays pending and the session stays `waiting-permission`. While it is pending
  with a non-plan pick, the card says which mode approving continues in.
- A typed reply to a pending plan in a non-plan mode declines the plan and becomes the task
  (`declinePlanReason`); the picked mode is pushed only after that deny resolves.
- The Keep planning button after such a switch puts the session back on `'plan'` without pushing
  anything.
- A shared session's resolution badge additionally names *who* answered, when it was not the
  viewer: `resolvedActor` (see [session-collaboration](session-collaboration.md)) rides alongside
  `resolvedBy` on the same event, and a guest without `approvePermissions` sees the card
  read-only — "waiting for {owner} to approve" — instead of the action buttons.
- The card's two actions only relabel (to "Approve with comments (N)" / "Refine with comments
  (N)") and only send `planComments` when at least one comment is attached; with zero comments the
  wire message and the button labels are identical to before this feature existed.
- A plan comment is a `{ quote, note }` pair, never a character offset — the plan markdown
  re-renders on mount and the card re-reads the plan file from disk on every open, so an offset
  would drift while a stored excerpt does not.
- A plan-step gated by a workflow folds its comments into the gate's existing deny message and
  never interjects — the step's turn is ending so the workflow can advance, and a pushed message
  would land in a turn with nothing left to steer.
- Plan comments require the `prompt` capability in addition to `approvePermissions`, and are
  dropped outright for an actor with `promptNeedsApproval` — comments are a text channel to the
  model, which is what `prompt` (not `approvePermissions`) governs; the approve/deny decision
  itself is unaffected either way.
- A comment's `quote` is never editable from the UI, only its `note` — the quote is both the
  highlight's anchor and the record of what was actually selected; to comment on different text,
  select that text instead.
- A quote that no longer matches the live plan text (the agent has since rewritten that passage)
  silently drops its highlight; the comment itself is untouched in the list and still reaches the
  model on Approve/Refine.

- The plan-mode AI read check only upgrades an unrecognised `Bash`/`Monitor` call to allow. It never
  approves a recognised write or an always-ask tool, never runs for a codex session, and any answer
  other than an explicit read-only verdict leaves the card. Its approvals are recorded as
  `plan-ai-read`, so the transcript shows a model's judgment rather than the user's.
- In auto mode a quoted or heredoc word is ignored only on a line whose commands don't run their
  arguments; `bash -c`-style commands, pipes or redirects into them, write-then-run lines and
  unparseable lines keep the raw check.
- Harness tools that only observe or delegate are not dangerous in auto mode; `Monitor` is checked
  exactly like `Bash`.

- A side question never writes a `'user'` event, calls `prompt()`, reaches the worker, changes the
  session status, touches the permission wait clock, or moves the resume pointer. `collectTurns`,
  `planReplyDecision` and `lastHumanGesture` therefore never see it, so Retry cannot re-send it.
- The side chat's tools are read-only by two independent gates. A call it may not make is denied
  with a fixed message and never raises a card.
- One question per plan card is in flight at a time. A second is refused, not queued.
- Asking requires `prompt` and `approvePermissions`, and the actor must not carry
  `promptNeedsApproval`. Once a card is resolved the history stays readable, but nothing can be asked.
- The side chat is Claude-only. The provider's `planSideChat` capability is false for codex.
- A side question's cost is shown on its answer only and is not added to session spend.
- Partial answer text is live-only and never persisted.

- The AI permission judge (`aiPermissionJudge`) is opt-in. A call goes to the judge only when no hard rule applies. Its `safe` verdict allows the call without a card, `unsafe` denies it with the reason, `unsure` (`{"safe":null,"reason":…}`) raises the card with that reason as its `askReason`, and anything else raises the card.
- Three consecutive AI-judge denials in a session pause the judge for that session. A user answer to any card, or a judge allow, resets the count.
- In plan mode the AI judge never approves a call the plan check recognises as a write. A write under
  a temp directory is not such a write, so the judge may approve it.
- An "Allow all" grant covers only the calls described under "Allow all in plan mode"; a card offers a
  scope only when its own call is covered, and a click for any other scope is ignored.
- Judge-decided calls are recorded with `resolvedBy: 'ai-judge'` (allow or deny). A resend replays the recorded answer and emits no new event.
- Design mode exists on a plan session with Kubi enabled, on Claude and codex alike. Leaving plan mode
  clears it.
- While designing, an app-file write is refused whatever `planModeRejectWrites` says; an
  unrecognised call asks; a `.kubi/**` write passes only when it is a safe design file.
- Answering "Design it in Kubi first" turns Design mode on once the answer has resolved, and only
  that answer, or its follow-up, does. Design mode ends on Settle plan, on the agent's EnterPlanMode, on any non-plan
  mode, and when a plan is approved, including a workflow plan step's approval.
- A mode change made while Design mode starts or ends reaches the CLI only after the pending
  permission answer, never under a live request.
- Every prompt sent while designing carries the design note; the transcript never shows it.
- A plan card never opens full screen on its own while the session is designing. The inline card
  and its maximize button are unchanged.
- A question card does not take keyboard focus while an iframe has focus, in every mode.

## Architectural rules

- Single shared `PERMISSION_MODES` list — no component defines its own label/description array.
  Editing a label or description here changes every picker at once, though `PERMISSION_MODE_SEGMENTS`
  only exposes a three-item, independently-ordered subset (`plan`, `auto`, `bypassPermissions`) of
  it — built by mapping over that subset list, not by filtering `PERMISSION_MODES`, so the pill
  order can differ from the Selects' order. `SEGMENT_MODES` (the plain `PermissionMode[]` behind
  that mapping) is exported too, so the phone composer's mode `Menu`
  ([mobile-client](mobile-client.md)) offers the exact same three modes in the same order without
  a second hand-written list.
- The composer's mode switch is `PillSwitch`, not Mantine `SegmentedControl`: each segment takes
  its own tooltip, and the switch is gated as a whole (disabled, or tooltips off for a Codex
  session that explains the reduced surface). A generic "how calls are approved" tooltip on top
  of it would fight the per-pill ones.
- `resolvedBy` is optional and every reader treats a missing value as `'user'` — the only source
  that existed for any card a user could have seen before this field was added.
- `resolvedActor` sits **alongside** `resolvedBy`, never folded into it: `resolvedBy` is
  provenance-of-*decision* (a user, a workflow advance, a recovery sweep), which is a different
  question from *which person* clicked. See
  [session-collaboration](session-collaboration.md#attribution).
- `findPermissionResolution` scans backwards (newest wins), matching the existing convention in
  `exitPlanRequestId`.
- The workflow plan-step gate's recorded `resolution: 'allow'` was already not a record of the
  SDK's tool result (the tool itself is denied so the step stays read-only);
  `resolvedBy: 'workflow-advance'` makes that legible rather than changing it.
- Guard validators live in `shared/types.ts`, not `server/src/autoGuard.ts`, so the web client
  runs the exact same rules before ever sending an entry to the bridge.
- The allowlist is synced through dedicated `addGuardAllow`/`removeGuardAllow`/
  `reviewGuardAllowlist` intent messages, not folded into the whole-blob `UserUiSettings` save —
  the bridge also writes entries on its own (permission cards), so a whole-blob client save would
  have an unbounded race window to clobber them.
- The web store never caches the allowlist in `localStorage`; it is server-authoritative and
  arrives on every `hello`, so a cached copy would be a stale second source of truth for a
  security-relevant list.
- Removing an entry has no confirmation modal — it only narrows what the guard allows, so it
  fails safe. Guarding the safe direction while leaving the risky one (add) unguarded would train
  the wrong reflex.
- The review modal is mounted at the app root, not inside the Settings modal, because the
  requirement is that the user is notified of a divergence, not that they happen to open
  Settings.
- `assessToolCall`'s self-worker-source check (`isSelfWorkerSource`, see
  [turn-recovery](turn-recovery.md)) runs *before* the blanket `{ tool: 'Edit' }`/
  `{ tool: 'Write' }` allowlist short-circuit — the first guard verdict an allowlist entry cannot
  disarm. Keep it ordered first if this function is refactored; moving it below the short-circuit
  would let a standing allowlist entry silently re-enable edits that kill the running worker. The
  persistent-file check (`persistentFileReason`) sits right after it on the same side of the
  short-circuit, and the Bash branch runs `persistentShellWrite` ahead of `segmentAllowed`, for
  the same reason: no entry may disarm a write that outlives the turn.
- `isPlanPath` anchors containment to real directories via `isRealInside` — as written and once
  symlinks are followed, a climbing `..` never counting — and never uses the substring-based
  `isPlanFilePath`, so neither `.../plans/../../.ssh/id_rsa` nor a link planted in a plans
  directory passes as a plan path. Plan writes auto-approve in every mode, so this is a permission
  gate; `isPlanFilePath` is only safe for transcript text scans, never for permission decisions.
- `PLAN_DIR_MARKER`/`isPlanFilePath` live in `shared/types.ts`, not `server/src/autoGuard.ts`,
  because the web client needs the same plan-path hint and cannot import from `server/`.
- Containment follows symlinks everywhere it gates something, through one implementation:
  `realPathOf`/`isRealInside`, exported from `autoGuard.ts` so `resolveWorkspacePath`, the file
  routes, find-in-files and `guestCwdAllowed` reuse it rather than keep a second copy (see
  [file-routes-over-ws](file-routes-over-ws.md)). A path whose real location can't be worked out
  counts as outside, and one that climbs with `..` never counts at all — to the kernel `link/..`
  is the parent of wherever the link points, to `path.resolve` it is nothing, and a tool may do
  either.
- The entry "Always allow" saves is decided by the bridge when the card is raised and recorded on
  it (`alwaysAllowEntry`), never re-derived after the click or computed by the client, which only
  renders the recorded value — the button used to say only "Always allow" while the bridge
  quietly kept the line's first two words.
- `resolvePermission` treats its own record of the card as the source of truth for what was
  approved — its input, its `alwaysAllowEntry`, its `planRead.prefix` — and the wire only for the
  decision itself, plus question answers and plan comments, each narrowed server-side.
- Auto-approved plan writes stop producing a permission card but remain visible as `tool_use`
  blocks in the transcript; the auto-approval event itself is filtered from the UI, consistent
  with other auto-approved calls.
- `resolveWorkspacePath`, `workspaceRoots`, and `resolveWorkspaceParam` live in
  `server/src/workspacePaths.ts`, not `server/src/index.ts`, purely so they're importable by
  their own test — `index.ts` starts listening as a side effect of being imported.
- `~/.claude/plans` is per-OS-user, not per-app-user: with `AUTH_ENABLED`, every signed-in app
  user on the same machine shares that directory, so its plans are readable across app-user
  boundaries through this exception. Accepted for now; revisit if multi-user support becomes a
  near-term goal.
- The plan-file fallback is no longer purely transcript-local: `withPlanFileText` still builds
  `data.input.plan`/`planPath` from the transcript alone, but the rendered card layers a live
  filesystem read (`useFileContent` against `/file`) on top whenever it's open. The
  transcript-only text is the fallback shown before that fetch resolves or if it fails.
- The plan-file text tracking is turn-scoped for text stitching (`lastPlanWrite`) but the path
  also has a session-wide fallback (`sessionPlanWrite`, never reset) — only consulted when the
  turn-scoped write is absent, so it can't override a genuine same-turn write.
- `expanded` (the chat card) and the plan pane are independent; resolving a request collapses the card
  via an effect keyed only on `resolution`, so manually re-expanding an already-resolved card does not
  get fought by that effect.
- The card's live read means a resolved card no longer necessarily shows the exact text the user
  approved — the "updated since approval" hint is the mitigation, not a guarantee of a faithful
  approval record.
- The typed-reply path picks the request id via a single backwards scan (same shape as
  `findPermissionRequest`/`findPermissionResolution`), preferring a live pending id whose
  transcript request is `ExitPlanMode`, else the newest unresolved one — never a bulk
  deny-everything-pending pass, so a concurrent unrelated permission card is never touched.
- It never emits a `user` transcript event or calls `prompt()` directly for the typed text on the
  no-attachments path — both would open a new turn boundary and corrupt turn-scoped bookkeeping
  (`collectTurns`, `permissionWaitMs`). [turn-interjection](turn-interjection.md) follows the same
  rule from the other direction: its release path is deliberately not routed through `prompt()`
  either, for the same reason.
- The wording of a commented plan decision lives solely in `formatPlanComments` — the two button
  labels, the interjected text, and the deny reason all derive from it, so the model-facing wording
  can never drift between the approve and refine paths.
- The keep-planning wording itself has exactly one builder: `keepPlanningReason` (paired with
  `PLAN_REPLY_MARKER`), in `shared/types.ts` so it is the same function `server/` calls to build a
  deny and `web/` (`planReplyText`) parses to render one back — build and parse can never drift
  across the three packages the way two independently-written string templates eventually would.
- On a deny, the server always rebuilds `denyMessage` from the comments via `formatPlanComments`
  and discards whatever the client sent in that field — the wording is server-owned, never
  client-supplied, the same posture `resolvePermission` already took before comments existed.
- `pushIntoLiveTurn` is the exact `pushTurnSafely(..., { intoLiveTurn: true })` call
  `interjectQueued` used inline, extracted so the plan-comments approval path is a second caller
  rather than a duplicate of the `priority: 'next'` reasoning documented in
  [turn-interjection](turn-interjection.md).
- Plan-comment drafts follow the existing composer-draft `localStorage` pattern
  (`web/src/store.ts`) rather than a new persistence mechanism, keyed by session id and
  `requestId` so a draft never leaks onto a later, unrelated plan card.
- When `canInterject` is false, comments are staged through the same `meta.queued` shape
  `userPrompt` builds (not a bespoke queue entry), so `maybeFlush` delivers them as an ordinary
  next turn with no new delivery path to maintain.
- The highlight paint uses the CSS Custom Highlight API rather than DOM mutation
  (`<mark>`-wrapping matched text) specifically because the plan markdown re-renders on mount and
  on every live re-read of the plan file — a `Highlight`'s `Range`s live outside the DOM and need
  no cleanup or reconciliation across either re-render.

- The side query runs on the bridge through the SDK's `query()`, like `helperQuery.ts`, and never
  through the worker. The worker keeps one query per session id and routes every event through
  `handleWorkerEvent`; a side chat on that path would touch turns and cost lineage.
- `forkSession` now has two callers: rewind and the plan side-chat. Both reach it through an injected
  field so tests can stand in for it.
- Design mode keeps the session's `permissionMode` at `plan` and derives the SDK mode in one place,
  so the plan gates, the plan-file and `.kubi/` rules and the workflow plan-step gate read the same
  mode in both states.

## Related decisions

- [turn-recovery](turn-recovery.md) — why auto-continue and card expiry both defer to an open
  `ALWAYS_ASK_TOOLS` card, and the `isSelfWorkerSource` guard ordering.
- [multi-root-projects](multi-root-projects.md) — whose `roots` replaced the single `cwd` the
  guard functions took.
- [workflow-step-lifecycle](workflow-step-lifecycle.md) — `collectTurns` reading a plan file from
  disk when reconstructing a step's deliverable.
- [agent-memory-sync](agent-memory-sync.md) — the one-blob-per-user storage precedent the
  allowlist sync follows.
- [session-collaboration](session-collaboration.md) — `resolvedActor`, and the
  `approvePermissions` capability that gates a guest's card to read-only.
- [turn-interjection](turn-interjection.md) — `waiting-permission` is excluded from Send now in
  v1 for the same open question this feature has never resolved: whether the CLI drains stdin
  while parked inside `canUseTool`.
- [mcp-connections](mcp-connections.md) — a second producer of `PermissionRequestData`
  (`elicitation` instead of a tool call), reusing this page's resolution machinery rather than
  building its own.
- [file-routes-over-ws](file-routes-over-ws.md) — the file routes check paths with the guard's own
  `realPathOf`/`isRealInside`, so a symlink means the same thing to both.

## On a codex session

Codex asks before it acts, and the request lands in **this** card, under this auto-guard, this
allowlist and this provenance. None of the decision logic was ever Claude-specific — only the
transport — so the approvals ride the RPC channel the worker already had rather than one of
their own.

Threads run `on-request` in every gated mode, and **what stops for approval is set by the
sandbox, not by the policy**. That split matters, and it was originally got wrong.

The first cut used `untrusted` — ask about everything — on the theory that the auto-guard would
silently approve the safe calls. It cannot: `isSafeReadOnly` gates on `READ_ONLY_TOOLS`
(`Read`/`Glob`/`Grep`/…) and every codex command arrives as `Bash`, so nothing was auto-approved
and a codex session raised a card for every `cat` and `rg`. Claude does not rely on the guard for
this either — measured, the same "cat package.json" prompt through the Claude SDK calls
`canUseTool` **zero** times, because the CLI classifies a read-only Bash command itself.

So the sandbox carries the gate instead:

| mode | sandbox | policy | effect |
| --- | --- | --- | --- |
| `default`, `auto`, `plan` | `read-only` | `on-request` | reads run; any write must escalate, and the escalation *is* the card |
| `acceptEdits` | `workspace-write` | `on-request` | the workspace was granted up front, so edits do not ask |
| `bypassPermissions` | `danger-full-access` | `never` | Lines' own handlers still see the call |

Measured against the live app-server on `gpt-5.6-luna`: `untrusted` + workspace-write produced 5
approval requests for 5 commands; `on-request` + read-only produced 0 for a read and 2 for a
write. `bypassPermissions` is safe *because* Lines is the gate — the sandbox is a second line,
not the only one, and the always-ask tools still stop.

A codex file change (`ApplyPatch`) is judged like an edit made by Claude: each file it changes,
and each move destination, goes through the same edit rules. In auto mode a change inside the
project is accepted silently and a change outside it asks, naming the file. A change that is
missing or cannot be read always asks, and a saved grant never lifts the protection on a
persistent file.

### Plan mode is codex's own, not a prompt

The sandbox above is what stops a plan-mode turn writing. What makes it *plan* is separate:
codex's **collaboration mode**, a first-class preset selected per turn with `turn/start`'s
`collaborationMode: { mode: 'plan' | 'default', settings: {...} }`.

That field, and `collaborationMode/list` which discovers the presets, exist only for a client
that declares `experimentalApi` at `initialize`. Lines sent `capabilities: null` for the whole
first cut of this integration, so neither existed for it — and because
`codex app-server generate-ts` runs under the same handshake, neither appears in
`shared/codexProtocol` either. **The vendored types are a filtered view of the API, not the whole
of it**, which is the trap that cost this feature a working plan mode: the types looked like
proof that plan mode was not exposed.

An earlier cut therefore hand-wrote a `<collaboration_mode>Plan</collaboration_mode>` block and
passed it as `developerInstructions`, on the theory that codex's rule — a mode changes when
developer instructions carrying a different tag arrive — applied to any client text. It does not;
that governs codex's own *managed* instructions. Measured on one prompt:

| | questions | plan items |
| --- | --- | --- |
| hand-written tag | 0 | 0 |
| `collaborationMode: {mode:'plan'}` | 2 | 1 |

Real plan mode asks clarifying questions through `request_user_input`, stays read-only, and emits
a dedicated `plan` item. The tool grant and the plan contract live inside codex's managed Plan
instructions, and only the real mode gets them.

Two consequences worth knowing:

- **`reasoning_effort` must be a real value.** A `null` is taken literally rather than as "use the
  preset", and a plan turn sent with null asks nothing and emits no plan item — plan mode in name
  only. The worker fills it from `collaborationMode/list` (Plan reports `medium`) so the value
  stays OpenAI's; `applyModePreset` in `workerCodex.ts`.
- **The mode is sent on every turn, including ordinary ones.** Codex's mode persists until a
  different one replaces it and a resumed thread carries its history, so a session that planned
  once would otherwise refuse to edit for the rest of its life.

`codexExperimental.contract.test.ts` guards the part `generate-ts` cannot describe: it spawns the
installed binary and asserts a Plan mode is still listed. Verified that regeneration cannot close
this gap — the experimental surface is absent from the output with and without
`--enable collaboration_modes`.

`acceptForSession` is deliberately never sent. Lines keeps its own allowlist, and asking codex
to remember a second copy would split one decision across two stores that cannot be kept in step
and that the user can only see one of. See [openai-codex-sessions](openai-codex-sessions.md).

A user can now choose plan mode's effort directly, as a global setting distinct from a session's
own — mirroring codex's own `plan_mode_reasoning_effort` config key, and applying to a Claude
session's plan turns the same way. See [reasoning-effort-selection](reasoning-effort-selection.md).

See [Antigravity sessions](google-antigravity-sessions.md) for Gemini availability, CLI authentication and capability limits.
