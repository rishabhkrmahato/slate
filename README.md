<div align="center">

<img src="./icons/icon.svg" width="88" height="88" alt="DRRKM Slate Icon" />

# DRRKM Slate

**A zero-dependency, offline-first AMOLED scratch-space in your browser.**
Drop text, inline checklists, screenshots, GIFs, video, and audio clips — saved strictly on your device.

<br />

<a href="https://drrkm.pages.dev/io/slate/">
  <img src="https://img.shields.io/badge/DRRKM_SLATE-LAUNCH_LIVE_APP-22D3EE?style=for-the-badge&labelColor=0B0B0F" alt="Launch DRRKM Slate" height="36" />
</a>

<sub>Direct URL: <a href="https://rishabhkrmahato.github.io/slate/">rishabhkrmahato.github.io/slate</a></sub>

<br /><br />

![Offline PWA](https://img.shields.io/badge/PWA-Offline_First-22D3EE?style=flat-square&labelColor=0B0B0F)
![Local IndexedDB](https://img.shields.io/badge/Storage-Local_IndexedDB-34D399?style=flat-square&labelColor=0B0B0F)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-F4F4F5?style=flat-square&labelColor=0B0B0F)
![Vanilla Stack](https://img.shields.io/badge/Stack-Vanilla_HTML%2FCSS%2FJS-71717A?style=flat-square&labelColor=0B0B0F)

</div>

---

## ✨ What It Does

- 🎨 **AMOLED `#000000` & Light Themes** — Crisp Electric Cyan accents, instant `Full` / `Focus` width toggle, `Mono` / `Sans` typography, `A-` / `A+` sizing, and distraction-free `Zen` mode.
- 🗂️ **Multi-Pad Tabs** — Create unlimited scratchpads, double-click or right-click any tab to rename, close tabs safely with a 5-second **Undo** toast, and stay guarded across multiple windows via `BroadcastChannel`.
- 🖼️ **True Local Media Drop & Paste** — Paste Windows screenshots (<kbd>Ctrl</kbd>+<kbd>V</kbd>), tap **+ Media** or **Paste** on mobile, share directly from Android (**Share → Slate**), or drag-drop images, animated GIFs, `.mp4`/`.webm` clips, audio, or text files anywhere on screen. Drag corners to resize, double-click images for fullscreen lightbox, and toggle **Loop/GIF** playback on videos.
- ⚡ **Frictionless Writing** — <kbd>Tab</kbd> indents cleanly, `[] ` turns into a clickable inline checklist (<kbd>Enter</kbd> continues, empty <kbd>Enter</kbd> exits), `- ` inserts `• ` bullets, and pasted URLs auto-linkify (<kbd>Ctrl</kbd>+Click to open).
- 📦 **Portable Exports** — One-click plain text **Copy**, timestamped **`.txt`** export, or self-contained dark **`.html`** snapshot with images/GIFs embedded inline (heavy video/audio is cleanly omitted to keep snapshots fast and lightweight).

---

## ⌨️ Keyboard Shortcuts

| Shortcut                                   | Action                                        |
| :----------------------------------------- | :-------------------------------------------- |
| <kbd>Alt</kbd> + <kbd>N</kbd>              | Create a new pad                              |
| <kbd>Alt</kbd> + <kbd>W</kbd>              | Close active pad _(with 5s Undo)_             |
| <kbd>Alt</kbd> + <kbd>1</kbd>…<kbd>9</kbd> | Switch directly to pad 1–9                    |
| <kbd>Ctrl</kbd> + <kbd>S</kbd>             | Save active pad as `.txt`                     |
| <kbd>Alt</kbd> + <kbd>S</kbd>              | Save active pad as self-contained `.html`     |
| <kbd>Ctrl</kbd> + <kbd>V</kbd>             | Paste clean text, screenshots, GIFs, or media |
| <kbd>Esc</kbd>                             | Close fullscreen lightbox or exit Zen mode    |

---

## 📲 Install as an Offline App (Recommended)

Open [**DRRKM Slate**](https://drrkm.pages.dev/io/slate/) in **Edge** or **Chrome**, click the **Install App** icon in the address bar, and pin it to your Taskbar, Sidebar, or Android home screen. Launches cleanly in its own window without overwriting your active browser tabs — even with Wi-Fi completely off.

---

## 🔒 Privacy & Architecture

> **100% local, zero cloud, zero tracking.**
> GitHub Pages serves only the static app shell. Every note, screenshot, GIF, and video clip lives strictly inside your own browser's local IndexedDB (`slate-db`) with automatic orphan-blob cleanup when media or pads are deleted.

---

<div align="center">
  <sub>Built by <a href="https://drrkm.pages.dev">Dr. Rishabh Kumar Mahato</a></sub>
</div>
