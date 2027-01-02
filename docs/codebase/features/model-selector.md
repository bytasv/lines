# Model selector

## Purpose

Lets the user pick which chat model (Claude, GPT or Gemini) a session, workflow step, recipe run or setting uses. Every chat-model picker is the same menu, `ChatModelMenu`, which shows the model name, a one-line description and a warning for each option. The Gen AI picker is separate (see [One picker](#one-picker)).

## Entry points

- Session composer: its model menu, and on a phone the Options sheet
- Settings, Sessions pane: the new-session default model, and the AI permission judge's model (Claude only)
- Workflow step editor and step library: a step's model, as a labelled field
- Recipe run modal: the model of a bare recipe run (`RecipeRunModal`)
- Single run window: `SingleRunModal`, opened by Cmd/Ctrl+click on a new-session entry. A bare run picks model and effort; a workflow run picks per-step models. Applies to that one launch only.
- Per-run step overrides: `WorkflowRunModal`, opened by a workflow card's settings button before the run and by the stepper's settings icon mid-run

## Important files

- `shared/types.ts` — `ModelOption` type, `DEFAULT_MODELS` list, `DEFAULT_MODEL`, `LEGACY_MODEL_MAP`, `resolveModelId`, `isKnownModel`
- `web/src/lib/modelSelect.tsx` — shared option data for the model and effort menus
- `web/src/components/Composer.tsx`
- `web/src/components/ChatModelMenu.tsx` — the one chat-model menu: a popover on a desktop, a sheet from the bottom on a phone, and its closed control (bare text, or a labelled field in a form)
- `web/src/components/gen/Opener.tsx` — the popover or sheet shell `ChatModelMenu` opens in, shared with the Gen AI picker
- `web/src/lib/layout.ts` — `isPhoneDevice` / `useIsPhoneDevice`: a phone, held upright or on its side, gets the sheet
- `web/src/components/SessionsSection.tsx` — the Settings Sessions pane's new-session defaults
- `web/src/components/workflow/StepLibrary.tsx`
- `web/src/components/workflow/SingleRunModal.tsx` — the Single run window: workflow or bare, model and effort for a bare run, per-step rows for a workflow run
- `web/src/components/workflow/WorkflowRunModal.tsx` — per-step model, effort and goal dialog for one run, from a workflow card or mid-run from the stepper; its step rows are shared with `SingleRunModal`
- `web/src/lib/stepOverrides.ts` — pure per-step override diff and effort-reset helpers used by both windows
- `web/src/components/workflow/StepCard.tsx` — also renders the stale-model warning badge
- `web/src/store.ts` — client `models: ModelOption[]` state; resolves a stale persisted new-session default on load
- `server/src/index.ts` — serves `DEFAULT_MODELS` in the `hello` message
- `server/src/sessions.ts` — resolves a session/step's model id at query-build time and in `setModel()`

## Important symbols

- `ModelOption` — `{ id, label, description?, contextWindow?, price?, provider? }`
- `modelSelectData()` — maps `ModelOption[]` to menu option data with descriptions; given `ensureId`, appends a disabled "No longer available" entry if that id isn't in `models`. Takes `providers`/`unavailable`/`warn` — see Two providers.
- `ChatModelMenu` — the menu. Props: `options` (from `modelSelectData()`), `models` (the list with its older versions; composer only), `value`, `selected`, `text`, `onChange(model, version?)`, `onFix` (opens Settings → Updates for a `warningActionable` row), `position`, `label`, and `field` (`{ id, label, w, readOnly }`, for a form's field)
- `modelComboboxProps` — widens the dropdown of the effort and permission Selects without widening their input; no model picker uses it any more
- `LEGACY_MODEL_MAP` — explicit map of retired model ids to their replacement (Haiku 4.5 is retired and maps to Haiku 5.5; its dated snapshot ids resolve the same way for pricing)
- `resolveModelId()` — known ids pass through; otherwise applies `LEGACY_MODEL_MAP`; unmapped unknown ids pass through unchanged. The lookup is a single hop, not a chain: retiring a model must repoint every `LEGACY_MODEL_MAP` entry that targeted it, or those entries resolve to an id no longer in `DEFAULT_MODELS` and `priceFor`/`contextWindowFor` silently answer `undefined` for them.
- `isKnownModel()` — true if an id is in `DEFAULT_MODELS`

## Data flow

`DEFAULT_MODELS` (shared/types.ts) → server `hello` message → client store `models` →
each picker via `modelSelectData()` + `ChatModelMenu`.

A session/step's stored `model` id is resolved at the point of use — `resolveModelId()` in
`buildQueryOptions()` and `setModel()` (server/src/sessions.ts) — not migrated on disk. The
pickers pass the current value as `ensureId` so an unknown persisted id still shows
(disabled, labeled "No longer available") instead of a blank input.

## Dependencies

Mantine `@mantine/core` `Popover`, `Drawer` and `InputBase` (`ChatModelMenu`, via `Opener`); `Select` remains for the effort and permission controls.

## Tests

None. No web test infrastructure covers UI components at time of writing.

## Business rules

`description` is optional — server-supplied models without one render label-only, no fallback text.

A step/session referencing a retired model id keeps that id in storage (no migration); a
yellow warning badge on the step card (`StepCard.tsx`) flags it so the user can update it.
For read-only pinned refs the tooltip points to update/re-pin/duplicate instead of an inline
model change. At runtime, `resolveModelId()` transparently substitutes the mapped replacement
so the step/session still runs; an unmapped unknown id is passed to the SDK as-is rather than
forced to a default.

## Architectural rules

Reuse `modelSelectData()` and `ChatModelMenu` for every chat-model picker instead of inlining
`options={models.map(...)}` per component, to keep the menu the same everywhere. Pass the
current stored model id as `ensureId` so a stale/unknown id always renders instead of leaving
the Select blank.

Legacy-model resolution lives in `shared/types.ts` as a static explicit map, not a tier-prefix
heuristic or live Models-API lookup — the repo has no Models-API infra, and an explicit map
can't misfire on a valid dated snapshot id.

## Related decisions

- [cross-provider-model-switching](cross-provider-model-switching.md) — the confirm-dialog
  path a cross-provider pick takes on a session that has run.
- [settings-updates-pane](settings-updates-pane.md) — the CLI-availability status the `warn`
  option and its Updates-pane link read.

## Two providers

`ModelOption.provider` (`'anthropic' | 'openai' | 'antigravity'`) says which vendor's engine a model runs on.
It is **optional, and absent means `'anthropic'`** — the same convention `resolvedBy` uses — so
every pre-existing entry, every stored step model and every older client's copy of the list
means exactly what it meant before. `providerForModel(id)` resolves an id and answers
`'anthropic'` for anything unlisted, so a dated snapshot or a hand-typed id keeps behaving as
it did: a model has to be *listed* as OpenAI to be treated as one.

`modelSelectData()` stays the single entry point, and has three options rather than letting
call sites filter their own lists:

- `providers` — which vendors this picker may offer. No picker narrows it today. The workflow
  step pickers and the recipe run modal used to pass `['anthropic']`, on the grounds that a
  step's model is applied with `setModel` and would flip a running workflow onto a provider
  holding none of its conversation. That was the right worry attached to the wrong control —
  the fix is to drop the conversation, not to hide the models, so a provider-changing step is
  now forced to be a fresh start. See
  [workflow-step-lifecycle](workflow-step-lifecycle.md).
- `unavailable` — render a provider's options **disabled** with a reason, shown in place of the option's description, with the reason in the row's tooltip.
  Used for "connect an OpenAI account" and for whatever
  [`providerSwitchBlock`](cross-provider-model-switching.md) currently refuses on a session
  that has run (a workflow step consolidating, a queued message written against the old
  conversation) — **not** "this session has already run on the other provider": picking the
  other provider on a session that has run no longer disables the option, it opens a confirm
  dialog (see below).
- `warn` — render a provider's options disabled for a reason the *app* cannot fix, and picking the row opens Settings → Updates when the picker has an `onFix`; without one the row is inert. Used for a provider whose CLI is not installed or is too
  old on this machine (`ClaudeCliStatus`/`CodexCliStatus`, see
  [settings-updates-pane](settings-updates-pane.md)) — an account can be connected but the
  turn still cannot run without the binary.

Disabled rows in every chat-model picker are dimmed, with the reason in place of the description
and in the row's tooltip. Only a `warn` row in a picker with an `onFix` leads anywhere: picking it opens Settings → Updates.
`describedOptionRenderer` and `describedOptionStyles` were removed with the old Select menu.

**Picking the other provider on a session that has already run opens a confirm dialog
instead of dispatching `setModel`.** The composer's `onChange` checks
`providerForModel(v) !== provider` on a session with `hasRun`; if so it stages the target
model and shows `ConfirmModal` naming what is dropped, what is kept (the visible transcript),
and — on a workflow session — what the next step will do, before sending
`{ type: 'switchProvider', ... }`. See
[cross-provider-model-switching](cross-provider-model-switching.md) for the whole mechanism;
this file only owns the picker's own presentation of it.

**OpenAI models carry no `contextWindow`.** The number is not unknown — codex reports one per
thread on `thread/tokenUsage/updated`, and that reading wins over the table via
`ContextUsage.maxTokens`. A static value here would be a second, staler answer to a question
the engine already answers. See [openai-codex-sessions](openai-codex-sessions.md).

**`ModelOption.price` is filled for every model, both providers.** Unlike `contextWindow`, it is
never read for display here — the selector has no cost column — and it is never a substitute for
a reported cost: it exists purely so a provider whose capability table says `cost: false` can have
its turns priced from something. See [usage-and-cost](usage-and-cost.md) for `priceFor` /
`estimateSpendUsd` and the `~` marking that keeps an estimated figure from looking like a
provider-reported one.

## One picker

Every chat-model picker is `ChatModelMenu`: search, models grouped by harness, the same marks,
warnings and disabled rows. A desktop gets a popover; a phone gets a sheet from the bottom, and so
does a phone held on its side (`isPhoneDevice`), where a popover would be taller than the screen. In
a dialog or a settings row the closed control is a labelled field, like the Selects beside it; in a
run's dialog it is bare text. A picker inside a dialog stops Escape from reaching the dialog, so
Escape closes only the menu.

**Older versions are offered only in the composer.** `SessionMeta.modelVersion` is the only stored
version. Workflow steps, per-run overrides, recipes, new-session defaults and the judge model have no
field for one, so their menus have no "Hold a model for older versions" footer and no ⌘/Ctrl or
long-press shortcut. Supporting them would need shared types, validation and sync on every engine.

The step editor does not check this machine's accounts: a step may run on another machine, so its
rows are not disabled for a missing account here.

**Exceptions:** the Gen AI picker (`gen/ModelPicker.tsx`) keeps its own catalog, with kinds, prices and
stars, but shares the popover, search and row styles. The routing rule's "Allowed models"
(`RoutingRuleFields.tsx`) is a multi-select and stays a `MultiSelect`.

## Per-run overrides

A workflow run can pick a model (and effort) per step without editing the workflow:
`WorkflowRunModal` lists one row per step, defaulting to the step's own values, and emits only the
rows that differ as `WorkflowState.stepOverrides`. The override layers over the stored step at
`runStep` time and is resolved with `resolveModelId` like any step model, so a stale id in an
override renders disabled via `ensureId` and still runs. Either provider's model is accepted.
`sanitizeStepOverrides` drops only an unknown model and an effort the chosen model's provider does
not offer. The run modal shows a crossing row (its step switches provider, so it starts fresh) with
a warning and two bulk actions: map every step to the other provider by tier, or put one model on
all steps. The bulk actions offer the provider the user picked on a row. Locked rows are never
changed. See [workflow-step-lifecycle](workflow-step-lifecycle.md) and
[cross-provider-model-switching](cross-provider-model-switching.md).

## Reasoning effort

A second, related control sits beside the model picker in every one of these entry points:
how hard the chosen model thinks, not just which model it is. It is its own feature — see
[reasoning-effort-selection](reasoning-effort-selection.md) — but reuses this file's
`modelComboboxProps` and `renderOptionWithDescription`, and its own `effortSelectData()` is
`web/src/lib/modelSelect.tsx`'s second entry point.

## Smart routing

The model a session or step is set to is otherwise fixed until someone changes it by hand. With
[smart-turn-routing](smart-turn-routing.md) turned on, a per-turn classifier (JEV) may move an
individual turn to another model within an allowed list — never across providers, never outside
that list — before the turn is pushed. The composer shows this with a small "auto" badge beside
the model picker; the picker itself, `modelSelectData()`, and `setModel`'s cross-provider refusal
are all unchanged.

See [Antigravity sessions](google-antigravity-sessions.md) for Gemini availability, CLI authentication and capability limits.
