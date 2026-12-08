# DRRKM Slate

Standalone, zero-dependency, offline-first AMOLED scratch-space PWA for text, inline checklists, screenshots, GIFs, video, and audio clips.

- **Live:** [rishabhkrmahato.github.io/slate/](https://rishabhkrmahato.github.io/slate/)
- **Privacy:** 100% local in your browser. All pad content and media blobs are stored strictly on-device in IndexedDB (`slate-db`) with zero analytics, zero servers, and zero external requests.

## Features

- **AMOLED `#000000` & Light Themes:** Instant toggle with Electric Cyan accents, `Full` / `Focus` width, `Mono` / `Sans` typography, `A-` / `A+` sizing, and `Zen` mode.
- **Multi-Pad Tabs:** Create, rename (double-click or right-click tab), switch, and close tabs with a 5-second Undo toast and cross-window `BroadcastChannel` sync.
- **Rich Local Media:** Paste screenshots (`Ctrl+V`) or drop images, GIFs, video, audio, or text files directly onto the stage. Resize images/videos with the bottom-right corner handle, double-click images for fullscreen lightbox, and toggle `Loop/GIF` playback on videos.
- **Lightweight Editor Ergonomics:** `Tab` inserts 4 spaces, `[] ` creates clickable inline checklists (`Enter` continues, empty `Enter` exits), `- ` inserts `• ` bullets, and bare URLs auto-linkify (`Ctrl+Click` to open).
- **Portable Exports:** Copy plain text, download `.txt`, or export a self-contained dark `.html` snapshot with embedded base64 images.

## Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + N` | New pad |
| `Alt + W` | Close active pad (with 5s Undo) |
| `Alt + 1..9` | Switch to pad 1–9 |
| `Ctrl + S` | Save active pad as `.txt` |
| `Alt + S` | Save active pad as self-contained `.html` |
| `Ctrl + V` | Paste text, screenshots, GIFs, or media |
| `Esc` | Close lightbox or exit Zen mode |
