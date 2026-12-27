# Mobile client

## Purpose

Make the hosted web app usable from a phone, driving real sessions rather than watching them. The
phone shows the same parts as the desktop (the session card, the composer card, the ask cards,
the machine list, the sessions list), arranged for one thumb: three layers that swipe, one bar
per level, and the inbox over them. A tabbed strip does not fit a phone, so the desktop's tabs are
replaced by that layer model rather than shrunk; the open sessions are the inbox's last section.

The phone is the same app in the same shell, adapted in place with Mantine breakpoints. There is
no separate mobile shell and no `/mobile` route. The desktop renders unchanged.

## Entry points

- Any hosted URL opened on a phone. No mode switch, no separate build.
- `web/src/App.tsx` — the shell: on a phone it renders three layers and the inbox over them
  instead of the header, navbar and tabs.
- `web/index.html` — manifest, `apple-touch-icon`, `theme-color` (set at runtime from the chrome
  colour), `viewport-fit=cover`, so the app installs to an iOS home screen.

## Layers and navigation

The phone shows one level at a time, in this stack, bottom to top:

- **Machines** — the paired machines, plan usage, and a foot card with the account, cloud sync,
  documentation, theme and settings.
- **Sessions** — the desktop's projects panel for the machine in front: a machine glyph (back to
  machines), New session, a ⋯ menu, project sections, and a search card at the bottom.
- **Session** — the session's bar, the transcript, the queued messages and background tasks, the
  permission card and the composer card.
The inbox is not a fourth layer. The logo in the top left corner of every screen opens it over
whichever layer is in front, and while it is up the logo becomes × and goes back. Its sections are
Needs you, Finished and Open (every open session once, with a close ×). Picking a row shrinks the
session into that row and grows it back; the details are in [inbox](inbox.md).

Swiping right goes back one level and left goes forward, and a layer moved aside leaves an edge in
sight that one tap brings back. There is no swipe between sessions. Swipes are off while the inbox
is up.

- A touch or pen press anywhere can become a swipe. The exceptions are the field being typed in, the
  handles of selected text, a page zoomed in, the open sessions, and anything under the finger that
  can still scroll that way itself.
- It is one after 8px, once it goes sideways more than up or down. A press that starts out crooked
  may still become one. Only the browser decides that a finger scrolls: it cancels the pointer, and
  the layers go back where they were.
- Once a finger swipes, its `touchmove` is kept from the browser. On an iPhone
  `touch-action: pan-y` is not enough: the list under the finger starts to scroll and takes the
  pointer away as soon as the swipe strays about 10px up or down, as a thumb's arc always does.
- A third of the way takes it to the next layer, counting how far it would have gone in 200 ms at
  the speed it lifted with. A finger that turned round goes back.
- In the two lists nothing can be selected, and a row's link has no preview and cannot be dragged,
  so a finger may rest before it swipes. In the transcript a finger held still selects a word.
- A finger may leave the page before it lifts, over Safari's own bars. Its last event can then go past
  the shell, even with the pointer captured, so a swipe is followed and ended from the window.
- The click that ends a swipe is swallowed.
- Two things are the phone's own. While a list still glides from a flick, an iPhone sends the page no
  touches, so the first one only stops it. A swipe from the very edge of the screen is Safari's when
  there is a page to go back to.

What brings a layer forward:

- First load, reload or a deep link: the session if one is selected, else the sessions.
- A row or search hit, a blank session reused, a new session once it exists: the session.
- A notification or an update banner's link: the session, through `showSession`.
- A machine picked: the sessions of that machine.
- Deleting, completing or archiving from the list: the list stays. It opens no other session and
  creates no blank one.
- The selected session goes away while in front: the sessions.
- The logo, or a row's pick in the inbox: the session (the inbox closes in the same update).

Picking another machine lets go of the selected session. Its edge stays, named from its tab, and
going forward opens it again. With none selected for another reason (closed, archived, deleted),
going forward leads to the session opened last on the machine in front, while it has one open.

On an iPhone, `/session/:id` navigations replace the history entry rather than push one, so the
browser's edge swipe does not walk back through every session opened.

## Bars and surfaces

- One 48px bar per level, plus the safe area (`PhoneBar`). The corner the logo stands in is left
  free. The session's bar (`SessionBar`) has the arrow and the name (one button, back to the
  sessions), a status mark, "project · machine" (and the branch of a work tree), who else is here,
  and ⋯ (cost, Rename, Share, Copy path).
