# Parallel session awareness

## Purpose

Let an agent know about the user's other sessions working in the same git work tree: which files
they have uncommitted edits in, and when two running sessions change the same file. Agents name
another session with a link that renders as an inline chip: a live status mark and the session's
name, with its status in words in the tooltip.

Silent by default. An ordinary turn carries nothing extra; the agent hears about other sessions
when it asks, when a workflow step's prompt asks, or when an actual overlap happens.

On an overlap the transcript row offers "Let Lines sort it out": the user's coordinator
([lines-coordinator](lines-coordinator.md)) is told which file and sessions, decides who finishes it,
and checks the result once both are done. Guests do not see the button.

## Entry points

- `mcp__lines__list_parallel_sessions`: read-only tool, offered to Claude and Codex sessions
- `{parallel}` in a workflow step's prompt
- The overlap row in the transcript, and the note on the agent's next prompt
- "Let Lines sort it out" on the overlap row (owner only), which sends the coordinator a message
- Settings, Sessions: "Warn when sessions edit the same files" (`parallelAwareness`, on by default)

## Important files

- `server/src/editLedger.ts`: `EditLedger`, the files each session edited, reduced from transcript events
- `server/src/sessions.ts`: `parallelSessions`, `reportOverlaps`, `takeOverlapHint`
- `server/src/parallelSessions.ts`: the text agents read (`renderParallel`, `overlapHint`) and `sessionLink`
- `server/src/git.ts`: `dirtyFiles`, `lastCommitAt`
- `server/src/mcpWorkflowTools.ts`: the tool
- `server/src/workflows.ts`: the `{parallel}` token
- `web/src/components/SessionChip.tsx`: the chip; `SessionStatusIcon.tsx`: the status mark it shares with the sidebar row
- `web/src/lib/markdownImage.ts`: `markdownLinkSession`, which recognises `/session/<id>`
- `web/src/components/Transcript.tsx`: `ParallelOverlapRow`

## Data flow

1. Every stored transcript event passes `SessionManager.emitEvent`, which feeds the ledger. A file
   counts as edited once its tool result comes back clean.
2. **On demand.** `parallelSessions` takes the sessions sharing a git work tree with the caller and
   intersects their edited files with `git status`. After a restart a session's transcript is
   replayed the first time it is needed.
3. **On overlap.** When an edit lands on a file another running session has edited since that file's
   last commit, both sessions get a `parallel-overlap` event, and both agents get a note with their
   next prompt. The note is not in the transcript as user text; a transparent re-push repeats it.
4. **In a reply.** `[name](/session/<id>)` renders as `SessionChip`, which reads the session live
   from the store and opens it on click.

## Business rules

- Only sessions of the same user are considered; there is one `SessionManager` per user.
- A session in its own worktree never overlaps with one in the main checkout.
- Archived sessions are left out. A finished session is checked if it was active in the last seven
  days, and is listed only when it has uncommitted edits.
- An overlap is reported once per pair of sessions and file.
- If git cannot report what is dirty, every edited file is listed rather than none.
- The overlap event carries the other session's id and never its name, because a guest invited to
  one session may not see the other. The chip then reads "another session".
- A session the browser does not hold renders as plain text, not as a dead link.

## Limits

- Files changed from Bash are not tracked.
- A file a session edited and committed, and something else changed later, is still listed as that
  session's.
- Codex calls the tool without a session id, so it passes `cwd` and its own session may be listed.

## Tests

- `server/src/sessions.parallel.test.ts`
- `server/src/git.dirtyFiles.test.ts`
- `server/src/markdownImage.test.ts`
- `server/src/workflows.substitution.test.ts`

## Related

- [workflow-mcp-tools](workflow-mcp-tools.md), [multi-repo-commits](multi-repo-commits.md),
  [git-worktrees](git-worktrees.md), [transcript-rendering](transcript-rendering.md),
  [session-collaboration](session-collaboration.md)
