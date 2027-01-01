# Gen AI and the asset library

## Purpose

Generate pictures, clips, sounds and 3D (models from wiro.ai and fal.ai) from inside a session, through the agent's card or the Gen AI tab, with the price shown before a run. Every result is kept in a per-user asset library: folders, tags, starring, sorting, and previews. The models come from wiro.ai and are offered only to accounts that generating is switched on for. The library is everyone's: uploads, files an agent made on the machine and 3D scenes from Kubi go there without generating anything.

## Entry points

- `web/src/components/gen/GenComposer.tsx` — the Gen AI tab of the composer
- `web/src/lib/renderView.ts` — the message a drawing's view is sent with, and the list of what it shows
- `web/src/components/assets/RailAssets.tsx` — the rail's Assets button: hover opens the mini library
  beside it (`MiniLibrary.tsx`), and a drag from the chat can be let go on it or in it
- `web/src/components/assets/AssetBrowser.tsx` — the library in the side panel, and `OfflineAssets.tsx` while the machine is off
- `server/src/genAi.ts` — runs, submits and tags results on the bridge
- `storage/src/gen/routes.ts` — the storage HTTP surface for models, runs, assets, folders and tags

## Files

- `shared/genAi.ts` — draft, view, asset, folder, tag and library types; `TAGS_MAX`, `LIBRARY_TAGS_MAX`, `cleanTag`
- `shared/genWiro.ts` — maps wiro's tool schemas to Lines' model shape
- `shared/genFal.ts` — fal's models in Lines' shape, and a run's input as fal takes it
- `storage/src/gen/provider.ts`, `providers.ts` — the interface every provider implements, and the list of them
- `storage/src/gen/wiro.ts`, `storage/src/gen/fal.ts` — the two clients: calls, answers, error verdicts
- `storage/src/gen/falModels.ts` — fal's models, written by hand: endpoints, settings, prices
- `storage/src/gen/curated.ts` — the offered models; `mayUse` says who may use a restricted one
- `storage/src/gen/catalog.ts` — reads each model from its provider; wiro's are kept in `gen_models`
- `storage/src/gen/jobs.ts`, `storage/src/gen/slots.ts` — runs, polling, wiro's concurrency queue
- `storage/src/gen/assets.ts`, `storage/src/gen/folders.ts` — the library, uploads, folders
- `storage/src/gen/tags.ts` — tags and tagged assets
- `storage/src/gen/scenes.ts`, `storage/src/gen/glb.ts` — 3D scenes kept as assets
- `server/src/genTools.ts` — the agent's gen and asset tools
- `server/src/genTags.ts` — tag suggestions for results
- `server/src/assetOrganize.ts` — the agent's organise tool (folders, moves, tags, deletes)
- `web/src/lib/gen.ts`, `web/src/lib/genApi.ts` — the client store and storage calls
- `web/src/lib/assets.ts` — places, sorting, filters, tag helpers
- `web/src/components/assets/PictureStage.tsx` — a picture's preview on a desktop: zoomed by wheel, pinch, slider or double click
- `web/src/components/assets/PhoneAssetViewer.tsx` — an asset full screen on a phone: a picture is zoomed by pinch or double tap (`web/src/lib/usePictureZoom.ts`)
- `web/src/components/assets/SidebarTags.tsx`, `ManageTags.tsx`, `ResultsBar.tsx`, `TagPicker.tsx` — tags in the library

## Pictures in progress

`MakingFace` in `web/src/components/gen/media.tsx` shows Kubi's working dots on picture tiles in the
transcript and Assets, including folder tabs, hover previews and phones. An edit shows its first visual
reference blurred behind the dots. Dots move from submission through queuing and generation, even
while the queue state or estimated progress is unchanged. Queue labels and progress remain accurate.
Dots stop when the run ends and completed results return to their settled previews. Native Codex and
MCP image-generation calls can show pending previews together. A native Codex edit shows dots without
the source image when its event does not expose a source path.

