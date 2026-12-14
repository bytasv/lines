# Quick file open (Cmd+P)

## Purpose

Jump to any project file from anywhere in the app via Cmd/Ctrl+P, without going
through the sidebar file tree — the same ranked file search backing `@mention`,
in a floating palette.

## Entry points

- `web/src/components/FilePalette.tsx`
- `web/src/App.tsx` (mounted as a global overlay, alongside the preview modal
  and login modal)

## Files

- `web/src/components/FilePalette.tsx` — hotkey, debounced search, keyboard
  nav, loading indicator (replaces the search icon while a request is in
  flight), in-input eye-icon "Hide ignored" toggle (same as the sidebar's
  find-in-files)
- `web/src/lib/files.ts` — `searchFiles(roots, query, limit, includeIgnored)`
- `server/src/fileSearch.ts` — shared ranker, see
  [prompt-mentions](prompt-mentions.md)
- `server/src/fileRoutes.ts` — `find` handler's `includeIgnored` param;
  `tree` handler's per-entry `ignored` mark
- `shared/types.ts` — `FileRequestParams.includeIgnored`, `TreeEntry.ignored`
- `web/src/store.ts` — `hideIgnored`/`setHideIgnored` (persisted, shared with
  the sidebar file tree)
- `web/src/components/FilesView.tsx`, `web/src/components/MonacoPreviewModal.tsx`
  — `FileContentView`, the viewer (and editor) a hit opens in; `useMarkdownMode`
  and `MarkdownModeToggle` for the Preview/Raw header toggle
- `web/src/lib/language.ts` — `isMarkdownPath`, `isHtmlPath`, `hasRenderedPreview`
- `web/src/components/HtmlFrame.tsx` — `HtmlFrame`, the frame that hands a page to the shell.
  It moved here from `FilesView.tsx` with the same handshake, source check, stall hint and
  sandbox flags. Its optional `onContentHeight` gets the page's own height from the shell's
  `lines-html-preview-size` message, which transcript UI proposals use to size their frames; a
  shell without that message keeps the caller's fallback height.
- `web/public/html-preview.html`, `web/public/html-preview.js` — the sandboxed shell
  `HtmlFrame` frames
- `deploy/docker/web-nginx.conf`, `desktop/src/main.ts` — the shell's response policy
  (hosted and desktop local mode)
- `web/src/components/Markdown.tsx` — renders the Preview body
- `web/src/components/FileTree.tsx`, `web/src/components/Sidebar.tsx` — the
  same toggle and dimming applied to the sidebar's file tree. The tree also carries the owner's
  file editing: a right-click menu (new file or folder, cut, copy, paste, duplicate, copy path,
  rename, delete), the inline name field, selection and drag-to-move. The menu is hidden for guests
  (`canEdit`, passed by `Sidebar.tsx` and `MonacoPreviewModal.tsx`).
- `web/src/lib/files.ts` — `createPath`, `movePath`, `copyPath`, `deletePaths`
- `web/src/store.ts` — `fileClipboard`, `retargetFilePaths`, `dropFilePaths`, `treeChange`

## Symbols

- `FilePalette`
- `useHotkeys` (`@mantine/hooks`) registering `mod+P`
- `hideIgnored`, `setHideIgnored` — `web/src/store.ts`
- `includeIgnored` — `FileRequestParams`, threaded through
  `searchFiles`/`searchFilesAcross`
- `TreeEntry.ignored`
- `isMarkdownPath`, `isHtmlPath`, `hasRenderedPreview`, `FileContentView`, `useMarkdownMode`,
  `HtmlFrame`
- `FileActionsSlot` — the header spot a host gives the open file's save
  controls

## Data flow

`mod+P` opens the palette from anywhere the hotkey is live — session view,
files mode, the docs reader, even while focused in the composer textarea or
the Monaco preview (`tagsToIgnore: []`, `triggerOnContentEditable: true`). It
searches `rootsForCwd(projects, activeProject)` through the same
`searchFiles` → `find` → `searchFilesAcross` path `@mention`'s file provider
uses (debounced, sequence-guarded), so ranking and query normalization are
identical between the two. On the desktop shell, selecting a hit opens it as a
file tab in the header strip beside the session tabs (`openFileTab`), so the
session it came from stays one click away. Where there is no tab strip (phone,
or no active project), it opens in the existing full-screen preview overlay
(`openFilePreview`) instead.

With no project open (or as a guest with no folder access) the hotkey no-ops
without calling `preventDefault`, so the browser's own Cmd+P (print) still
fires.

`hideIgnored` is one persisted boolean read by both the palette and the
sidebar `FileTree`: off, `searchFiles`/`fetchTree` results are unfiltered and
gitignored entries render dimmed; on (the default), the palette passes
`includeIgnored: false` and gitignored files drop out of both search and
browsing, and the tree filters out dot/ignored nodes client-side from data it
already has (no refetch on toggle). The bridge marks every tree entry's
`ignored` status itself (one `git check-ignore --stdin` call per directory
listing) so the toggle never needs a round trip.

## Dependencies

- `@mantine/hooks`' `useHotkeys`.
- The `find`/`tree` routes and `resolveWorkspacePath` root containment — see
  [file-routes-over-ws](file-routes-over-ws.md).
- `openFilePreview` / the Monaco preview overlay — unchanged, reused as-is.

## Tests

- `server/src/fileSearch.test.ts`, `server/src/fileRoutes.test.ts` — the
  shared search/tree behavior this feature depends on (`includeIgnored`,
  `ignored` marks, dotfile candidates), and the tree's create, move, copy and delete kinds.
- None yet directly on `FilePalette.tsx` — the web package has no test runner.

