(() => {
  'use strict';

  let ctx = null;

  function init(appCtx) {
    ctx = appCtx;
  }

  function getExportFilename(ext) {
    const pad = ctx.getActivePad();
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const sec = String(d.getSeconds()).padStart(2, '0');
    const stripped = (pad?.title || 'pad')
      .trim()
      .replace(/\.(md|markdown|txt|html?)$/i, '')
      .trim();
    const padNumMatch = stripped.match(/^pad\s+(\d+)$/i);
    const slug = padNumMatch
      ? `pad${padNumMatch[1]}`
      : stripped
          .toLowerCase()
          .replace(/[\\/:*?"<>|\s_-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'pad';
    return `${slug}_${yyyy}${mm}${dd}_${hh}${min}${sec}.${ext}`;
  }

  function isPadExportEmpty(pad) {
    if (!pad) return true;
    if (pad.kind === 'md') return !(pad.md || '').trim();
    return (
      ctx.els.editor.querySelectorAll('.media-card').length === 0 &&
      !ctx.editor.getPlainTextExport().trim()
    );
  }

  async function copyPadText() {
    await window.SlateMdViewer?.flushRawPending();
    const pad = ctx.getActivePad();
    const text = pad?.kind === 'md' ? (pad.md || '') : ctx.editor.getPlainTextExport();
    if (!text.trim()) {
      ctx.showToast('Nothing to copy — pad is empty');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    const prev = ctx.els.btnCopy.textContent;
    ctx.els.btnCopy.textContent = 'Copied!';
    ctx.els.btnCopy.classList.add('is-copied');
    setTimeout(() => {
      ctx.els.btnCopy.textContent = prev;
      ctx.els.btnCopy.classList.remove('is-copied');
    }, 1300);
  }

  function closeSaveMenu() {
    if (!ctx.els.saveMenu || ctx.els.saveMenu.hidden) return;
    ctx.els.saveMenu.hidden = true;
    ctx.els.btnSave?.setAttribute('aria-expanded', 'false');
  }

  function positionSaveMenu() {
    if (!ctx.els.saveMenu || !ctx.els.btnSave) return;
    const isMd = document.body.classList.contains('is-md-view');
    if (ctx.els.saveOptPrint) ctx.els.saveOptPrint.hidden = !isMd;
    ctx.els.saveMenu.hidden = false;
    ctx.els.btnSave.setAttribute('aria-expanded', 'true');

    const btnRect = ctx.els.btnSave.getBoundingClientRect();
    const menuRect = ctx.els.saveMenu.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - menuRect.width - 8, btnRect.right - menuRect.width));
    const top = Math.max(8, btnRect.top - menuRect.height - 8);
    ctx.els.saveMenu.style.left = `${Math.round(left)}px`;
    ctx.els.saveMenu.style.top = `${Math.round(top)}px`;
  }

  function toggleSaveMenu() {
    if (!ctx.els.saveMenu) return;
    if (ctx.els.saveMenu.hidden) positionSaveMenu();
    else closeSaveMenu();
  }

  async function buildRichHtmlExport(pad) {
    const editor = ctx.els.editor;
    const clone = editor.cloneNode(true);
    ctx.db.sanitizeFragment(clone);

    let skippedHeavyMedia = false;
    const cards = Array.from(clone.querySelectorAll('.media-card'));

    for (const card of cards) {
      const kind = card.dataset.kind || 'image';
      const mediaId = card.dataset.mediaId;
      const remoteSrc = card.dataset.remoteSrc;
      const name = card.dataset.name || 'media';

      card.removeAttribute('contenteditable');
      card.classList.remove('is-active', 'is-resizing');
      card.querySelectorAll('.media-actions, .media-resize-handle, .media-badge').forEach((n) => n.remove());

      if (kind === 'image') {
        const img = card.querySelector('img');
        if (img && mediaId) {
          const rec = await ctx.db.get(ctx.db.STORE_MEDIA, mediaId);
          if (rec?.blob) {
            img.src = await ctx.db.blobToDataUrl(rec.blob);
          }
        } else if (img && remoteSrc && ctx.db.isSafeHttpUrl(remoteSrc)) {
          img.src = remoteSrc;
        }
      } else {
        skippedHeavyMedia = true;
        const placeholder = document.createElement('div');
        placeholder.className = 'omitted-media';
        placeholder.textContent = `[Media omitted: ${name}]`;
        card.replaceWith(placeholder);
      }
    }

    const fontStack = ctx.state.prefs.font === 'sans'
      ? "system-ui, -apple-system, 'Segoe UI', sans-serif"
      : "'Cascadia Code', Consolas, 'JetBrains Mono', ui-monospace, monospace";
    const maxW = ctx.state.prefs.width === 'focus' ? '900px' : 'min(96vw, 1800px)';
    const title = ctx.db.escapeHtml(`${pad?.title || 'Slate'} — DRRKM Slate`);

    const docHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: clamp(20px, 4vw, 44px) clamp(16px, 4vw, 36px);
      background: #000000;
      color: #ECE8E1;
      font-family: ${fontStack};
      font-size: ${ctx.state.prefs.fontSize.toFixed(2)}rem;
      line-height: 1.65;
      tab-size: 4;
    }
    .doc {
      width: 100%;
      max-width: ${maxW};
      margin: 0 auto;
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
    }
    a { color: #D4A36A; text-underline-offset: 3px; }
    .media-card {
      display: block; width: fit-content; max-width: 100%; margin: 0.75em 0;
      border-radius: 10px; border: 1px solid #26221E; background: #0C0B0A; overflow: hidden;
    }
    .media-card img { display: block; max-width: 100%; height: auto; }
    .media-card[style*="width"] img { width: 100%; }
    .omitted-media {
      display: inline-block; margin: 0.5em 0; padding: 8px 12px; border-radius: 8px;
      border: 1px dashed #26221E; background: #0C0B0A; color: #8A8178; font-size: 0.85em;
    }
  </style>
</head>
<body>
  <main class="doc">${clone.innerHTML}</main>
</body>
</html>`;

    return { blob: new Blob([docHtml], { type: 'text/html;charset=utf-8' }), ext: 'html', skippedHeavyMedia };
  }

  function buildMdHtmlExport(pad) {
    const bodyHtml = window.SlateMdViewer?.getHtmlForExport(pad) || '';
    const isLight = ctx.state.prefs.theme === 'light';
    const fontStack = ctx.state.prefs.font === 'sans'
      ? "system-ui, -apple-system, 'Segoe UI', sans-serif"
      : "'Cascadia Code', Consolas, 'JetBrains Mono', ui-monospace, monospace";
    const maxW = ctx.state.prefs.width === 'focus' ? '900px' : 'min(96vw, 1800px)';
    const title = ctx.db.escapeHtml(`${pad?.title || 'Slate'} — DRRKM Slate`);
    const docHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: clamp(20px, 4vw, 44px) clamp(16px, 4vw, 36px); background: ${isLight ? '#FAF7F2' : '#000000'}; color: ${isLight ? '#181410' : '#ECE8E1'}; font-family: ${fontStack}; font-size: ${ctx.state.prefs.fontSize.toFixed(2)}rem; line-height: 1.7; }
    .md-preview { width: 100%; max-width: ${maxW}; margin: 0 auto; word-break: break-word; overflow-wrap: anywhere; }
    a { color: ${isLight ? '#8F5924' : '#D4A36A'}; text-underline-offset: 3px; }
    .md-h1, .md-h2 { border-bottom: 1px solid ${isLight ? '#E2D9CC' : '#26221E'}; padding-bottom: 0.24em; }
    .md-anchor, .md-code-copy, .md-doing-btn { display: none; }
    .md-code-wrap { margin: 1em 0; border-radius: 10px; border: 1px solid ${isLight ? '#E2D9CC' : '#26221E'}; background: ${isLight ? '#FFFFFF' : '#0C0B0A'}; overflow: hidden; }
    .md-code-head { padding: 6px 12px; font-family: system-ui, sans-serif; font-size: 11.5px; color: ${isLight ? '#6E655D' : '#8A8178'}; border-bottom: 1px solid ${isLight ? '#E2D9CC' : '#26221E'}; }
    pre { margin: 0; padding: 12px 14px; overflow-x: auto; font-family: 'Cascadia Code', Consolas, ui-monospace, monospace; font-size: 0.88em; }
    code:not(pre code) { padding: 0.12em 0.38em; border-radius: 6px; border: 1px solid ${isLight ? '#E2D9CC' : '#26221E'}; background: ${isLight ? '#FFFFFF' : '#0C0B0A'}; font-size: 0.86em; }
    .md-table { width: 100%; border-collapse: collapse; margin: 1em 0; }
    .md-table th, .md-table td { padding: 8px 12px; border: 1px solid ${isLight ? '#E2D9CC' : '#26221E'}; }
    .md-callout { margin: 1em 0; padding: 10px 14px; border-radius: 10px; border: 1px solid ${isLight ? '#E2D9CC' : '#26221E'}; border-left: 3.5px solid ${isLight ? '#8F5924' : '#D4A36A'}; background: ${isLight ? '#FFFFFF' : '#0C0B0A'}; }
    .md-task-list { list-style: none; padding-left: 0.25em; }
    .md-task { display: flex; gap: 8px; margin: 4px 0; }
    .md-task.is-done { color: ${isLight ? '#6E655D' : '#8A8178'}; text-decoration: line-through; }
    .tok-kw { color: ${isLight ? '#8F5924' : '#D4A36A'}; font-weight: 600; } .tok-str { color: ${isLight ? '#047857' : '#6EE7B7'}; } .tok-num { color: ${isLight ? '#B45309' : '#FBBF24'}; } .tok-com { color: ${isLight ? '#78716C' : '#8A8178'}; font-style: italic; } .tok-tag { color: ${isLight ? '#BE123C' : '#FB7185'}; } .tok-key { color: ${isLight ? '#C2410C' : '#FDBA74'}; }
  </style>
</head>
<body><article class="md-preview">${bodyHtml}</article></body>
</html>`;
    return { blob: new Blob([docHtml], { type: 'text/html;charset=utf-8' }), ext: 'html', skippedHeavyMedia: false };
  }

  async function buildExportPayload(format) {
    const pad = ctx.getActivePad();
    if (format === 'txt') {
      const text = pad?.kind === 'md' ? (pad.md || '') : ctx.editor.getPlainTextExport();
      return { blob: new Blob([text], { type: 'text/plain;charset=utf-8' }), ext: 'txt', skippedHeavyMedia: false };
    }
    if (format === 'md') {
      const mdText = pad?.kind === 'md'
        ? (pad.md || '')
        : (window.SlateMarkdown ? window.SlateMarkdown.normalizeBareChecklistsForMd(ctx.editor.getPlainTextExport()) : ctx.editor.getPlainTextExport());
      return { blob: new Blob([mdText], { type: 'text/markdown;charset=utf-8' }), ext: 'md', skippedHeavyMedia: false };
    }
    if (document.body.classList.contains('is-md-view') || pad?.kind === 'md') {
      return buildMdHtmlExport(pad);
    }
    return buildRichHtmlExport(pad);
  }

  async function savePadAs(format) {
    closeSaveMenu();
    await window.SlateMdViewer?.flushRawPending();
    const pad = ctx.getActivePad();
    if (isPadExportEmpty(pad)) {
      ctx.showToast('Nothing to save — pad is empty');
      return;
    }
    const { blob, ext, skippedHeavyMedia } = await buildExportPayload(format);
    if ((format === 'txt' || format === 'md') && blob.size === 0) {
      ctx.showToast('Nothing to save — pad has no text');
      return;
    }
    ctx.db.triggerDownload(blob, getExportFilename(ext));
    if (skippedHeavyMedia) {
      ctx.showToast('Video/audio skipped to keep .html fast and portable', '', null, 4200);
    }
  }

  function setSaveAsFormat(fmt) {
    ctx.state.saveAsFmt = fmt;
    document.querySelectorAll('.save-as-fmt').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.saveFmt === fmt);
    });
  }

  function closeSaveAsModal() {
    if (!ctx.els.saveAsModal || ctx.els.saveAsModal.hidden) return;
    ctx.els.saveAsModal.hidden = true;
    if (!window.SlateMdViewer?.isMdView()) ctx.els.editor.focus();
  }

  async function openSaveAsDialog() {
    closeSaveMenu();
    await window.SlateMdViewer?.flushRawPending();
    const pad = ctx.getActivePad();
    if (isPadExportEmpty(pad)) {
      ctx.showToast('Nothing to save — pad is empty');
      return;
    }
    const defaultExt = (pad?.kind === 'md' || document.body.classList.contains('is-md-view')) ? 'md' : 'txt';

    if (typeof window.showSaveFilePicker === 'function') {
      const typesByFmt = {
        txt: { description: 'Plain Text', accept: { 'text/plain': ['.txt'] } },
        md: { description: 'Markdown Document', accept: { 'text/markdown': ['.md', '.markdown'] } },
        html: { description: 'HTML Document', accept: { 'text/html': ['.html'] } }
      };
      const types = defaultExt === 'md'
        ? [typesByFmt.md, typesByFmt.txt, typesByFmt.html]
        : [typesByFmt.txt, typesByFmt.md, typesByFmt.html];
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: getExportFilename(defaultExt),
          types
        });
        const lower = (handle.name || '').toLowerCase();
        const chosenFmt = /\.(md|markdown)$/.test(lower) ? 'md' : /\.html?$/.test(lower) ? 'html' : 'txt';
        const { blob } = await buildExportPayload(chosenFmt);
        if ((chosenFmt === 'txt' || chosenFmt === 'md') && blob.size === 0) {
          ctx.showToast('Nothing to save — pad has no text');
          return;
        }
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        ctx.showToast(`Saved ${handle.name}`);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }

    if (!ctx.els.saveAsModal) return;
    const baseName = getExportFilename(defaultExt).replace(/\.[^.]+$/, '');
    if (ctx.els.saveAsName) ctx.els.saveAsName.value = baseName;
    setSaveAsFormat(defaultExt);
    ctx.els.saveAsModal.hidden = false;
    ctx.els.saveAsName?.focus();
    ctx.els.saveAsName?.select();
  }

  async function submitSaveAsModal() {
    await window.SlateMdViewer?.flushRawPending();
    const pad = ctx.getActivePad();
    if (isPadExportEmpty(pad)) {
      ctx.showToast('Nothing to save — pad is empty');
      closeSaveAsModal();
      return;
    }
    const cleanName = (ctx.els.saveAsName?.value || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\.(txt|md|html)$/i, '') || 'slate-note';
    const { blob, ext } = await buildExportPayload(ctx.state.saveAsFmt);
    if ((ctx.state.saveAsFmt === 'txt' || ctx.state.saveAsFmt === 'md') && blob.size === 0) {
      ctx.showToast('Nothing to save — pad has no text');
      return;
    }
    ctx.db.triggerDownload(blob, `${cleanName}.${ext}`);
    closeSaveAsModal();
    ctx.showToast(`Saved ${cleanName}.${ext}`);
  }

  window.SlateExport = {
    init,
    isPadExportEmpty,
    copyPadText,
    closeSaveMenu,
    toggleSaveMenu,
    savePadAs,
    setSaveAsFormat,
    closeSaveAsModal,
    openSaveAsDialog,
    submitSaveAsModal
  };
})();
