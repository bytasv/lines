# Mobile client

## Purpose

Make the hosted web app usable from a phone — driving real sessions, not watching them. The agent
already ran on the user's own machine and the relay already reached it from anywhere; what was
missing was a UI a thumb can operate.

Adapted **in place** with Mantine breakpoints. There is no separate mobile shell and no
`/mobile` route, and that is a decision rather than an omission — see the architectural rules.

## Entry points

- Any hosted URL opened on a phone. There is no mode switch, no separate build, and nothing to
  turn on.
- `web/index.html` — manifest, `apple-touch-icon`, `theme-color`, `viewport-fit=cover`, so the
  app installs to an iOS home screen

## Files

- `web/src/lib/layout.ts` — `useIsPhone`, `useIsCoarse`, `useReveal`
- `web/src/lib/pointer.ts` — `revealActions`, the pure rule behind `useReveal`
- `web/src/lib/viewport.ts` — `trackKeyboardInset`, which publishes `--lines-keyboard`
- `web/src/App.tsx` — navbar as a drawer on a phone, `Burger` in the header, viewport-clamped
  sidebar width
- `web/src/components/ProjectTabs.tsx` — `HeaderActions`: the trailing controls as an icon row
  (desktop) or folded into the Clerk account menu / an overflow menu (phone, or any build without
  Clerk); `MachineSwitcher` beside the burger and the left-aligned project-picker button
- `web/src/index.css` — `--lines-viewport`/`--lines-keyboard`, and the `@media` block:
  `env(safe-area-inset-bottom)`, the 16px input floor, and touch target floors
- `web/src/components/BestOnDesktop.tsx` — the shared deferral panel
- `web/src/components/UpdateBanner.tsx` — on a phone (`useIsPhone`) shows only a staged update,
  compact ("Update ready · Restart"); never the desktop download link
- `web/public/manifest.webmanifest`, `web/public/icon-*.png` — installability
- `web/public/sw.js`, `web/src/lib/push.ts` — push-only service worker and this device's
  subscription; see [web-push-notifications](web-push-notifications.md)
- Adapted surfaces: `Composer`, `PermissionPrompt`, `SessionView`, `Sidebar`, `Transcript`,
  `ContextWindowIndicator`, `UsageIndicator`, `ProjectTabs`, `ProjectPicker`, `SettingsModal`,
  `ConnectionBanner`, `UpdateBanner`
- `web/src/lib/permissionModes.tsx` — `SEGMENT_MODES`, exported for the phone mode `Menu`

## Symbols

- `useIsPhone` — viewport width below Mantine's `sm` (48em). Drives layout.
- `useIsCoarse` — `pointer: coarse`. Drives anything that assumed hover exists.
- `revealActions(hovered, coarse)` — pure; the one rule every hover-revealed control calls
- `BestOnDesktop` — stands in for a surface that is genuinely not usable at 390px
- `--lines-viewport` — `calc(100dvh - var(--lines-keyboard))`; the height a full-screen surface
  may actually occupy. Every full-height box uses it instead of `100vh`. Not trusted for
  full-screen modals or sheets in a standalone app (see business rules)
- `trackKeyboardInset()` — measures the on-screen keyboard from `visualViewport` and publishes it
  as `--lines-keyboard`. Started once in `main.tsx`, never torn down
- `HeaderActions` — documentation, theme and settings. With Clerk enabled, documentation lives in
  the account menu on every width, and theme/settings join it only on a phone; without Clerk (or
  on desktop with Clerk) each stays its own icon, and a phone without Clerk still folds all three
  into one overflow menu

## Data flow

Nothing new travels. The phone holds the same `MachineLink`, speaks the same protocol, and (once
enrolled — every browser must, over the relay) the same encrypted channel as any other browser.
A phone on a plain-http origin has no WebCrypto, so it cannot connect over the relay at all. Only presentation branches.

Two decisions are read per render rather than stored: width (`useIsPhone`) and pointer type
(`useIsCoarse`). They are deliberately distinct — a touchscreen laptop is coarse but not narrow,
an iPad in landscape is neither.

## Tests

- `server/src/pointer.test.ts` — `revealActions` under both pointer types. The repo has no
  browser test runner, so the pure half is tested from the server's runner and the rest is
  verified by hand.

## Business rules

