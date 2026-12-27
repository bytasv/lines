# Lines, the coordinator

## Purpose

One coordinator per computer, talked to from the panel the logo opens. It sees every session that
ran on this machine, can start, message, stop and watch them, and settles who finishes a file when
two sessions edit it. It always asks before it changes anything itself. It is not synced, not shown
to guests, and reads every project on the machine.

## Entry points

- `server/src/linesSession.ts`: `ensureLinesSession` (created when an owner connects), `promptLines`,
  the instructions and the refusal table for its session
- `server/src/linesTools.ts`: `COORDINATOR_TOOLS` and `runCoordinatorTool`, the tools only it is offered
- `server/src/linesWatch.ts`: `LinesWatcher`, which wakes it when the sessions it watches come to rest
- `server/src/sessions.ts`: `linesGate`, `messageFromLines`, `restState`, `linesAsk`, `coordinatorHook`
- `web/src/components/InboxButton.tsx`, `PhoneInbox.tsx`: the panel and the logo, `LinesTalk.tsx`
- `web/src/components/LinesField.tsx`: the field; `LinesMark.tsx`: the logo's state ring and glow

## Files

- `server/src/linesSession.ts`, `server/src/linesTools.ts`, `server/src/linesWatch.ts`
- `server/src/linesMcpStdio.ts`: codex's stdio front door, which lists its tools only with `--coordinator`
- `server/src/mcpWorkflowTools.ts`: manifests by role; `start_session` takes `project`, and `model` for it only (the coordinator's own)
- `server/src/workflowCommands.ts`: `startSessionForLines`, which starts on the user's default model unless the user named one; a named model is refused before a session exists when it cannot run here (unknown, no CLI, no account), and a workflow ignores it since its steps name their own
- `server/src/guestWorkflows.ts`: `hiddenFromGuests`
- `web/src/lib/lines.ts`: which session is Lines, what the logo shows, the words around its messages
- `web/src/components/LinesRows.tsx`: its transcript rows and the "Let Lines sort it out" button

## Data flow

1. The owner's first connection creates the session, before `hello` is built. Its presence in `hello`
   tells the web app the bridge has it. A desktop install's second, `local` user gets none until used.
2. A message from the user goes into the session as an ordinary prompt, with what is on screen named
   in an owed hint. A message from Lines to another session goes through `messageFromLines`, which
   starts, steers, queues or refuses it by that session's state (see the business rules).
3. A watch is recorded on Lines' own record. An upsert of a watched session schedules a check eight
   seconds later; when every watched session is at rest, `wakeLines` starts a turn with source `watch`.
4. After eight idle hours with no open watch, the next message starts over: the conversation is
   reset, a `fresh` row is written, and the last three exchanges go along as a hint.

## Business rules

- Each computer has one Lines session per owner. It is never synced, never adopted from a row, and
  never shown to a guest. Its folder is under the owner's store root.
- Its own permission mode is fixed at `default`, and it cannot be renamed, grouped, archived, shared,
  given a goal or workflow, or rewound.
- Without a card: reading and watching; messages up to ten per turn that the user asked for; starting
  up to five sessions per turn that the user asked for. Stopping work always asks. A turn it woke itself
  for asks before any message outside the sessions the user had it watch, and before any start.
- "The user asked for this turn" is an in-memory flag, set by a typed prompt, a flushed queue item, an
  acknowledged steer or an answer to one of its own cards. Retries, restarts, recovered cards and
  background reports leave it off.
- A message to another session is refused when that session is archived, read-only, from another
  computer, not run here, parked at a workflow step, or not started. A message starting with `/` is refused.
  An idle, finished or failed session starts a turn; a running one is steered or queued; a session
  waiting on a card gets it queued and its card is not touched.
- Lines never answers another session's permission, question or plan, and cannot stop a session that
  waits for permission.
- Its messages are labelled as Lines' or as "you, through Lines" wherever they appear. The permission
  judge reads them as an agent's words, not the user's; only what the user asked Lines for counts as theirs.
- It wakes itself at most ten times without a word from the user. After that it says so and waits.
- Guests of a session see the messages Lines sent into it, but not what the owner had asked Lines.

## Architectural rules

- What the coordinator may do is decided in one place, `linesGate`, for both engines and both the hook
  and the permission path. A tool it is not offered is refused by the dispatcher as well.
- `restState` is the only test of whether a session has come to rest. A new kind of background work
  must be added there.
- Who said a message is carried on the message itself (`via`, `viaAsk`) through every path a message
  can take: steers, queue, Retry, the provider-switch summary and workflow tasks.
- Stored messages carry no record of the owner's own asks to guests; `guestTranscript` removes them.

## Tests

- `server/src/linesSession.test.ts`, `server/src/linesTools.test.ts`, `server/src/linesWatch.test.ts`
- `server/src/sessions.via.test.ts`, `server/src/linesPanel.test.ts`
- `server/src/sessions.switchProvider.test.ts` (what the coordinator sent is not carried as the user's)

## Limits

- Edits made through Bash are not tracked for overlaps; the edit ledger is lost on restart.
- Pending notes are held in memory: after a bridge restart they show, but the agent no longer gets them.
- It sees only sessions that ran on this computer.

## Related

- [parallel-session-awareness](parallel-session-awareness.md), [workflow-mcp-tools](workflow-mcp-tools.md),
  [inbox](inbox.md), [permissions-and-plan-mode](permissions-and-plan-mode.md),
  [conversation-mode](conversation-mode.md), [session-collaboration](session-collaboration.md)
