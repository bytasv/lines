# Kubi design pane

Covers: `kubi-design-pane`.

## Purpose

A session can open a Design pane beside its chat, in the same layout as its Plan pane (see [permissions-and-plan-mode](permissions-and-plan-mode.md#plan-pane)): Plan and Design are two toggles, and the open one is kept per session. Designing shows a Settle plan footer under the canvas: a Kubi document, framed inside Lines, where the
session's agent draws, reads and changes designs built from the repo's own components. Design
work stays in Kubi; code changes only when the user asks to sync. The pane is live wherever
the web build has `VITE_KUBI_URL`, production included.

- **Who draws.** The main agent does the talking. Every change in Kubi (2D designs, islands, 3D scenes,
  Sync to code) goes to one background helper, which the main agent starts and then leaves: on Claude
  it is the `kubi-designer` subagent, on GPT a codex sub-agent. The helper appears as a background task
  like any other (see [background-tasks](background-tasks.md)). The main agent's own drawing calls are
  refused on both engines, so a design lands only from the helper. Looking (`read_design`, `read_plan`,
  `list_components`) and generated pictures stay with the main agent. One Kubi job runs at a time per
  session: a follow-up on running work waits for the helper or goes to it.
- **Islands first.** The agent lists the repo's live components (`list_components`), writes
  missing definitions under `.kubi/` (its own setup, not the app's code), and places them as
  islands in frames. Islands are the real components, interactive in preview.
- **Changing a design never touches code.** `copy_island` turns an island into native layers
  beside it, and the copy is edited. Code changes only on an explicit sync.
- **Captures are explicit-only.** `capture_ui` runs only when the user asks for a capture.
- **Preparing splash.** While the agent prepares a design, the pane shows a staged splash
  (Kubi, document, components, live, islands, frames) instead of an empty or half-built canvas.
  It lifts when the agent hands the design over: a question, a plan, a pick, or the turn ending. While a
  helper is at work the splash holds through the end of the turn and through new prompts, and lifts when the
  helper finishes. Phone pictures of a turn are taken only after its helper has finished.
- **Empty documents.** A document Lines creates starts blank. Until the agent draws, the pane shows
  Lines' own empty state instead of Kubi's empty page. When the document has other pages, that state
  says "This page is empty" and offers buttons to them.
- **Reopening the page.** The pane remembers which page of a document the user had open, per browser.
  After a reload or a long time off screen, Kubi opens the first page; the pane switches back to the
  remembered one before showing the canvas, so an empty first page does not flash up.
- **Annotations.** The Annotate button beside Kubi's tools marks the canvas: a number, a line, a circle
  or a freehand stroke, each with a comment. The list waits above the message box and goes out with Send;
  see `annotations.md`.
- **3D scenes.** The agent's `edit_3d` call makes a 3D scene in the open document: a layer of boxes,
  shapes and `.glb` models, changed by naming its id. The pane draws it in Kubi; the agent gets a
  picture back and can open it. Kubi's own 3D view and its speed live in Kubi's docs. With `drawing` it makes a
  page to scale instead, also from the user's plan (see [plan-drawings](plan-drawings.md)).
  Light is the same call: `light` sets the hour or the sun, `lamp` makes a shape or model a lamp (lumens, beam, kelvin,
  aim, where its light comes out) and `shade` marks glass or cloth that the light goes through. The answer lists each
  lamp with its lumens, watts and the lux at its aim, so the agent can help choose real ones. `light`, `lamp` and `shade`
  go only to a Kubi that announces the `light` feature; an older one refuses the call and says so.
- **Layout.** The chat's title row is the same whether the pane is open or closed: the title, then
  presence and Share, and the Design switch last while the pane is closed. Open, the switch heads the
  pane's own row instead, which holds one short line only when something needs the user (the agent
  drawing, a failed save, signed out), then Preview and the ⋮ menu. Opening Design does not move the
  chat's header. The canvas has a thin top and left edge with a rounded corner; the chat's edge is the
  line between the two columns.
- **Panels.** Kubi's side panels start hidden. The ⋮ menu toggles them, and Cmd/Ctrl+`.` works from
  Lines too. The choice is remembered per browser.
- **The ⋮ menu.** Holds everything the row does not: show or hide Kubi's panels, Sync selection to code
  (the one code change, asked of the agent), Open in Kubi, Link another document, the pages (only with
  more than one), the repo's live components (status, start, stop, retry, log; unfolded on its own when
  it needs a look) and App files, the no-file-changes check. A failed runner or a connect that cannot
  recover puts a red dot on ⋮.
- **Hiding the chat.** The conversation beside the pane hides by its edge or from the rail's tab. The
  canvas keeps its place and the Kubi frame is not reloaded. While hidden, the chat's tab shows the
  session's status and the session still alerts as unseen. Lines' own ⌘\ and ⌘B work while the
  focus is in the canvas: Kubi posts a `shortcut` message (`panels` or `projects`) and the pane acts
  on it only while visible. Share and presence sit in the chat's title row, so they hide with it; the
  Design switch stays at the head of the pane.
- **Full-screen Preview.** The row's one Preview button turns on Kubi's Preview mode, which covers the
  whole display, with the browser's full
  screen where the browser allows it, and hides all of Lines' chrome: tabs, rail, projects panel,
  chat and the pane's own bar. Only the design and a small "Exit preview" control stay, faint
  until hovered or focused. Leaving Preview (the control, Esc, the browser leaving full screen, an
  alert click, or switching session) brings everything back as it was, panel state included.
  Questions and permission cards are covered while previewing; alerts still fire.
- **What the agent is working on.** While a design job runs, the canvas marks what the user pointed at for it: the
  layers they selected, and the layers or areas they annotated. Nothing else is ever marked, so a job with no
  selection and no annotation shows none. Moving dots lie on it; what the agent says it will change or remove
  (`mark_work`) also goes out of focus. An area stays where and as large as the user drew it. Lines reads all of this
  off the transcript and sends it to Kubi, which draws it over the canvas. Nothing is stored: a job that ends, fails or
  stops leaves no marks, and they never reach the document, an undo step, a picture or Preview.
- **Pane state.** Open or closed is remembered per session in this browser.
- **Designing from a phone.** The desktop app runs the Design pane in a hidden window when no window
  the user sees has it open, so the agent designs on the Mac while the user drives it from a phone.
- **Live components on another computer.** A component's code runs only on the computer with the repo, so a
  pane elsewhere (another computer, or a Full-access guest) draws how each component last looked: the
  project's saved looks, which Kubi keeps and draws without any of the component's code. The pane asks
  the session's computer to save the looks of the open page when Design opens, and again when something on
  the page has none. The ⋮ menu says "They run on <machine>. Here you see how each last looked." Agent design
  calls then go to that computer's Design worker, not to this pane, when it has the desktop app.
- **Pictures of designs on a phone.** A phone has no Design pane, so it shows pictures instead. After a
  turn that drew designs, the turn's reply gets a list of small pictures, each with the design's name and
  the line the agent gave it. A tap opens the designs full screen, where the phone can swipe between them,
  pinch, pan and double-tap. "Use <name>" sends that design to the chat. The Designs button in the session's
  bar opens every design on the page. The pictures are taken on the Mac: the hidden Design worker plays each
  frame alone in Kubi and the desktop app photographs it. They are kept on the bridge for an hour and are the
  owner's alone.
- **Render.** On a drawing page the bottom bar's camera button sends the drawing's view to the session:
  in 3D it sends the view, in 2D it first switches to 3D. The view goes as one message with a list of
  what it shows (names, counts, sizes, places) and the light it is in (the sun's height, how many lamps are on), which
  the picture keeps; the agent proposes a picture, and nothing runs until the
  user presses Generate (see [gen-ai](gen-ai.md)). Shown only where Gen AI is on, for a session the user
  owns and may write to, not while a workflow waits for its first prompt, and for a GPT session only
  where the bridge reports `genCodex`. A press while a card is open sends nothing. Kubi announces the
  button with `offerRender`, and sends `renderView` with the picture and the list.
- **Switching sessions keeps working.** Leaving a session (another session, a file tab) does not
  stop the pane: the agent's design calls keep running in it, and coming back shows the same canvas
  without a reload.

## Entry points

- Render's message and its list: `web/src/lib/renderView.ts` (the request text and the parsed list).
- Design toggle and pane: `web/src/components/SessionView.tsx`, `web/src/components/KubiPane.tsx` (`DesignPane`, `DesignToggle`), laid out by `web/src/components/PaneSplit.tsx`, which the Plan pane shares.
- Agent tools: `render_design`, `read_design`, `capture_ui`, `delete_design`, `list_components`,
  `copy_island`, `set_island_props` (`server/src/mcpWorkflowTools.ts`, see
  [workflow-mcp-tools](workflow-mcp-tools.md)).
- The background helper: `server/src/kubiAgent.ts` (the Claude `kubi-designer` definition, the drawing rules
  both engines share, and the notes that send the main agent to the helper). GPT's helper is a codex sub-agent;
  its live state and reports are kept in `server/src/workerCodex.ts` and `server/src/sessions.ts` (see
  [openai-codex-sessions](openai-codex-sessions.md)).
- Bridge relay: `server/src/kubiDesignRelay.ts`, enabled by `kubiDesignEnabled()`.
- Saved looks: `server/src/kubiLooks.ts` (`KubiLooks.request`, one page at a time, joined while waiting);
  the `kubiLooks` message from the pane and `kubiLooksRequest` to the Design worker.
- Runner: `server/src/kubiRunner.ts`, started from `kubiRunnerAction` in `server/src/index.ts`.
- Phone pictures: `web/src/components/DesignPreview.tsx` (list under the reply, full-screen viewer,
  `useDesignsOffered`), `server/src/kubiPreview.ts` (one run at a time per session, held pictures), and
  the `kubiPreview` message (`web/src/lib/kubiPreview.ts` reads the turn's design calls).

## Important files

- `web/src/lib/kubiWorking.ts` — reads what the running job is working on off the transcript (`kubiWorking`), from the last
  `mark_work` and what has landed since; `web/src/lib/kubiSelection.ts` (`readKubiSelection`) reads back what a message
  pointed at.
- `web/src/components/KubiPane.tsx` — pane hook (`useKubiDesign`), the header row and its ⋮ menu (`DesignMenu`), live status
  banner, splash (`KubiSplash`), frame and empty pane, and the app-level hosts (`KubiHosts`) that
  run each session's editor over the pane's slot.
- `web/src/lib/kubiWorker.ts` — the desktop app's hidden Design worker window: its flag and claim delay.
- `desktop/src/main.ts` — `ensureKubiWorker` opens that window on `kubiWorkerWanted`, closes it idle.
- `web/src/lib/kubiHosts.ts` — which sessions keep a live editor, where each is shown, and the
  design state each publishes for the pane header.
- `web/src/components/KubiPane.module.css` — splash art by stage, panel and banner styles.
- `web/src/lib/kubiEmbed.ts` — `kubi-embed/1` message types, parsing, frame URL builders, the
  panels preference and the Cmd/Ctrl+`.` check.
- `web/src/components/UnseenMark.tsx` — the violet dot on an icon (Design button, phone Designs button).
- `server/src/sessions.ts` (`changeUnseenDesigns`, `markDesignsSeen`) — the session's list of designs
  not yet seen; `server/src/kubiDesignRelay.ts` (`unseenChange`) — which calls add or remove layers.
- `web/src/lib/kubiPrep.ts` — whether the agent is preparing a design this turn and at which stage;
  per-document "already designed" memory.
- `web/src/lib/kubiRequests.ts` — relayed agent calls waiting for a pane to claim them.
- `web/src/lib/kubiRunner.ts` — runner status per repo root.
- `web/src/lib/kubiSelection.ts` — canvas selection attached to the next message.
- `web/src/lib/kubiCover.ts` — which cover sits over the frame: splash, Lines' empty state, or none.
- `web/src/lib/kubiPage.ts` — the page the user had open in a document, remembered per browser, and the
  rule for switching back to it.
- `web/src/lib/kubiHeader.ts` — the header's readings: the row's one line, the no-file-changes check's wording, and the live components' hint, tone and alert.
- `web/src/lib/annotations.ts` — the annotations waiting for Send per session, and what Kubi draws of them (`annotations.md`).
- `web/src/lib/linesCapture.ts` — in-tab capture of Lines pages for `capture_ui`.
- `shared/kubiDesign.ts` — relay request/result shapes, input and result narrowers, tool names, and the
  opening question's option labels and follow-up answers (`picksKubiDesign`).
- `web/src/lib/kubiChoice.ts` — the opening question's card: recognition, its draft reducers, the
  recorded answer, spoken answers. `web/src/components/KubiChoice.tsx` and `KubiChoicePicture.tsx`
  draw it (`KubiChoice.module.css`); `QuestionPrompt` routes to it.
- `web/src/lib/tabOutline.ts` — the outline path that joins the card's picture to Kubi's button
  when Kubi is picked.
- `server/src/kubiDesignRelay.ts` — request, claim and result flow between the bridge and the pane.
- `server/src/kubiPreview.ts` — the phone's pictures: runs, the shell's shots, what is held and when it expires.
- `desktop/src/kubiCamera.ts` — photographs the hidden Design worker for a shot: size, parts, colour profile.
- `web/src/components/DesignPreview.tsx`, `DesignPreview.module.css` — the phone list and full-screen viewer.
- `web/src/lib/kubiPreview.ts` — which design calls a turn made, the status wording and the viewer's state.
- `web/src/lib/pictureZoom.ts`, `web/src/lib/usePictureZoom.ts` — pinch, pan, double-tap and glide of a picture.
- `web/src/lib/heldPictures.ts` — loads and keeps the pictures the viewer shows.
- `server/src/kubiGuard.ts` — the no-file-changes check; `.kubi/**` reported as design files.
- `server/src/kubiCapture.ts` — headless and in-tab capture plumbing.
- `server/src/sessions.ts`, `server/src/kubiWriteSafety.ts` — safe `.kubi/**` design writes pass with no card.
- `server/src/userContext.ts` — relay messages are withheld from guests.
- `.kubi/rootVariables.ts` — the app's dark page variables, carried onto every island's wrapper by `.kubi/kubi.config.tsx`.

## Important symbols

`kubiWorking`, `readKubiSelection`, `checkWorkMarks` (in `shared/kubiDesign.ts`), `KubiDesignRelay`, `kubiDesignEnabled`, `KubiRunnerManager`, `kubiSetupMissingText`,
`kubiRunnerAction`, `useKubiDesign`, `KubiHosts`, `KUBI_HOST_IDLE_MS`, `KubiSplash`, `KubiFrame`, `kubiPrep`, `KUBI_EMBED_PROTOCOL`,
`kubiEmbedSrc`, `kubiNewDocumentSrc`, `KUBI_CLAIM_MS`, `KUBI_DONE_MS`.

## Data flow

1. The pane opens (user toggle, or the agent's first design call). With no document linked, it
   creates the session's document behind the splash.
2. The agent calls a Lines tool. The bridge relays it as a request to the session's open pane.
   A pane claims it within 20 seconds, or the bridge tells the agent nobody has the pane up. The
   claimed request runs in the frame and answers within 4 minutes.
3. `list_components` makes the bridge start the repo's runner when the repo has `.kubi/`. Lines
   approves the runner's login inside Kubi, links it to the document and trusts it in this browser.
   Nothing asks the user to click. A repo with no `.kubi/` gets the setup it needs written out as
   the tool result.
4. Kubi reports its state over `kubi-embed/1` (ready, pages, mode, selection, content, runner status,
   components, errors). Lines posts requests and theme changes back to Kubi's exact origin.

## Dependencies

- Kubi (`kubi-design` repo): the embed mode under `apps/web/utils/embed/`, the capture CLI, and
  kubi-connect (`apps/connect`), which builds and serves a repo's components.
- Lines file routes: `kubiGuard` and `kubiCapture` (see [file-routes-over-ws](file-routes-over-ws.md)).
- Session tool gating (see [permissions-and-plan-mode](permissions-and-plan-mode.md)).

The bridge offers the design tools unless `LINES_KUBI_DESIGN=0`; whether a Design pane exists is
the web build's `VITE_KUBI_URL` (in development, also a dev route). In production that is
`https://kubi.design`, and the runner is the published `kubi-connect` against Kubi's own API; with
Kubi's dev stack on the machine, it comes from the Kubi checkout and talks to the local API.

## Tests

- `server/src/kubiDesignRelay.test.ts`, `kubiDesignTools.test.ts`, `kubiEmbed.test.ts`,
  `kubiGuard.test.ts`, `kubiCapture.test.ts`, `kubiRunner.test.ts`, `kubiSelection.test.ts`,
  `kubiPrep.test.ts`, `sessions.design.test.ts`, `sessions.kubiScaffold.test.ts`.
- The helper: `server/src/kubiAgent.test.ts`, `sessions.design.test.ts` (the Claude query gets it only with Kubi on),
  `sessions.mcpGating.test.ts` (the main agent's refused drawing), `sessions.codex.test.ts` (GPT's notes and rules).
- `server/src/kubiCover.test.ts`, `server/src/kubiPage.test.ts`, `server/src/annotations.test.ts`, `server/src/kubiRootVariables.test.ts`.
- Header readings: `server/src/kubiHeader.test.ts`.
- Designs not seen yet: `server/src/sessions.unseenDesigns.test.ts`, and the `unseenChange` cases in
  `kubiDesignTools.test.ts`; `designsSeen` is covered in `messageAuthz.test.ts` and `broadcastScope.test.ts`.
- Saved looks: `server/src/kubiLooks.test.ts`, `messageAuthz.test.ts` (who may send `kubiLooks`).
- Phone pictures: `server/src/kubiPreview.test.ts`, `kubiCamera.test.ts`, `pictureZoom.test.ts`.
- Working marks: `server/src/kubiWorking.test.ts` (both engines, follow-up jobs, interjections, failed and finished writes), `kubiSelection.test.ts` (a selection can be read back), `kubiDesignTools.test.ts` (`mark_work` is read-only, answers at once, is offered on both engines).
- Kubi's embed and drawn-size tests live in the Kubi repo under `apps/web/utils/embed/` and `apps/web/utils/agentChat/`.

## Business rules

- The Design switch in the session's title row shows only when the session has a linked document or
  Design mode is on (Plan mode with "Design" on). An agent's design call still opens the pane by
  itself. To link an existing document to a session with no design yet, turn Design mode on first.
- The pane exists only when the bridge enables Kubi and the web app knows Kubi's address. It is
  hidden on phones, which get pictures of the designs instead, and wherever the session cannot be
  managed. Pictures are the owner's alone, need a linked document, and need the desktop app on the Mac
  that runs the bridge (`BridgeInfo.designPreviews`). Without the desktop app a phone says so. A guest sees it only with Full
  access; the guest's pane opens the owner's linked document and never creates, links or unlinks
  it, and runs none of the owner's agent calls or runner. Without a link, or when Kubi refuses
  the guest, it says to ask the owner to open Design once.
- The owner's pane keeps the document's members in step with the Full grants on the session or its
  machine (on open, on grant changes, and periodically). A member's removal or downgrade removes
  them from the document. A guest with no Kubi account yet gets one when they are added, so
  nobody signs up first.
- Agent design calls write into the user's open document without a permission card. The user's
  control is the document itself, and the no-file-changes check keeps `.kubi/**` out of "changed".
- Only the background helper may change the document. A Claude helper's calls carry its own id (the
  `agent_id` on the hook input); a call from the main agent is refused with the words that send it to
  the helper. A GPT helper's calls carry its thread, which Lines maps to the session.
- In a session with a design, every message carries a note: if the request is a change in Kubi, start the
  helper first, before reading or building anything. Claude and GPT get the same wish in their own wording.
- A GPT thread keeps the developer instructions it began with, so an older conversation is also told
  the current rule with each turn (`currentRules` on the turn). Without it, a thread begun under "never
  draw from a sub-agent" kept drawing inline.
- Codex older than 0.177.4 cannot run the helper. Its GPT sessions keep the earlier behaviour: they draw
  in the chat themselves, and their instructions say so.
- Code changes only on an explicit sync. A design change edits a copy of an island, never the
  component's code.
- Captures run only when the user explicitly asks for one.
- Designing is a plain chat, plan mode included, on Claude and GPT sessions alike: the agent has the options drawn as frames (by its helper) and asks in its reply, never
  with question cards, except one opening question: "Design it in Kubi first" / "Skip, implement", asked alone
  with exactly two options. Its card draws a picture with the two options under it as buttons and no question text. Picking
  Kubi joins its button to the picture as one outlined shape; Skip stays a full button.
  Picking Kubi asks "What do you want to see first?" with "A few directions" already picked, "One design",
  or the user's own words. Answering "Design it in Kubi first", with or without the follow-up, switches the
  session into Design mode (see [permissions-and-plan-mode](permissions-and-plan-mode.md#design-mode-plan-sub-mode)).
- Alternatives keep the app's palette and typeface unless the user asks for a new visual identity. The GPT
  wording tells the agent to read the app's theme and screenshots before drawing; Claude's instruction text is unchanged.
- The agent's Kubi instructions must fit under the 4,096 characters Claude Code keeps of an MCP server's
  instructions. The opening rule and what its answer means sit in the first 2,048, which
  `kubiDesignTools.test.ts` holds.
- Saved looks may be asked for by the session's owner and by a Full-access guest, and only for the session's
  own document. Only the desktop app's Design worker on the session's computer saves them, so a computer
  without the desktop app shows the looks as old as the last save there. A pane elsewhere never creates a
  document for them, and the agent's calls wait for that computer's worker only once a document is linked.
- Open or closed is remembered per session in this browser; a session that has never been opened
  starts closed.
- A relayed call nobody claims within `KUBI_NUDGE_MS` (2.5 s) makes the bridge ask the desktop shell
  for its Design worker (`kubiWorkerWanted`); the claim clock then grows to `KUBI_WORKER_CLAIM_MS`
  (60 s) and the call is offered again every `KUBI_REOFFER_MS` until a tab claims it. The worker
  claims only after `KUBI_WORKER_CLAIM_DELAY_MS` (1.5 s), so a pane the user sees always wins. It
  plays no alerts, shows nothing, and closes after 20 minutes without a call.
- A pane left behind by switching sessions stays loaded, hidden, while anything is in flight (a
  relayed call, the agent's design pass, a document being created), then for
  `KUBI_HOST_IDLE_MS` (10 minutes). Closing the pane with the Design toggle drops it once its
  work is done.
- When the agent needs the linked document and the frame does not open it within a minute, the pane
  reloads the frame once and waits again; a second failure names where the frame stopped (page,
  Kubi's handshake, sign-in).
- `render_design` takes several designs in one call as `frames` (at most `KUBI_FRAMES_MAX`, 8), with
  the CSS they share written once; the bridge draws them one after another with no agent round trip
  in between. The helper is told to keep frames lean (the app around the new part as islands); the main
  agent may ask for a faster model for the helper when several alternatives are drawn.
- `list_components` waits for the live components as long as kubi-connect needs to build them: the pane
  waits out its relay budget, answering `KUBI_STILL_CONNECTING` if they are not up yet, and the bridge
  asks again on its own for up to `KUBI_CONNECT_WAIT_MS` (12 minutes). A failed connect (kubi-connect
  stopped, Kubi refused the link, Kubi's API stalled) is retried by the pane itself after 5, 15 and 30
  seconds; while a retry is pending the agent is told to keep waiting, and only once the retries are used
  up does the failure reach the agent.
- A live component whose definition breaks, is fixed or is renamed keeps its island, its id and its placed
  instances; its name follows the code. Kubi finds it again by its definition file, so the agent need not
  rename or re-place anything, and a document left with a dead copy of the name gets the live one back.
- The runner counts as connected once kubi-connect prints `Connected as …`, before its preview
  build finishes, so the pane links it to the document without waiting for the build.
- The splash lifts when the agent hands the design over, or on "Show canvas", or when Kubi reports
  a problem (for example, signed out). A document designed in an earlier turn opens straight to its
  canvas.
- A document with nothing on its page shows Lines' empty state, "Nothing designed yet", in place of
  the splash or Kubi's blank page: on a plain open, when a turn ends or hands over without drawing,
  and on Show canvas before anything was drawn. It has an "Open blank canvas" link for drawing by
  hand, and the frame stays mounted beneath it. Kubi reports whether its page has anything on it;
  an untouched starter frame counts as nothing. Until Kubi reports, the splash behaves as before.
- The "Your design is ready" finish plays only over a canvas with content.
- The page the user had open is remembered per document in this browser. A new frame that opens another
  page switches to the remembered one, and the splash holds until Kubi confirms it, for at most 5 seconds;
  after that the pane goes on with the page Kubi opened and keeps the remembered one. A remembered page
  that the document no longer has is ignored. The hidden Design worker neither reads nor writes it.
- The empty state names the document's other pages (up to 5; the ⋮ menu lists them all) only when there
  are other pages. A one-page document keeps "Nothing designed yet".
- Annotations: "Add note" (or ⌘/Ctrl+Enter) turns the typed text into an annotation on the attached selection.
  Each annotation is a numbered row above the composer, with its comment; Send carries the whole list with the
  message, and sending clears it. Until then it is kept per session in this browser. A row's number selects its
  layers again, changing page first if needed.
- A live component that the design stretches across its column fills that width when its new
  parent is an auto-layout frame, a slot or a static layout; otherwise it hugs its content.
- `read_design` and the design outline in chat report the size a hugging or filling layer draws at;
  a fixed layer reports its set size.
- Panels start hidden unless the user last left them shown.
- A hidden chat is not "looked at": its session chimes and notifies while Lines has focus. Clicking the notification shows the chat again.
- Kubi's rulers stay visible but take no pointer while Kubi's panels are hidden inside Lines, so no guide is drawn from the canvas edge.
- Signing in to Kubi: when Kubi's frame asks (`needsAuth`), the pane answers (`auth`) with a fresh
  token from this Clerk instance's `kubi` JWT template, sent only to Kubi's exact origin. Kubi's API
  trades it for Kubi's own session: the Kubi account with the same verified email, created the first
  time. No cookies, so it works cross-site in every browser; the user never signs in to Kubi.
  Without Clerk (local single-user), the pane answers with no token and Kubi uses its own session.

### Designs not seen yet

- Each layer the agent draws, captures, copies or changes goes onto the session's `unseenDesigns`
  (this machine's own list; a synced row never changes it). A delete or a replace takes its layers off.
- The list is capped at the newest 50. It is written without bumping `updatedAt`: looking at a design
  is not session activity.
- Kubi decides what was seen: a frame that was on screen for the dwell time, with the pane visible and
  this window focused. Lines sends the list to Kubi and acts on the `designsSeen` answer. An older Kubi
  without this feature gets everything marked seen while the pane is visible.
- Until everything is seen, the session reads as `design ready` (violet, steady, not actionable). It
  lights the project tab and the Design button, and says "N not seen yet". Running, needing an answer,
  error and background work still win.
- A new document, or an unlinked one, clears the list. A rename keeps it.
- Guests never receive the list, and their `designsSeen` is refused.

### What the agent is working on

- The agent cannot place a mark. Where it would put something new was a guess and showed in the wrong spot, so
  `mark_work` takes no places, and ids the user did not point at are ignored.
- `mark_work` changes nothing in Kubi. It is read-only (no card on either engine), and its only effect is what the
  pane reads off the transcript. Each call replaces the one before. A refused call counts for nothing.
- A mark goes once the call that made its change has succeeded; a failed change puts it back. Marks of a job are
  dropped when the job is over, and a follow-up job for the same helper starts with a set of its own.
- The pane sends marks for whoever has it open, a Full-access guest included, but never from the hidden Design worker, so phone pictures stay clean.
- A GPT session on a codex before 0.177.4
  draws in its main thread and is marked once it has called `mark_work`.

## Architectural rules

- Kubi is a separate app inside an iframe. Lines talks to it only over `postMessage` with the exact
  Kubi origin, and the frame is sandboxed without top-level navigation.
- The bridge owns the runner process. The web app never starts one; it asks the bridge.
- The Kubi iframe never moves in the DOM (moving an iframe reloads it). It lives in a fixed layer
  at the app root and is positioned over the session view's slot. Hidden, it stays in the viewport,
  transparent and behind the app, because browsers throttle off-screen and `display: none` frames.
- Relay messages carry the session id, so they are never sent to guests.
- `.glb` files for a scene are read on this machine, only from the session's folders, and go to the
  pane as held files (as captures do): the pane reads them in chunks, and they are dropped once the
  call ends. A scene's picture is saved under the app's own `pictures` folder, which the agent may
  read without a card, and is deleted after a day.
- Working marks are view state only: no server state, no WebSocket message of their own, nothing in the document.
- Tool names, descriptions and schemas live in `mcpWorkflowTools.ts`, and the Design-pane behaviour
  they depend on lives in the pane hook.
- The empty state is a cover over the mounted frame, decided by one pure helper; the frame is never
  unmounted or moved to show or hide it.
- Islands draw with the app's dark page variables. `.kubi/rootVariables.ts` carries them onto the
  island wrapper, and a test keeps them in step with `web/src/index.css`. Without them the 920px
  transcript column and the shell surfaces do not draw in Kubi. This is dev-only.

## Related decisions

- [workflow-mcp-tools](workflow-mcp-tools.md) — the in-process tool surface the design tools join.
- [permissions-and-plan-mode](permissions-and-plan-mode.md) — which `.kubi/**` writes pass with no card.
- [session-and-project-ui](session-and-project-ui.md) — where the pane sits beside the session.
