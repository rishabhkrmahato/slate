# DRRKM Slate (`slate`) — AI Context

## Overview
Zero-dependency, offline-first vanilla HTML/CSS/JS PWA scratch-space served on GitHub Pages (`rishabhkrmahato.github.io/slate/`). Supports multi-pad tabs, AMOLED `#000000` / Light themes, inline checklists, bare-URL linkification, and local binary media blobs (images, GIFs, video, audio) persisted in IndexedDB.

## Strict Constraints
- **Zero external dependencies:** No CDNs, Google Fonts, npm, or build steps; must run 100% offline.
- **Relative paths only (`./`):** Never use root-leading `/` paths (hosted under `/slate/`).
- **No transient `blob:` / `data:` URIs in `pads.html`:** Strip `src` on save and keep only `data-media-id` (or `data-remote-src` for CORS-blocked web images); rehydrate fresh `URL.createObjectURL(blob)` on load (`hydrateSeq` guards rapid tab-switches) and revoke unused URLs on switch.
- **No blocking popups / Clear All:** Use non-blocking toasts + 5s Undo snapshots (`pendingUndoMediaIds` shields blobs from `sweepOrphanMedia()` during Undo; `closePad` deletes from `pads` immediately so fast reload never resurrects closed tabs, while `Undo` re-puts from memory). Clear is strictly per-pad.

## File Map
- `index.html` — App shell (`header.topbar` with `#btn-about`, `#btn-checklist`, `#btn-bullet`, `#btn-install`; `main#stage` + `#editor` + `#btn-top`; `footer.footer` with `+ Media` / `Paste` & `Saved locally`; `#drop-overlay`, `#about-modal` with `.about-head-actions` (`#btn-hard-refresh` + `#about-close`), `#lightbox`, `#toast`).
- `style.css` — Dark AMOLED (`#000000` / `#22D3EE`) & Light (`[data-theme="light"]`) tokens, `Full`/`Focus` widths, `Mono`/`Sans` stacks, `--editor-fs` (`0.85rem`–`2.2rem`), v2.6 tactile `--spring`/`--ease-out` motion (`prefers-reduced-motion`), desktop-only hover (`@media (hover: hover)`), clickable `#btn-about` pulse, `.pill-quick.is-active`, centered SVG closes, `.about-head-actions` / `.about-refresh-btn`, mobile row 2 & horizontal footer strip, `.slate-check`, `.media-card`, `.top-pill`, `.about-modal`, `body.zen`.
- `app.js` — IndexedDB engine, multi-pad tabs + SVG close + `.is-new`/`.is-entering` hooks + 5s Undo, `BroadcastChannel('drrkm-slate-sync')`, global drag-drop, `+ Media` picker (extension MIME fallback), smart `Paste`, `Install` pill, `slate-share-queue` drain, `About` modal + online-guarded `hardRefreshApp()`, `↑` pill, media cards + resize + lightbox, checklist & `• ` bullet continuation (`Enter`/`Backspace` + live `syncQuickFormatState()`), `.txt`/`.html` exports, orphan blob GC, SW registration.
- `manifest.json` — Standalone PWA manifest (`./` scope/start_url, separate `"any"` vs `"maskable"` PNG icons, `share_target` `POST ./share-target` for text/URLs/media).
- `sw.js` — Offline-first Service Worker (`CACHE_NAME = 'drrkm-slate-v5'`, `POST ./share-target` → `slate-share-queue` + `303 ./?shared=1`, network-first navigations, cache-first static assets with `504` fallback).
- `icons/` — `icon.svg` (3D rounded squircle), `icon-192.png` / `icon-512.png` (`any`), `icon-maskable-192.png` / `icon-maskable-512.png` (76% safe zone over `#0B0B0F`).
- `LICENSE` (MIT, 2026 Rishabh Kumar Mahato), `README.md`, `.gitignore`, `AI_CONTEXT.md`.

## IndexedDB Schema (`slate-db`, version `1`) & Share Queue (`slate-share-queue`, version `1`)
- `pads` (`keyPath: 'id'`): `{ id, title, html, order, updatedAt }`
- `media` (`keyPath: 'id'`): `{ id, blob, mime, name, size, createdAt }`
- `meta` (`keyPath: 'key'`): `'activePadId'` and `'prefs'` (`{ theme, width, font, fontSize }`)
- `slate-share-queue` (`queue` store, `autoIncrement: true`): `{ title, text, url, files, createdAt }` queued by `sw.js` and drained on startup/focus.
