# Suggested replies

## Purpose

When an agent stops and waits for the user, offer up to three short replies to tap under its last message
instead of typing: `Yes, commit and push`, `Commit only`, `Push and release`, `Done`, `Retry`, one reply
per option, or for two or three yes/no decisions `Yes to both` with the one that stands alone. When the agent's short version (see quick-view) lists up to three options, those options are the replies, and no model is asked. A tap sends exactly the words shown. Off in Settings → Transcript, and the model call stops with it.

While a plan the user answered with a message is still open, `Update the plan` comes first, then at most two model replies. It is fixed text, so it shows even when the model answers `NONE` or fails. It is how the user moves an answered plan on to an update, without the agent rewriting the plan after every question.

## Entry points

- `server/src/replySuggestions.ts` (`ReplySuggester`) — registered in `server/src/userContext.ts` after
  `GoalEngine`, on the turn-complete fan-out, so parks, advances and goals are already decided.
- `web/src/components/SuggestedReplies.tsx` — the row under the agent's last message and the glide of a picked reply.
- `web/src/components/SessionView.tsx` — decides whether the row may show at all.
- `shared/types.ts` (`waitsForUser`) — the one rule both sides use for "the agent waits for the user".

## Files

- `shared/types.ts` — `'reply-suggestions'` event kind, `ReplySuggestionsData`, `UserUiSettings.suggestedReplies`,
  `waitsForUser`.
- `server/src/replySuggestions.ts` — `lastTurn`, `replyRequest`, `parseReplies`, `ReplySuggester`.
- `server/src/goals.ts` — re-exports `goalDrivesTurns` and `hasUnfinishedWorkflow`, now defined in shared.
- `web/src/lib/suggestedReplies.ts` — `currentSuggestions`, `firstSaidAfter`: which offer still applies.
- `web/src/components/SuggestedReplies.module.css` — the dashed, flat look.
- `web/src/components/Composer.tsx` — `onEmptyChange`, so the row hides while the box has text.
- `web/src/components/Transcript.tsx` — the `suggestedReplies` slot after the workflow question.
- `web/src/store.ts`, `web/src/components/TranscriptSection.tsx` — the setting.
- `.kubi/components/SuggestedReplies.kubi.tsx` — Kubi definition.

## Data flow

1. A turn settles (`sessions.addTurnCompleteListener`). The engine returns early if the turn was interrupted or
   failed, the setting is off, `waitsForUser` is false, or the turn's text is empty.
2. `lastTurn` takes the text the agent said after its last tool call. The helper (Haiku, or GPT for a GPT session,
   through `sessions.helper`) gets up to 3,000 characters in `<message>` tags. If the Quick question
   is missing from the end of the reply, it is appended within that limit on every provider.
3. When the turn's short version has neither options nor a question, the same request also asks for an `ABOUT:`
   line: one sentence on what the replies answer. `parseAbout` keeps it when it is 160 characters or fewer, and
   `parseReplies` never reads that line as a reply.
   `parseReplies` reads the lines before a `NONE` line as replies; `NONE` ends the list, and what follows it is
   an explanation. It keeps up to three short lines, dropping questions, slash commands and anything over 40 characters.
   With an open answered plan (`SessionManager.hasAnsweredPlan`), the prompt tells the model not to offer plan updates or
   approvals and drops the leftover rule, and the list is `Update the plan` followed by the model's replies.
4. Nothing is written if the session moved on, was deleted, the turn's result is no longer the last one, or the plan is
   no longer an open answered one. The check has no `await` before the emit. A `reply-suggestions` event is appended with the result's seq.
5. The web scan (`currentSuggestions`) shows the replies only while the last `result` is the one they name and
   no user prompt or interjection came after it.
6. A tap calls `send` with the reply text and pins the session tab. The picked pill fills, then glides to the place of
   the message that comes back. If none comes within 4 seconds, the pill is released and the replies return.

## Dependencies

- `turn-summary` path (same helper, same small model, same settle fan-out).
- `session-goals` and `workflow-step-lifecycle` (the goal and parked-step state that `waitsForUser` reads).
- `transcript-rendering` (the event kind is a transcript event; older clients ignore unknown kinds).
- `permissions-and-plan-mode` (the open-plan check, `answeredPlanOpen`, decides the first reply).
- `background-tasks` (a parked step with background tasks resumes by itself, so it gets no replies).

## Tests

- `server/src/replySuggestions.test.ts` — `waitsForUser` table, `lastTurn`, `parseReplies`, the prompt with and
  without later steps, and the engine over a real `SessionManager` and `WorkflowEngine`.
- `server/src/suggestedReplies.test.ts` — the web scan (`web/src/lib/suggestedReplies.ts`).

## Business rules

- Replies appear only when the agent is waiting: status `done`, `idle` or `waiting-approval`, no interrupted
  flag, no queued or steering prompt, no active or judged goal. A parked step counts only when the step itself is
  waiting for approval, with no failure, no step goal driving it, and no background task.
- The leftover rule ("Push", "Push and release") is left out of the prompt while a later workflow step exists.
  An explicit offer still counts everywhere.
- Two or three yes/no decisions on the agent's next steps get `Yes to both` (or `Yes to all`) first, only when the
  message proposes or recommends every one of them, then the one that makes sense alone. Open questions, more than
  three decisions, or a message that advises against one of them get no bundled reply.
- With an open answered plan, `Update the plan` is always the first reply, and the list never has more than three.
  Nothing is shown for a plan that was approved, declined or replaced.
- A tap sends exactly the text shown. Taps in the first 300 ms after arrival, and any second tap, are ignored.
- Replies are never shown while the composer has text, while the session is read-only, in conversation mode, in
  the workflow concept choice, or for a guest whose prompts need approval.
- A turn's replies are never shown after a newer turn, a new prompt, or a deletion.
- The setting off skips the model call, not just the row.
- The line saying what the replies answer is asked for only when the short version has neither options nor a question.
  It is stored with the replies only when at least one model reply is left, so the fixed "Update the plan" alone has none.
  It is drawn above the replies in Quick view only, inside the row, and it stays there when a reply is tapped.

## Architectural rules

- Replies are a transcript event, not state on `SessionMeta`: they are derived per result, and an older client
  ignores the unknown kind.
- The bridge and the web read the same `waitsForUser`, so a row never shows where the bridge would not offer one.
- The model never sends anything: a reply reaches the agent only through a tap on visible words.
- The helper runs tool-free and outside the project directory, like the other helper queries.
- Nothing awaits the suggester: its failures are caught and logged.

## Related decisions

None recorded.
