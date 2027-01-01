# Landing page

## Purpose

The marketing page: shown to signed-out visitors at `/` and to anyone at `/welcome` inside the app,
and served on its own as a static, keyless build on the apex of a hosted deployment. It sells Lines
itself: one chat that runs every coding agent on the user's own machine, Claude Code, Codex and
Antigravity today, more later. A story told by scrolling shows one request starting three sessions, a design
drawn in Kubi and clicked through before anyone builds it, a conflict Lines settles, a permission
answered from a phone, and a finished change. Below it: the features, the small things, where data
goes, the comparison with other ways to run agents, a short section saying where Lines is made, how to start, and a closing field that asks
what to work on by the reader's own clock.

Every way into the app leads to `/sign-in`, where whatever was asked on the page waits in the field.

## Entry points

- `web/src/components/LandingPage.tsx` — the page, one component for both builds
- `web/src/landing.tsx`, `web/landing/index.html`, `web/vite.landing.config.ts` — the standalone
  build (`npm run build:landing -w web`, output `web/dist-landing`)
- `web/src/components/SignInPage.tsx`, `Entrance.tsx` — `/sign-in`, where the page's links lead
- `web/src/components/landing/` — the parts of the page, one file per part (see Important files)
- `web/src/lib/asked.ts` — the words carried from the page into the app
- `PRIVACY.md` (repo root) — the data inventory "Where your data goes" follows, and
  `web/public/privacy/index.html` is its hand-kept copy

## Important files

- `web/src/components/landing/content.tsx` — every text of the page, once, for both layouts. The
  list of agents (`NOW`, `NEXT`), the story's beats, the features, the comparison, the "where it is
  made" text (`MADE`) and the start steps all live here