- Phone breakpoint is Mantine's default `sm` (48em/768px). No custom breakpoints were added.
- The desktop-update pill (`UpdateBanner`) shows on a phone only when the machine's app has an
  update staged (`'ready'`), in a compact form: "Update ready · Restart", or "Finish sessions first"
  while the bridge would refuse. Restarting the app on the machine works from anywhere. An
  `'available'` update stays hidden there, since its only action is the macOS download page,
  which a phone cannot install.
- No full-height surface uses `100vh`. On a phone `vh` is the *large* viewport — measured as if
  the browser's toolbars were hidden — so a `100vh` shell puts its bottom row, which here is the
  composer, underneath Safari's toolbar. Mantine's own `AppShell` already uses `dvh`, so anything
  still on `vh` disagreed with the framework by exactly the height of the toolbar.
- The shell also subtracts the keyboard. iOS does not resize the layout viewport when the
  keyboard opens — it shrinks the *visual* viewport and leaves the page as tall as it was, and
  `dvh` does not move either — so the composer ended up under the keyboard the moment it was
  tapped. `trackKeyboardInset` measures the difference and the shell shrinks by it.
  `interactive-widget=resizes-content` in the viewport meta does the same on Chrome; there the
  measurement reads ~0 and adds nothing, so the two do not stack.
