# Quick view

## Purpose

Quick view shows a reply, or a plan, as a short version first: a bold title, a sentence or two with the
details, then the few things it comes down to, one under the other, behind round marks. "Full reply" under it opens
the whole text. Someone in a hurry, or less technical, reads only the short version and decides from it.

Quick replies is on by default. The owner can turn it off in Settings → Transcript. The machine's
`quickReplies` setting controls both the request for short versions on new typed turns and the display
of existing replies and plans. An explicit `false` is respected. Switching it off leaves saved text intact.

Agents write the short version themselves. The short version is a fenced `quick` block that starts the last
message of a turn; the bridge takes it out and stores it beside the text, so everything that reads replies
sees the full text. A plan's block says more than a reply's and is what the user approves from.

An offer the agent makes in its reply (something it can do, or a choice of next steps) is always in the short
version: in its `ask` question, or as `options`. When the user asks which or what things there are, the short
version gives them all by name in a `list`, without descriptions; the descriptions stay in the full reply.

## Entry points

- `server/src/quickPrompt.ts` — the note that asks for the block (`QUICK_PROMPT`, `QUICK_PLAN_PROMPT`,
  `quickVoicePrompt`) and the send-back for a plan without one (`PLAN_QUICK_MISSING`).
- `server/src/sessions.ts` (`quickNoteFor`, `planLacksQuick`, `withQuick`, `planQuick`) — attaches the note to a
  prompt, takes the block out of the messages, and holds a plan back once when its short version is missing or thin.
- `web/src/components/Transcript.tsx` (`QuickTurn`) — draws a short reply in the transcript, with its work folded
  under "Full reply".
- `web/src/components/PlanPane.tsx` (`PlanDock`) — a waiting plan docked above a phone's message box.
- `web/src/components/SessionView.tsx` — opens the shared `ConfirmModal` on first manual expansion.
- `web/src/components/TranscriptSection.tsx` — independent Quick replies and Suggested replies switches.

## Files

- `shared/quickReply.ts` — `QuickReply`, `takeQuick`, `storedQuick` (reads today's and older shapes), `keyFacts`,
  `quickText`, `spokenLine`, `copyBlock`. Pure, shared by bridge and web.
- `web/src/lib/quickView.ts` — `quickTurns`: wraps the work of a finished turn behind its short reply.
- `web/src/lib/sessionPlans.ts` — `shortPlan`: a plan's short version, only while the plan text is unchanged.
- `shared/types.ts`, `web/src/store.ts` — `UserUiSettings`, `setQuickReplies`, `claimQuickRepliesHint`.
- `web/src/components/SettingsModal.tsx` — opens directly on the Transcript section.
- `web/src/components/QuickAnswer.tsx`, `QuickAnswer.module.css` — the one-column layout, the round marks, the copy button.
- `web/src/components/CopyBlocks.tsx`, `web/src/lib/rehypeSourceSpans.ts` — copy on hover for code, quotes and tables.
- `web/src/components/SessionView.tsx`, `web/src/components/SuggestedReplies.tsx` — options of the short version
  become the suggested replies. Without options, the reply helper also sees the short version's
  question even when it appears only in Quick view.
- `web/src/lib/speechSelector.ts`, `web/src/components/ReadAloud.tsx` — conversation mode reads the short version.
- `.kubi/quick.ts`, `.kubi/components/QuickAnswer.kubi.tsx` — Kubi definition and sample data.

## Business rules

- A block is read only from the start of a message, after at most a short preface. A broken block is dropped,
  unless it is all there is; while streaming, a half-written block stays hidden.
- A reply without a readable block stays full. Older stored replies keep reading: a single `say` becomes the title.
- The first time an owner manually opens "Full reply", "Got it" leaves the answer open and
  "Open settings" takes them to Transcript. The synced `quickRepliesHintSeen` flag prevents repeats.
  Search results, plan expansion, guest views, the coordinator and voice conversations skip this dialog.
- Typed slash commands and coordinator prompts skip the short-version request. Voice has its own prompt.
- Replies show at most three facts or numbers; a plan's short version keeps up to eight facts. More are counted as
  "N more" in the reply's own switch.
- Options are text. They are answered with the suggested replies above the message box, which list them only when
  there are at most three; with more, the user types.
- Round marks are plain grey discs with a number or a sign. Only the number of the agent's pick is emphasised. Yellow
  signs (for you, question, risk) need the user. Nothing in the list is clickable.
- With Quick replies enabled, a Claude plan gets one retry if its short version has at most three
  parts (facts plus one for explanatory text), including when missing. Other providers skip this retry.
- A short version embedded in an Antigravity plan goes on the approval card even when no
  assistant text accompanies the plan. Approval sends the full plan without the short block.
- Copy on hover shows only on code blocks, quotes and tables, including those inside lists. "Copy reply" sits in
  the same bar, so a reply without such a block has no copy button.
- An offer made in passing in the full reply is in the short version too: as the `ask` question, or as options
  when it is a choice. It is never invented: an agent with nothing to offer writes no `ask`.
- A question about things (which, what) gets its answer as a `list` of names, up to 20, with the rest counted
  as "N more". The names are copied and read aloud like the rest of the short version.
- A short version with neither options nor a question gets a line above the reply buttons saying what they
  answer (see suggested-replies). It is shown only in Quick view.
- Conversation mode reads the short version aloud.

## Dependencies

- `suggested-replies` — the options of a short reply become its replies.
- `permissions-and-plan-mode` — a plan's card carries its short version and its send-back.
- `conversation-mode` — the spoken short version.
- `transcript-rendering` — the rows that wrap the full work.
- `mobile-client` — the docked plan.

## Tests

- `server/src/quickReply.test.ts`, `server/src/quickView.test.ts`, `server/src/rehypeSourceSpans.test.ts`
- `server/src/sessions.queue.test.ts`, `server/src/sessions.turns.test.ts`, `server/src/sessions.codex.test.ts`
- `server/src/providerParity.test.ts`, `server/src/sessions.ended.test.ts`, `server/src/sessions.assets.test.ts`
- `server/src/replySuggestions.test.ts`
