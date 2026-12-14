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
- `index.html` — App shell (`header.topbar` with `.topbar-tools`, `#btn-md-mode`, `#btn-about`, `#btn-checklist`, `#btn-bullet`, `#btn-install`; `main#stage` + `#editor` + `#md-stage` with scrollable `.md-bar` & `.md-sticky-head` + ghost SVG `#btn-exit-zen` + direction-aware `#btn-top`; `footer.footer` with `#btn-line-pos`, `Save ▾`, `Clear`, `Clear All`; `#drop-overlay`, `#save-menu`, `#save-as-modal`, `#confirm-modal`, `#about-modal`, `#goto-modal`, `#lightbox`, `#toast`).
- `style.css` — Dark AMOLED & Light tokens, `Full`/`Focus` widths, `Mono`/`Sans` stacks, `--editor-fs`, neutral `.foot-accent`/`.pill-md` at rest, ghost `28px` `.zen-exit-pill`, direction-aware `.top-pill` (rotated/muted `down` state, touch-safe `@media (hover: hover)`), `.stats-pos`/`.goto-card`, `.about-links` with glowing `.about-sig` (`drrkm.pages.dev`) & dotted `source`, `32px` mobile bars (hidden `.footer-left` + raised `.top-pill`/`.toast` when height `<=500px`, hidden `.about-shortcuts` on `<=680px`), `@media print` reset.
- `app.js` — IndexedDB v2 engine, per-pad `Ctrl+Z`/`Ctrl+Y` + Toast Undo `Ctrl+Z`, `1. ` auto-numbered lists (continuation, empty-`Enter` exit, `Backspace` unwrap, contiguous renumbering, checklist/bullet mutual exclusion), 2-step Close/Clear arming, modal `Clear All`, consolidated `Save ▾` + hybrid `Save As`, empty-pad export/copy/print guards (`isPadExportEmpty`) + `<slug>_YYYYMMDD_HHMMSS.<ext>` filenames, direct tab/`+` drag-drop, `BroadcastChannel`, `slate-share-queue` drain, live `Line X` + `#goto-modal` line jump (`#editor`/`#md-raw`), smart scroll pill (`#stage`/`#md-raw`, `28px` deadzone, `140px` edge hide, `1.8s` idle fade, hover pause, jump guard), unfocused `Home`/`End` MD View fallback, `Esc` floating TOC dismiss, `SlateMdViewer` host bridge.
- `md/parser.js` — Zero-dep `window.SlateMarkdown` (GFM parser, YAML frontmatter, syntax highlighter, GitHub callouts, `[ ]`/`[/]`/`[x]` tasks, `patchTaskLine()`, `normalizeBareChecklistsForMd()`).
- `md/viewer.js` — `window.SlateMdViewer` controller (View/Split/Raw with Split `>=760px` & two-way scroll sync + `isSyncEcho()` guard, preserved reading position across `View ↔ Split ↔ Raw` switches & `0,0` tab-load reset, `#md-task-bar` when `>1` tasks, MD `Ctrl+Z`/`Ctrl+Y`, live Raw Outline jump/scroll tracking + floating Split/mobile TOC drawer, `Ctrl+F` find disabled in Raw, `launchQueue` + live disk sync, `getRawCursorPos`/`jumpToRawLine`, empty-print guard).
- `md/viewer.css` — Publication typography, split grid (`>=760px`), single-scroll `.md-stage.is-raw-mode`/`.is-raw-only` lock, floating Split/mobile `.md-toc` (`--toc-top`), scoped sticky `:has()` offsets (`16px`/`52px`/`94px`) & dynamic `.md-h` `scroll-margin-top` (`20px`/`58px`/`102px`), compact single-row `#md-task-bar`, Zen hides all MD chrome, clean mobile `.md-bar` (`[data-sync="idle"]` hidden).
- `manifest.json` — Standalone PWA manifest (`./` scope/start_url, `"any"`/`"maskable"` icons, `share_target`, `file_handlers` for `.md`/`.markdown`).
- `sw.js` — Offline-first Service Worker (`CACHE_NAME = 'drrkm-slate-v13'`, caches core shell, `md/*` & `fonts/*`).
- `fonts/`, `icons/`, `LICENSE`, `README.md`, `.gitignore`, `AI_CONTEXT.md`.

## IndexedDB Schema (`slate-db`, version `2`) & Share Queue (`slate-share-queue`, version `1`)
- `pads` (`keyPath: 'id'`): `{ id, title, html, kind?, md?, viewMode?, hasFileHandle?, order, updatedAt }`
- `media` (`keyPath: 'id'`): `{ id, blob, mime, name, size, createdAt }`
- `meta` (`keyPath: 'key'`): `'activePadId'` and `'prefs'` (`{ theme, width, font, fontSize }`)
- `handles` (`keyPath: 'padId'`): `{ padId, handle, name, lastModified }`
- `slate-share-queue` (`queue` store, `autoIncrement: true`): `{ title, text, url, files, createdAt }` queued by `sw.js` and drained on startup/focus.
