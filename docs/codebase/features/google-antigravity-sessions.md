# Google Antigravity sessions

Covers: `antigravity-turn-engine`.

## Purpose

Run Gemini sessions on the user's own Antigravity subscription. Install agy 1.6.7 and run
`agy login` in Terminal. If ACP asks for authentication, use `agy acp --login`. Reconnect
Lines to refresh account status. The CLI owns Google sign-in and all credentials.

## Entry points

The model picker offers Gemini Helium and Hydrogen. Settings shows the account and version.
The bridge checks availability before replacing a conversation during a provider switch.

## Files

- `server/src/antigravityCli.ts` discovers the CLI, account, model list and quota windows.
- `server/src/antigravityAcp.ts` handles ACP JSON-RPC and the child process.
- `server/src/workerAntigravity.ts` runs each turn and resumes the saved session.
- `shared/antigravity.ts` normalizes streaming text and token counts.

## Data flow

The bridge sends an antigravity push to the worker. The worker starts the official CLI,
selects the model and thinking level, then streams text into the existing transcript.
A new ACP session ID is saved before the prompt. Workflow steps crossing providers must
start fresh. Helpers deny all tool requests. The usage card shows recognized quota windows.

Text already streamed survives a failed or stopped turn as an ordinary reply. If agy no longer has
the saved conversation, Lines drops the pointer and says so in the failure, so Retry starts a fresh
conversation. A quota notice ends the turn as a recoverable failure, never as success.

Design mode follows the Claude proposal boundary: only safe `.kubi/` design files and the Lines
Kubi tools change, app code stays read-only, and no background Kubi agent is offered. The main agent
draws, and its instructions are Antigravity's own rather than the Claude or Codex text.

## Business rules

Google's [additional terms, section 6](https://antigravity.google/terms/) permit wrapping
the unmodified agent via ACP. Do not extract tokens, pool subscriptions or use it as an
inference proxy. Settings live in the separate `~/.gemini/lines-agy` profile.
Plan mode only permits approved reads and presents the proposed plan through Lines.
Typed replies to a completed proposal start ordinary chat turns. Only a new proposal changes the plan.
Assist and Full Auto use the shared Lines guard for recognized actions. Unmapped actions
require individual review or are denied. The CLI only receives one-time grants. Keep the existing Lines MCP
dispatcher restrictions. User MCP connections must use stdio or HTTP.

## Architectural rules

Keep worker dispatch before SDK access. Use the capability table to gate actions.
Never map an Antigravity session to a Claude session ID.

## Known gaps

No coordinator, arbitrary rewind, compaction, live steering, MCP status,
price estimate or background agents. Attachments other than images use local paths.
Claude models were absent from the tested account. Project extra folders are not passed to the CLI. Quota reporting depends on the CLI's
tab-separated response. An unsupported transport stops the turn.

## Tests

Run the antigravity CLI, ACP, event, worker and session tests plus provider switching,
workflow provider and provider parity tests with Node 22.

## Related decisions

Follow the [Codex engine](openai-codex-sessions.md) and
[provider switching](cross-provider-model-switching.md) conventions.
