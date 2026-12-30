# Gen AI and the asset library

## Purpose

Generate pictures, clips, sounds and 3D from inside a session, through the agent's card or the Gen AI tab, with the price shown before a run. Every result is kept in a per-user asset library: folders, tags, starring, sorting, and previews. The models come from wiro.ai and are offered only to accounts that generating is switched on for. The library is everyone's: uploads, files an agent made on the machine and 3D scenes from Kubi go there without generating anything.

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
- `storage/src/gen/curated.ts` — the offered models; `mayUse` says who may use a restricted one
- `storage/src/gen/catalog.ts` — reads each model from wiro, keeps it in `gen_models`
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

## Symbols

- `GenLibrary`, `TagInfo`, `AssetInfo` — what storage returns to the client
- `createCatalog`, `mayUse` — which models are listed, and for whom
- `createLibrary`, `createTags` — library and tag operations
- `library.tag`, `library.tagAll`, `library.renameTag`, `library.removeTag` — client tag actions with undo
- `placeOf`, `inPlace`, `tagPlace` — where an asset is shown

## Data flow

A run is submitted by the bridge to storage, which sends it to wiro and polls until it ends. Runs over wiro's concurrency limit wait in a queue. When a run succeeds, its outputs are stored in the bucket with their rows in the database, and the bridge suggests tags for them. The browser reads the library from storage and polls only while a run is open. Tags are stored in two tables: `tags` (one row per name, with whether the sidebar shows it) and `asset_tags`.

Files the user uploads go from the browser straight to storage. A window with no storage address of its own (local development, the desktop app's local window) sends them through the bridge instead: `genUpload` carries one base64 file, and the bridge forwards it to storage's upload route. That path is owner-only and capped at 45 MB per file; hosted windows keep the 100 MB storage limit.

## Tests

- `storage/src/gen/*.test.ts` — library, tags, folders, catalogue, runs (needs `STORAGE_TEST_DATABASE_URL`)
- `server/src/genAi.test.ts`, `server/src/genTags.test.ts`, `server/src/assets.test.ts` — bridge runs, tag suggestions, client helpers

## Business rules

- The asset library is there for everyone signed in, where the server keeps files. Generating is only for accounts it is switched on for (`publicMetadata.genAi` in Clerk), since Lines pays for every run: without it there is no Gen AI tab, no model, no price and no action that makes something of an asset, and the agent has the library's tools (`asset_…`) alone.
- `GET /gen/access` says both: `enabled` is generating, `assets` is the library. A server that leaves `assets` out has them go together (`hasAssets`).
- Guests of a session see neither a run nor the host's library, because the bridge cannot check a guest's access.
- An asset that is deleted is only marked: its file stays in the bucket. There is no limit per user on how much the library holds, only on each file.
- A monthly spend cap applies per user; the default is $50 (`genAiCapUsd` in Clerk).
- A restricted model is listed, read and run only by a user granted it by slug in Clerk (`publicMetadata.genAiModels`), checked on the storage routes. Nobody has one by default.
- Local (bridge-relayed) uploads are capped at 45 MB per file, because each travels as one socket message.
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
- No new columns on existing tables: new data goes in tables of its own, and a server that is ahead of its database reports "not set up" instead of failing.

## Related decisions

- None recorded yet.