`GenDots.tsx` shares a clock capped at 30 frames per second and reuses a frame across matching tiles.
Only visible tiles in the active window animate. Reduced motion uses a still frame.
`web/src/lib/genDots.ts` holds the flat grid, wave and entrance used for pictures.
Large Kubi design areas use the optimized dotted wrap painter to reduce main-thread paint work while
preserving the effect.

## Pictures with annotations

- A picture attached to a generation can be annotated in the Gen AI tab: the marks go to the model as a marked
  copy, a markup sheet, or in words, depending on the model (see `annotations.md`). The price shown includes the
  extra picture a model is sent.

## Drops into the library

- A picture, clip, sound or 3D dragged out of the chat (or a file named in a reply) can be let go on
  the Assets button, which opens the mini library with Starred chosen, or in one of its places
  (a folder, a tag, or a new folder). A file is first added to the library, filed with the session.
- Letting go in the library's places stars or moves what is not already there; Undo puts each back
  as it was, and removes a file again only if the library did not have it before.
- A star pressed in the library or in a tile sends its dust to Starred, or to the Assets button.

- A drawing's 3D view goes into the chat as a picture from the Design pane's camera button, with a list
  of what it shows; the agent proposes a picture from it, and the usual card runs it. Sessions on GPT
  propose through the same card, which the bridge raises for them (see
  [openai-codex-sessions](openai-codex-sessions.md)). Details: [kubi-design-pane](kubi-design-pane.md).

## Providers

A model names its provider (`provider`: `wiro` or `fal`), and nothing else in the app depends on which. Each provider
implements `GenProvider` (`storage/src/gen/provider.ts`): whether it has a key, what it says of a model, the model in
Lines' shape, the run's input, submit, poll and stop, and its error words. A provider's field names, error codes and
price lists stay behind its translator. The provider is not shown in the app; the privacy page names both.

- **Adding a model** of an existing provider: one entry in `storage/src/gen/curated.ts` (wiro) or `falModels.ts`
  (fal). wiro's own schema and prices are read at runtime; fal's are written out by hand.
- **Adding a provider**: one client file implementing `GenProvider`, its model entries, one line in `providers.ts`,
  one id in `GenProviderId` (`shared/genAi.ts`), and its key in the environment. Each provider keeps its own
  translator; nothing is imported from a provider's schema automatically.
- **Prices** of fal are kept by hand: its model pages give them as text. `server/scripts/spike-fal.ts --prices`
  compares them with fal's pricing API, and costs nothing. `--run <slug>` makes one real run and is paid. Some
  models are estimates, because they bill by tokens or by output size (MAI, Bloom Realism).
- A provider with no key has its models left out of the list. With neither key, generating is off.

## Symbols

- `GenLibrary`, `TagInfo`, `AssetInfo` — what storage returns to the client
- `createCatalog`, `mayUse` — which models are listed, and for whom
- `GenProvider`, `createProviders` — the provider interface, and the providers by id
- `falInput`, `modelFromFal`, `dialogueOf` — fal's run input and model shape; a conversation's turns
- `createLibrary`, `createTags` — library and tag operations
- `library.tag`, `library.tagAll`, `library.renameTag`, `library.removeTag` — client tag actions with undo
- `placeOf`, `inPlace`, `tagPlace` — where an asset is shown

## Data flow

A run is submitted by the bridge to storage, which sends it to its model's provider and polls until it ends. Runs over wiro's concurrency limit wait in a queue. When a run succeeds, its outputs are stored in the bucket with their rows in the database, and the bridge suggests tags for them. The browser reads the library from storage and polls only while a run is open. Tags are stored in two tables: `tags` (one row per name, with whether the sidebar shows it) and `asset_tags`.

