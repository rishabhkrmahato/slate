# DRRKM Slate (`slate`) — AI Context

## Overview
Zero-dependency, offline-first vanilla HTML/CSS/JS PWA scratch-space & Markdown Studio served on GitHub Pages (`rishabhkrmahato.github.io/slate/`). Supports multi-pad tabs, AMOLED `#000000` / Light themes, rich scratchpads with local binary media in IndexedDB, and an interactive Markdown Studio (`md/`) with live local `.md` disk sync on Desktop.

## Core Philosophy & Non-Goals
- **`#editor` is strictly a zero-mutation black-board scratchpad** for plain text, code/diffs, and local media — never add typing auto-transforms (`[]`, `-`, `1.`), auto-bullets, checkboxes, or WYSIWYG mutators to `#editor`; rich Markdown rendering and interactive tasks live strictly inside `md/` (`View | Raw` only, no Split mode).

## Strict Constraints
- **Zero external dependencies:** No CDNs, Google Fonts, npm, or build steps; must run 100% offline.
- **Relative paths only (`./`):** Never use root-leading `/` paths (hosted under `/slate/`).
- **No transient `blob:` / `data:` URIs in `pads.html`:** Strip `src` on save and keep only `data-media-id` (or `data-remote-src`); rehydrate fresh `URL.createObjectURL(blob)` on load (`hydrateSeq` guards rapid tab-switches) and revoke unused URLs on switch.
- **Undo & GC safety:** Shield both `pendingUndoMediaIds` AND all `state.history` snapshot media IDs inside `sweepOrphanMedia()`; never overwrite a media pad's `pad.html` from Markdown Studio (scratchpad `Raw` always returns to `#editor`). Never hijack `Ctrl+Z` inside `<input>`, `<textarea>`, or `.tab-title[contenteditable="true"]`.
- **No silent disk overwrites:** Compare `diskFile.lastModified` before writing `.md` handles and on window focus/visibility regain. Non-empty Close (`×`/`Alt+W`) and Clear use 3s 2-step arming; `Clear All` cancels pending raw debounce (`cancelRawPending`) and uses `#confirm-modal` with 5s Undo + `Ctrl+Z`.
- **Android fallbacks:** Feature-detect File System Access APIs; fall back cleanly to `#md-file-input` (`Import .md`) and `#save-as-modal`.

## File Map
- `index.html` — App shell (`header.topbar` with `.topbar-tools`, `#btn-md-mode`, `#btn-about`, `#btn-install`; `main#stage` + `#editor` + `#md-stage` with `.md-bar` (`View | Raw` toggle) & `.md-sticky-head` + ghost Exit pill `#btn-exit-zen` + direction-aware `#btn-top`; `footer.footer` with `#btn-line-pos`, `Save ▾`, `Clear`, `Clear All`; `#drop-overlay`, `#save-menu`, `#save-as-modal`, `#confirm-modal`, `#about-modal`, `#goto-modal`, `#lightbox`, `#toast`).
- `themes.css` — Centralized **AMOLED `#000000` + Warm Teak & Chalk** (`:root`) and Light (`:root[data-theme="light"]`) color tokens plus `--tok-*` syntax highlighting tokens.
- `style.css` — Layout/typography/motion tokens, `Full`/`Focus` widths (`#btn-width` hidden & full width enforced at `<=1024px`), `Mono`/`Sans` stacks, `--editor-fs`, `overflow-anchor: none` on `.editor`, compact `26px` SVG `.media-action-btn` pills (`min-width: 112px` image card guard), wrapping `.toast`/`.toast-msg`, `body.is-md-view .stage { overflow: hidden; }`, neutral `.foot-accent`/`.pill-md` at rest, ghost Exit `.zen-exit-pill`, direction-aware `.top-pill`, `.stats-pos`/`.goto-card`, `.about-links`, `32px` mobile bars, `@media print` reset (kept `@keyframes slateCheckPop` for `md/viewer.css`).
- `core/` — Classic `defer` modules (`db.js`, `editor.js`, `media.js`, `export.js`) exposing `SlateDb`, `SlateEditor`, `SlateMedia`, and `SlateExport` wired via shared `appCtx` (`editor.js` handles plain 4-space `Tab`, history, linkify, and `applyScratchpadTaskToggle`).
- `app.js` — Thin app shell: `appCtx` wiring, UI/scroll-pill state, multi-pad tabs, `diskEditedPads` honest close-disk toasts, Clear/Clear All flows, `BroadcastChannel`, `slate-share-queue` drain, modals, shortcuts, and `SlateMdViewer` host bridge.
- `md/parser.js` — Zero-dep `window.SlateMarkdown` (GFM parser, YAML frontmatter, allowlisted-language syntax highlighter, tightened `==mark==` excluding `===`, GitHub callouts, `[ ]`/`[/]`/`[x]` tasks, `patchTaskLine()`, `normalizeBareChecklistsForMd()`).
- `md/viewer.js` — `window.SlateMdViewer` controller (`View | Raw` modes with `#md-preview` / `#md-raw` scroll targets, legacy `'split'` normalized to `'view'`, scratchpad `Raw` returning to `#editor`, cursor-line `captureAnchorLine` & fast line-1 `jumpToRawLine`, `cancelRawPending()`, `saveToDiskNow({ silent })`, `onDiskWriteSuccess`, `#md-task-bar` when `>1` tasks, MD `Ctrl+Z`/`Ctrl+Y`, Outline tracking, `launchQueue` + live disk sync).
- `md/viewer.css` — Locked-column `.md-stage` + independent-scrolling `#md-workspace` (`overflow-anchor: none` on `.md-preview`/`.md-raw`, `.is-raw-only` flex fill), `--tok-*` syntax classes, docked Focus `>=1380px` outer-margin TOC & floating overlay drawer, Zen & mobile rules.
- `manifest.json` — Standalone PWA manifest (`./` scope/start_url, `"any"`/`"maskable"` icons, `share_target`, `file_handlers` for `.md`/`.markdown`).
- `sw.js` — Offline-first Service Worker (`CACHE_NAME = 'drrkm-slate-v19'`, caches core shell including `./themes.css`, `core/*`, `md/*` & `fonts/*`).
- `fonts/`, `icons/` (classic teak slate icons + README-only `icons/origin.svg`), `LICENSE`, `README.md`, `.gitignore`, `AI_CONTEXT.md`.

## IndexedDB Schema (`slate-db`, version `2`) & Share Queue (`slate-share-queue`, version `1`)
- `pads` (`keyPath: 'id'`): `{ id, title, html, kind?, md?, viewMode?, hasFileHandle?, order, updatedAt }`
- `media` (`keyPath: 'id'`): `{ id, blob, mime, name, size, createdAt }`
- `meta` (`keyPath: 'key'`): `'activePadId'` and `'prefs'` (`{ theme, width, font, fontSize }`)
- `handles` (`keyPath: 'padId'`): `{ padId, handle, name, lastModified }`
- `slate-share-queue` (`queue` store, `autoIncrement: true`): `{ title, text, url, files, createdAt }` queued by `sw.js` and drained on startup/focus.