- The Designs button in the session's bar carries the violet dot while the session has designs the
  user has not seen yet, and says how many in its label. It clears once they were seen in the full-screen
  viewer; a thumbnail in the chat does not count.
- Sessions rows are 48px. Words take a colour only when a session waits on the user or failed.
  The ⋯ stays visible on a phone and the time moves into the second line.
- Rows cannot be dragged on a phone. A finger resting on a row would lift it, and a slow swipe
  starts the same way. "Move to group" stays in the ⋯ menu.
- The composer is the desktop's card at every width (`data-phone` sets the sizes). Queue appears
  only when there is something to queue. Send gives way to Stop while a turn runs and nothing is
  typed. Conversation mode's button hides once something is typed, so Stop, Queue and Send fit
  at 360px.
- The composer goes compact by its own width, not only on a phone: a desktop chat too narrow for one
  line of controls (beside the Design pane) gets the same look (`data-narrow`). Goal, model, effort and
  context are behind Options, a bottom sheet on a phone and a popover on a desktop.
- Sheets (Options, the step list) are sized by their content (`.lines-mobile-sheet`), with a
  handle and rounded top corners. The model and effort menus open inside Options, positioned
  from the field's own side so a short sheet does not cut them off.
- Message actions (copy, edit, rewind) appear after a tap on the message, one message at a time.
  A tap on a link, an image or an open selection does not toggle them.
- Settings and the documentation reader use the same bar: the list or the pane with a back
  arrow. `/docs` on a phone is the list, and the feature index is one of its entries.
- The four banners sit below the bar. Plan usage is cards on the machines layer, with details in
  a sheet.

## Permissions on a phone

A pending permission is docked above the composer, between the queue and the composer. It is the
same `PermissionPrompt` component and the same buttons as the transcript's card, so there is one
approval path. The transcript row is empty on a phone while the dock shows it.

A waiting plan is docked the same way, with Open plan and Approve. A Plan button in the top bar, beside
Designs, opens the full-screen plan (with a dot while one waits); its footer has Reply, which returns to
the message box, and Approve. Designs open full screen with Reply and Settle plan under them. Nothing
opens by itself on a phone.

- The newest unanswered request is docked, with "N more" when others wait. Conversation mode
  answers the newest, so a spoken "yes" always means the card in sight.
- A long command scrolls inside the card, and the buttons stay in view.
- The buttons ignore taps for 300 ms after the card appears, since it may appear under a thumb
  that was already on its way down.
- Leaving the session, opening another, or closing the layer does not answer the request. It
  stays pending, and its row, the back arrow's count, the counter's dot and the notification
  still show it. Only Deny denies.
- A guest without approval rights sees the read-only card in the transcript.

## Opening another machine

Picking a machine that has no live link connects to it first and does not switch to it. The
sessions layer shows that machine's bar and its two steps (connect, load), in place of the list.

- When its `hello` arrives, the app moves to that machine, as a pick on the desktop does. The
  machine on screen is therefore always one that has loaded, and nothing is created on it with
  another machine's project.
- Offline: the layer says the machine is offline, when it was last seen, and switches itself once
  the machine is back.
- Refused, over the link cap, or still connecting after six seconds with "Connection help"
  tapped: the switch happens at once, and the full connecting and enrolment screen takes over.
- Going back to the session cancels the switch. The link then gets the usual idle timer.
- A row in the open sessions whose machine has no link connects first, then opens.

## Files

- `web/src/lib/phoneLayers.ts` — pure layer arithmetic: where each layer stands, the shade,
  the edges, the settle rule, the flick speed and the waiting count
- `web/src/lib/useLayerSwipe.ts` — the swipe. Native listeners: the press on the shell (touch and
  pen only), the rest on the window. The only writer of the layers' transforms
- `web/src/lib/useMachineList.ts` — the machines, their health and activity, and the active id,
  shared by the desktop rail, the machine switcher and the phone's machine list
- `web/src/lib/useSessionTabLabels.ts` — each open tab's project, machine and reachability
- `web/src/lib/inbox.ts`, `web/src/lib/useInbox.ts` — what the inbox lists and counts; the open
  inbox's rows (see [inbox](inbox.md))