Files the user uploads go from the browser straight to storage. A window with no storage address of its own (local development, the desktop app's local window) sends them through the bridge instead: `genUpload` carries one base64 file, and the bridge forwards it to storage's upload route. That path is owner-only and capped at 45 MB per file; hosted windows keep the 100 MB storage limit.

## Tests

- `server/src/genDots.test.ts` — grid spacing, Kubi's still pose, wave and entrance

- `storage/src/gen/*.test.ts` — library, tags, folders, catalogue, runs, both providers (`provider.test.ts`, `fal.test.ts`), prices (`pricing.test.ts`); runs need `STORAGE_TEST_DATABASE_URL`
- `server/src/genAi.test.ts`, `server/src/genTags.test.ts`, `server/src/assets.test.ts` — bridge runs, tag suggestions, client helpers
- `server/src/genSchema.test.ts` — a run's input for each provider, sound, conversations, regions; `server/src/genPicker.test.ts` — the picker's groups

## Business rules

- The asset library is there for everyone signed in, where the server keeps files. Generating is only for accounts it is switched on for (`publicMetadata.genAi` in Clerk), since Lines pays for every run: without it there is no Gen AI tab, no model, no price and no action that makes something of an asset, and the agent has the library's tools (`asset_…`) alone.
- `GET /gen/access` says both: `enabled` is generating, `assets` is the library. A server that leaves `assets` out has them go together (`hasAssets`).
- Guests of a session see neither a run nor the host's library, because the bridge cannot check a guest's access.
- An asset that is deleted is only marked: its file stays in the bucket. There is no limit per user on how much the library holds, only on each file.
- A monthly spend cap applies per user; the default is $50 (`genAiCapUsd` in Clerk).
- A restricted model is listed, read and run only by a user granted it by slug in Clerk (`publicMetadata.genAiModels`), checked on the storage routes. Nobody has one by default.
- Local (bridge-relayed) uploads are capped at 45 MB per file, because each travels as one socket message.
- A run goes to the provider its model names, and is followed at that provider by the job's own record, not by the model's current one.
- Only wiro limits how many runs it takes at once; runs over its limit wait in the queue. fal queues what is over its own limit.
- A clip-only model (Mirelo Clip Sound) needs no words. A model with a long text setting (lyrics) keeps it whole, up to 5,000 characters.
- A conversation's lines (`Sarah: Hello`) are checked before the run; the price counts what is sent, names and quotes included.
- The picker lists Starred first, then Best for realistic renders (3D sessions only), Also good for this, Recent (the last three), then the rest.
- Runs to fal.ai or wiro.ai send the prompt, the settings and the attached files; the privacy page names both.
- The sidebar shows only the tags the user has chosen. An agent-added or generated tag stays hidden until chosen.
- An asset holds at most 20 tags; a library holds at most 1,000 tags.
- The library loads the newest 5,000 assets; bulk tagging reaches only those.
- Automatic tags come from the agent's own suggestions, else a small model reads the prompt. A failure to tag is logged and does not fail the run.
- Bulk tagging and deletes can be undone for a few seconds on the client.
- Pictures, clips and 3D in the library, in a run's results, in hover cards and in the picker are square, with the whole picture inside and bars where it is not square. Tiny thumbnails (sidebar rows, reference chips, composer references, attachments) stay cropped to fill. The large viewers keep the media's own ratio.

## Architectural rules

- Storage is the source of truth for models, runs, assets, folders and tags. The bridge and the browser read it; neither keeps its own copy.
- A storage server told to stop (a deploy) lets go of the runs it is polling, so the next one goes on with them at once. A run that is being sent stays held: it may be at wiro already, and is never sent twice.
- The bridge creates the read key for a run, so a run can be followed after a crash right after it was sent.
- Each provider's field names stay behind its translator, so `gen_models` keeps the shape it was stored in.
- No new columns on existing tables: new data goes in tables of its own, and a server that is ahead of its database reports "not set up" instead of failing.

## Related decisions

- None recorded yet.