- `web/src/components/landing/DayWide.tsx`, `DayNarrow.tsx` — the story on a computer and on a phone
  (the phone is a separate layout, not the computer's shrunk)
- `web/src/components/landing/crew.ts` — the three sessions and what each says at every step of the
  story; `Talk.tsx` draws the conversation with Lines with the app's own stylesheets
- `web/src/components/landing/Juno.tsx`, `JunoPhone.tsx` — the made-up product the story clicks
  through; it has its own colours, as sample content
- `web/src/components/landing/scroll.tsx` — progress, layers and easing for the story
- `web/src/components/landing/clock.ts` — the closing question by the reader's hour, in 12 or 24 hour form
- `web/src/components/landing/Closing.tsx` — the field at the end; sending it opens `/sign-in`
- `web/src/components/landing/pictures.tsx`, `drawings.tsx`, `Shown.tsx` — the app's pictures and
  the drawings; pictures are WebP files in `web/src/assets/landing/`, exported by
  `node .kubi/landing/export.mjs` from the scenes in `.kubi/landing/`
- `web/src/components/landing/Badge.tsx` — the "Made in the EU" badge over the first words, for both layouts
- `web/src/components/landing/buttons.tsx` — the download and sign-in buttons, by device
- `web/src/components/SendToMac.tsx` — "Send it to my Mac" on a phone (share sheet, or the link copied)
- `web/src/components/landing/site.module.css` — colours and resets shared by the page and the sign-in page
- `web/src/lib/clerkAppearance.ts` — Clerk's form in the app's colours (sign-in page only)
- `web/src/lib/storage.ts` — `DESKTOP_DOWNLOAD_URL`, `DESKTOP_DOWNLOAD_ENABLED`, `DESKTOP_DOWNLOAD_HREF`
- `web/public/splash-guard.js` — skips the boot splash on `/welcome`, `/join/…`, and on `/sign-in`
  for a visitor who is not signed in
- `web/index.html`, `web/landing/index.html` — titles, descriptions and link-preview tags
- `web/public/og.png`, `web/public/manifest.webmanifest` — the share image and the app's description
- `deploy/docker/web-nginx.conf` — the `/download` 302, and the Content Security Policy of both builds

## Important symbols

- `LandingPage` — props `appUrl` (set only by the standalone build)
- `NOW`, `NEXT` — the agents that work and the ones to come (`content.tsx`)
- `DAY`, `POCKET_DAY`, `TALK` — the story as a computer tells it, as a phone does, and the conversation
- `Site` — context: the app's origin, this page's own address, and whether the reader is on a handheld
- `signInHref(app, words?)`, `readAsked(hash)`, `keepAsked`, `mayHandOver(…)` — `asked.ts`
- `hoursOf`, `clockTime` — `clock.ts`

## Data flow

The page never talks to a server. Its links are plain: `…/sign-in` on the app's origin, `/download`
for the Mac app, and the repository's own pages. The closing field and the request in the story
are drawn, not sent.

Words typed on the page go in the fragment of the sign-in link (`#ask=…`). A fragment never reaches
a server. `/sign-in` reads the fragment and keeps the words in this tab for a day; the app hands
them to Lines' field once it is safe (see Business rules). Pairing and enrollment codes travel the
same way and are unaffected (see [hosted-machine-access](hosted-machine-access.md)).

## Dependencies

Mantine, Tabler icons, and `ProviderMark`/`LinesMark` from the app for the marks. The app-only parts
are kept out of the standalone build: `Talk`, the sample product and the pictures draw from CSS
modules and components that hold no store. Clerk's library is loaded only by `/sign-in`, in the
app. The standalone build fails if the word "clerk" appears in its JavaScript (`deploy/docker/Dockerfile`).

## Tests

- `server/src/asked.test.ts` — the link, the fragment, the length and invisible-character limits,
  the leading `/`, storage that throws, and the hand-over rules
- `server/src/landingClock.test.ts` — the question by the hour, and the time in both clock forms

The rest is checked in a browser. The page's own checks live in `.debug-runs/landing` (not in git).

## Business rules

- The page paints at once, never behind the boot splash. A visitor who is signed in never sees
  `/sign-in`: they go on to the app.
- Words from the page are a security boundary. The page is served by the relay's host, which the
  app does not trust, and anybody can write such a link. So the words are never sent by themselves
  (only the user's own Enter sends them), are always shown whole (at most 500 characters, no
  invisible characters, nothing that starts with `/`), and never go under a dialog, a card or the
  splash.
- Words wait in the tab for at most a day. A computer that is not yet paired holds them on the
  connect screen, and a phone is offered "Send it to my Mac".
- Each story beat and each feature names only what Lines does today. Agents not yet supported are
  named under "Coming soon" with no logo, in one list (`NEXT`), and nowhere else.
- The comparison facts were read on the makers' own pages on 27 December 2026 and are read again
  before each release of the page.
- "Made in the EU" (`MADE`: the badge over the first words, the section above the start steps, and the
  footer's small mark) claims only where Lines is made. The badge links to the section (`#made`), which
  is not among the header's links. It never says that data is hosted or stays in the EU. The ring of stars is
  our own drawing, not the EU emblem, and uses no flag colours or certificate wording.
- "Where your data goes" follows `PRIVACY.md` line for line. A change to what is stored, relayed or
  sent changes both in the same commit. Banned: "your code never leaves your machine", "zero-knowledge",
  "we can't see anything". Storage holds session metadata, queued prompts and workflow outputs in
  plaintext, and the relay sees connection metadata.
- Shared links carry `?ref=<channel>`, the only channel attribution (access log). "Send it to my Mac"
  on a phone adds `?ref=phone`.
- No analytics, tracking script or third-party embed on either build. Measurement is server side only.
- The page says it works with Claude Code, Codex and Antigravity, and never implies a partnership with or
  endorsement by Anthropic, OpenAI or Google. Agent marks belong to their makers, and the footer says so.
- Lines installs neither CLI. The start steps say the reader needs the Claude Code, Codex or Antigravity
  CLI they have installed, or a plan to sign in with inside Lines. "Where your data goes" names Google
  alongside Anthropic and OpenAI, so `PRIVACY.md` must name it in the same commit.

## Architectural rules

- The standalone build mounts only Mantine and the page. Its `appUrl` makes every call to action a
  plain link to `<appUrl>/sign-in`. The apex therefore never loads Clerk or any key (see
  [production-deployment](production-deployment.md#origin-separation)).
- Story and drawings use one set of parts for both layouts; the text is in `content.tsx` once. Only
  the layout components differ. A wide window (1100 px and up) gets the stage scaled to the window; a
  narrower one gets the phone's story and a column of at most 560 px.
- The story is driven by scroll progress, and with `prefers-reduced-motion: reduce` it shows still
  pictures one per moment, with no travelling light and no smooth scrolling.
- Pictures and drawings keep their own size; only words and spacing change between sizes.
- Every colour is the app's (`theme.ts`, `index.css`): black, white and grey, with hue only for
  status. Sample product content (`Juno`) may have its own colours.
- Images are lazy and fetched when near the view; the story's pictures for the next beat are mounted
  ahead so they are ready when they show.

## Related decisions

- [openai-codex-sessions](openai-codex-sessions.md) — why Codex is a supported provider
