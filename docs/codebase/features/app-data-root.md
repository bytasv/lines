# App data root

## Purpose

Defines the machine-global directory that holds all server-side app state — per-user stores (sessions, transcripts, workflows, auth, settings).

## Entry points

- `server/src/store.ts` (`APP_ROOT` constant)

## Important files

- `server/src/store.ts` — root constant, `userStoreRoot`, `createStore`
- `server/src/index.ts` — picks the flat root for the implicit `local` user vs `userStoreRoot(userId)` for real users
- `server/src/transcriptSlim.ts` — keeps the transcript files small: the save-time filter and the slimming of archived sessions

## Important symbols

- `APP_ROOT` — `LINES_APP_ROOT` if set, else `~/.lines-app`, the machine-global app root
  (`server/src/workerProtocol.ts`; a dev stack sets `~/.lines-app-dev`, see
  [local-dev-orchestration](local-dev-orchestration.md#dev-and-prod-side-by-side))
- `userStoreRoot(userId)` — `~/.lines-app/users/{userId}`, one flat-JSON store per user
- `createStore(root)` — flat-JSON persistence rooted at the given directory
- `loadTranscriptRaw(sessionId)` — cached, unparsed JSONL lines for a transcript; used to build the wire frame without a parse/stringify round-trip
- `loadTranscript(sessionId)` — cached parsed events, lazily built from the same cache entry
- `slimTranscript(sessionId, opts, stillWanted)` — rewrites one transcript as its slimmed form via a `.slimming` temp file, then renames it into place
- `slimEvent(event, { images })` and `startSlimming(store, sessions)` (`server/src/transcriptSlim.ts`) — what is kept, and the sweep at start-up and once a day
- `loadProjects()`/`saveProjects()` — `projects.json`, sanitized to `Project[]` on
  every read (see [multi-root-projects](multi-root-projects.md))
- `server/src/worktrees.ts` — `WORKTREE_ROOT` (`~/.lines-app/worktrees`), where a
  Lines-managed git worktree's directory lives by default; see [git-worktrees](git-worktrees.md)

## Data flow

`index.ts` resolves each user's store root (`APP_ROOT` for `local`, `userStoreRoot(userId)` otherwise) → `createStore` reads/writes flat JSON files under that root.

## Dependencies

None.

## Tests

- `server/src/store.test.ts` — transcript cache hit/miss on mtime+size, cache extension on append, a second writer's lines kept, LRU eviction, torn-trailing-line tolerance, compact `sessions.json` write.
- `server/src/transcriptSlim.test.ts` — the duplicate answer is not saved; a slimmed transcript shows and searches the same; the last event survives; only long-archived, idle sessions are slimmed; a session written to, deleted or unarchived mid-sweep is left alone; another install's copy is never rewritten.

## Business rules

- The app data root is `~/.lines-app`, or `LINES_APP_ROOT` when set. Separate roots are separate
  installs: own bridge lock, device identity, run files and per-user stores.
- The `local` user uses the flat root directly (legacy single-tenant layout); real user ids live under `~/.lines-app/users/{id}`.
- No machine-wide asset lives under the root any more: response compression (see
  [turn-recovery](turn-recovery.md)) is a vendored constant in `server/src/caveman.ts`,
  not a runtime checkout. `~/.lines-app/plugins/` may still exist on a machine that ran
  an older build that git-cloned a plugin there; it is a legacy directory nothing
  reads or writes, left in place rather than deleted on upgrade.
- A git worktree Lines creates for a session or on request defaults to
  `~/.lines-app/worktrees/<repo>/<slug>` — app state, not a folder under the user's
  own checkout — grouped by repo name so two projects can reuse the same branch name.

- Transcripts of archived sessions are slimmed once they have been archived for 7 days: records and fields nothing reads back are removed. The chat, paging, search, rewind and resume read the same result.
- Images the agent looked at (tool results) are removed 30 days after archiving. The pixels are then gone for good, since Claude's own log expires around then. Images the user attached are separate files and are never touched.
- Transcripts never sync to storage, and no session is deleted automatically.
- The copy of each tool's answer (`tool_use_result`) is not saved in new events.

## Architectural rules

- All persistent paths must derive from `APP_ROOT` / `userStoreRoot`; never hardcode the home-directory path elsewhere.
- `createStore` keeps an in-memory, per-user transcript cache (raw lines + lazily-parsed events), revalidated by `statSync` mtime/size and bounded by count and byte size (LRU eviction). An append drops the cache entry when the file's size no longer matches it, so lines another writer appended (a dev bridge whose `transcripts/` is symlinked to this root's) are re-read rather than hidden.
- The sole-writer assumption is enforced, not just assumed: `~/.lines-app/bridge.lock` (`server/src/index.ts`) is claimed by every bridge unconditionally — relaying or not — so a second bridge process refuses to start rather than becoming that second writer. See [hosted-machine-access](hosted-machine-access.md#one-bridge-speaks-at-a-time) for the claim/preempt/refuse rules; `LINES_ALLOW_MULTIPLE_BRIDGES=1` is the documented way to run two anyway.
- A slimmed transcript is written beside the original, checked for size, and swapped in only if the session is still archived, not running, and unchanged since it was read. Every kept event keeps its `seq`, `ts` and `uuid`, and the last event is always kept. `slimmed-transcripts.json` records what was done; it is local and never synced.
- Any reader of a transcript field must be checked against `slimEvent` before that field or record type is dropped from it.
- `sessions.json` writes are not pretty-printed and are debounced (see `SessionManager.persist`/`flushPersist` in `server/src/sessions.ts`) — a status-transition burst coalesces into one write instead of one synchronous whole-file rewrite per transition. Broadcasts still fire immediately; only the disk write is delayed.
- `projects.json` migrates once at store construction, mirroring `GuardAllowlist`'s
  constructor migration: the pre-multi-root `string[]` form (or any junk an older
  build wrote) is sanitized to `Project[]` and rewritten only when the sanitized
  form actually differs, so a second `createStore` on an already-migrated file
  leaves its bytes untouched. `loadProjects()` itself never writes — only the
  one-shot migration does.

## Related decisions

- [multi-root-projects](multi-root-projects.md)
- [hosted-machine-access](hosted-machine-access.md) — `bridge.lock`, the mechanism enforcing the
  sole-writer rule above
- [git-worktrees](git-worktrees.md) — `WORKTREE_ROOT`
