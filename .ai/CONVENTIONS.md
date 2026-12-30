# Shared Agent Conventions

Follow existing project architecture, naming, formatting, and testing conventions.

Keep changes focused on the requested task. Avoid unrelated refactors.

The source code, tests, schemas, and runtime configuration are authoritative. Documentation is a navigation aid and may be stale.

Use repository-relative paths. Do not expose secrets or credentials.

For repository context, always start with:

1. `docs/codebase/feature-index.md`, then query `docs/codebase/index.json` per feature (it is too large to Read whole)
2. Relevant linked feature documents
3. Listed entry points and tests
4. Targeted code search if needed

Do not read the entire documentation directory or repository unless necessary.

Clearly report assumptions, failed checks, and unresolved uncertainty.

## Every provider

A session runs on Claude or on GPT (through codex), and more engines may come. A change to what a session or its agent can do has to work on every one of them, or say where it does not.

- While planning, name what the change does on each engine. Check it against the real CLI: a limit written down in a comment or a document may be out of date.
- What each engine is told or given differs, so look at both halves: `buildQueryOptions` and `buildCodexOptions` (`server/src/sessions.ts`), `worker.ts` and `workerCodex.ts`, `linesToolManifest` and `codexToolManifest`, and the instructions written for one engine.
- Keep what is shared in one place, and turn an engine's own events into the shape the rest of the app already reads (`shared/codex.ts`), so the web needs no second path.
- Test it on each engine. For what a CLI does by itself, run it against scripted replies, which needs no login: `server/scripts/spike-kubi-background.ts` and `server/scripts/spike-codex-background.ts`.
- If an engine is left out, say so at the top of the report, with the reason and what the user will see there instead. It is the user's decision, never a footnote.

## Visual design

Lines is monochrome. These rules hold for app UI, the landing page and every design proposal or alternative, unless the user asks for a new visual identity.

- Colours come from `web/src/theme.ts` and `web/src/index.css`: black, white and neutral greys, with no tinted backgrounds and no accent hue. "Active" is shown by contrast and shape.
- Hue is only for status and attention: blue running, green done, yellow needs you, red error or delete.
- Use the app's typeface (`fontFamily` in `web/src/theme.ts`, a system sans) and its monospace for code. No serif or display fonts.
- Keep text compact, on the theme's font sizes, spacing and radius.
- Nothing shown in a session is wider than its transcript (`lines-transcript-column` in `web/src/index.css`). A banner about the session is a `SessionNotice`.
- Provider and Kubi brand colours appear only on their own marks.
- Content inside a sample product shown in a mockup may have its own colours; the frame around it may not.

## Design proposals (Kubi)

The code of a design proposal stays on the machine it was made on. It lives in `.kubi/proposals/`, which git ignores, is registered in `.kubi/proposals/index.tsx`, and is drawn with the `Proposal` island (its `proposal` arg picks one).

- How a proposal placed in a document looks may be stored at Kubi: the document keeps that, sample data included, for its members and anyone with its link.
- Never commit a proposal, and never import `.kubi/proposals/` from a tracked file other than `.kubi/components/Proposal.kubi.tsx`: a fresh clone does not have the folder.
- `.kubi/components/*.kubi.tsx` holds definitions of the app's real components only. These are committed; Kubi does not find ignored definitions.

## Before committing

The `.githooks/pre-commit` hook runs the typecheck and the docs validation; that is the baseline gate.

For UI changes, the minimal check is the typecheck plus the unit specs of the touched workspace. End-to-end and browser checks are optional and need the dev stack running; do not start it just to satisfy a commit. Say in the commit report which checks ran and which did not.
