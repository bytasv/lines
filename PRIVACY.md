# Where your data goes

Lines runs your coding agents (Claude Code, Codex and Antigravity) from one chat. The agents
run on your machine, with your files, your terminal and your git. Nothing is
executed in the cloud. The hosted service at heylines.com (formerly
linesapp.cloud) relays live traffic between your browser and that machine, and
keeps a synced copy of some metadata so every device you sign in from sees the
same sessions.

This page lists what goes where. It covers the hosted service. If you run Lines
entirely locally (`npm run dev`), none of the hosted rows apply. If you
[self-host the server side](deploy/README.md#self-hosting), the "Lines storage"
and "Lines servers" rows move to a server you run, but Clerk still applies.

Each row is traceable to the code: `storage/prisma/schema.prisma` for what is
stored, and [end-to-end encryption](docs/codebase/features/end-to-end-encryption.md)
for what the relay can and cannot see.

## Stays on your machine

Stored only on your machine, or in your browser where it says so, never on Lines
servers. Anything you open in a browser reaches it live through the relay, and
the agent sends what it reads to your model provider. Both have a section below.

| Data | Notes |
|---|---|
| Source files, git, terminal, the agent process | Every agent turn runs on the paired machine. |
| Full transcripts | Kept in `~/.lines-app`. Storage holds session *metadata* only (below). |
| Claude, OpenAI and Google sign-ins | Lines signs in to Claude and OpenAI by itself and keeps both under your user in `~/.lines-app` (`auth.json` and `codex/auth.json`), in files only your account on the machine can read. A login of the `claude` or `codex` command line is not used. The code you confirm or paste while signing in from another device passes the relay, encrypted. Google sign-in is Antigravity's own: Antigravity keeps it in its own files, Lines never reads, stores or syncs them, and only asks the command line whether you are signed in. |
| MCP header and environment values | The synced MCP list carries header and environment variable *names* only. The values are kept in owner-only files in `~/.lines-app`. (Releases before 2026-10-06 synced stdio environment values; they have been removed from storage, but a key that was ever synced should be rotated.) |
| Device pairing secret | Generated on the machine. Storage keeps a SHA-256 hash, never the secret. |
| End-to-end encryption keys | The machine's key and the enrolled-browser list stay in `~/.lines-app`. A browser's private key stays in that browser. |
| Guest grants | When you share, your machine mints the grant and keeps it in `~/.lines-app`. The token that redeems it travels only in the invite link's fragment, which no server receives. |
| What you say, and what you hear | Speech becomes text on your machine, with whisper or, for English, Parakeet. In a conversation your machine also finds your pauses and the end of what you say, and Kokoro speaks the answer there. From a phone, audio passes the relay in both directions, encrypted. Without Kokoro, or in another language than English, a voice of your browser reads the answer, and some browsers have voices that run on their maker's servers. The models are downloaded when you set voice up (see Third-party services). |
| What you type on the landing page | It stays in your browser until you send it. Then it travels to the app in the part of the address after the `#`, which no server receives, and waits in that browser tab, for a day at most. The app puts it into Lines' field, and it goes to your agent only when you press Enter there. |
| Kubi's sign-in on this machine | Once you design, `kubi-connect` keeps its token in `~/.config/kubi/connect.json`. |
| Web Push subscriptions | Held by the bridge on each machine, not synced. |

## Goes to your model provider

| Data | Notes |
|---|---|
| Prompts, and the code context the agent reads | Sent to Anthropic, OpenAI or Google under your own account and their terms, by the same command line you would use yourself. Lines adds instructions of its own, such as a workflow step's or where new skills are kept. What the agent produces can still reach Lines storage as session metadata: workflow step outputs and queued prompts (below) can quote code. |
| Claude's saved notes, your own `CLAUDE.md` and your own Claude skills, for GPT and Gemini | Lines gives them to OpenAI or Google with each new chat, as text in its instructions: the index of your saved notes (their titles and one line each), your own `CLAUDE.md`, and the names and descriptions of your skills. The agent then opens a note or a skill only when it needs it, and what it opens goes to the same provider. Project skills are included without this. It is on by default: Settings → Sessions, "Share Claude's notes with other models" turns it off, and it applies to new chats. Claude itself reads these files on your machine and does not get them from Lines. Notes you never saved are not included. |
| Lines' own requests to a model | Small ones, on the same accounts: a session's title, a summary of a turn, suggested replies (a setting turns these off), whether a goal is met, tags for what you generated, from its prompt, and, if you switch the AI judge on, whether a command is safe to run. The session's own provider is asked first. If it does not answer and you have connected the other one, that one is asked. When you move a session to the other provider, a summary and your latest messages go with it. |
| Your plan's limits | While you are signed in, your machine asks Anthropic and OpenAI every five minutes how much of your plan is left. While you are signed in to Google through Antigravity, it asks Google every two minutes. |

## Passes through the Lines relay

| Data | Notes |
|---|---|
| Live traffic between your own enrolled browsers and your machine | End-to-end encrypted. The relay forwards ciphertext it cannot read or forge. |
| Live traffic for guests you invite into a session | End-to-end encrypted too: the guest's browser holds its channel to your machine's key, which reaches it in the invite link, and is admitted only on the grant your machine minted. The relay still asserts *which account* a guest signed in with, which is what the session shows as their name. |
| Connection metadata | The relay sees which device connects, when, and how much traffic flows. It can also drop or delay traffic. |

## Stored on Lines storage (Postgres)

Stored **in plaintext** today, so sessions follow you across devices. Access is
filtered by your Clerk user id. The hosted service's database runs on
Supabase. Encrypting these blobs client-side is a possible future change, not a
current one.

| Data | Notes |
|---|---|
| Account identity | Clerk user id; email, display name and avatar URL cached for sharing. |
| Session list metadata | Names, absolute `cwd` paths, model, cost and token counts, error messages, **queued prompts** and messages sent into a running turn, the **workflow, its task and its step outputs**, goals and what the judge said of them, background task descriptions, the names of attached and @-mentioned files, the name and avatar of whoever wrote the running prompt, and the Kubi document a session is linked to. Outputs and queued prompts can quote code. |
| Workflows, steps and recipes | Your own, including every saved version and the files of the packages they run. **Anything you publish is readable by every signed-in user**, as is its run count. |
| Settings | UI settings, your open tabs (session, project and file names, with a file's absolute path), smart routing rules, the auto-mode guard allowlist, and the MCP server list (addresses, commands and their arguments, and header and environment variable names, never their values). |
| Agent memory | Allowlisted `~/.claude` files, such as `CLAUDE.md` and per-project memory. Synced between your machines as described here; what GPT and Gemini are given from it is in the table above. |
| Project path keys | A map from absolute `cwd` paths to project keys. |
| Paired devices | Device name, its icon and colour, platform, last seen, online state, the pairing secret's hash, and the public key your machine signs its data with. |
| Sharing | Invites (including the invitee's email), grants, the id of the grant your machine minted for each (never the token that redeems it), and your share contacts list. |

A session you delete is marked as deleted, so that your other machines drop it
too, and its row stays until your account is deleted. The same goes for devices
you remove and shares you revoke.

## Goes to Kubi, once you design

[Kubi](https://kubi.design) is the canvas in the Design pane, a service of its
own. Nothing goes there until you open that pane, or an agent designs or looks up
your components for a design. Closing the pane does not end the connection to your
components: "Stop" under Live components in its menu does, and so does quitting
Lines.

| Data | Notes |
|---|---|
| Your name and email | They open your Kubi account, or make one, so that you do not sign up there. Somebody you give full access gets one too, by their email, to open the same document. |
| Your designs | What the agent or you draw, as layers, with a small picture of the page. The document has the session's name, or the project folder's. |
| Your components | Their names, file paths, properties and the values they are shown with. Their code is not uploaded: your machine builds and serves it, on an address of its own, and Kubi's page in your browser loads it from there. It does run in that page. |
| How your components look | A finished copy of each one placed in a design: its elements, text, pictures and styles, with the example data it was shown with, and none of its code. Kubi draws it where the component cannot run: on another computer, or while yours is off. It is saved while the design is open on your machine. When you or a guest open it somewhere else, the desktop app opens it on your machine too, out of sight, to save it again. Everyone who can open the document sees it, and so does anyone with its link once you turn on link sharing in Kubi. |
| The repo and the machine | The repo's path, its remotes (without credentials), the branch and the latest commit, and the machine's name, system and agent versions. `kubi-connect` sends these when it starts and every ten minutes while it runs. |

Your chats are not sent. Neither are notes you pin to a design: they stay in your
browser until you send them to your own agent. What Kubi keeps is Kubi's to
delete: unlinking a document in Lines leaves it there.

## Goes to fal.ai or wiro.ai, when you generate

Pictures, clips and sound are made by models that [fal.ai](https://fal.ai) and
[wiro.ai](https://wiro.ai) run. Generating is switched on per account. Nothing goes
to either of them until you start a run, and an agent can only propose one: you
start it. A run goes to one of the two, whichever has the model you picked, and
under Lines' own account there, not yours.

| Data | Notes |
|---|---|
| The prompt and the settings | Also lyrics, and the comments you wrote on a picture. |
| What you attach | The files themselves, by links that stop working after two hours at most, and a copy with your marks drawn on it where you annotated a picture. A clip or a 3D asset may go as a still. The links contain your Lines user id. Your name and email are not sent. |
| The result | Made there and fetched into your assets. fal.ai deletes its copy after a day, wiro.ai once nobody has used it for a month; until then, anyone with its link could open it. |

Lines asks fal.ai not to keep the request in its history. wiro.ai keeps it, for as
long as its [data retention rules](https://wiro.ai/docs/data-retention) say. Either may
pass a run on to the maker of the model, such as Google, OpenAI or ElevenLabs, whose
own terms then apply. Deleting an asset in Lines does not delete anything there.

Both are companies in the United States, so what you send leaves the European Union.
fal.ai has servers there and in other countries. wiro.ai keeps files in France and runs
models in Türkiye, Finland and Spain, or at their maker. See the privacy policies of
[fal.ai](https://fal.ai/legal/privacy-policy) and
[wiro.ai](https://wiro.ai/agreement/privacy-policy).

## Stored on Cloudflare R2

| Data | Notes |
|---|---|
| Recipe screenshots and workflow covers you upload | Kept in a **public-read** bucket. Anyone with an image's URL can load it, whether or not the recipe or workflow is published. |
| Your assets | The pictures, clips, sounds and 3D models in Assets: what you upload, what you or an agent adds from your machine (by the button, a drop or the agent's own tool), and what you generate where that is switched on. A 3D scene an agent builds in Kubi is kept there by itself. In a **private** bucket: only links that expire open them, and Lines hands those to you. Their names, folders, tags, prompts, the session they came from and, for a file from your machine, its path are in the database above. An asset you delete is gone from Assets, but its file and its row stay for now. |
| Desktop app releases | The DMG and the update feed are served from a separate public bucket. Cloudflare sees the IP address of each download and of each update check the desktop app makes, and a random id of the installation with each check. |

## Third-party services

| Service | What it sees |
|---|---|
| Clerk (sign-in) | Your account identity (user id, email, profile) and sign-in sessions. Required by the hosted service, and still required when you self-host storage. The web app turns Clerk's telemetry off. When you sign up, Clerk may have Cloudflare check that you are not a bot. |
| Kubi (design) | As above, only once you design. |
| Supabase (database hosting) | Hosts the Lines storage database, so it holds everything listed under "Stored on Lines storage". |
| The VPS provider hosting heylines.com (and the legacy linesapp.cloud) | Runs the relay, the storage server and the web servers, and holds their logs. Like any host, it has access to the machine. |
| Your browser's push service (Apple, Google, Mozilla or Microsoft) | Only if you turn on push alerts. Each alert carries the session name and a short status ("Task complete", "Needs permission"). The payload is encrypted to your browser; the push service sees when alerts are sent. |
| TypeSafe (smart routing) | Only if you turn on smart routing in Settings (off by default) and enter your own TypeSafe key. Before each turn, your machine sends that turn's prompt, cut short if it is long, your routing rule, and the state of the turn (current model and effort, what started it, a workflow step's name) to TypeSafe's API, which picks the model and reasoning effort for the turn. |
| Hugging Face, GitHub and npm (downloads) | Only when you ask for something that needs them: voice models and the programs that run them, `kubi-connect` when you design, ffmpeg when a workflow renders a film. They see your IP address and what is downloaded. |
| fal.ai and wiro.ai (generating) | As above, only when you generate. |
| Cloudflare R2 | As above. |
| Anthropic, OpenAI or Google | As above, under your own account. Google's own terms apply to what Antigravity sends. |
| MCP servers you add | Whatever your agent sends them. You choose them under Settings → Connections. |

## Lines servers

| Data | Notes |
|---|---|
| Web access logs | IP address, URL (including any `?ref=` tag), referrer and user agent, written by nginx to the container log and dropped by log rotation. Used only for aggregate visit and download counts. There is no analytics or tracking script on any page. |
| Relay log | Which account and device connected, when, for how long, and why a connection was refused. Written to the relay's container log, never what was sent. |
| Connection diagnostics | When a browser was stuck connecting to your machine, it uploads a record of that attempt once the link recovers, or when you press the upload button on the connecting screen: user id, device id, user agent and timed connection events, with tokens redacted. Written to the storage log, not to the database. |
| Layout diagnostics | The installed phone app (home-screen mode only) uploads a few viewport measurements (screen and keyboard heights, safe-area insets) to debug layout, at most 20 per page load. Same storage log, same handling. |

## Self-hosting

Self-host the server side to keep the storage, relay and log rows on
infrastructure you control: your own server, with your own Supabase project or
a standalone Postgres. See [Self-hosting](deploy/README.md#self-hosting). Clerk
still holds your account identity, because sign-in depends on it.

## Deletion requests

To delete your account and everything stored for it, email
vytautas.butkus@gmail.com from the address you signed in with. Data on your own
machine is yours to delete: remove `~/.lines-app` and the desktop app.

Report security issues through [SECURITY.md](SECURITY.md), not by email.
