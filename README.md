<div align="center">

<img src="./icons/icon.svg" width="88" height="88" alt="DRRKM Slate Icon" />

# DRRKM Slate

**A zero-dependency, offline-first AMOLED scratch-space in your browser.**
Drop plain text, code, screenshots, GIFs, video, and audio clips — saved strictly on your device.

<br />

<img src="./icons/origin.svg" width="460" alt="Yes, it all started from a 1-line bookmarklet: data:text/html,<html contenteditable> — Now an offline AMOLED scratchpad & MD Studio." />

<br /><br />

<a href="https://drrkm.pages.dev/slate">
  <img src="https://img.shields.io/badge/DRRKM_SLATE-LAUNCH_LIVE_APP-D4A36A?style=for-the-badge&labelColor=0C0B0A" alt="Launch DRRKM Slate" height="36" />
</a>

<sub>Direct URL: <a href="https://rishabhkrmahato.github.io/slate/">rishabhkrmahato.github.io/slate</a></sub>

<br /><br />

![Offline PWA](https://img.shields.io/badge/PWA-Offline_First-D4A36A?style=flat-square&labelColor=0C0B0A)
![Local IndexedDB](https://img.shields.io/badge/Storage-Local_IndexedDB-52C493?style=flat-square&labelColor=0C0B0A)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-ECE8E1?style=flat-square&labelColor=0C0B0A)
![Vanilla Stack](https://img.shields.io/badge/Stack-Vanilla_HTML%2FCSS%2FJS-8A8178?style=flat-square&labelColor=0C0B0A)

</div>

---

## ✨ What It Does

- 📝 **Interactive Markdown Studio & Live Local `.md` Sync** — Toggle **MD** (`Alt`+`M`) on any scratchpad or open `.md` files directly from disk (**Open .md** / Explorer file handler / drag-and-drop onto any tab or `+`). Includes zero-dependency GFM rendering, syntax highlighting with one-click Copy, GitHub callouts, tables, YAML frontmatter, Outline drawer, in-doc Find (`Ctrl`+`F`), clean multi-page Print/PDF, and **interactive checklists** (`[ ]` / `[/]` Doing / `[x]` Done) with progress bars, status filters, and surgical line write-back.
  - **Desktop (Edge/Chrome):** Live two-way `.md` disk sync (`FileSystemFileHandle` + `launchQueue`), external-edit conflict protection, auto-reload on window focus, and one-click **Reconnect Disk** after browser restart.
  - **Android:** Graceful **Import .md**, mobile slide-over Outline drawer, and custom **Save As** modal.
- 🪵 **AMOLED `#000000` & Light Themes** — Warm Teak & Chalk accents, instant `Full` / `Focus` width toggle, `Mono` / `Sans` typography, `A-` / `A+` sizing, and distraction-free `Zen` mode.
- 🗂️ **Multi-Pad Tabs & Direct Drop** — Create unlimited pads, double-click or right-click tabs to rename, drag files or text directly onto specific tabs or `+`, close/clear safely with 2-step arming (plus modal-guarded **Clear All**), and restore via 5s Undo (`Ctrl`+`Z`) alongside full per-pad `Ctrl`+`Z` / `Ctrl`+`Y` edit history.
- 🖼️ **True Local Media Drop & Paste** — Paste Windows screenshots (<kbd>Ctrl</kbd>+<kbd>V</kbd>), tap **+ Media** or **Paste** on mobile, share directly from Android (**Share → Slate**), or drag-drop images, animated GIFs, `.mp4`/`.webm` clips, audio, or text files anywhere on screen. Drag corners to resize, double-click images for fullscreen lightbox, and toggle **Loop/GIF** playback on videos.
- ⚡ **Frictionless Writing** — Zero-mutation scratchpad keeps pasted diffs and code untouched: <kbd>Tab</kbd> inserts 4 spaces, and pasted URLs auto-linkify (<kbd>Ctrl</kbd>+Click to open).
- 📦 **Consolidated `Save ▾` & `Save As`** — One-click plain text **Copy**, or open **Save ▾** for `.txt`, `.md`, self-contained `.html`, **Print / PDF**, or native/modal **Save As…** (`Ctrl`+`Alt`+`S`).

---

## ⌨️ Keyboard Shortcuts

| Shortcut                                                 | Action                                                     |
| :------------------------------------------------------- | :--------------------------------------------------------- |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd>            | Undo / Redo pad edits (also triggers 5s Toast Undo)        |
| <kbd>Alt</kbd> + <kbd>M</kbd>                            | Toggle Markdown Studio view                                |
| <kbd>Ctrl</kbd> + <kbd>F</kbd>                           | Find inside Markdown Studio                                |
| <kbd>Alt</kbd> + <kbd>N</kbd>                            | Create a new pad                                           |
| <kbd>Alt</kbd> + <kbd>W</kbd>                            | Close active pad _(2-step arming on non-empty + 5s Undo)_  |
| <kbd>Alt</kbd> + <kbd>1</kbd>…<kbd>9</kbd>               | Switch directly to pad 1–9                                 |
| <kbd>Ctrl</kbd> + <kbd>S</kbd>                           | Save `.txt` / `.md` (or write live `.md` directly to disk) |
| <kbd>Alt</kbd> + <kbd>S</kbd>                            | Save active pad as self-contained `.html`                  |
| <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>S</kbd>          | Open **Save As…** picker / modal                           |
| <kbd>Ctrl</kbd> + <kbd>V</kbd>                           | Paste clean text, screenshots, GIFs, or media              |
| <kbd>Esc</kbd>                                           | Close menus/modals/find, lightbox, or exit Zen mode        |

---

## ⚡ Install as an Offline App (Recommended)

Open [**DRRKM Slate**](https://drrkm.pages.dev/slate) in **Edge** or **Chrome**, click the **Install App** icon in the address bar, and pin it to your Taskbar, Sidebar, or Android home screen. Launches cleanly in its own window without overwriting your active browser tabs — even with Wi-Fi completely off.

---

## 🔒 Privacy & Architecture

> **100% local, zero cloud, zero tracking.**
> GitHub Pages serves only the static app shell. Every note, screenshot, GIF, and video clip lives strictly inside your own browser's local IndexedDB (`slate-db`) with automatic orphan-blob cleanup when media or pads are deleted.

---

<div align="center">
  <sub>Built by <a href="https://drrkm.pages.dev">Dr. Rishabh Kumar Mahato</a></sub>
</div>