## Business rules

- Cmd+P searches only the active project's roots (`rootsForCwd`), not every
  open project tab.
- On the desktop shell a hit opens as a file tab in the header strip, at the end
  of the strip, and becomes the active tab. A search-panel hit opens the same way
  at its line. Unsaved edits in the active file ask before a jump reloads it.
- On a phone, or with no active project, a hit opens in the preview overlay,
  never a files-mode tab, regardless of which sidebar mode is active.
- A `.md`/`.markdown` hit (and a tree open) opens rendered in Preview, with a
  Preview/Raw toggle in the header; other files, and `.mdx`, open in Monaco
  with no toggle. The mode is not persisted: every open starts in its default.
- A `.html`/`.htm` file opens the same way, rendered in Preview with a Preview/Raw toggle
  (`.xhtml` and `.html.bak` stay source). The preview runs the page's scripts in an opaque-origin
  sandbox and can load network assets (CDN scripts, fonts). Relative assets and links
  (`./style.css`, `other.html`) do not resolve. A `file.html:12` link or Open source opens Raw.
  Preview shows unsaved edits. If the shell does not answer within ~3s (old desktop build or web
  image), a hint says to update or use Raw.
- The preview shows the file tree beside the file only when the file is inside one of the open
  projects' roots and is not HTML. A file outside every root, or any `.html`/`.htm` file, fills
  the whole preview with no tree.
- Relative links in the rendered file resolve against the file's own directory
  and open in the same preview; relative images are not resolved and do not
  load.
- The preview is editable on your own machine (Raw/Monaco only; guests get
  read-only). Cmd/Ctrl+S or the Save button saves; there is no autosave. Closing
  the preview (Esc, click-outside) or opening another file asks before dropping
  unsaved changes, and the browser tab warns on close or reload while any edit is
  unsaved. See [file-routes-over-ws](file-routes-over-ws.md) for the write and
  conflict rules.
- Save state shows in the host's header, beside its own buttons: a dot with
  "Unsaved changes · ⌘S", Discard and Save; on a conflict, "Changed on disk"
  with Reload and Overwrite. A files-mode tab with unsaved changes shows a dot.
  Discard reverts the text in place, so it is one undo away, and clicking Save
  or Discard hands focus back to the editor.
- `hideIgnored` defaults to on and is local-only (not part of synced
  settings) — a per-browser view choice, not a project setting.
- The file tree's editing is owner-only: no menu, drag or editing keys for guests. Right-click is
  the only entry point (no hover buttons). Keys: F2 or Enter renames; Delete or Cmd+Backspace deletes;
  Cmd/Ctrl+C, X and V copy, cut and paste.
- A new file opens as a files-mode tab; a new folder only expands the tree. Creating a name with
  slashes (`src/util/x.ts`) makes the missing folders on the way.
- Delete moves to the OS trash after a confirm. Only when the machine has no trash tool does it ask
  again about a permanent delete. Open file tabs follow a rename or move and close on delete; unsaved
  edits to any affected file ask first.
- The active file's row in the sidebar tree scrolls into view (nearest edge) once per selection, after its ancestors are revealed. A later tree refresh does not scroll it again, so the user's own scrolling is kept.
- Paste and duplicate never overwrite: a taken name becomes `name copy.ext`, then `name copy 2.ext`.
- A newly created file that matches `.gitignore` disappears from the tree while `hideIgnored` is on,
  though its tab still opens.

- On macOS, a search whose root is home or above it skips `~/Library`, `~/Desktop`,
  `~/Documents` and `~/Downloads`, because every process Lines.app spawns counts as Lines for
  macOS privacy (TCC) and listing them raises "access data from other apps" prompts. A root
  inside one of them is searched normally. The file tree still browses them.
- The candidate list is capped; non-ignored files fill the cap before ignored
  ones, so a large gitignored tree cannot starve the palette (or
  [find-in-files](find-in-files.md), which reuses the list).

## Architectural rules

- The palette is a global overlay mounted in `App.tsx` alongside
  `MonacoPreviewModal`/`LoginModal`, not scoped under any route — the
  shortcut has to work from the docs reader too.
- `hideIgnored` is a single store field read by both surfaces (palette,
  sidebar tree) rather than two independent toggles, so turning it off in one
  place doesn't leave the other showing a stale set.
- The save controls are portalled into the host's header (`FileActionsSlot`),
  never stacked over the editor. The editor's subtree keeps one shape whether or
  not they show; wrapping it when the first edit lands remounts Monaco, which
  drops focus mid-keystroke and resets the scroll. Monaco is uncontrolled after
  mount, and Discard edits it in place rather than remounting it.

- The HTML is delivered to the preview frame by `postMessage` from the web app, which read it over
  the existing `file` route; it is never uploaded to a Lines server. The frame is
  `/html-preview.html`, the only route with a permissive CSP (see
  [production-deployment](production-deployment.md)). The iframe's `sandbox` never includes
  `allow-same-origin`, `allow-top-navigation` or `allow-popups-to-escape-sandbox`: with
  `allow-scripts`, `allow-same-origin` would let the page lift its own sandbox and reach the app.
  The handshake accepts messages only from the expected window, once.

## Related decisions

- [prompt-mentions](prompt-mentions.md) — the ranker, query normalization,
  and `find`/`tree` routes this feature reuses unchanged
- [multi-root-projects](multi-root-projects.md) — `rootsForCwd`, the roots
  the search spans
- [file-routes-over-ws](file-routes-over-ws.md) — transport for `find`/`tree`, and the owner-only
  `createPath`, `movePath`, `copyPath` and `deletePath` kinds behind the tree's editing
