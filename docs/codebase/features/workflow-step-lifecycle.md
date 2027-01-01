# Workflow step lifecycle

Covers: `workflow-step-advance`, `workflow-stop-parks`, `workflow-force-advance`,
`workflow-stalled-step-start`, `workflow-approve-loader`,
`workflow-step-output-consolidation`, `workflow-done-session-indicator`.

## Package steps

A workflow or reusable step can pin a package by its owner, version and content
digest. The package manifest supplies the input fields shown before the first
turn. The composer supplies the task. The bridge validates the inputs and
resolves the selected tool against the pinned manifest before running it.

An **After agent** step can turn an agent's response into a preview. After
approval, a **Tool only** step can export the result without another agent
turn. The package supplies the tools for each step.

`WorkflowState.packageRun` records the inputs, the current result and the
artifacts from each revision. `packageStepReady` guards both approval and
skipping. A step that requires a tool result cannot advance until the tool
succeeds. The bridge clears pending host approvals on interruption and startup.
See [turn recovery](turn-recovery.md) for retry behavior.

### Authoring a package

Use **Import folder** on a workflow or step. Review every file before attaching. The
folder contains `lines.package.json` and the code, bundled dependencies, templates and
assets it references. Include at most 256 files totaling 4 MiB. For example, save this
manifest alongside `index.js` and a UTF-8 `note.txt` file.

```json
{
  "id": "copy-note",
  "version": "1.0.0",
  "inputs": [{ "name": "tone", "label": "Tone", "options": ["Calm", "Playful"], "initial": ["Calm"] }],
  "tools": [{ "name": "export", "entry": "index.js", "runtime": "js" }]
}
```

```js
function run(input, files) {
  return {
    text: input.inputs["copy-note.tone"].join(", ") + " — " + input.task,
    files: { "note.txt": files["note.txt"] }
  };
}
```

Select a named tool in step settings. **After agent** supplies the response in
`input.response`. **Tool only** skips the agent. Both modes receive the original task,
inputs, named outputs and previous step output. The result is a JSON object with a text
field and optional base64 file map. The step's output name publishes the result text.
JavaScript runs synchronously in QuickJS without host APIs. Bundle modules into the
entry script before importing. WASM runs in a worker without imports. A module can
export a numeric `run()` or expose `memory`, `alloc(length)`, `run(pointer,length)`
and `result_len()` for UTF-8 JSON. The input buffer holds `{input,files}`. The return
value points to the result buffer.

The `node` and `native` runtimes require the machine owner's approval for each invocation.
They run with that user's host privileges in a temporary directory, read input JSON on
stdin and write result JSON on stdout. An optional `platforms` map selects executables by
Node platform and architecture, such as `darwin-arm64`. Never bundle secrets. Publishing
a workflow or step also shares its referenced package files. Existing pins stay immutable.

### Deployment and verification

Apply the `20261216000000_workflow_packages` storage migration before enabling custom
package sync. The authenticated storage routes serve owner content or content referenced
by that owner's published items. Workflow signatures cover the manifest and hashes.
Bridge-local artifacts and approval requests are not transferred between machines.