- In a standalone iOS home-screen app (`black-translucent` + `viewport-fit=cover`), `100dvh` is
  not reliably the screen height, so full-screen modals and bottom sheets take no height from
  `dvh` or `--lines-viewport` arithmetic. Mantine's overlay inner is `position: fixed; top: 0;
  bottom: 0`, i.e. exactly the screen, and they size against that and pad by
  `env(safe-area-inset-*)`. A full-screen modal's content is the inner minus `--lines-keyboard`,
  with the bottom inset as padding (dropped while `data-keyboard` is set, since the keyboard
  covers the home indicator) and the header padded by `--lines-safe-top`. These rules are global,
  not phone-only: an iPad home-screen app has the insets too. A modal that lays out its own
  height (the plan focus modal) flexes down to its scroll area instead of setting `h`, so its
  footer stays on screen. `SettingsModal` sets no inline `height` or header `padding-top` on a
  phone, because inline styles beat the global rules. `lib/viewport.ts` carries a `[diag]`
  viewport readout for confirming `dvh` and the insets on a device.
- Inputs are 16px on a phone. Below that, iOS Safari zooms the page in on focus and does not zoom
  back out on blur, which leaves the app permanently magnified with no fix but a manual pinch.
  Mantine's default is `sm` (14px), so every field in the app tripped it.
- The header's trailing controls fold into the Clerk account menu on a phone (or one overflow
  menu, for a build with no Clerk key), and the brand mark is dropped there. Burger, brand, tabs
  and five controls do not fit in 390px, and the tabs are what gets squeezed out — so the row
  loses the one thing in it that does nothing. The machine switcher moves beside the burger
  instead of dropping out, since it scopes the sessions the burger's drawer opens.
- The phone project-picker button is sized and left-aligned to its own label rather than
  stretching to fill the header — Mantine's `Button` centers its content by default, which read as
  the project name floating in the middle of a full-width bar.
- Icon-only controls have a 32px floor on a phone, applied to `.mantine-ActionIcon-root` rather
  than per call site. It is a floor, not a size: a 44px minimum was tried across buttons, menu
  items, inputs and segments, and the result was an app where every control shouted and a
  three-mode segmented control stood taller than the text above it. Mantine's own sizes already
  clear 32px for anything carrying a label, so the floor only has to catch the mouse-tuned
  icon buttons.
- The composer's own text is 15px, and 16px on iOS, where the zoom rule below applies.
  `@supports (-webkit-touch-callout: none)` is the platform test — that property exists on
  WebKit/iOS and nowhere else, so Chrome on iOS correctly keeps the floor too.
- A bottom sheet is sized by its content (`size="auto"`), not by a share of the screen. A sheet
  pinned at 80dvh is the same height whether it holds four controls or one, and four controls do
  not fill a phone. What stops a long one running off the top is padding on
  `.lines-mobile-sheet-inner`: `--lines-safe-top` plus a small gap, so Mantine's own content
  `max-height: calc(100% - offset * 2)` resolves against the padded box. The title and close
  button clear the Dynamic Island in a home-screen iOS app whatever `dvh` reports. The inner also
  sits above the keyboard (`bottom: var(--lines-keyboard)`). Every bottom sheet, `PermissionPrompt`'s
  included, carries `.lines-mobile-sheet` and `.lines-mobile-sheet-inner`, and wraps its body in
  `lines-safe-bottom` (the Drawer root has no layout box, so padding there never applied).
- The composer's permission mode is its own `Menu` on the row (label + chevron, a description
  under each item, current mode checked) reusing `permissionModes.tsx`'s exported `SEGMENT_MODES`
  list — the same three modes the desktop pills offer, in the same order. A separate
  `IconAdjustmentsHorizontal` icon button opens the Options sheet, which no longer carries the
  mode control or its caption — model, reasoning effort, context and cost stay there. Disabled
  states are unchanged: no mode permission disables the menu trigger, and `!caps.approvals` shows
  a static disabled "Sandboxed" label instead.
- The sidebar is a real drawer on a phone (`useDisclosure`), and picking **or creating** a session
  closes it — otherwise the thing just picked/created sits behind it. `createSession` calls
  `onNavigate` itself, so this covers the New session button, the workflow-picker menu items, and
  the split-button's workflow entries alike.
- On a phone, `createSession` also focuses a hidden "keyboard primer" `<input>` (16px, so it
  doesn't trip the zoom rule below) synchronously inside the tap, before the drawer closes. iOS
  only raises the keyboard for a `focus()` made inside a user gesture, and the new session's
  composer doesn't mount until a `sessionUpsert` round-trip later — without the primer, the
  keyboard drops the instant the gesture ends and nothing brings it back up. The composer's own
  focus effect (`focusComposerFor`, see [session-and-project-ui](session-and-project-ui.md)) then
  moves focus from the primer to the real textarea, and the keyboard stays open across that
  handoff. The primer blurs itself if the create fails (`actionError`) or its intent expires
  (`pendingCreate`/`worktreePending`/`focusComposerFor` all clear) with nothing having taken focus
  from it.
- Sidebar width is clamped against the viewport on every read, so a width saved on a 27" display
  cannot open a 560px drawer over a 390px screen.
- On a coarse pointer, hover-revealed actions are shown outright. They were previously
  unreachable on touch: `hovered` is never true, and the controls were gated by inline
  `opacity`/`pointerEvents`, which no CSS override can beat.
- A queued message on a phone opens on tap, and its actions (send now, edit, remove) show on the open row. Closed rows show their attachment count instead. Rows are at least 40px tall.
- `PermissionPrompt` becomes a bottom sheet on a phone. Dismissing it **denies** — a swipe is a
  decision, and the safe reading of it is "no", which the sheet's title says.
- On a phone, an open plan side-chat takes over the whole focus body. The plan and the approve footer
  are hidden, and the plan stays mounted so its scroll and half-typed comments survive. A `← Plan`
  header button returns to the plan. `PlanChat` takes `hideHeader` there, since the host header
  carries the title and close. Approve and decline come back with the plan view: presentation
  only, one approval path.
- Deferred behind `BestOnDesktop` on a phone: the file browser, the workflow editor, the diff
  and preview modals. `FilePalette` is simply absent — its only entry point is `mod+P`, so there
  is nothing to defer.
- `SettingsModal` goes full-screen on a phone; a 90%-wide modal leaves a sliver of backdrop that
  swallows taps meant for the pane.
- On a phone `SettingsModal` shows a section list first and the chosen pane after it, with a back
  button to the list; a caller that names a section (an enrolment prompt, a guest, an allowlist
  review) opens straight on its pane. A desktop shows a rail beside the pane instead.
- The transcript `ScrollArea` sets `scrollbars="y"` and `styles={{ content: { display: 'block' } }}`.
  Mantine's default wraps content in `display: table; min-width: 100%`, and a table grows to its
  widest non-shrinking child — one `nowrap` row (a tool-card header, a long badge) widened the
  whole scroll column past 390px and made the transcript scroll sideways. `block` pins the content
  box to the viewport width instead, so children wrap/shrink rather than growing the column; the
  explicit `y`-only scrollbar is belt-and-suspenders against the same symptom recurring.
- Installable, with a **push-only service worker** (`web/public/sw.js`) — see
  [web-push-notifications](web-push-notifications.md). It has no `fetch` handler and no cache, so
  the reasoning behind the old "no service worker" rule still holds: offline caching buys nothing
  for a live WebSocket client, and a worker that served a stale bundle against a newer bridge would
  trip the version-skew path in the one configuration a user cannot fix by reloading, because the
  cache survives the reload. Serving `sw.js` with `no-cache` means an updated worker still takes
  effect on the next navigation.

## Architectural rules

- Adapt in place; do not fork a mobile shell. The argument is the transcript: `Transcript.tsx`
  sits on rAF-batched event application, `reconcileItems` referential stability, and
  `INITIAL_WINDOW` tail-windowing (see
  [transcript-performance](transcript-performance.md)). A second renderer either *is* that code —
  so it is not a fork — or it drifts and re-loses work that was hard to earn. The same holds with
  more force for `PermissionPrompt`, where the approval state machine is the product.
- `PermissionPrompt`'s phone branch is **presentation only**. One component, one approval path.
  Two answers to "may this run?" would be a security bug, not a layout one.
- `Transcript.tsx` takes layout props only. No change to batching, windowing or item identity.
- A phone does not grow the transcript window on its own. Older rows mount only on the reader's
  request (near-top scroll, "Show earlier", a step reveal or a search jump), so opening a long
  session stays quiet on the main thread.
- `lib/layout.ts` and `lib/pointer.ts` are separate modules on purpose: a server-side `node:test`
  imports `pointer.ts`, so it must stay free of `matchMedia` and of any package that reaches for
  it. `lib/machines.ts` is kept browser-free for the same reason.
- A phone-only branch that owns state must mount that state *above* the branch. `HeaderActions`
  exists as one component rather than three because the settings modal cannot live inside the
  overflow menu (or Clerk's account menu): choosing "Settings" closes the menu, which unmounts
  the dropdown and takes the modal with it.
- Fixed pixel widths on anything above a leaf icon become `maw` / `min(Npx, 100vw - 2rem)`. Most
  of the ~82 hardcoded widths in the app are menus and icon sizes and need nothing; roughly a
  dozen actually broke 390px.
- The phone is a *link*, not a mode: `hello.local` is false there, so host-side affordances (the
  Finder folder picker) are hidden by the same rule that hides them on a second laptop. See
  [hosted-machine-access](hosted-machine-access.md).

## Conversation layout

- On phones, the composer keeps attachment, the mode dropdown, Options, and Send/Queue/Stop in
  one non-wrapping row. The permission mode is its own `Menu`, not folded into Options. Model,
  reasoning effort, and context details live in a bottom Options sheet; desktop controls stay
  inline. Stop shows only while a turn runs; background tasks have a line of their own above the prompt.
  The composer itself has no corner radius and no left/right/bottom border on a phone, so it reads
  as a strip spanning the screen rather than a floating card; only its top border and the
  `lines-safe-bottom` padding above the home indicator remain.
- The project header shows the active project, left-aligned, and opens a searchable bottom sheet.
  Project paths distinguish duplicate names, while existing status indicators and management
  actions remain available. Management dialogs are owned above the responsive branch so resizing
  preserves them.
- Phone session rows expose one labeled overflow menu, and the session header's "Session actions"
  menu has a "Rename" item too. Existing action restrictions and delete confirmations still apply,
  and opening the menu does not navigate to the session.
- Bottom sheets use the same keyboard inset and safe-area spacing as the composer. Context details
  render inline inside Options so reading them does not require hover.
- Browser checks should cover narrow widths (360, 390, and 430px), running and idle actions, draft
  preservation across sheets and resizing, project filtering, and session-menu navigation isolation.
  Physical-device keyboard behavior still requires Safari/Chrome verification.

## Related decisions

- [transcript-performance](transcript-performance.md)
- [hosted-machine-access](hosted-machine-access.md)
- [end-to-end-encryption](end-to-end-encryption.md) — a phone on plain http has no WebCrypto, so it
  cannot enrol and cannot connect over the relay at all; it needs an https origin
- [multi-machine-client](multi-machine-client.md)
- [web-push-notifications](web-push-notifications.md) — how a phone gets an alert while the app
  is backgrounded or closed, which the page's own JS cannot do on iOS
