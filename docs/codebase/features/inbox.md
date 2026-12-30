# Inbox

## Purpose

What needs the user, across every connected machine, and the open session tabs, in one list. On a desktop the Lines mark at the
top of the machine rail (and in the documentation's header) opens it beside the logo, ⌘J toggles it.
On a phone the same mark stands in the top left of every screen and opens it over them.

Each row says what the session is stopped on, and takes the answer where it is listed: a permission
or question card, a plan's approve or keep-planning, Continue, Retry, approving a finished step, or a
few typed or dictated words. The session itself is one click away. Finished sessions wait there too,
until seen.

The panel also holds the conversation with Lines, the coordinator on this computer
([lines-coordinator](lines-coordinator.md)). While it works, asks, or has something new, the panel opens
on that conversation instead of the list; its row is listed here when it needs the user or has replied
while the panel was shut. Its field answers a card in words, dictated or typed, as the rows do.

## Entry points

- `web/src/components/InboxButton.tsx` — the logo button and its popover (desktop), `inboxName`
- `web/src/components/Inbox.tsx` — the desktop list: rows, the open row's body, `InboxActs`
- `web/src/components/PhoneInbox.tsx` — the phone's inbox and its logo button (`PhoneInboxButton`)
- `web/src/components/InboxReply.tsx` — the line back: typed or dictated words, sent as the answer
- `web/src/components/PlanAsk.tsx` — a plan's compact card, approve or keep planning
- `web/src/components/LinesTalk.tsx` — the conversation with Lines in the panel, and its field
- `web/src/lib/lines.ts` — which session is Lines, when the panel opens on it, what the logo shows
- `web/src/lib/inbox.ts` — the rules: which sessions are listed, as what, the count, the rows
- `web/src/lib/useInbox.ts` — the open inbox's state: rows kept in place, the row in hand, completion
- `web/src/lib/pageFocus.ts` — whether somebody is looking at this window

## Files

- `web/src/lib/inbox.ts` — pure: `inboxEntries`, `inboxRows`, `isQuiet`, `inboxCount`, `keepRows`,
  `kindNow`, `openRequest`, `answerTo`, `planEdited`, `answerWords`
- `web/src/lib/useInbox.ts` — `useInboxCount`, `useInbox`, `useInboxDraft`, `useInboxFold`,
  `useKeptScroll`, `dictatingIn`, `verdictOf`
- `web/src/components/Inbox.module.css` — the popover, rows and reply field, on the composer's palette
- `web/src/store.ts` — `inboxOpen`, `setInboxOpen`, `inboxOf`, `sessionOnScreen`, `showSession`
  (closes the inbox), `AckSession` in `App.tsx` (marks what is on screen as seen)
- `server/src/sessions.ts` — `pendingTools` (what each open permission card asks about), the activity
  clock (`activeAt`, stamped by `setStatus` and the direct writes), `ackSession` (a parked step is
  marked seen) `markSeen` (puts a session aside, with `seenAt`) and `setInboxHidden`
- `server/src/index.ts` — handles `markSeen` and `setInboxHidden`; owner only
- `server/src/userContext.ts` — `putAside`: on a dev bridge, both are kept beside the installed app's
  read-only sessions, whose rows stay as they are
- `server/src/workflows.ts` — clears `parkSeen` when a step parks again (rewind, a clean park)

## What is listed

Source is the sidebar's own row reading (`sessionRowMeta`), so a row and its sidebar entry agree.

- Left out: archived sessions, muted groups, sessions on a machine someone shared with the user, and
  sessions on a machine this browser has no live link to (the machine on screen is always listed).
- Needs the user (counted): a permission, a question, a plan, an interrupted turn, a failed turn.
  A sign-in failure has no words to give, so it is only opened.
- Finished (not counted): a finished turn, a clean workflow park, a
  completed workflow. Only for `RECENT_FINISH_MS` (24 hours), and only until it is seen.
- Hidden sessions are listed under the Hidden filter only, whatever goes on in them, and never counted.
- Order: sessions at work first, then the last to move, in each section.

## Sections

- **Open**: every open session tab, idle ones included. A muted, shared or unreachable tab is listed
  too, but never asks for anything and is not counted.
- **Not open**: sessions without a tab that are listed by the rules above, as before.
- A row that changes section (its tab is opened or closed) moves to the end of the other one while the
  inbox is open. Rows do not reorder under the pointer otherwise.
- A section folds by its title, remembered per device. Not open has Hide all; the Hidden filter has
  Show all.
- The filter over the list is Inbox or Hidden, and starts on Inbox each time.

## Hidden

Hiding takes a session out of the inbox and its count on every device (`SessionMeta.inboxHidden`) until
it is shown again; activity does not bring it back, unlike Mark seen. Notifications are not affected.
Lines and sessions on a machine shared with the user cannot be hidden.

## Opening a row

No row opens or takes the focus by itself. The one the user had open, and where the list was scrolled
to, are kept until the page reloads. A click opens any row in place, idle, running, seen and hidden ones
too: the last words, what the session stands on if it waits, and a reply. The arrow goes to the session.
A tab whose machine cannot be reached has nothing to show and is gone to; a shared session shows its
last words only.

## The count

One number, used by the logo, the browser tab and the app's badge. Counts what needs the user, minus
the session on screen. A session on screen counts from the moment nobody is looking at it, which is
checked again on focus and blur. Finished work shows as a green dot, never as a number.

The session on screen is counted as looked at only while the window has focus. On a touch screen,
"focused" means the page is visible, because an iPhone reports focus only after a touch.

## Answering

- Permission: Allow or Deny, as on the card. Typed words under a deny are the reason sent back. On
  Codex, the deny goes first and the words follow as a prompt.
- Question: the question card's own answers.
- Plan: Approve, or Keep planning. Typed words keep planning with those words. Comments saved on the
  plan go along. A plan with no text, or one edited in its side chat, is answered in its session.
- Interrupted turn: Continue. Failed turn: Retry (a sign-in failure has only Open session).
- Parked workflow step: Approve, only when the step header would give a plain, enabled approve on
  the machine on screen. Otherwise the row opens the session.
- Any row: a message sent from its line goes as the next message in the session.
- Finished: Mark completed closes the tab and completes the session (the same as the session's own
  menu); Undo unarchives it and reopens the tab where it was.

After an answer the row closes and no other opens. A row that is being typed in, or dictated into,
stays open until the words are sent or left.
Rows do not move while the inbox is open: a row dealt with keeps its place until it closes.

## Seen

- Mark seen (per row, and Mark all seen for every row that wants something, but not Lines' own) puts
  the session out of the count, the tab title and the badge on every device. An open tab stays, quiet.
  An unopened row leaves the list. The request stays unanswered, and the row comes back at the next
  thing that happens in the session.
- Looking at a waiting session does not mark it seen; only the button does.
- The clock behind this is the session's activity clock (see [session-and-project-ui](session-and-project-ui.md)),
  so viewing, renaming or regrouping a finished session does not bring it back to the top.

- A finished turn is seen when its session is on screen with focus (`ackSession`, status `done` to
  `idle`).
- A parked step is seen the same way; it stays parked, it only stops being news (`parkSeen`).
  Starting a new park clears it.
- The acknowledgement is sent again after a dropped link, which may have lost it.

## Keyboard and popover (desktop)

- ⌘J opens and closes the inbox from anywhere, including the composer. Not while a Preview or a
  dialog is up.
- Esc closes the popover, unless a recording is running (Esc then discards the recording) or an
  overlay opened from a row is up. The popover does not close on its own Esc handler; the key is
  handled after the cards inside have had theirs.
- A click outside closes it, except while dictating or while an overlay opened from a row is up.
- Open session also leaves `/docs` for the session.

## Phone

- The logo is one button over every screen of the shell, and does not move while the layers do. With
  the inbox up it becomes × and goes back to the screen under it.
- The inbox lies over the three layers, which keep their place (`phoneView` is not changed). Swipes
  are off while it is up. Opening it from a session shrinks the session into the picked row, and
  picking a row grows the session back.
- Sections: Open, then Not open, as on the desktop. A tapped row opens in place and ends
  in Mark seen, Hide and Go to session. Rows that want nothing also have the arrow in the corner. Open rows keep × to close and ✓ to complete when
  not running. Mark all seen is in the header; the ⋯ menu has Close other sessions.
- Turning the phone, going to a session or a machine, or a URL change closes it in the same update.

## Data flow

- The bridge keeps, per session, the tool each open permission card asks about. Two cards open leave
  the session waiting on the newest; answering one brings back the other's card.
- A session's rows come from the store (`sessions`, `sessionMachine`, `machines`, `sessionGroups`)
  through `inboxOf`. The rows' transcripts are loaded one at a time, the row in hand first.
- Answers are the normal messages (`permissionResponse`, `prompt`, `continueTurn`, `retryTurn`,
  `workflowApprove`, `completeSession`, `unarchiveSession`, `ackSession`). What the list shows after
  an answer is the transcript's answer, or the words given here until the bridge says otherwise.
- Open tabs in the inbox are the shared tab list (see [session-and-project-ui](session-and-project-ui.md)).

## Tests

- `server/src/inbox.test.ts` — what is listed and as what, the open sections, the count, rows kept in
  place, the hidden filter, which request a row may answer, answers in words
- `server/src/sessions.activity.test.ts` — what moves the activity clock and what does not, Mark seen
  with an older or newer clock
- `server/src/messageAuthz.test.ts` — a guest cannot mark the owner's sessions seen
- `server/src/sessions.permission.test.ts` — two open cards, the newest left, no stale tool after a
  flush or a closed query
- `server/src/workflows.advance.test.ts`, `server/src/workflows.rewind.test.ts` — `parkSeen` set by
  seeing a park, cleared by a new one
- `server/src/lastSaid.test.ts` — the words a row quotes, with lines, lists and table cells
- `server/src/phoneLayers.test.ts` — the layers the inbox lies over

## Business rules

- A session's inbox row is the sidebar's row: same words, same status. Anything the sidebar leaves out
  of a count (muted, archived, shared) is left out here too.
- A finish is news for 24 hours and until seen; what needs the user is news until answered, whatever
  the time. Mark seen takes either out of the count until the session next has activity.
- Open tabs are listed whatever they want; only what wants something is counted.
- A card answered on another device shows that answer, and its row is dealt with here too.
- The count never shows a session the user is looking at.
- Lines is in the list only when it needs the user or has replied while the panel was shut; opening its
  row opens the conversation, not the session.

## Architectural rules

- `web/src/lib/inbox.ts` is pure and runs under the server's `node:test`, so it reads no store and no DOM.
- The rules are read off `sessionRowMeta`. A new session status is added there, not in the inbox.
- Answers go through the same messages as the transcript cards. The inbox adds no approval path.
- Components of the desktop list and the phone list share `Inbox.tsx`'s row parts (`InboxBody`,
  `InboxActs`, `useRowState`), so the two cannot drift in what an answer does.
- Kubi islands for the inbox are definitions of the app's real components (`.kubi/components/Inbox.kubi.tsx`,
  `InboxButton.kubi.tsx`, `PhoneInbox.kubi.tsx`), with the shell's inbox state in `.kubi/shellState.tsx`.

## Related decisions

- None recorded yet.
