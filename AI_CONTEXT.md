# DRRKM Slate (`slate`) — AI Context

## Overview
Zero-dependency, offline-first vanilla HTML/CSS/JS PWA scratch-space & Markdown Studio served on GitHub Pages (`rishabhkrmahato.github.io/slate/`). Supports multi-pad tabs, AMOLED `#000000` / Light themes, rich scratchpads with local binary media in IndexedDB, and an interactive Markdown Studio (`md/`) with live local `.md` disk sync on Desktop.

## Strict Constraints
- **Zero external dependencies:** No CDNs, Google Fonts, npm, or build steps; must run 100% offline.
- **Relative paths only (`./`):** Never use root-leading `/` paths (hosted under `/slate/`).
- **No transient `blob:` / `data:` URIs in `pads.html`:** Strip `src` on save and keep only `data-media-id` (or `data-remote-src`); rehydrate fresh `URL.createObjectURL(blob)` on load (`hydrateSeq` guards rapid tab-switches) and revoke unused URLs on switch.
- **Undo & GC safety:** Shield both `pendingUndoMediaIds` AND all `state.history` snapshot media IDs inside `sweepOrphanMedia()`; never overwrite a media pad's `pad.html` from Raw MD (`Split`/`Raw` locked when `.media-card` exists). Never hijack `Ctrl+Z` inside `<input>`, `<textarea>`, or `.tab-title[contenteditable="true"]`.
- **No silent disk overwrites:** Compare `diskFile.lastModified` before writing `.md` handles and on window focus/visibility regain. Non-empty Close (`×`/`Alt+W`) and Clear use 3s 2-step arming; `Clear All` uses `#confirm-modal` with 5s Undo + `Ctrl+Z`.
- **Android fallbacks:** Feature-detect File System Access APIs; fall back cleanly to `#md-file-input` (`Import .md`) and `#save-as-modal`.

## File Map
- `index.html` — App shell (`header.topbar` with `#btn-md-mode`, `#btn-about`, `#btn-checklist`, `#btn-bullet`, `#btn-install`; `main#stage` + `#editor` + `#md-stage` + `#btn-top`; `footer.footer` with `Save ▾`, `Clear`, `Clear All`; `#drop-overlay`, `#save-menu`, `#save-as-modal`, `#confirm-modal`, `#about-modal`, `#lightbox`, `#toast`).
- `style.css` — Dark AMOLED & Light tokens, `Full`/`Focus` widths, `Mono`/`Sans` stacks, `--editor-fs`, `--spring`/`--ease-out` motion, `.is-drop-target` / `.tab-file-dot` / `.is-armed` states, floating `#save-menu`, modals, mobile strip, `@media print` publication reset.
- `app.js` — IndexedDB v2 engine, per-pad `Ctrl+Z`/`Ctrl+Y` + Toast Undo `Ctrl+Z`, 2-step Close/Clear arming (plus middle-click close), modal `Clear All`, consolidated `Save ▾` + hybrid `Save As`, direct tab/`+` drag-drop (live `.md` handle capture, rename lock & sync pulse), `BroadcastChannel('drrkm-slate-sync')`, `slate-share-queue` drain, media cards & resize, `SlateMdViewer` host bridge.
- `md/parser.js` — Zero-dep `window.SlateMarkdown` (GFM parser, YAML frontmatter, syntax highlighter, GitHub callouts, interactive `[ ]`/`[/]`/`[x]` tasks, `patchTaskLine()`, `normalizeBareChecklistsForMd()`).
- `md/viewer.js` — `window.SlateMdViewer` controller (View/Split/Raw modes with two-way Split scroll sync, task progress bar/filters & MD checkbox `Ctrl+Z`/`Ctrl+Y`, section counters, TOC drawer, `Ctrl+F` highlight find, `launchQueue` + live disk sync/conflict guard).
- `md/viewer.css` — Publication typography, split grid (`>=960px`), callouts, syntax tokens, task progress bar, sticky bars, mobile TOC drawer.
- `manifest.json` — Standalone PWA manifest (`./` scope/start_url, `"any"`/`"maskable"` icons, `share_target`, `file_handlers` for `.md`/`.markdown`).
- `sw.js` — Offline-first Service Worker (`CACHE_NAME = 'drrkm-slate-v7'`, caches core shell, `md/*` & `fonts/*`).
- `fonts/`, `icons/`, `LICENSE`, `README.md`, `.gitignore`, `AI_CONTEXT.md`.

## IndexedDB Schema (`slate-db`, version `2`) & Share Queue (`slate-share-queue`, version `1`)
- `pads` (`keyPath: 'id'`): `{ id, title, html, kind?, md?, viewMode?, hasFileHandle?, order, updatedAt }`
- `media` (`keyPath: 'id'`): `{ id, blob, mime, name, size, createdAt }`
- `meta` (`keyPath: 'key'`): `'activePadId'` and `'prefs'` (`{ theme, width, font, fontSize }`)
- `handles` (`keyPath: 'padId'`): `{ padId, handle, name, lastModified }`
- `slate-share-queue` (`queue` store, `autoIncrement: true`): `{ title, text, url, files, createdAt }` queued by `sw.js` and drained on startup/focus.
