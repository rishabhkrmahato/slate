# DRRKM Slate (`slate`) — AI Context

## Overview
Zero-dependency, offline-first vanilla HTML/CSS/JS PWA scratch-space served on GitHub Pages (`rishabhkrmahato.github.io/slate/`). Supports multi-pad tabs, AMOLED `#000000` / Light themes, inline checklists, bare-URL linkification, and local binary media blobs (images, GIFs, video, audio) persisted in IndexedDB.

## Strict Constraints
- **Zero external dependencies:** No CDNs, Google Fonts, npm, or build steps; must run 100% offline.
- **Relative paths only (`./`):** Never use root-leading `/` paths (hosted under `/slate/`).
- **No transient `blob:` / `data:` URIs in `pads.html`:** Strip `src` on save and keep only `data-media-id` (or `data-remote-src` for CORS-blocked web images); rehydrate fresh `URL.createObjectURL(blob)` on load (`hydrateSeq` guards rapid tab-switches) and revoke unused URLs on switch.
- **No blocking popups / Clear All:** Use non-blocking toasts + 5s Undo snapshots (`pendingUndoMediaIds` shields blobs from `sweepOrphanMedia()` during Undo; `closePad` deletes from `pads` immediately so fast reload never resurrects closed tabs, while `Undo` re-puts from memory). Clear is strictly per-pad.

## File Map
- `index.html` — App shell (`header.topbar`, `main#stage` + `#editor` `contenteditable`, `footer.footer`, `#drop-overlay`, `#lightbox`, `#toast`).
- `style.css` — Dark AMOLED (`#000000` / `#22D3EE`) & Light (`[data-theme="light"]`) tokens, `Full`/`Focus` widths, `Mono`/`Sans` stacks, `--editor-fs` (`0.85rem`–`2.2rem`), `.slate-check`, `.media-card`, `body.zen`, mobile `@media (max-width: 680px)`.
- `app.js` — IndexedDB engine, multi-pad state + inline rename + 5s Undo (close, clear, card `Delete`), `BroadcastChannel('drrkm-slate-sync')`, global drag-drop shield, smart paste (files -> mixed HTML+text preserving text & skipping `<=24px` icons -> mid-line multi-line linkified plain text), media cards + drag-resize + lightbox, checklist/bullet/Tab shortcuts, `.txt`/`.html` exports, orphan blob GC, SW registration.
- `manifest.json` — Standalone PWA manifest (`./` scope/start_url, separate `"any"` and `"maskable"` entries for `192x192` & `512x512`).
- `sw.js` — Offline-first Service Worker (`CACHE_NAME = 'drrkm-slate-v1'`, network-first navigations, cache-first static assets with `504` offline fallback).
- `icons/` — `icon.svg`, `icon-192.png`, `icon-512.png`.
- `README.md`, `.gitignore`, `AI_CONTEXT.md`.

## IndexedDB Schema (`slate-db`, version `1`)
- `pads` (`keyPath: 'id'`): `{ id, title, html, order, updatedAt }`
- `media` (`keyPath: 'id'`): `{ id, blob, mime, name, size, createdAt }`
- `meta` (`keyPath: 'key'`): `'activePadId'` and `'prefs'` (`{ theme, width, font, fontSize }`)
