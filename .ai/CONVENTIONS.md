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

## Design proposals (Kubi)

Design proposals stay on the machine they were made on. Their code lives in `.kubi/proposals/`, which git ignores, is registered in `.kubi/proposals/index.tsx`, and is drawn with the `Proposal` island (its `proposal` arg picks one).

- Never commit a proposal, and never import `.kubi/proposals/` from a tracked file other than `.kubi/components/Proposal.kubi.tsx`: a fresh clone does not have the folder.
- `.kubi/components/*.kubi.tsx` holds definitions of the app's real components only. These are committed; Kubi does not find ignored definitions.

## Before committing

The `.githooks/pre-commit` hook runs the typecheck and the docs validation; that is the baseline gate.

For UI changes, the minimal check is the typecheck plus the unit specs of the touched workspace. End-to-end and browser checks are optional and need the dev stack running; do not start it just to satisfy a commit. Say in the commit report which checks ran and which did not.
