# Lines

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/bytasv/lines?style=social)](https://github.com/bytasv/lines/stargazers)
[![Latest release](https://img.shields.io/github/v/release/bytasv/lines)](https://github.com/bytasv/lines/releases)

**One chat runs all your coding agents, on your own machine.**

Tell Lines what you need. It starts your Claude Code and Codex sessions, sorts things
out between them, and tells you when one needs you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-lines-dark.webp">
  <img src="docs/assets/readme-lines-light.webp" width="1080" alt="A request to Lines for three things at once, and the three sessions it started: a feature and a database move on Claude, a redesign on GPT.">
</picture>

Lines works with Claude Code and Codex, under your own accounts. It is not affiliated
with or endorsed by Anthropic or OpenAI.

## Quick start (Mac)

1. **Have an agent.** Install [Claude Code](https://docs.claude.com/en/docs/claude-code/setup),
   [Codex](https://github.com/openai/codex) or both. Lines runs the one on your Mac. You do
   not have to sign in to it there: Lines has a sign-in of its own.
2. **Install Lines** from [heylines.com](https://heylines.com/?ref=github). It is a menu-bar
   app for Apple silicon, signed and notarized by Apple. Drag it to Applications and open it.
3. **Sign in and connect.** Open Lines from the menu bar, sign in, and confirm the pairing
   code it shows. Then sign in to Claude, OpenAI or both.
4. **Open a project and ask.** Pick a folder, click the logo, and tell Lines what you need.
   From then on you can use it from any browser, or add
   [heylines.com](https://heylines.com/?ref=github) to your phone's Home Screen.

There is no app for Windows or Linux yet: [run Lines from source](#run-it-from-source) there.

## What it does

### You don't have to watch

- **Lines**, the coordinator behind the logo, sees every session on your machine. It starts
  them, on the agent you name if you name one, passes your words on, waits for them, and
  settles who finishes a file that two of them edit. It cannot approve anything for you.
- **Inbox** (⌘J): everything that waits for you, from every machine you have connected.
  Allow, answer, approve a plan or reply right there.
- **Goals** keep a session going until a condition is met or its turns run out. A judge
  checks after every turn.
- **Notifications** reach your phone when there is a question, a plan or a finished job.
- **Voice**: dictate a prompt, or talk to a session and hear it answer. Your own machine
  turns your voice into text.

### Every agent, your way of working

- **Claude Code and Codex side by side**, each on your own account. Pick a model for each
  session or each step. Move a session to the other provider, and a summary and your latest
  messages go with it.
- **Plan, Assist and Full Auto.** Plan changes nothing until you approve the plan. Assist
  runs what is safe and asks about the rest, by rules on your machine and a list you can
  extend. Full Auto runs every tool without asking.
- **Workflows** save how you work as steps, such as plan, build, review and ship. Each has its
  own prompt, model and mode, and stops where you want to look.
  [Draft one in a chat](docs/codebase/features/workflow-mcp-tools.md#entry-points), or use
  the editor. [Package steps](docs/codebase/features/workflow-step-lifecycle.md#package-steps)
  run a tool on their own.
- **Recipes** are prompts to share: versioned, with tags and screenshots. Run one by itself,
  in a workflow, or several as one bundle.
- **Worktrees** give a session a branch of its own. Two sessions that edit the same file
  both get a note.
- **Go back** to any prompt, change it and send it again. A turn that failed or was cut off
  has a Retry or Continue, and picks up by itself after a restart.
- **Usage**: what is left of your plans, what each session and step cost, and how full a
  session's context is, with *Compact now*.
- **Compress**, one switch in Settings, has agents answer in fewer words.
- **Connections** add any MCP server once, for both agents.

### What you see is what you ship

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme-design-dark.webp">
  <img src="docs/assets/readme-design-light.webp" width="1080" alt="A session beside a Kubi canvas with four designs of the same page. The picked one is linked to the dialog its button opens.">
</picture>

- **Design in [Kubi](https://kubi.design) beside the chat.** The agent draws on a canvas with
  your project's own components. Compare directions, click through one in Preview, and pin
  notes where something is off. Your code stays as it is until you ask for it.
- **Mark up the plan**: select any line and say what should change, before a file does.
- **Diffs instead of raw output**, in a full editor, and one view of everything a session has
  changed.

### Carry on from anywhere

- **The same tabs** on your computer, on your phone and in any browser. The phone gets designs
  as pictures to swipe through and pick from.
- **Several machines** in one window. While agents work, the Mac app keeps yours awake.
- **Work together**: invite people into one session or a whole machine, to watch, to prompt,
  to collaborate or with full access. Everything still runs on your machine.
- **Memory**: your `~/.claude` memory follows you to your other machines, after you have
  looked at what changed.

The projects panel holds your folders, each with its sessions and files. A project can span
several folders and repositories. Its `docs/` open in a built-in reader.

## Where your data goes

The agent runs on your machine. Your repos, full transcripts, and Claude and OpenAI sign-ins
live there and are never stored on Lines servers. Prompts, and the code the agent reads, go to
Anthropic or OpenAI under your own account. Live traffic between your machine and your own
devices, or the guests you invite, is end-to-end encrypted. The session list, workflows and
agent memory sync to Lines storage in plaintext so every device sees them. Once you design,
Kubi gets your designs, how the components in them look, your name and email, and details of
the repo.

[PRIVACY.md](PRIVACY.md) lists all of it, and you can
[host the server side yourself](deploy/README.md#self-hosting).

## Ways to run it

| | What it is | Where the agent runs |
|---|---|---|
| **Mac app** | A menu-bar app that keeps the agent side running, no terminal needed | your machine |
| **From source** | `npm run dev`, then `localhost` in a browser | your machine |
| **Hosted** | [heylines.com](https://heylines.com/?ref=github) in any browser, signed in and paired with a machine | the machine you paired; the hosted side runs only the relay, storage and static pages |

A paired machine dials **out** to the relay: no inbound port, port forwarding or dynamic DNS.
Pairing binds it to your account, and the relay refuses connections that are not.

## Run it from source

You need Node 22, which CI uses (20.11 is the oldest that can work), and `git` for diffs,
commits and worktrees.

```sh
npm install
npm run dev
```

Open http://localhost:5173 and sign in to Claude or OpenAI there. `npm install` brings both
agents along, so there is nothing else to install. It is a Lines of its own, with its data in
`~/.lines-app-dev`, and runs beside the Mac app without touching it. The storage server says
that `DATABASE_URL` is not set and stops, which is fine: nothing here needs it.

The bridge and the worker take any free port on `127.0.0.1`, and the page finds them by
itself. The bridge accepts a browser only from a page this machine serves. To try it from a
phone on the same Wi-Fi, opt in: start it with `LINES_BRIDGE_HOST=0.0.0.0` and the page's LAN
origin in `LINES_BRIDGE_ALLOWED_ORIGINS` (for example `http://192.168.1.20:5173`).

**To reach that machine from heylines.com**, run the menu-bar app from source instead:
`npm run dev -w desktop`. It shows a pairing code, as the Mac app does. The script needs a
POSIX shell, such as Git Bash on Windows.

`tilt up` is the other way to run a checkout. It shows worker, bridge, storage and web as
separate resources, and picks up source changes once running turns are done (see `Tiltfile`).

## Layout

```
shared/   WS protocol + shared types
server/   src/worker.ts        thin worker: owns the SDK queries / CLI children
          src/workerProtocol.ts bridge<->worker wire protocol (keep minimal!)
          src/workerClient.ts  bridge-side worker connection
          src/index.ts,        Node bridge: SessionManager, WorkflowEngine,
          src/sessions.ts, …   RecipeEngine, permissions/guard, persistence
web/      Vite + React + Mantine SPA: projects, transcript, Monaco diffs,
          workflow stepper/editor, inbox, Design pane, docs reader, landing page
relay/    Outbound-relay for the hosted deployment: pipes frames between a
          bridge (dials out) and a browser (/client) — see docs/codebase/features/hosted-machine-access.md
storage/  Hosted storage server: Postgres (Prisma) + device pairing, cross-machine
          sync for sessions/workflows/recipes/agent memory
desktop/  Electron menu-bar shell: supervises bridge+worker as local children
          and pairs the machine — see docs/codebase/features/desktop-app.md
deploy/   Docker/Traefik compose for the hosted server side (relay+storage+web only;
          the agent never runs on this host) — see docs/codebase/features/production-deployment.md
```

Full feature-by-feature documentation lives under `docs/codebase/` (also browsable
in the app's docs reader). Start with `docs/codebase/architecture.md` for the
bridge/worker split, the five deployables, where state lives, and the trust
boundary; `docs/codebase/feature-index.md` is the per-feature index.

## Notes

- **Two server processes, always.** The *worker* owns every SDK query, and with it every
  agent's child process. The *bridge* holds all business logic and can restart freely
  (source changes, crashes, dogfooding edits to its own code) without killing in-flight
  agent turns: it reconnects to the worker, buffered events replay, and unanswered
  permission requests are re-delivered. This split holds in every mode: from source, in the
  Mac app, and hosted.
- Each session holds one long-lived streaming query; interrupts, model switches and mode
  switches apply live.
- Local state lives in `~/.lines-app/` (a checkout uses `~/.lines-app-dev/`): sessions,
  workflows, recipes and JSONL transcripts. A signed-in machine also mirrors sessions,
  workflows, recipes, guard allowlists and agent memory to the storage server for
  cross-machine sync, with the disk as the source of truth.

## License

Lines is licensed under the [GNU Affero General Public License v3.0](LICENSE).

It also carries an [additional permission](LICENSE-EXCEPTION) under section 7 of
the GPL, which lets Lines be combined with, and distributed alongside, the
proprietary agent SDKs and CLIs it drives — the Claude Agent SDK and `claude`,
the Codex SDK and `codex`, and comparable software from any other vendor —
without that software falling under the AGPL. Those vendors' own terms still
apply to their software; see [NOTICE](NOTICE).

Contributions are accepted under the same terms, with a DCO sign-off — see
[CONTRIBUTING.md](CONTRIBUTING.md).