- `web/src/lib/lastSaid.ts` — the last words said in a loaded session, for the inbox's rows
- `web/src/lib/pendingPermissions.ts` — the requests a session is stopped on, newest first
- `web/src/lib/keyboardPrimer.tsx` — the hidden field that raises the iOS keyboard for a new
  session; mounted outside every layer
- `web/src/components/PhoneLayer.tsx` — the layers, the session layer, and the shell parts
  (swipe, what stays open, keyboard primer, theme colour)
- `web/src/components/PhoneBar.tsx` — the bar, its buttons, and the shared small pieces (status
  mark, count, notice, the new-session tile)
- `web/src/components/SessionBar.tsx`, `MachineList.tsx`, `MachineConnecting.tsx`,
  `MachineState.tsx` — the bar of a session, the machines layer, the connecting cover, and the
  machine's chip and state
- `web/src/components/PhoneInbox.tsx` — the logo in the corner and the inbox over the layers
- `web/src/components/Phone.module.css` — every phone surface's styles
- `web/src/store.ts` — `phoneView`, `phoneLetGo`, `phoneOpening`, `inboxOpen`, `showSession`,
  `showLayer`, `openMachine`, `closeOtherSessionTabs`
- `web/src/components/Sidebar.tsx` — the sessions layer's list (the phone branch)
- `web/src/components/PermissionPrompt.tsx` — the docked card (`docked`)
- `web/src/components/PlanPane.tsx` — the phone's full-screen plan and the docked plan card
- `web/src/components/Transcript.tsx` — message actions by tap, the progress hairline
- `web/src/components/SettingsModal.tsx`, `web/src/components/docs/DocsPage.tsx` — the phone bar
- `web/src/lib/layout.ts` — `useIsPhone` (read on the first render), `isPhoneNow`, `bannerPlace`
- `web/src/lib/pointer.ts` — `revealActions`, `messageActionsShown`, `tapsMessage`
- `web/src/lib/screenHeight.ts` — `standaloneScreenHeight`, the screen height the shell is capped at
- `web/src/index.css` — `--lines-viewport`/`--lines-keyboard`/`--lines-screen`, the phone `@media`
  block, and the phone sheet styles

## Symbols

- `useIsPhone` — viewport below Mantine's `sm` (48em). Read on the first render.
- `isPhoneNow()` — the same question outside React, for store actions.
- `useIsCoarse` — `pointer: coarse`. Drives anything that assumed hover exists.
- `revealActions(hovered, coarse)` — pure; the rule behind hover-revealed controls.
- `PhoneLayer`, `PhoneBar`, `SessionBar`, `PhoneInbox`, `PhoneInboxButton`, `MachineList`, `MachineConnecting`
- `useLayerSwipe` — the swipe; `layerOffset`, `isSwipe`, `settleSwipe`, `swipeSpeed` (phoneLayers)
- `PHONE_PALETTE` — the composer's palette on the phone's own surfaces
- `--lines-viewport` — `min(100dvh + --lines-safe-top, --lines-screen) - --lines-keyboard`; the
  height a full-screen surface may occupy
- `--lines-screen` — the screen's height, set only on an iOS home-screen app in portrait with no
  keyboard up (`standaloneScreenHeight`); unset elsewhere
- `standaloneScreenHeight(...)` — pure; the cap's rule, returns the screen height or `null`
- `trackKeyboardInset()` — publishes `--lines-keyboard` and `--lines-screen` from `visualViewport`

## Data flow

Nothing new travels. The phone holds the same machine links, speaks the same protocol, and (once
enrolled) uses the same encrypted channel as any other browser. A phone on a plain-http origin has
no WebCrypto and cannot connect over the relay.

The layer in front is store state (`phoneView`). Each layer reads it itself, so moving a layer does
not re-render the list or the transcript. Where each layer stands is written by the swipe hook
straight onto the elements.

## Tests

- `server/src/phoneLayers.test.ts` — layer offsets, when a press is a swipe, settling by distance
  and speed, the rubber band, and the arrow's turn in the bar
- `server/src/inbox.test.ts` — what the inbox lists, its count and its rows
- `server/src/lastSaid.test.ts` — the last words of a session, as a line or as lines
- `server/src/sessionTabs.test.ts` — "close others" keeps the selected session and file tabs
- `server/src/pointer.test.ts` — the tap rule for message actions and `revealActions`

