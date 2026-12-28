# Turn interjection

## Purpose

Deliver a user message into the turn that is already running instead of waiting for that turn
to settle — the Lines analog of typing "btw ..." into Claude Code mid-turn.

Two ways in, one delivery:

- **Steer on send (default).** A plain composer send while a turn runs goes straight into that
  turn whenever it is safe to (`SessionManager.userPrompt`). When it is not safe, the prompt
  falls back to the ordinary queue exactly as before.
- **Queue on request.** Alt/Opt+Enter, or the clock button beside Send, sets `queue: true` on the
  `prompt` message: "do this after". The prompt lands in the queue, renders as a row in
  `QueuedMessages.tsx`, and can still be edited or cancelled.
- **Send now.** Each queued row has a lightning action (shown on hover or focus, or on the open row on a phone), which lifts that one item out of the
  queue and pushes it into the live turn.

The design rests on an empirically established CLI behaviour, not a documented SDK contract —
see [Data flow](#data-flow) for the measurement and its result. `SDKUserMessage.priority?: 'now'
| 'next' | 'later'` appears nowhere in the SDK docs, only in `sdk.d.ts`.

## Entry points

- The composer's Send (Enter) while a turn runs, and its queue gesture — Alt/Opt+Enter in
  `web/src/components/MentionInput.tsx`, the clock button in `web/src/components/Composer.tsx`
- `{ type: 'prompt', …, queue? }` client message (`server/src/index.ts` `handleMessage`), into
  `SessionManager.userPrompt`
- The lightning `ActionIcon` in a queued-prompt row's action group, before Edit and the cancel X; the group shows on hover or focus, or on the open row on touch
  (`web/src/components/QueuedMessages.tsx`)
- `{ type: 'interjectQueued', sessionId, queuedId }` client message
  (`server/src/index.ts` `handleMessage`)
- `SessionManager.interjectQueued` (`server/src/sessions.ts`)

## Important files

- `shared/types.ts` — `ClientMessage.prompt.queue`, `ClientMessage.interjectQueued`, its `MESSAGE_AUTHZ` row, `InterjectData`,
  `TranscriptEvent.kind` gains `'interject'`
- `server/src/sessions.ts` — `canInterject`, `interjectQueued`, `pushIntoLiveTurn` (the shared
  `intoLiveTurn` push both `interjectQueued` and the plan-comments approval path in
  [permissions-and-plan-mode](permissions-and-plan-mode.md) call), the `intoLiveTurn` branch
  through `pushTurn`/`pushTurnSafely`/`pushWithToken`
- `server/src/index.ts` — the `interjectQueued` case, and the `prompt` case passing `queue`
- `web/src/components/Composer.tsx` — the steer-aware Send label/tooltip, the queue button, the
  "⌥↵ to queue" placeholder hint
- `web/src/components/MentionInput.tsx` — Alt/Opt+Enter submits with `{ queue: true }`
- `server/src/workerClient.ts` — `linkOpen` getter
- `web/src/lib/transcript.ts` — the `'interject'` `TranscriptItem` case in `buildTranscript`,
  `reuseItem`, `foldAgentTurns`'s boundary list
- `web/src/components/Transcript.tsx` — `InterjectionRow` (outlined, not `UserBubble`)
- `web/src/components/QueuedMessages.tsx` — the Send now action, its disabled states and tooltips, the queue card (`QueueCard`) that caps and folds the list
- `web/src/lib/queueFold.ts` — the card's fold rule and wheel boundary check (pure)
- `web/src/components/QueuedMessages.module.css` — the card's cap, fold transition and row actions
- `server/scripts/spike-interject.ts` — the throwaway measurement harness this feature's `priority`
  choice came from; kept as living evidence, not wired into any build

## Important symbols

- `SessionManager.canInterject(sessionId)` — is there a turn running right now that this bridge
  can safely join: `status === 'running'`, not compacting/interrupting/rewinding/mid-workflow-
  advance, a query this bridge knows it spawned (`queryTokens`), and the worker link open *now*
  (`linkOpen`, not the optimistic `status.connected`)
- `SessionManager.interjectQueued(sessionId, queuedId, { actor, needsApproval })` — the owner
  gate first (before anything is removed, emitted, or pushed), then item lookup, then the
  attachment check (a PDF on Claude is refused, see Business rules), then `canInterject`; on success: remove the item, clear `queuePaused` only
  if the queue is now empty, emit an `'interject'` transcript event attributed to `item.actor`,
  push with `priority: 'next'` into the live query
- `SessionManager.userPrompt(…, { queue, needsApproval, actor, draft })` — after the plan-reply
  check, steers when there is no `queue` flag, no `needsApproval`, nothing already queued, no PDF
  on an engine that cannot take one mid-turn, and `canInterject` holds; otherwise the existing queue branch
- `SessionManager.deliverIntoLiveTurn(meta, { text, mentions, actor })` — the delivery both
  `userPrompt`'s steer branch and `interjectQueued` share: add a `PendingSteer` to
  `meta.steering`, upsert, `pushIntoLiveTurn` with the steer's id. Nothing is written to the
  transcript here. Queue bookkeeping stays with the caller
- `SessionManager.ackSteer(meta, steer)` — the engine took the steer in: an `'interject'` event at
  this point of the transcript, or, for a steer marked `afterTurn`, a real turn opened through
  `openTurn` (the `'user'` event and turn bookkeeping `prompt()` uses, without a push)
- `settleSteers` / `returnSteersToQueue` — what happens to steers still pending when the turn
  settles or dies (see Data flow)
- `SessionMeta.steering` / `PendingSteer` (`shared/types.ts`) — live-only pending steers, rendered
  by `SteeringMessages` in `web/src/components/QueuedMessages.tsx`
- `pushTurn`/`pushTurnSafely(meta, message, { intoLiveTurn })` — `intoLiveTurn` skips token
  resolution and reuses `queryTokens.get(meta.id)` as-is; a normal push that saw a rotated token
  would `closeQuery` first, which would kill the very turn the interjection is joining
- `SessionManager.pushIntoLiveTurn(meta, text)` — the exact `pushTurnSafely(..., { intoLiveTurn:
  true })` call this feature makes, extracted to a private helper so a second caller (plan
  comments delivered on approval, see [permissions-and-plan-mode](permissions-and-plan-mode.md))
  does not duplicate the `priority: 'next'` measurement or its rationale. `interjectQueued` is
  still the first and only caller that also removes a queue item and clears `queuePaused`; the
  second caller has no queue item to remove.
- `InterjectData` — `{ text, mentions?, actor? }`; no `source` field, unlike `'user'` — an
  interjection is always human-authored
- `WorkerClient.linkOpen` — `this.ready && ws.readyState === OPEN`, deliberately not
  `status.connected` (which stays optimistic for `WORKER_LOST_MS` after a real disconnect)
- `isQueueFolded`, `wheelLeavesList`, `QUEUE_FOLD_AT` (`web/src/lib/queueFold.ts`) — the card's fold rule and the wheel boundary check

## Data flow

### The measurement that decided `priority`

`server/scripts/spike-interject.ts` opens a bare streaming-input query (no MCP, no hooks,
`settingSources: []`), starts a turn that runs ten `sleep 3`s one at a time, and at t+6s pushes a
second message asking the model to stop and reply with a sentinel string. Three runs per arm
against CLI 2.1.260:

| arm | `priority` | `result` count | steered inside the turn |
|---|---|---|---|
| A | *(absent)* | 1 | yes |
| B | `'now'` | 2 | no |
| C | `'next'` | 1 | yes |
| D | `'next'`, pushed while parked in `canUseTool` | unmeasured (gate never held in the recorded run) | — |

`priority: 'now'` does not steer inside the turn. It makes the CLI end the running turn at its
next safe point (right after the in-flight tool's `tool_result`) and start a **second** query —
observable as a second `system:init` and a second `result`. Because the turn's last real content
was a bare user text block (not a `tool_result`, no trailing assistant text), the CLI's own
turn-well-formedness check fails and it synthesizes `error_during_execution` — this is the exact
mechanism behind the `[ede_diagnostic] result_type=user last_content_type=n/a` string a live
session showed during development. A failed synthetic result on top of a healthy turn also parks
a workflow step as failed.

`priority: 'next'` and omitting `priority` both measured identically (one result, steered inside
the turn, roughly 1.2s after the tool call already running returned). `'next'` was kept over
omitting the field because a CLI too old to know it silently drops it and falls back to the same
behaviour arm A measured — so shipping `'next'` needs no `MIN_INTERJECT_VERSION` floor.

No echo of the pushed message ever came back as a `type: 'user'` message on the stream in any
arm, so `handleSdkMessage` persists nothing extra for it (a possibility Phase 0 of the original
plan flagged and ruled out).

Arm D is the open question: whether `waiting-permission` (the CLI parked inside `canUseTool`)
drains stdin at all. The one recorded run never exercised the gate (ambient settings
auto-approved the tool before `settingSources: []` was added to the spike), so
`canInterject` refuses whenever the session is not `'running'` — including
`waiting-permission` — until this is actually measured.

### Steer on send

1. The composer sends `prompt`, with `queue: true` only for the explicit queue gesture. The
   composer's "Send" vs "Queue" wording is a hint computed from the session status, the
   `interject` capability, a PDF on Claude, the existing queue and `promptNeedsApproval`; the server
   makes the real decision.
2. `userPrompt` runs the plan-reply check first, so a typed reply to a pending plan still means
   "keep planning".
3. If the steer conditions hold, `deliverIntoLiveTurn` holds it as a pending steer (shown as
   "Sending" above the composer) and pushes it with `priority: 'next'`. No queue row ever exists
   for it, so it cannot be edited or cancelled afterwards.
4. Otherwise the prompt is queued and flushes once the turn settles, as before.

### Where a steer lands: the engine's ack

A steered message reaches the transcript only when the engine reports taking it in, so it sits
where the agent actually read it. Measured with `server/scripts/spike-interject-ack.ts`:

| engine | ack | during tool calls | during a text-only answer |
|---|---|---|---|
| Claude (CLI 2.1.288) | replay echo (`--replay-user-messages`, `isReplay: true`, matched by the pushed `uuid`) | after the tool call in flight, 1 turn | never mid-answer: the turn ends, then the CLI runs the message as a second turn |
| codex 0.156.1 | `item/started` `userMessage`, matched by `clientId` (sent as `turn/steer`'s `clientUserMessageId`), falling back to the text | next step, 1 turn | only after the whole answer, same turn |
| codex 0.162.1 (`instant_interrupt`) | same | next step | within ~0.1s: the answer in progress is abandoned |

Attachments (2026-12-28, Claude CLI 2.1.325, codex-cli 0.177.4): the ack kept the steer's id in
every run. A Claude image was read during tool calls (2 of 2) and during a text answer (as a second
turn, as plain text is). A Claude PDF was read during a text answer but not during tool calls (0 of
2), which is why PDFs queue on Claude. Codex read an image in 3 of 5 tool-call runs and 1 of 1
text runs; the two misses were logged before the answers were recorded, so their cause is unknown.

- Ack inside the turn: an `'interject'` row at that point.
- A Claude turn that settles with steers still pending marks them `afterTurn`; the ack then opens
  a real turn (`'user'` event, status, turn fields) with nothing pushed. If no ack arrives within
  `STEER_ACK_GRACE_MS` (30s), they go back to the head of the queue.
- A codex turn that settles with steers pending hands them straight back to the queue: codex acks
  inside the turn or not at all.
- A failed turn, a closed query, or a bridge restart (queued paused, since the CLI may already
  have read it) also hands pending steers back to the queue. A steered message is never lost.
- While any steer is pending, `maybeFlush` and new sends wait (`isBusy`), so a queued prompt
  cannot race the turn Claude is about to open. A second steer into the same live turn is still
  allowed until a steer is marked `afterTurn`.

### A codex answer abandoned mid-stream

A codex with `instant_interrupt` abandons the `agentMessage` it was writing when a steer preempts
it: `item/started`, deltas, and never an `item/completed`. The normalizer only persists completed
items, so the bridge follows the open message (`codexOpenMessage`) and persists its streamed text
through the same normalizer when a steer is acked, a new message starts, or the turn ends or
fails (`flushAbandonedCodexMessage`). The partial answer therefore lands before the steer, in the
order the user watched it, and the live streaming tail is reset before the reply streams.
Claude needs none of this: a stopped Claude answer is still delivered as a complete `assistant`
message with the streamed text.

### The release itself (Send now)

1. Client sends `interjectQueued`; `MESSAGE_AUTHZ` requires the `prompt` cap (same as
   `editQueued`), gated before any handler runs.
2. `interjectQueued` refuses first on `needsApproval` — the check this table cannot express: a
   guest whose prompts are held for review must not release their own by pressing Send now.
3. Then item lookup, then the attachment check (a PDF on Claude is refused — see Business rules),
   then `canInterject`.
   A `canInterject` failure returns `code: 'settled'`, not an error: the item is left queued and
   `maybeFlush` is about to send it the ordinary way the moment the turn ends — the same product
   behaviour that existed before this button.
4. On success: the item leaves the queue, an `'interject'` transcript event is written attributed
   to `item.actor` (not the clicker), and the message is pushed with `priority: 'next'` reusing
   this query's spawn-time token.
5. The client renders the new event as `InterjectionRow` — human-authored like a bubble, but
   outlined rather than filled (it opened no turn) and with no Edit/Delete-from-here (it is not a
   rewind anchor: `rewindSession` truncates from a `kind: 'user'` seq, and there is nothing
   mid-turn to rewind to).

## Dependencies

- [session-collaboration](session-collaboration.md) — the queue, `editQueued`/`cancelQueued`,
  `MESSAGE_AUTHZ`, and attribution (`item.actor`) this feature reuses rather than reinventing
- [transcript-rendering](transcript-rendering.md) — the bubble convention `InterjectionRow`
  deliberately departs from, and the `foldAgentTurns`/subagent-nesting rules it must not disturb
- [workflow-step-lifecycle](workflow-step-lifecycle.md) — why an interjection during
  `workflow?.advancing` is refused (`consolidateStepOutput` is already reading the turn)
- [context-window](context-window.md) — why an interjection during a manual compaction is refused
- [permissions-and-plan-mode](permissions-and-plan-mode.md) — `waiting-permission` exclusion,
  shared with that feature's "never opens a turn boundary" rule

## Tests

- `server/src/sessions.queue.test.ts` `describe('userPrompt steering')` — a send into a running
  turn is pushed with `priority: 'next'`, emits `'interject'` (not `'user'`), leaves the queue
  empty and the turn fields alone, and never closes the query; it queues instead for
  `queue: true`, `needsApproval` (paused), an existing queue (FIFO), compaction, an interrupt or
  rewind in flight, `waiting-permission`, a workflow mid-advance, attachments, and a closed link;
  an idle session still opens a turn
- `server/src/sessions.codex.test.ts` — a composer send into a running codex turn becomes a
  `steer: true` push with no queue row
- `server/src/sessions.queue.test.ts` `describe('interjectQueued')` — delivers into the live turn
  with `priority: 'next'` and no new `'user'` event; runs as the item's author, not the clicker;
  leaves `turnSource`/`turnStartedAt`/`turnActor`/`status`/`interruptedAt`/`workflow` untouched;
  never calls `close` on the worker stub (the token-rotation regression detector); the rest of the
  queue is untouched and un-flushed; `queuePaused` survives a partial release and clears when the
  queue empties; `idle`/`done`/`waiting-approval` all return `settled` with the item still queued;
  `needsApproval: true` is refused with nothing emitted; an item with a PDF on Claude is refused
  with its staged file still on disk; an item with images or text files is delivered on its
  staged refs, with none re-staged or deleted; an unknown id is refused; a closed worker link refuses rather
  than buffering into a future query
- `server/src/sessions.compact.test.ts` — refused (`settled`) while a manual compaction's `running`
  status is covering the session
- `server/src/sessions.turns.test.ts` — an interjection does not split `collectTurns`' turn count;
  a step slice containing one is still a single turn; `scanTurnActivity` is unchanged by one
- `server/src/messageAuthz.test.ts` — `interjectQueued` follows `prompt` (denied at `view`, allowed
  at `prompt`); the `promptNeedsApproval` refusal itself is asserted in the queue test, not here
- `server/src/queueFold.test.ts` — the fold rule (open up to four, folded from five, the user's choice both ways, never folded while editing) and the wheel boundary at the top, middle and bottom of a list, and for a list shorter than its cap

## Business rules

- A plain composer send while a turn runs steers into it by default. It queues instead when the
  user asks to (Alt/Opt+Enter or the queue button), or when steering is not safe: a PDF on Claude, a
  `promptNeedsApproval` guest, an existing queue (FIFO — a send never jumps ahead of held
  prompts), or any `canInterject` refusal.
- A steered message has no queue row, so it cannot be edited or cancelled; queueing is the way
  to keep that option.
- A steered message is pending until the engine acks it, and lands in the transcript at the ack;
  one the engine never takes in goes back to the queue rather than being lost.
- A steer Claude runs after its answer ends is recorded as a turn of its own, not an interjection.
- An answer codex abandoned for a steer keeps its streamed text in the transcript.
- A provider whose `interject` capability is false keeps queue-only behaviour.
- An interjection never opens a turn and is never a rewind anchor.
- It runs attributed to the item's author, not whoever pressed Send now.
- A `promptNeedsApproval` guest cannot release their own held item — the owner still must.
- Attachments ride a steer. Images and text files go into the running turn ahead of the text, the
  same as a normal turn, and a steer keeps its staged refs, so one the engine never acks returns to
  the queue with its files. Nothing is staged again or deleted when a queued row is released.
- A PDF on Claude queues as before, and Send now is disabled on that row with the reason: the CLI
  drops a PDF sent between tool calls without a word. Codex gets a PDF as a file path, as in a
  normal turn.
- Replies to a plan or generation card that carry files still queue, since a tool result cannot
  carry them and the files follow as the next turn.
- Refused during compaction, an in-flight interrupt, a rewind, or a workflow force-advance, and
  when the worker link is not open right now — in every case the item stays queued and flushes
  normally once the turn settles.
- Releasing one item never releases the rest of the queue, and never clears `queuePaused` unless
  the queue is now empty.
- Interjected work bills to the original turn's single `result`, so a workflow step's cost
  includes whatever ran after the interjection — correct for that one turn, but less comparable
  across runs.
- No `MIN_INTERJECT_VERSION`: the measured behaviour for `priority: 'next'` and for an absent
  `priority` is identical, so there is no version floor to gate on.
- The queue card folds itself from five queued messages and shows up to four open. A click on its header is the user's choice and holds until the queue empties. It never folds while a row is being edited.
- The queue card's list has a fixed maximum height and scrolls inside it. A wheel over the card that its own list cannot take moves the transcript instead.
- A newly queued message scrolls into view, unless an editor is open.
- On a phone, a queued row opens on tap, and its actions show on the open row.

## Architectural rules

- `'interject'` is a separate `TranscriptEvent`/`TranscriptItem` kind, not a flag on `'user'`.
  Every turn-boundary scan keys on `kind === 'user'` — `withoutCompactSpans`, `collectTurns`,
  `lastPromptForRetry`, `lastAssistantText`, `summarizeTurn`, and
  `foldAgentTurns` — and all of them stay correct untouched only because an interjection is a
  different kind.
- The push reuses `queryTokens.get(sessionId)` instead of resolving a fresh access token, because
  `pushWithToken` closes the query on a token mismatch — resolving fresh would risk ending the
  very turn the interjection is joining.
- No new `SessionStatus` value and no new `SessionMeta` field: the transcript event is the entire
  record of an interjection having happened.
- `priority` rides inside the opaque `push.message` the worker already forwards verbatim
  (`BridgeToWorker.push.message: unknown`), so `worker.ts` and `PROTOCOL_VERSION` are untouched.
- `interjectQueued`'s `{ ok: false; code: 'refused' | 'settled' }` union mirrors
  `compactContext`'s existing return shape: a lost race reads as "still queued", not as an error.
- `WorkerClient.linkOpen` exists because `status.connected` is deliberately optimistic
  (`WORKER_LOST_MS`) for a UI badge — the one caller that must not have its message silently
  buffered into a future, unattributed query needs the pessimistic answer instead.
- The CLI's `priority` behaviour and the choice of `'next'` come from a measurement
  (`server/scripts/spike-interject.ts`), not an inference from the SDK's type declarations — kept
  as a script rather than deleted so the table above can be reproduced against a newer CLI.

## Related decisions

- [session-collaboration](session-collaboration.md) — the queue, `MESSAGE_AUTHZ`, and attribution
  this feature is built on top of; gains the `interjectQueued` row and the "author, not releaser"
  note in that document's own narrative.
- [transcript-rendering](transcript-rendering.md) — gains the rule that `InterjectionRow` is the
  only human-authored transcript row that is not a bubble and carries no rewind actions.
- [workflow-step-lifecycle](workflow-step-lifecycle.md) — `workflow?.advancing` as a refusal
  condition.
- [context-window](context-window.md) — compaction as a refusal condition.
- [turn-recovery](turn-recovery.md) — why a failed turn's Retry still re-sends the original
  prompt, never an interjection that was delivered into it.
- [permissions-and-plan-mode](permissions-and-plan-mode.md) — the sibling "never opens a turn
  boundary" rule; `waiting-permission` excluded here for the same reason it is unresolved there.

## On a codex session

Send now and a steered composer send both map to `turn/steer`, which delivers into the turn already running. The protocol
carries an `expectedTurnId` precondition, so steering a turn that has already moved on fails in
the worker rather than landing in the wrong one — which is also why `canInterject` does not
demand a `queryTokens` entry for codex. That map is the Claude token store and a codex session
never fills it, so the check would have refused every Send now here.

Codex picks a steer up mid-answer only from 0.159 (`instant_interrupt`); older ones wait for the
answer to finish. `CODEX_LIVE_STEER_MIN_VERSION` drives the update hint on the "Sending" row.
The worker replaces its long-lived app-server when the `codex` binary on disk changes and no codex
turn is running, and the bridge re-probes the CLI version on the same signal, so an upgrade takes
effect without a restart.

The capability is `interject` in `shared/providers.ts`; a provider that cannot be steered hides
the button rather than disabling it, because there is no state the user could reach that would
enable it. See [openai-codex-sessions](openai-codex-sessions.md).