Run `node --import tsx --test server/src/workflowPackages.test.ts` from the
repository root to check package imports, validation, execution and approval.
See [renderer compatibility](video-studio.md#timeline-and-implementation)
for the optional tests that encode MP4s.

## Purpose

How a running workflow step's turn settles into advance, park, or stall; how its output is
consolidated and handed to the next step; how a human recovers a stuck one; and how a
fully-finished workflow reads in the sidebar.

Pressing Stop while a workflow step is running only interrupts the turn — it never advances
the workflow. The step parks at `waiting-approval` once the interrupted turn settles, so the
user can iterate with a follow-up prompt or explicitly move on via Approve or the stepper's
"Mark as completed" checkmark. This holds even for a step configured with `autoAdvance: true`,
and even when a plan-approval advance was already pending when Stop was pressed — Stop is
explicit intent to halt, and overrides both.

Only a failure the bridge gives up on parks a step. A turn re-sent after a rejected token or an
overloaded API (see [turn-recovery](turn-recovery.md)) fires no completion, so the step stays
`running` until the re-sent attempt settles or the recovery's budget is spent.

If a turn stalls, hover over the current step and confirm **Mark as completed**.
The workflow advances immediately, when the interrupted turn settles, or when the
watchdog fires. The checkmark stays unavailable while a required package result
or concept choice is missing.

If an advance itself dies mid-flight (bridge restart, crash), the stepper offers two further
recoveries — starting a step left `pending` with nothing running, or resuming one left `done`
at the current index before `stepIndex` was bumped. Every click that kicks off a background
consolidation (Approve, or a force-advance) shows a loader and disables itself instantly,
across every connected tab, for the whole consolidation window.

The output handed to the next step (`{previous}`, `outputName`) is the step's full definitive
deliverable, not a short delta reply left over from iterating on the step.

Once every step is done, the sidebar row shows a filled checkmark so a fully-run workflow
reads as "done" without opening the session.

## Entry points

- `web/src/components/Composer.tsx` (stop button, sends `interrupt`)
- `web/src/components/WorkflowStepper.tsx` (the container: store reads, the confirmation modals,
  the Approve, Continue, Start step and Settle plan sends, the settings menu's gates; shared
  workflows get a stepper too)
- `web/src/lib/workflowHeader.ts` (pure derivation of what the header says for a run's state, and
  the pause between two steps; tested in `server/src/workflowHeader.test.ts`)
- `web/src/components/WorkflowLine.tsx` (the drawn header: the segment line, the words, the list of
  steps, the settings menu and the next move)
- `server/src/index.ts` (`case 'interrupt'`, `case 'workflowForceAdvance'`,
  `case 'workflowStartStep'`, `case 'setWorkflowStepOverrides'`)
- `server/src/sessions.ts` (`SessionManager.interrupt`)
- `server/src/workflows.ts` (`WorkflowEngine.forceAdvance`, `WorkflowEngine.startStep`,
  `WorkflowEngine.advance`, `WorkflowEngine.runStep`,
  `WorkflowEngine.onWorkflowTurnComplete`)
- Sidebar session row status icon

## Files

- `shared/types.ts` (`WorkflowState.advanceOnComplete`, `WorkflowState.advanceOnCompleteStep`,
  `WorkflowState.advancing`, `WorkflowState.lastStepOutput`,
  `WorkflowMarkerData.event`, `ClientMessage` variants
  `workflowForceAdvance`/`workflowStartStep`)
- `server/src/sessions.ts` (`consolidateStepOutput` and its timeout, plan-approval stamp
  sites, user-prompt clear, constructor load loop, `adoptSynced`, `reconcileWithWorker`,
  `compactContext`/`abandonCompaction`/`restoreCompactedStatus` — see
  [context-window](context-window.md#compaction))
- `server/src/workflows.ts`
- `server/src/index.ts`
- `server/src/git.ts` (`repoBranch`, `groupByRepo` — see
  [multi-repo-commits](multi-repo-commits.md), which owns the `{roots}` token in detail)
- `web/src/components/Transcript.tsx` (`WorkflowMarker`)
- `web/src/components/Composer.tsx`
- `web/src/components/WorkflowStepper.tsx`
- `web/src/components/StepPromptHeader.tsx` (step pill and collapsed prompt preview on a step's opening bubble)
- `web/src/components/workflow/WorkflowRunModal.tsx` (per-step model/effort picker, launch and mid-run)
- `web/src/lib/useStepResolver.ts` (shared step/workflow lookup)
- `web/src/components/ConfirmModal.tsx` (reused, not modified)
- `web/src/lib/format.ts` (`isWorkflowFinished`)
- `web/src/components/Sidebar.tsx` (`SessionRow` icon branch order)
- `server/src/workflows.advance.test.ts` (includes the override persistence/`setStepOverrides` cases)
- `server/src/sessions.compact.test.ts`
- `server/src/sessions.reconcile.test.ts`

## Symbols

- `SessionManager.interrupt`
- `SessionManager.interrupting` (in-flight interrupt set)
- `SessionManager.handleWorkerEnded` (ended-without-result fallback)
- `SessionManager.TurnCompleteListener` (`interrupted` third argument)
- `StepPromptInfo` (`shared/types.ts`; the `step` field on a step's opening `user` event: index, name, model, the user's own words, and the hand-off and goal offsets into the prompt text)
- `WorkflowEngine.reopenParkedStep` (parked step back to `running`)
- `WorkflowEngine.holdForBackground` (implicit advances park while background tasks live)
- `SessionManager.hasBackgroundTasks` (live background-task set, never the persisted meta)
- `SessionManager.setTurnResumedListener` / `TurnResumedListener`
- `WorkflowEngine.snapshotOf` (frozen copy of a library row taken at attach)
- `provesMainThreadTurn` (which events prove a main-thread turn)
- `SessionManager.settleStoppedTurn` (settle a Stop whose query closed)
- `SessionManager.consolidateStepOutput`
- `SessionManager.consolidateQuery`
- `SessionManager.consolidateTimeoutMs`
- `SessionManager.lastAssistantText`
- `SessionManager.collectTurns`
- `SessionManager.findStepStart`
- `SessionManager.persistMeta`
- `SessionManager.adoptSynced`
- `WorkflowState.advanceOnComplete` (`boolean | 'interrupted'`)
- `WorkflowState.advanceOnCompleteStep`
- `WorkflowState.advancing`
- `WorkflowState.lastStepOutput`
- `WorkflowState.iteratedStep` — index of the step the user has replied into after a clean park;
  later parks of that step do not alert
- `WorkflowEngine.forceAdvance`
- `WorkflowEngine.approve`
- `WorkflowEngine.startStep`
- `WorkflowEngine.advance`
- `WorkflowEngine.runStep`
- `WorkflowEngine.setStepOverrides`
- `WorkflowState.stepOverrides`
- `WorkflowStepOverride`
- `sanitizeStepOverrides`
- `WorkflowEngine.onWorkflowTurnComplete`
- `WorkflowEngine.armSettleWatchdog` / `clearSettleWatchdog`
- `WorkflowEngine.forceAdvanceSettleMs`
- `WorkflowEngine.iterateIfWaiting`
- `SessionManager.compactContext` / `abandonCompaction` / `restoreCompactedStatus`
- `LiveState.compactResume` — see [context-window](context-window.md) for the compaction side
- `substituteTokens`
- `usesHandoffTokens`
- `isWorkflowFinished(session)` — true when `session.workflow` is present, `started`,
  `stepStatuses` is non-empty, and every entry is `'done'`. Mirrors `advance()`
  (`server/src/workflows.ts`): the final step is set `'done'` with no further `stepIndex`
  bump and no dedicated "finished" flag, so all-`'done'` is the only reliable signal.

## Data flow

### Stop parks the step

`interrupt()` is intent-free: it stops the worker, denies pending permissions, pauses the
queue, and sets status `idle` — nothing else. It never reads or writes `advanceOnComplete`.

The only caller that wants an advance out of a running step is `WorkflowEngine.forceAdvance`
(the stepper's "Mark as completed" checkmark, see "Force-advance" below). It sets
`advanceOnComplete = 'interrupted'` and stamps `advanceOnCompleteStep = i` *before* calling
`interrupt()`, then arms a settle watchdog. The engine never advances synchronously — it
waits for the turn to settle (SDK `result`, or `ended` without `result` via the
`interrupting`-gated fallback in `handleWorkerEnded`, or the watchdog if neither ever
arrives).

`SessionManager` tracks every in-flight interrupt in its `interrupting` set and, at both
settle sites, reports whether *this* settle consumed that set's entry back to the caller as
the `interrupted` boolean on `TurnCompleteListener(sessionId, source, interrupted, failed)`.
`WorkflowEngine.onWorkflowTurnComplete` reads that flag: when `interrupted` is true and the
settle isn't a `forceAdvance` ("Mark as completed" always sets
`advanceOnComplete = 'interrupted'` with a stamp for the current step, which is the one
exception), it discards any pending `advanceOnComplete`/`advanceOnCompleteStep` — including a
plan-approval advance that was already flagged before Stop was pressed — and falls through to
park. Only when the settle is *not* interrupted does the engine honor a pending plan-approval
advance or the step's `autoAdvance: true` toggle. Either way `onWorkflowTurnComplete` emits
the matching transcript marker (`'interrupted'`, `'approved'`, or `'waiting-approval'`) and,
on advance, calls `advance()`.

A settle can also carry `failed = true` (the turn ended in an `is_error` result or a crashed
query, not a Stop). That park is a distinct variant — see [turn-recovery](turn-recovery.md) —
which skips `setStatus('waiting-approval')` so the `'error'` status and `errorMessage` a
failure already wrote stay live for Retry, and stamps `WorkflowState.stepFailure = 'turn'`
instead. A stamped force-advance still wins over a failure the same way it wins over an
interrupt.

The SDK reports a Stop the same way it reports a genuine failure — an `is_error` `result` — so
without a correction every Stop inside a workflow step would park with `stepFailure: 'turn'`
instead of a clean `waiting-approval`. `SessionManager` stamps that `result` `stopped: true`
before persisting it (see [turn-recovery](turn-recovery.md#a-stopped-turn-is-not-a-failed-turn))
and reports `failed: false` for it, so this settle takes the `interrupted` branch above, not
this one — the `if (interrupted && !forced) … else if (!failed && autoAdvance)` ordering is what
guarantees the park stays clean regardless of `failed`'s value.

### Compacting a parked step

Codex can present a plan card after the planning step has parked.
Approving it restores `waiting-approval` before advancing the workflow. Approval
comments go through `approveWithNote` so the planning step can incorporate them
before the implementation step starts.

A step parked `waiting-approval` (or, for a failed step, `error`) can run one more turn without
leaving that state: a manual context compaction — see
[context-window](context-window.md#compaction). `SessionManager.compactContext` moves the
session to `running` for the duration and snapshots what it covered
(`LiveState.compactResume`); the same status comes back once the compaction settles, and
`stepStatuses[i]` never changes. This is safe because a compaction touches no step hand-off —
`{previous}`/`{outputs.*}` and every other consolidation read the on-disk transcript, never the
CLI's live context.

For the duration, every gate that would otherwise trigger on the step's `stepStatuses[i] ===
'waiting-approval'` alone also checks the session status, and refuses while it reads `running`:
`WorkflowEngine.approve`, `forceAdvance`'s `waiting-approval` branch, `retryIfFailed`, and
`iterateIfWaiting` (a typed prompt). A prompt sent during the compaction therefore falls through
to `SessionManager.userPrompt` and queues instead of iterating; `onWorkflowTurnComplete` drains
it into the same step (`iterateStep`, same as the ordinary "queued follow-up survives the park"
path) the moment the compaction settles and finds the step still parked with nothing else
running. The stepper mirrors this: `WorkflowStepper` derives `compacting = waiting &&
isSessionInterruptible(session.status)` and disables the Approve/checkmark affordance for the
duration, so the button never offers a click the server would refuse.

### A parked step that was not really finished

`onWorkflowTurnComplete` parks a step on any `result`. A `result` is not always the end of the
step's work: a turn that kicked off a background task is followed by a notification turn on the
same query, and that turn's own `result` arrives after the park. Without a correction the
stepper reads "no longer active" and the composer offers Send while the transcript keeps
growing.

`SessionManager.handleWorkerEvent` therefore treats an event that proves a *main-thread* turn is
running (`provesMainThreadTurn`: an `assistant`, `stream_event` or non-replay `user` message with
no subagent parent — never a system, rate-limit, replay or subagent event) as a reason to ask
`WorkflowEngine.reopenParkedStep` (wired through `SessionManager.setTurnResumedListener`). The
engine flips the step back to `running` only when the step is parked, no advance is in flight
and the park was not a `'pre-run'` failure; `markTurnLive` then restores the session to
`running`. The next `result` parks it again through the normal settle, so cost keeps
accumulating on the same step. The branch is gated on `!meta.turnSource` and no in-flight
interrupt, which excludes every turn the bridge itself started over a park (compaction,
provider-switch hand-off, recovery, held turns) and a Stop still settling.

`markTurnLive` no longer downgrades `waiting-permission` and clears `errorKind`, so a heal never
hides a pending permission card or leaves a stale failure kind behind.

Not undone by the re-open: side effects of the premature park that already fired (an
`autoAdvance` advance, the "Step i of n finished" push, an Approve clicked in the gap).

### A plan-mode "Allow all" lasts one step

An "Allow all in step" grant given on a plan-mode card is cleared when the next step starts, and kept
when the same step is retried. A session-wide grant is not affected by step changes. See
[permissions-and-plan-mode](permissions-and-plan-mode.md#allow-all-in-plan-mode).

### A closed query is dead

The step boundary closes the previous conversation's query. The worker tags each query with a
generation, so a closed query can no longer emit events, `ended`, or RPC results under the
session id, and `close` really closes the SDK query (killing its CLI child) instead of only
ending its input queue. On the bridge, closing a query while a Stop is still settling runs the
same settle as `handleWorkerEnded` (`SessionManager.settleStoppedTurn`) so the step parks and
the queue flushes, unless the session is already in a newer turn (a fresh-start step reset
between its status change and its prompt). While a workflow is `advancing`, `isBusy` and
`maybeFlush` hold: a prompt sent mid-advance queues and drains into the next step instead of
being lost with the closed query. See [turn-recovery](turn-recovery.md#closing-a-query-is-final).

### Force-advance: manual escape hatch

The stepper only shows the checkmark affordance on the *current* step
(`i === state.stepIndex`), never on pending/done/other steps. Hovering swaps the icon's glyph
to a checkmark without changing the circle's status color; clicking opens `ConfirmModal`
before sending anything. On confirm, the client sends
`{type: 'workflowForceAdvance', sessionId, stepIndex}`.

`WorkflowEngine.forceAdvance` branches on the step's current status:

- `waiting-approval` — delegates to `approve()` (identical to clicking the existing Approve
  button). `approve()` itself now has two senders of the same `{ type: 'workflowApprove',
  sessionId, stepIndex }` message: the stepper's Approve button, and a **Skip step** button on
  the failure banner when the step is parked as failed — see
  [turn-recovery](turn-recovery.md#non-auth-failure-classification).
- `done` at the current index with `advancing` cleared — a previous advance marked the step
  done and then died before bumping `stepIndex`. Re-enters `advance()` to finish the job.
  Declines when `advancing` is set (a real advance owns it) or when this is the last step (a
  finished workflow, not a stall). See "Stalled-step recovery" below.
- `running` with the session actively querying — sets `advanceOnComplete = 'interrupted'`
  **and** `advanceOnCompleteStep = i`, regardless of `turnSource` (a user-source turn can be
  live while the step still reads `running` — a worker error skipped the settle, then the
  user typed — and previously that left the step stranded forever). Then calls
  `SessionManager.interrupt()` and arms a settle watchdog (`armSettleWatchdog`,
  `forceAdvanceSettleMs = 5_000` by default, a field so tests can shrink it). The engine
  advances once the interrupted turn settles (see "Stop parks the step" above) — a `result`,
  or an `ended` without one — via `onWorkflowTurnComplete`, which checks the step stamp
  (`advanceOnCompleteStep === i`) rather than `turnSource` to decide whether to consume the
  flag. If neither ever arrives (a wedged worker), the watchdog fires instead: it re-checks
  the flag/stamp/step/status are all unchanged, clears `turnSource` (so a very late result
  from the abandoned turn settles source-less and stamp-consumed — a no-op), and calls
  `advance()` itself.
- `running` with no active query (e.g. the worker died mid-step) — advances immediately;
  there is no in-flight turn whose late result could clobber the next step.

A stale `stepIndex` (duplicate click, or a second tab showing an older stepper) is ignored
the same way `approve()` ignores one. The stamp (`advanceOnCompleteStep`) is what actually
enforces "this flag only counts for the step it was raised for" — a settle or watchdog fire
for any other index is a no-op, which matters once a later step could itself be `running` by
the time a very old turn or timer resolves.

`SessionManager.consolidateStepOutput` (called from `advance()`, see "Step output
consolidation" below) is bounded by `consolidateTimeoutMs` (60s default) so a hung token
refresh or query drain can no longer leave `advance()` parked forever with `advancing`
already broadcast — this was the original reported symptom ("step marked completed, no other
actions available").

`runStep`'s two silent early returns (unresolved workflow/session, and step index out of
range) call `SessionManager.persistMeta` before returning, so a bumped `stepIndex` and a
cleared `advancing` always reach the client instead of riding on a broadcast that never comes
(see "Approve loader" below).

When a step is `pending` (never started — an advance died mid-flight before queuing its first
turn) the stepper instead shows a play-icon affordance and sends `workflowStartStep`, handled
by `WorkflowEngine.startStep`. When it is `done` at the current index (an advance that died
inside the consolidation, before bumping `stepIndex`) the stepper shows a
**Continue → next step** affordance that reuses `workflowForceAdvance` and lands in the
`done` branch above. Both cases are covered in "Stalled-step recovery" below.

### Stalled-step recovery

An advance that dies mid-flight leaves the run with no natural affordance, in two shapes
depending on how far `advance()` got:

- **`pending` with nothing running** — the advance bumped `stepIndex` but never queued the
  step's first turn. The previous step shows done, the current step shows its plain number,
  nothing moves it.
- **`done` at the current index** — the advance marked the step done and then died *inside*
  `consolidateStepOutput`, before bumping `stepIndex`. This is the nastier one: the durable
  on-disk state has `stepStatuses[i] === 'done'` while `stepIndex` is still `i`, and every
  existing gate refuses exactly that shape — `approve`/`retry` want `waiting-approval`,
  `forceAdvance` wants `running`, `startStep` wants `pending`. Observed in the wild after a
  consolidation hung ~50 minutes and the bridge restarted under it.

Both are stalls the engine created; a human presses a button to nudge past either.

**`pending` — start the step.** The stepper derives
`stalled = state.started && currentStep.status === 'pending' && !advancing && !stopping && !isSessionActive(session.status)`
— true only for the workflow's *current* step, and only when nothing else (a live turn, an
in-flight advance, a settling force-advance) is already on its way to starting it. When
`stalled`, `StepIcon` shows a play glyph instead of a checkmark on hover, and the status card
renders with a **Start step** button; both route through `ConfirmModal` (retitled "Start this
step?") before sending `{type: 'workflowStartStep', sessionId, stepIndex}`.

`WorkflowEngine.startStep` re-validates all the same conditions server-side (the client's
derived `stalled` is a hint, not authority) before calling `runStep(sessionId, undefined, true)`
— the same normal step-entry path an advance uses, so the fresh-start reset and
`{previous}` hand-off behave exactly as they would have if the advance had completed
normally.

**`done` at the current index — resume the advance.** The stepper derives
`resumable = state.started && currentStatus === 'done' && state.stepIndex + 1 < workflow.steps.length && !advancing && !stopping`.
Deliberately **not** gated on `isSessionActive(session.status)`: `advance()` never sets a
session status, so the status is still whatever preceded the approve — usually the stale
`waiting-approval` from the park, which `isSessionActive` counts as active. That gate is
exactly what silenced the `stalled` derivation for this shape. `advancing` is the only honest
marker of a live advance.

When `resumable`, the card reads *"… is done but the next step never started — continue to
resume the hand-off."* with a **Continue → next step** button, and `StepIcon` gets the same
play glyph. Both send `{type: 'workflowForceAdvance', …}` — not `workflowStartStep`, since
the step is already done and `startStep` would refuse it — and both skip `ConfirmModal`:
there is nothing to confirm overriding, unlike the running-step and pending-step paths.

`WorkflowEngine.forceAdvance`'s `done` branch re-enters `advance()`, which re-runs the
consolidation (publishing the `{outputs.<name>}` entry the dead advance never wrote), bumps
`stepIndex` and starts the next step. It declines three lookalikes: `advancing === true` (a
real advance owns the step), the last step being `done` (a finished workflow, not a stall),
and a stale `stepIndex` from another tab.

**Preventing the `done` shape.** `advance()` calls `SessionManager.persistMeta` immediately
after `stepIndex = i + 1`, instead of leaving the bump to ride `runStep`'s own `setStatus`
broadcast. Previously the bump was in-memory only for the whole consolidation window, so the
*durable* state throughout it was the unrecoverable `done`-at-current-index shape. Note the
write itself is debounced (`PERSIST_DEBOUNCE_MS`, 250ms) like every other status write — this
closes the multi-second consolidation window, not the sub-250ms one.

### Approve loader

Clicking **Approve → next step** kicks off a real background consolidation of the finished
step's output (a Sonnet query for an iterated step, which can take seconds); the button shows
a loader and disables itself the instant the click lands, and the card explains what's
happening, across every connected tab.

`advance()` sets `stepStatuses[i] = 'done'`, then sets `workflow.advancing = true` and calls
`SessionManager.persistMeta()` — a plain persist + `sessionUpsert` broadcast with no status
change — **before** awaiting `consolidateStepOutput()`. Everything from the WS handler
through this point is synchronous, so every connected tab sees the flag in the same tick as
the click.

The next-step branch persists its `stepIndex` bump immediately (`persistMeta` right after
`stepIndex = i + 1`) rather than letting the bump ride `runStep`'s later broadcast — see
"Preventing the `done` shape" above.

`workflow.advancing` is cleared right before the branch that either starts the next step or
finishes the workflow, with no broadcast of its own: both branches broadcast next regardless
(`runStep`'s `setStatus('running')`, its unresolved-ref `setStatus('error')`, or the last-step
`setStatus('idle')`), so the clear rides that message and the client never sees a flicker back
to a live-looking button. A failure during consolidation is caught and logged; the flag still
clears via the same fall-through so the loader can never hang. `runStep`'s two silent
early-return paths (unresolved workflow/session, and a step index past the end of the list)
also call `SessionManager.persistMeta` before returning, so the cleared flag and bumped
`stepIndex` reach the client even when neither branch above runs — previously those returns
broadcast nothing and the loader could hang forever.

The client derives `advancing` and `waiting` straight from `session.workflow`, same as every
other status-driven affordance in the app — no local optimistic state. The card shows while
either is true; the button shows a `Loader` and disables while advancing, and also disables
while disconnected (`connectionStatus !== 'connected'`) so a click can't be silently dropped
by the socket layer.

The flag is in-flight-only and lives in one bridge process's memory, so two boundaries clear
it explicitly rather than trusting it across a restart or hand-off:

- `SessionManager`'s constructor load loop clears `advancing` on every loaded session —
  nothing is consolidating right after a fresh boot.
- `adoptSynced()` clears it alongside its existing `isSessionActive` reset, for the same
  reason: an in-flight status belongs to whichever instance is actually running the turn.

`reconcileWithWorker()` deliberately does **not** touch the flag — it runs on every worker
liveness report, and clearing there would kill the loader mid-consolidation on a perfectly
healthy bridge.

### Step output consolidation

`advance()` calls `consolidateStepOutput(sessionId, stepIndex)` before moving to the next
step, passing the index of the step that just finished. It locates *that step's* entry marker
via `findStepStart` (the last `workflow` transcript event with `event === 'started'` and a
matching `stepIndex`, scanning backwards so a re-entered step resolves to its latest pass),
then slices the transcript from there and groups it into turns with `collectTurns` (each
`user` event opens a turn). A turn's output is its `ExitPlanMode` deliverable when it produced
one (the plan mode harness puts the plan in the `ExitPlanMode` tool input, or — in the current
harness shape, which takes no `plan` argument — in the plan file the turn wrote under
`~/.claude/plans/`), else its last assistant text block. `collectTurns` takes an optional
`roots` list (default `[]`). When the turn exited plan mode, the plan file's current text on
disk wins over everything captured in the transcript: the path comes from `ExitPlanMode`'s
`planFilePath` argument when present, else from the turn's last plan write. This covers a plan
revised by `Edit` (no `content` argument), a plan revised again after the last `Write`, a plan
written by a subagent, and a plan edited only by the plan side chat or by hand. The read is gated
by `isPlanPath(filePath, roots)` and a size cap. The inline `plan` argument of `ExitPlanMode` is a
call-time snapshot and is only the fallback, used when the file is unreadable or outside every
root, or for the legacy harness and codex, which have no file. Plan side-chat edits therefore
reach the next step when the step is approved. `SessionManager` supplies `roots` from the session's own project
roots (`rootsFor`) at both call sites; a read that fails for any reason (deleted file, outside
every root) degrades to the inline `plan` argument, then to the captured `content`, matching the
prior, purely transcript-local behavior.

A single-turn step returns that output directly — no query, no added latency. A multi-turn
step (iterated via feedback retry or a follow-up) runs a one-shot Sonnet query
(`consolidateQuery`, non-agentic: `maxTurns: 1`, no tools), given the step's initial
instruction plus every attempt's output and the feedback between them, and asks it to produce
one consolidated deliverable. That query — including the owner-token refresh it needs — is
raced against `consolidateTimeoutMs` (60s default, a field so tests can shrink it); on timeout
the race is abandoned (the query keeps draining in the background, unread) and
`consolidateStepOutput` warns and falls through to the same `lastAssistantText` fallback used
on any other failure. `advance()` awaits this whole call with `advancing` already broadcast,
so an unbounded stall here used to leave the stepper showing a finished step with no next
action — this bound is what actually enforces the method's "never blocks the workflow"
contract.

An empty consolidated output is not published: it leaves `meta.workflow.lastStepOutput` and
`outputs[outputName]` untouched rather than clobbering a previous non-empty value. A non-empty
capture is persisted immediately (`SessionManager.persistMeta`) before the next step is
queued, so a bridge crash between capture and the next transition can't lose it. `runStep()`'s
fresh-start hand-off reads `lastStepOutput ?? lastAssistantText(...)`.

Before a step's prompt is sent, `runStep` resolves the hand-off values it will need (`{task}`
from the workflow, `{feedback}` from a retry, and — only when entering a fresh-start step that
has predecessors — `{previous}` from `lastStepOutput ?? lastAssistantText(...)`), then calls
`substituteTokens` **once** on the raw template. That single `String.replace` fills `{task}`,
`{feedback}`, `{previous}`, `{roots}` (see [multi-repo-commits](multi-repo-commits.md)), `{parallel}` (see
[parallel-session-awareness](parallel-session-awareness.md)), and
every `{outputs.<name>}` from `meta.workflow.outputs` (per-session,
never shared across sessions) in one pass, so text pulled in by one token is never rescanned
for another. An `{outputs.<name>}` that is absent or resolves to blank/whitespace is reported
as missing; if any are missing the step parks at `waiting-approval` via
`SessionManager.failTurn` (so the transcript gets a Retry-able failure row,
`WorkflowState.stepFailure = 'pre-run'`) plus a marker carrying `missingOutputs`, and the
prompt is never sent — see [turn-recovery](turn-recovery.md). `usesHandoffTokens(template)`
(tested against the **template**, before substitution) gates the fresh-start auto-prepend so a
template that already references `{previous}` or any `{outputs.*}` is not also handed the same
context a second time under a `## Context from the previous step` heading. The auto-prepend
carries only the previous step's output: there is no git-diff hand-off. Tokens `{diff}` and
`{changed}` are not recognised; a literal occurrence stays in the prompt as plain text.
The shipped default workflow chains its steps through named outputs (`plan`, `implementation`,
`tests`, `refactor`) instead of relying on the auto-prepend, so each fresh step sees exactly the
earlier outputs it needs.
`{roots}` is deliberately **not** one of the tokens `usesHandoffTokens` looks for — it is
static workspace shape (which folders, which git repos, which branches), not hand-off content,
so a template using only `{roots}` still gets the normal auto-prepend, and `{roots}` itself is
resolved independent of `handoff` (it also works in a step that inherits the conversation).

### Sidebar checkmark for a finished workflow

There is no stored "workflow finished" flag; the state is derived client-side from the
workflow's step statuses. `SessionRow` computes
`finished = !session.completed && !status.actionable && isWorkflowFinished(session)` from the
same `SessionMeta` already used for `sessionRowMeta`. No new message type, no server or store
change — purely a render-time derivation from `session.workflow.stepStatuses`.

### Background tasks hold implicit advances

A settle can end with the session's CLI still owning live background tasks: a review step that
started subagents, whose `result` lands before they report back. An implicit advance (`autoAdvance`,
a plan approved mid-step, a goal met with `onMet: advance`) never fires then. The step parks, and
the notification turn that reports the tasks back reopens it (see above). That turn's settle decides
again: advance once nothing is left running, park otherwise. A held plan approval keeps its flag and
stamp, so the notification turn advances as approved. Nothing advances just because the set emptied.
Explicit Approve and force-advance are not held; the stepper confirms first when tasks are live.

### Step goals

A step can carry a goal (see [session-goals](session-goals.md)). While it is live, a settled
step turn is judged instead of taking the autoAdvance or park path: met advances or parks per
the goal's when-met choice, unmet iterates the same step, and a cap, judge failure, Stop or
failed turn parks the step with the goal paused or stopped. Forced and plan-approval advances
still win, and advance, approve, force-advance and rewind all drop the live goal. A met goal with `onMet: advance` is held the same way while background
tasks run: the step parks with the goal left active, and the notification turn re-judges it.

### Step prompt in the transcript

A step's opening prompt is one `user` event. `runStep` attaches a `StepPromptInfo` to it, so the
transcript can show the user's own words and fold the rest away. `text` on the event stays the
full prompt that was sent; the model receives all of it. The offsets index into that text and
mark where the auto-prepended hand-off ends and where the goal suffix starts. A missing offset
means that section is absent.

The bubble (`UserBubble`) renders a header row first: the step pill, then a `Prompt` toggle.
Expanding it shows the full prompt in tagged sections (context, step, goal) with a line count
and a copy button. The body shows only the user's words. A step started with nothing typed
(Approve or auto-advance) has no user words, so it renders as an outlined bubble holding just the
header. That bubble has no Edit action, because there is no text to put back in the composer;
Delete from here stays. Copy copies the user's words, or the full text if there are none.

A `started` workflow marker still reaches the item list, but it renders as an invisible anchor
(the stepper's scroll target and progress-bar source), not a divider. Events written before
`StepPromptInfo` existed, and mid-step `'workflow'` prompts such as crash-resume or plan
re-prompts, have no `step` and render as plain bubbles.

## Dependencies

`@tabler/icons-react` `IconCircleCheckFilled` for the sidebar finished icon (already an
installed icon, no new package). No other new dependencies.

## Tests

- `server/src/workflows.snapshot.test.ts` — an attached session keeps its frozen step list after a
  library edit; a snapshot ignores a provenance-only mark; a pinned ref held back after attach is
  refused; a session without `def` still resolves the live row.
- `server/src/workflows.advance.test.ts` — Stop does not flag an advance (and does not arm
  the watchdog); a stopped step parks on the SDK result and on `ended`-without-result, both when
  the result reports `subtype: 'success'` and when it reports the SDK's actual interrupt shape
  (`is_error` result stamped `stopped`) — including for an `autoAdvance: true` step, proving the
  clean park does not depend on `failed`; a step that genuinely fails (no `stopped` stamp) still
  parks with `stepFailure: 'turn'`. Stop discards a pending
  plan-approval advance (flag and stamp both cleared); `autoAdvance` still advances on a
  normal (non-interrupted) settle; a plan-approval advance still fires on a normal settle; a
  queued follow-up survives the park; force-advance still advances a running step;
  force-advance advances even when the live turn isn't the step's own; a user prompt clears a
  pending force-advance flag and its stamp; a flag stamped for an earlier step is not
  honored; the watchdog advances when the interrupted turn never settles; a late result after
  the watchdog does not touch the next step; a consolidation that hangs still advances (via
  the bounded timeout); `advancing` clears on the wire when the workflow vanishes
  mid-advance; force-advance resumes an advance that died before bumping, and declines the
  three `done` lookalikes; `startStep` runs a step an advance left pending; is a no-op when
  the step is `running` (force-advance's territory), when a turn is already live, when an
  advance is mid-consolidation (`advancing`), and on a stale `stepIndex`; does not run step 0
  before the task description (first prompt) has arrived; the bumped `stepIndex` reaches both
  the client and disk on its own; flag raised synchronously before the consolidation await;
  cleared on successful advance (both non-last and last step); cleared on a consolidation
  failure; cleared by the constructor load loop after a simulated crash; cleared by
  `adoptSynced()`; left alone by `reconcileWithWorker()`; approve/force-advance are refused and
  a typed prompt queues (instead of iterating) while a parked step compacts; a prompt queued
  during that compaction drains into the same step on settle; a parked step re-opens when a
  main-thread event proves a notification turn is running and re-parks on its result (cost
  accumulates); quiet events (subagent, system task events, replay, rate limit) re-open nothing;
  a Stop, a compaction, a pre-run failure and an in-flight advance each leave the park alone; a
  failed `autoAdvance` step still advances; a plan approved during the re-open still advances;
  a prompt sent mid-advance waits for the next step; iterating a clean park sets `iteratedStep`
  and its re-park does not alert; a Retry of a failed turn does not set it; after an advance the
  next step's first park alerts again.
- `server/src/statusMeta.test.ts` — a clean park's sidebar meta (imports `web/src/lib/format.ts`):
  non-actionable "step finished", a steady green project tab dot only while recent and unseen,
  not counted by `machineActivity`, sorted after needs-permission and before done.
- `server/src/sessions.compact.test.ts` — status restore around a compaction over a parked or
  failed step: settles back to the same status (not `done`), a stopped or dead-query compaction
  restores it too, and a compaction that itself fails does not overwrite it.
- `server/src/sessions.reconcile.test.ts` — a bridge death mid-compaction re-parks a
  `waiting-approval` step instead of demoting it to `idle` with a Continue banner.
- `server/src/sessions.turns.test.ts` — `collectTurns` (plan-mode capture, both harness
  shapes; plans-file write with no `ExitPlanMode`; revised plan; plain-text turn; a plan
  revised by `Edit` resolving from disk; an unreadable plan file degrading to the captured
  `Write` content; a plan file outside every root not being read; the on-disk file beating a
  stale inline `plan` (side-chat edit); a subagent-written plan read via `planFilePath`; an
  out-of-root or deleted `planFilePath` falling back to the inline `plan`) and `findStepStart`
  (per-step scoping, re-entry, fallback).
- `server/src/workflows.substitution.test.ts` — `usesHandoffTokens` and `substituteTokens`
  (fill, missing/blank detection, no-token no-op, the regression that tokens occurring inside
  substituted text are left literal, and that `{roots}` fills but is not itself a hand-off
  token).
- Run via `npm test` (root) or `npm run test -w server`; `tsx --test`, no new dependencies.
- No test infrastructure covers `Sidebar.tsx`; the button/card/icon behavior is manual-verified
  via the `verify` skill. `format.ts` status rules are covered from the server suite (above).

## Business rules

- A workflow picked in the new-session picker is attached with `attachPending` before the session
  starts: it waits with `started: false`, and the first prompt starts it. `detachPending` undoes it
  only while the session is still fresh (nothing run, empty transcript, no goal driving it).
- A step with a live step goal is decided by the goal at its settle, not by autoAdvance; Stop
  still parks it.
- Plain Stop during a running workflow step always parks it at `waiting-approval`; it never
  advances. Advancing requires an explicit action: Approve (once parked) or the stepper's
  "Mark as completed" checkmark (while still running).
- A plan step in Design mode (see [permissions-and-plan-mode](permissions-and-plan-mode.md#design-mode-plan-sub-mode))
  parks on a plain reply: its turn ends without ExitPlanMode, so the step stays `waiting-approval`
  and the next prompt iterates the same step. The stepper then offers Settle plan in place of
  Approve, since Approve would advance with chat text and no plan. Settle sends the plan prompt to
  the same step, and approving that plan advances as usual.
- A step configured with `autoAdvance: true` still parks after Stop — Stop overrides the
  step's own auto-advance configuration, since Stop is explicit intent to halt. A failed turn
  (`failed = true`) overrides `autoAdvance` the same way, for the same reason: there's no
  deliverable to hand on. A turn the user stopped is not `failed`, even when the SDK reports it
  in the identical `is_error` shape a real failure uses — it parks the same clean way as any
  other Stop (see [turn-recovery](turn-recovery.md#a-stopped-turn-is-not-a-failed-turn)).
- A plan-approval advance already pending when Stop is pressed is discarded, not merely
  delayed: `advanceOnComplete` and `advanceOnCompleteStep` are both cleared, so no later
  settle can replay it.
- A user prompt sent after a force-advance but before the interrupted turn settles clears the
  `'interrupted'` flag and its step stamp (the user chose to keep working on the step).
- Deny-pending-permissions and queue-pause semantics of interrupt are unchanged; queued
  messages stay held until the next explicit user send or an `iterateIfWaiting` follow-up.
- A parked step re-opens to `running` when a main-thread event proves a turn is live on it that
  the bridge did not start (a background-task notification turn); it parks again on that
  turn's result. A `'pre-run'` failure, an in-flight advance, a Stop in progress and any
  bridge-started turn never re-open it.
- An implicit advance (`autoAdvance`, a plan approved mid-step, a goal met with `onMet: advance`)
  is held while the session has live background tasks: the step parks and the notification turn's
  settle decides again. Explicit Approve and force-advance are not held. A new user prompt sent to
  the parked step drops a held plan approval.
- A closed query is final: nothing it emits afterwards reaches the session, and a workflow
  advance holds prompts and queue flushes until it finishes.
- A parked step's status (`waiting-approval`, or `error` for a failed step) survives a manual
  compaction turn — approve/force-advance/retry/prompt are all held while it runs, and a
  typed prompt queues instead of iterating, draining into the same step (never advancing) once
  the compaction settles. See "Compacting a parked step" above and
  [context-window](context-window.md).
- The force-advance affordance, and both stall-recovery affordances, only ever target the
  workflow's current step — other steps show no hover state — and each applies only while the
  step is genuinely running/stalled, never to skip ahead or re-run a step that already
  started.
- Confirmation copy differs by state: a running step warns that its turn is stopped and
  whatever it last said becomes the step's output; the last step's copy says the workflow
  finishes instead of naming a next step.
- The bridge checks `packageStepReady` before accepting **Mark as completed**.
  Once accepted, the workflow advances or finishes via a normal settle or the watchdog.
- Starting a stalled `pending` step runs it exactly as a normal advance would: same
  fresh-start behavior, same `{previous}` hand-off.
- Resuming a stalled `done` step re-runs its consolidation, so the `{outputs.<name>}` entry
  the dead advance never published is filled in before the next step starts.
- Resuming needs no confirmation dialog — the step is already done, so nothing is being
  overridden. Starting a `pending` step and force-advancing a `running` one both still
  confirm.
- The last step reading `done` is a finished workflow, never a stall; it gets no affordance.
- The Approve button shows a loader and is disabled for the entire consolidation window, not
  just until the next step's status arrives.
- The button is also disabled while the client is disconnected, since a dropped WS message
  would otherwise leave the click looking like it did nothing.
- The header is a block of two rows with no separator above the transcript: the session's title
  row, then the step row, 85px together. The step row is 51px in every state: a segment per step
  across the column, the words for the step under way beneath, and the next move (Approve,
  Continue, Start step, Settle plan) always last on the right. Its footprint is paid continuously,
  so it keeps its height, and on a phone it is paid out of the transcript.
- The words are silent in routine states (a step running, waiting for Approve, finished, or
  advancing). They say something only for the rare states nothing else on screen explains: context
  compacting, waiting on background tasks, step never started, step done but next never started,
  "Stopped on an error" when the red alert is not up, and "Interrupted" when the Continue banner is
  not up.
- The words name only the current step. The other steps are reached through the list the words
  open, or by clicking a segment, which is the step's start marker in the transcript.
- While an automatic advance merges the step's output, which can take up to a minute, the words stay
  silent and a light keeps passing through the segment. The segment fills once the next step opens,
  not at the start of the merge. Approve, when clicked, shows its loader instead.
  Where the step's name is in question, a short pause (380ms) holds the previous state, so the
  briefly broadcast `pending` between two steps never flashes "Never started".
- The picker, stepper and package controls share the transcript's centered column. The picker
  reserves a separate row for the stepper, sized as a minimum, so the cards stay put on selection.
  The header never scrolls sideways, at any width or step count: the segments shrink instead.
  The settings menu, the list and Approve stay in place.
- The list of steps opens from the words: a popover on desktop, a bottom sheet on a phone. It is
  not an in-place expansion, which would push the conversation down every time the user checks
  where they are. Opening it from an update badge keeps the list open; closing the update
  popover does not close the list.
- That list renders no `[data-progress-fill]` elements. `Transcript` counts them to learn the
  workflow's length, so a second set would double it. Progress stays on the segment line.
- Every step keeps exactly one `[data-progress-fill]` in DOM order at every width. A step that
  has not run is hidden by a transform, never unmounted or dropped, because the count is read in
  DOM order and both dropping a step and reordering them renumber the scroll segments.
- A segment is clickable only once its step has started; a `pending` step has no transcript to jump
  to and is inert, both on the line and in the list. Segments are not tab stops: the list is the
  keyboard path.
- Tapping a step in the sheet reveals it in the transcript and closes the sheet.
- The consolidation window is bounded: even a hung Sonnet query or token refresh cannot hold
  `advancing` (and thus this loader) open forever.
- Consolidation only fires when a step ran more than one turn; a single-turn step incurs no
  extra query or latency.
- On query failure, an empty result, or a timeout (`consolidateTimeoutMs`), consolidation
  falls back to `lastAssistantText` (per-step-scoped) rather than blocking the workflow.
- An empty consolidated output is never published — it can't overwrite a previously captured
  value.
- Consolidation runs on both a normal advance and a force-advance of a running step, and is
  scoped to the step index that finished, not merely "the newest started marker" — relevant
  once a step can be queued while an earlier step's consolidation is still in flight. Only a
  single-turn interrupted step hands off the raw last-said text verbatim, since consolidation
  is a no-op there.
- A step whose template references an `{outputs.<name>}` that is absent or blank never runs —
  it parks at `waiting-approval` with an error marker instead of silently substituting `''`
  and running blind.
- Tokens are only honoured where the step author wrote them: a token appearing inside
  substituted content (a step output, the task text) stays literal. Staged substitution used
  to re-expand them, so a plan that merely discussed `{previous}` was pasted once per literal
  `{previous}` — one step produced a 3.8 MB prompt from a 13 KB plan, and the turn failed for
  exceeding the context window.
- A step's deliverable during plan mode is its `ExitPlanMode` plan (inline argument or written
  plan file), not the turn's trailing chat text — the prior behavior captured the latter and
  produced near-empty outputs.
- The plan file's current on-disk text is the step deliverable whenever the turn exited plan
  mode and the file is readable, whoever edited it (the main agent, `Edit`, the plan side chat,
  or the user). It beats the inline `ExitPlanMode` `plan` snapshot and the captured `Write`
  content. The file is read at approval time, so edits made before approval reach the next step.
- `outputs` remain strictly per-session (`WorkflowState.outputs`); there is no cross-session
  write path. Perceived "leaking between sessions" was actually every session's
  `outputs.plan` being captured as the same short trailing-chatter string, then an
  implementation step improvising from `~/.claude/plans/` — a directory shared across all
  sessions on the machine.
- Sidebar row icon precedence, first match wins:
  1. `session.completed` → green **outline** `IconCircleCheck`, 14px (manual "Mark completed")
  2. `session.status === 'running'` → `Loader`
  3. `status.actionable` (needs permission / needs answer / interrupted / error) → pulsing
     `.status-dot` — always wins over the checkmark, so a session needing the
     user is never masked as "done"
  4. `isWorkflowFinished(session)` → green **filled** `IconCircleCheckFilled`, 14px
  5. otherwise → plain `.status-dot` (a clean park lands here: green "step finished")
- A clean park (`waiting-approval`, no `stepFailure`) presents like `done`: green, non-pulsing,
  labelled "step finished", `actionable: false` — so it never pulses the project tab, shows only a
  steady green tab dot while recent and unseen, and is not in the machine "needs you" count, and its badge shows only on hover/phone. Status sort puts it
  above done, below anything that needs the user. The title/dock badge does not count it, but the
  browser icon shows it as the green finished dot (`inboxCount`, `web/src/lib/inbox.ts`), and the inbox
  lists it under Finished until seen. The stored status stays `waiting-approval`; approval lives on the
  header's words and Approve button. A failed park keeps the red, actionable `error`.
- `WorkflowState.iteratedStep` is set by `iterateStep` when it re-runs a clean park (free-text
  iterate, a queued/held follow-up drained into the step). It is not set by a Retry of a failed
  turn (`stepFailure` set) nor by a background-task reopen (`reopenParkedStep`). Keyed by index,
  it self-invalidates once `stepIndex` moves on — advance, rewind and fresh start never clear it.
  Only effect: later parks of that step do not alert (see
  [web-push-notifications](web-push-notifications.md)).
- A session runs and displays the workflow as it was when attached: `attach` freezes a copy of
  the library row onto `WorkflowState.def`, so later library edits (a step inserted, reordered or
  re-pinned) reach only sessions attached after the edit. Sessions attached before this rule carry
  no `def` and keep resolving the live row, so an edit can still shift their stepper. Pinned steps
  stay refs in the snapshot, so a pinned version held back after attach is still refused before
  its step runs. A snapshot synced to another machine is held there until reviewed, so its steps
  do not run on that machine.
- The one way a frozen snapshot takes newer content is opt-in and per step: a still-pending step
  whose library content changed (a newer version of its ref, or an edited inline step) shows an
  update badge, and only an explicit Update (or Update all) replaces that step's content. Inserted,
  removed or reordered steps are never offered, so step count and order stay fixed. Running and
  finished steps, an advance in flight, and a snapshot marked untrusted never take an update. The
  server recomputes the candidate and applies an entry only if it matches what the client showed.
  See [workflow-step-versioning](workflow-step-versioning.md).
- The transcript renders only three workflow-marker events: `started`, a failure park
  (`waiting-approval` with `failed` or `missingOutputs`), and `workflow-done`. Every
  other event this engine emits (`waiting-approval` with neither flag, `approved`,
  `retried`, `interrupted`) is still written to the transcript event log exactly as
  before — `findStepStart`, `rollbackToTranscript`, and every server-side reader are
  unaffected — but `Transcript.tsx`'s `isNoisyWorkflowMarker` filters it out of the
  rendered list, since the `WorkflowStepper` and the approve card already show that
  state live. See [transcript-rendering](transcript-rendering.md#noise-reduction).
- Clicking a step in the stepper still jumps the transcript to that step's start marker, but
  the marker may not be mounted — `Transcript.tsx` windows a long transcript to its tail (see
  [transcript-performance](transcript-performance.md)). The click always dispatches
  `revealWorkflowStep()`'s `REVEAL_STEP_EVENT` (`web/src/lib/workflowReveal.ts`) — a pure
  dispatcher, no DOM lookup of its own — and `Transcript.tsx`'s listener decides the rest: if the
  marker already exists in that transcript's own viewport it unpins the transcript from
  follow-the-stream and scrolls straight to it, otherwise it drops the tail window and scrolls
  once the marker mounts.

- A step's opening bubble shows only the user's own words. For a retry, that is the raw feedback.
  On the workflow's first step, it is the task, and only when the template uses `{task}` and the
  task is non-blank. Later steps never show the task. The full prompt stays one click away.

### Per-run model and effort overrides

A step's stored `model`/`reasoningEffort` are the baseline; a run may lay its own choice over them
without touching the stored (pinned) step. `WorkflowState.stepOverrides` is indexed by step
position (`null` = none) and holds `WorkflowStepOverride` entries: an absent field means "use the
step's value", and `reasoningEffort: null` means Auto even when the step sets an effort.

- **Where they come from.** Three entry points open the same step dialog (`WorkflowRunModal`): the
  settings button on a workflow card in the new-session picker, Cmd/Ctrl+click on that card, and the
  workflow header's settings icon mid-run (`setWorkflowStepOverrides`). Before the first prompt the
  picker's dialog attaches the workflow with its changes (`setPendingWorkflow`), or, for the workflow
  already attached, sends `setWorkflowStepOverrides`; a plain click on the attached card only focuses
  the composer, so its changes survive, unless the library's steps have moved since
  (`sameStepOrder`). Cmd/Ctrl+click on any sidebar new-session entry (the primary button, a workflow
  menu item, or the bare "New session" item) opens the "Single run" window (`SingleRunModal`), which
  uses the same rows. It picks the workflow (or bare session), the per-step models for a workflow
  run, and the permission mode and worktree switch. The choice goes out on `createSession` with
  `once`, so it never sets the last-used workflow, the new-session defaults or the worktree switch.
  `WorkflowEngine.attach` stores the overrides and seeds step 0's model/effort on the session from
  the effective values.
- **Package steps take no model, effort or goal.** A step that only runs a package shows no model or
  effort rows, and no goal button, in the dialog; the engine ignores those settings for it.
- **Where they apply.** `runStep` replaces the step's model and effort with the effective ones
  (`effectiveContent`, which also runs `resolveModelId`) before the provider check, `setModel`,
  `setReasoningEffort` and the `stepModels` stamp. Retry, force-advance and `startStep` all go
  through `runStep`, so they inherit overrides with no code of their own.
- **Only pending steps are editable.** `WorkflowEngine.setStepOverrides` ignores any index whose
  status is not `pending`, so a running or finished step keeps what it ran on, and a late edit
  racing an advance either lands before the step starts or is dropped. Before the workflow has
  started it also re-seeds step 0's session model/effort, as `attach` does.
- **Any provider.** `sanitizeStepOverrides` (`shared/workflowValidation.ts`) keeps any known model,
  on either provider, and checks the effort against the chosen model's provider. Invalid entries are
  dropped, not rejected. An override that changes a step's provider, or the provider of the step
  before it, counts as a crossing: the step starts fresh as the fresh-start rule below describes,
  with a hand-off summary instead of the conversation, and parks only for a crossing the stored
  steps alone produce. A step that runs on a non-Anthropic model skips its Claude routing rule.
- **Permissions.** `setWorkflowStepOverrides` is session-scoped and rides the `setModel`
  capability, like `setReasoningEffort`.

### Steps across providers

A step may run on **either** provider, but it cannot *carry* a conversation across one: nothing
links a `claudeSessionId` to a `codexThreadId`, so a model on the far side would inherit a
transcript it cannot read. That makes the constraint a property of a **pair of adjacent steps**
rather than of a provider — which is why it is a function,
`providerSwitchNeedsFreshStart(from, to)` in `shared/providers.ts`, and not a capability flag.
(The `workflows` flag it replaced had become `true` for both providers and had no reader.)

A step that changes provider is therefore a fresh start, enforced in three places because each
catches a case the others cannot:

- **The editor** (`StepSettings.tsx`, with the gate/start link in `StepOutline.tsx`) turns `freshStart` on in the same patch as the model change and
  locks the switch, so the rule is visible while the workflow is being assembled rather than
  discovered minutes into a run.
- **The draft serializer** (`useWorkflowDraft.ts`, `crossesProviderAt`) forces it again on save,
  because a workflow stored before this rule existed still holds `freshStart: false` and saving
  it back unchanged would persist a step the runner rejects.
- **The runner** (`workflows.ts`) refuses a crossing step that is not a fresh start, naming the
  fix; and for one that is, drops the stranded conversation with `resetClaudeSession` **before**
  `setModel`, which would otherwise refuse the cross-provider switch outright.

The runner keys that check on the **resume pointers the session actually holds**, not on
`meta.model`. Attaching a workflow writes step 0's model onto the session up front, so by the
time the step runs `meta.model` already agrees with it and a comparison against it would report
no crossing at all.

Step 0 is the one case the editor cannot judge: its predecessor is whatever session the workflow
is attached to, which is not known until the run. The runner handles it with the same rule.
- A non-last step's settle (`done` while its step still reads `running`) does not raise a
  "Task complete" alert or push: `isAlertTransition` suppresses it, since an advance follows
  and a park re-alerts as `waiting-approval`. Only the last step's `done` alerts. See
  [web-push-notifications](web-push-notifications.md).

## Architectural rules

- Implicit advances go through `WorkflowEngine.holdForBackground`, never a bare `advance()`. It reads
  only the live background-task set, so a stale persisted list cannot hold a step.
- `interrupt()` stays intent-free — no caller may infer "advance" from "stop". Only
  `forceAdvance` sets `advanceOnComplete` (+ its step stamp); a plain Stop leaves it unset and
  arms no watchdog.
- Whether a settle (or the watchdog) may consume a pending `advanceOnComplete` is decided by
  the `advanceOnCompleteStep` stamp matching the current step index — not by `turnSource`,
  which previously left a step stranded at `running` forever if a user-source turn happened to
  be live when force-advance fired. The turn source only gates the (unrelated)
  cost/token/duration accumulation.
- An interrupted settle (`interrupted === true`) always parks unless it is also the `forced`
  (stamped force-advance) exception — this overrides both the `autoAdvance` toggle and a
  pending plan-approval advance, so Stop's park behavior can never be reintroduced as a leak
  through either path.
- Never advance a workflow synchronously under a live turn — always flag-and-wait via
  `advanceOnComplete`, with the watchdog as the only fallback if nothing ever settles it.
  Never call `advance()` directly on a `running` step while its turn is still active; set the
  flag then call `SessionManager.interrupt()`.
- The `handleWorkerEnded` settle fallback must stay gated on the `interrupting` set:
  non-error `ended` events are routine (fresh-start step boundaries close the old query).
- The watchdog must clear `turnSource` when it fires, so a late arrival from the abandoned
  turn is unambiguously ignored by the stamp check rather than racing the next step's own
  turn.
- Both stall recoveries are guarded no-ops the user must trigger — the workflow engine does
  not self-heal a stalled step; a human always presses the button. They reuse `runStep`'s
  existing step-entry behavior (for `pending`) and `advance()`'s (for `done`) rather than
  duplicating hand-off or consolidation logic.
- A `done`-at-current-index recovery must key off `advancing`, never
  `isSessionActive(meta.status)`: `advance()` sets no session status, so the status left over
  from before the approve says nothing about whether an advance is live.
- `advance()` must persist the `stepIndex` bump itself, immediately after setting it, rather
  than letting it ride a later broadcast — leaving it to `runStep`'s own broadcast makes the
  unrecoverable `done`-at-current-index shape the durable state for the whole consolidation
  window.
- The in-flight `advancing` flag is server-owned broadcast state only — never a local
  `useState` on the button. Local optimistic state would spin forever on `approve()`'s
  stale-index / wrong-status guards, or on a `send()` a closed socket silently drops.
- The clear-before-branch design assumes no `await` is ever inserted between clearing the
  `advancing` flag and the next broadcast (`runStep`'s `setStatus`, or the terminal
  `setStatus('idle')`); adding one would reopen a window where a client briefly sees
  `advancing: false` with a stale status.
- Clearing `advancing` on restart belongs in the constructor load loop, and clearing on
  hand-off belongs in `adoptSynced()` — never in `reconcileWithWorker()`, which runs far more
  often and would falsely clear a live advance.
- `runStep`'s silent early-return paths must call `SessionManager.persistMeta` before
  returning, so a cleared flag and bumped `stepIndex` always reach the client instead of
  relying on a broadcast that never comes.
- Consolidation reuses the transcript-walking pattern from `lastAssistantText`/`summarizeTurn`
  and the one-shot non-agentic query shape from `summarizeTurn`/`autoName`, rather than
  introducing a new query pattern.
- `advance()` is `async`; callers fire it with `void this.advance(sessionId)` since nothing
  downstream awaits its completion.
- `findStepStart`, `substituteTokens`, and `usesHandoffTokens` are pure functions (no
  `this.store`/network), enabling direct unit tests with synthetic transcript events.
  `collectTurns` is the one exception: it optionally reads a plan file from disk (`roots`
  defaults to `[]`, so existing callers that pass none keep the old transcript-only
  behavior), still with no `this.store` dependency — tests exercise the disk read by passing
  a real temp directory as `roots`.
- All prompt tokens are filled in one pass over the template rather than by chained
  `replaceAll` calls. Staged passes rescan what earlier passes inserted, which makes
  substituted content executable as template — any new token must be added to
  `substituteTokens`, not appended as another pass.
- Shipped step templates (`DEFAULT_WORKFLOW`'s "Implement MVP") tell the model to work only
  from the plan text supplied in the prompt and never read `~/.claude/plans/`; user-authored
  shared steps need the same edit made by hand in the UI, since they live in per-user
  storage, not the repo.
- `isWorkflowFinished` is kept separate from `sessionRowMeta`'s
  `{ color, label, actionable }` return rather than folded in: `projectStatusMeta` (project
  tab dot) and `alerts.ts` (notifications) both consume that shape, and workflow-done is not
  an actionable state, so folding it in would leak a checkmark into places that only care
  about things needing the user's attention.

## Related decisions

- [turn-recovery](turn-recovery.md) — the failed-turn variant of this park (`stepFailure`,
  the skipped `setStatus`, `autoAdvance` no longer firing on failure), and the failure row
  and Retry the missing-`{outputs.*}` park gets via `failTurn`.
- [multi-repo-commits](multi-repo-commits.md) — owns `{roots}` and the commit-unit grouping
  in detail.
- [session-and-project-ui](session-and-project-ui.md) — the sidebar status badge and project
  tab dot the finished-workflow icon shares its precedence chain with.
- [transcript-performance](transcript-performance.md) — the tail-windowed transcript the
  stepper's jump-to-step has to cooperate with.
- [session-rewind](session-rewind.md) — a rewind mid-workflow parks the current step at
  `waiting-approval` the same way as here, but re-derives `stepIndex`/`stepStatuses` from the
  surviving transcript's markers rather than from a live turn settling.
- [reasoning-effort-selection](reasoning-effort-selection.md) — a step's `reasoningEffort` is
  applied by `runStep` beside `setModel`/`setPermissionMode`, including when it is unset: an
  absent effort clears the session's, it never inherits the previous step's.
- [model-selector](model-selector.md) — `WorkflowRunModal` is a model `Select` call site, limited to Claude models.
- [smart-turn-routing](smart-turn-routing.md) — `runStep` also clears `SessionMeta.routingPaused`
  on step entry (alongside its `stepFailure` reset), and a step's own `routing` rule overrides the
  global smart-routing rule for the turns it runs, while it runs.