The web workspace has no test runner, so the components were checked in a browser at 360, 390
and 430px in both themes, on Chromium and WebKit, and in a Kubi canvas with the phone stories.
Neither browser takes a swipe over for scrolling the way an iPhone does. A change to the swipe has to
be tried in WebKit for iOS: on an iPhone, or in a `WKWebView` built with Mac Catalyst.

## Business rules

- Phone breakpoint is Mantine's default `sm` (48em/768px). No custom breakpoints.
- The phone has three layers and the open sessions. There is no swipe between sessions.
- What is opened on a phone stays open until it is closed, whether from a row, a search hit, a link or
  a notification. The desktop's preview tab, which the next session replaces, does not exist here:
  there is no strip to show it in and no second click to keep it. File tabs are not counted.
- The last words said in a session show only for sessions this browser has loaded. The session
  list carries no such text.
- Rows cannot be dragged on a phone; hand order is set on a desktop.
- A permission waits until answered. Leaving a session does not deny it. Only Deny denies.
- Permission buttons ignore taps for 300 ms after the card appears.
- Selected does not mean seen on a phone: a session finishing or asking while the list is in front
  stays unseen, and notifies, until its layer is in front.
- A machine is opened connect-first. The machine on screen is always a loaded one.
- Sheets size by their content, never by a share of the screen, and clear the top safe area.
- Full-screen modals and sheets never size from `100dvh` or `--lines-viewport`, which is not
  reliably the screen in a standalone iOS home-screen app. They size against the fixed overlay
  (the screen) and pad by `env(safe-area-inset-*)`. This rule is global, not phone-only.
- No full-height surface uses `100vh`. On a phone `vh` is the large viewport, so a `100vh` shell
  puts its bottom row under Safari's toolbar.
- The shell subtracts the on-screen keyboard (`--lines-keyboard`). iOS shrinks only the visual
  viewport.
- In an iOS home-screen app `100dvh` flips between the screen and the screen less the status bar.
  The shell adds the safe-top inset back, so it must always be capped at `--lines-screen`; adding
  the inset without the cap makes the shell taller than the screen by the status bar's height.
- Inputs are 16px on a phone. Below that, iOS Safari zooms in on focus and does not zoom out on
  blur. The composer's own text is 15px, and 16px on iOS.
- Icon-only controls have a 32px floor on a phone. A 44px minimum was tried and made every control
  shout.
- A new session raises the keyboard from a hidden primer field focused inside the tap. The
  composer takes focus from it when it mounts, and the keyboard stays up.
- The desktop-update pill shows on a phone only for a staged update. An available update, whose
  only action is the macOS download page, stays hidden there.
- Installable, with a push-only service worker (`web/public/sw.js`). See
  [web-push-notifications](web-push-notifications.md). Where alerts are on but this device was never
  asked, the sessions list and inbox show a dismissible notice with a "Turn on" button.

## Architectural rules

- Adapt in place; do not fork a mobile shell. The transcript's batching, windowing and item
  identity (see [transcript-performance](transcript-performance.md)) are shared by both widths.
- The phone and desktop share one composer root and one session layer element, so turning a
  phone does not remount the session or drop a dictation in progress.
- The swipe hook is the only writer of the layers' transforms. React rendering them would leave a
  layer where a finger let go when a swipe is called off.
- `PermissionPrompt`'s phone branch is presentation only. One component, one approval path.
- `Transcript.tsx` takes layout props only, apart from the message-action tap.
- A phone does not grow the transcript window on its own. Older rows mount on request.
- `lib/pointer.ts` and `lib/phoneLayers.ts` stay free of browser globals, so the server's
  `node:test` can import them. What asks the window is in `lib/layout.ts`.
- A phone-only branch that owns state mounts that state above the branch. Choosing "Settings"
  closes a menu, which unmounts a modal rendered inside it.
- A fixed width above a leaf icon becomes `maw` or `min(Npx, 100vw - 2rem)`.
- The phone is a link, not a mode: `hello.local` is false there, so host-side affordances are
  hidden. See [hosted-machine-access](hosted-machine-access.md).

## Related decisions

- [transcript-performance](transcript-performance.md)
- [hosted-machine-access](hosted-machine-access.md)
- [end-to-end-encryption](end-to-end-encryption.md) — a phone on plain http cannot enrol or connect
- [multi-machine-client](multi-machine-client.md)
- [permissions-and-plan-mode](permissions-and-plan-mode.md) — the docked card and the mode menu
- [web-push-notifications](web-push-notifications.md) — alerts while the page is backgrounded
