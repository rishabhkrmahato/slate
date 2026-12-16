(() => {
  'use strict';

  let ctx = null;

  function init(appCtx) {
    ctx = appCtx;
  }

  // ---------- Card Rendering & Lifecycle ----------

  const ACTION_ICONS = {
    copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"/>',
    loop: '<path d="M11.5 3.5l2 2-2 2"/><path d="M3 8.5V7a1.5 1.5 0 0 1 1.5-1.5h9"/><path d="M4.5 12.5l-2-2 2-2"/><path d="M13 7.5V9a1.5 1.5 0 0 1-1.5 1.5h-9"/>',
    download: '<path d="M8 2.5v7m0 0-2.8-2.8M8 9.5l2.8-2.8"/><path d="M3 11v1.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V11"/>',
    del: '<path d="M3 4.5h10"/><path d="M6 4.5V3.3a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8v1.2"/><path d="M4.8 4.5l.6 8.1a1 1 0 0 0 1 .9h3.2a1 1 0 0 0 1-.9l.6-8.1"/>'
  };

  function createActionButton(action, label, svgPath, extraClass = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `media-action-btn ${extraClass}`.trim();
    btn.dataset.action = action;
    btn.title = label;
    btn.setAttribute('aria-label', label);

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.7');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = svgPath;
    btn.appendChild(svg);
    return btn;
  }

  function buildMediaCardElement({ mediaId = '', remoteSrc = '', url, mime, name, size = 0, loop = false, width = '' }) {
    const kind = ctx.db.mediaKindFromMime(mime) || 'image';
    const card = document.createElement('div');
    card.className = 'media-card';
    card.setAttribute('contenteditable', 'false');
    card.dataset.kind = kind;
    card.dataset.mime = mime || 'image/png';
    card.dataset.name = name || `${kind}-${Date.now()}`;
    card.dataset.size = String(size || 0);
    if (mediaId) card.dataset.mediaId = mediaId;
    if (remoteSrc) card.dataset.remoteSrc = remoteSrc;
    if (loop && kind === 'video') card.dataset.loop = '1';
    if (width) card.style.width = width;

    populateMediaCardElement(card, url);
    return card;
  }

  function populateMediaCardElement(card, url) {
    const kind = card.dataset.kind || 'image';
    const name = card.dataset.name || 'media';
    const remoteSrc = card.dataset.remoteSrc || '';
    const isLoop = card.dataset.loop === '1';

    card.setAttribute('contenteditable', 'false');
    card.innerHTML = '';

    if (kind === 'image') {
      const img = document.createElement('img');
      img.src = url || remoteSrc;
      img.alt = name;
      img.draggable = false;
      card.appendChild(img);
      if (remoteSrc) {
        const badge = document.createElement('span');
        badge.className = 'media-badge';
        badge.textContent = 'web';
        card.appendChild(badge);
      }
    } else if (kind === 'video') {
      const video = document.createElement('video');
      video.src = url;
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      if (isLoop) {
        video.loop = true;
        video.muted = true;
        video.autoplay = true;
        video.play().catch(() => {});
      }
      card.appendChild(video);
    } else if (kind === 'audio') {
      const head = document.createElement('div');
      head.className = 'media-audio-head';
      const tag = document.createElement('span');
      tag.className = 'media-audio-tag';
      tag.textContent = 'Audio';
      const fileLabel = document.createElement('span');
      fileLabel.className = 'media-filename';
      fileLabel.textContent = name;
      head.append(tag, fileLabel);

      const audio = document.createElement('audio');
      audio.src = url;
      audio.controls = true;
      audio.preload = 'metadata';
      card.append(head, audio);
    }

    const actions = document.createElement('div');
    actions.className = 'media-actions';
    if (kind === 'image') {
      actions.appendChild(createActionButton('copy', 'Copy image', ACTION_ICONS.copy));
    } else if (kind === 'video') {
      actions.appendChild(createActionButton('toggle-loop', 'Toggle Loop/GIF', ACTION_ICONS.loop, isLoop ? 'is-on' : ''));
    }
    actions.appendChild(createActionButton('download', 'Download', ACTION_ICONS.download));
    actions.appendChild(createActionButton('delete', 'Delete', ACTION_ICONS.del, 'is-danger'));
    card.appendChild(actions);

    if (kind === 'image' || kind === 'video') {
      const handle = document.createElement('div');
      handle.className = 'media-resize-handle';
      handle.title = 'Drag to resize';
      handle.setAttribute('aria-hidden', 'true');
      card.appendChild(handle);
    }
  }

  function revokeUnusedObjectUrls(keepIds) {
    for (const [id, url] of ctx.state.objectUrls.entries()) {
      if (!keepIds.has(id)) {
        URL.revokeObjectURL(url);
        ctx.state.objectUrls.delete(id);
      }
    }
  }

  function insertMediaCard(card) {
    const editor = ctx.els.editor;
    ctx.editor.pushHistorySnapshot({ immediate: true });
    editor.focus({ preventScroll: true });
    const range = ctx.editor.getTargetRange();
    const block = ctx.editor.topLevelBlockForNode(range.startContainer);

    if (!editor.firstChild) {
      editor.appendChild(ctx.editor.makeEmptyLine());
      editor.appendChild(card);
      const trailing = ctx.editor.makeEmptyLine();
      editor.appendChild(trailing);
      ctx.editor.setCaretInside(trailing, false);
    } else if (block && block.nodeType === Node.ELEMENT_NODE && !block.classList.contains('media-card')) {
      const isBlockEmpty = block.textContent.replace(/\u200B/g, '') === '' && !block.querySelector('input');
      if (isBlockEmpty) {
        if (!block.previousSibling) {
          editor.insertBefore(ctx.editor.makeEmptyLine(), block);
        }
        editor.insertBefore(card, block);
        if (!block.nextSibling || (block.nextSibling.nodeType === Node.ELEMENT_NODE && block.nextSibling.classList.contains('media-card'))) {
          ctx.editor.setCaretInside(block, false);
        } else {
          const trailing = ctx.editor.makeEmptyLine();
          editor.insertBefore(trailing, block);
          block.remove();
          ctx.editor.setCaretInside(trailing, false);
        }
      } else {
        editor.insertBefore(card, block.nextSibling);
        const trailing = ctx.editor.makeEmptyLine();
        editor.insertBefore(trailing, card.nextSibling);
        ctx.editor.setCaretInside(trailing, false);
      }
    } else {
      editor.appendChild(card);
      const trailing = ctx.editor.makeEmptyLine();
      editor.appendChild(trailing);
      ctx.editor.setCaretInside(trailing, false);
    }

    ctx.editor.ensureEditableEdges();
    card.classList.add('is-entering');
    card.addEventListener('animationend', () => {
      card.classList.remove('is-entering');
    }, { once: true });
    card.scrollIntoView({ block: 'nearest' });
    ctx.updateStats();
    ctx.scheduleSave();
    ctx.editor.pushHistorySnapshot({ immediate: true });
  }

  // ---------- Storage & Ingest Pipelines ----------

  async function saveBlobAndInsert(blob, name, mimeOverride = '') {
    const mime = mimeOverride || blob.type || 'application/octet-stream';
    const kind = ctx.db.mediaKindFromMime(mime);
    if (!kind) return false;

    const id = ctx.db.makeId();
    const record = {
      id,
      blob,
      mime,
      name: name || `${kind}-${Date.now()}`,
      size: blob.size,
      createdAt: Date.now()
    };

    await ctx.db.put(ctx.db.STORE_MEDIA, record);
    const url = URL.createObjectURL(blob);
    ctx.state.objectUrls.set(id, url);
    ctx.state.totalMediaBytes += blob.size;

    const card = buildMediaCardElement({
      mediaId: id,
      url,
      mime,
      name: record.name,
      size: record.size
    });
    insertMediaCard(card);
    return true;
  }

  async function handleWebImageUrl(src) {
    if (src.startsWith('data:image/')) {
      try {
        const res = await fetch(src);
        const blob = await res.blob();
        const ext = blob.type.split('/')[1] || 'png';
        await saveBlobAndInsert(blob, `pasted-image.${ext}`, blob.type);
        return true;
      } catch {
        return false;
      }
    }
    if (!ctx.db.isSafeHttpUrl(src)) return false;

    try {
      const res = await fetch(src);
      if (res.ok) {
        const blob = await res.blob();
        if (blob.type && blob.type.startsWith('image/')) {
          const urlName = src.split('/').pop()?.split('?')[0] || 'web-image';
          await saveBlobAndInsert(blob, urlName, blob.type);
          return true;
        }
      }
    } catch {
      // CORS blocked remote image; fall back to remote src card
    }

    const urlName = src.split('/').pop()?.split('?')[0] || 'web-image';
    const card = buildMediaCardElement({
      remoteSrc: src,
      url: src,
      mime: 'image/*',
      name: urlName,
      size: 0
    });
    insertMediaCard(card);
    return true;
  }

  function extractPasteImageUrls(html, hasPlain) {
    if (!html) return [];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return Array.from(doc.querySelectorAll('img[src]')).reduce((acc, img) => {
      const wAttr = img.getAttribute('width');
      const hAttr = img.getAttribute('height');
      const w = Number(wAttr || 0);
      const h = Number(hAttr || 0);
      if (w === 1 && h === 1) return acc;
      if (hasPlain && wAttr !== null && hAttr !== null && w <= 24 && h <= 24) return acc;
      const src = img.getAttribute('src') || '';
      if (src.startsWith('data:image/') || ctx.db.isSafeHttpUrl(src)) {
        acc.push(src);
      }
      return acc;
    }, []);
  }

  async function applyPastedHtmlAndText(html, plain, onWillHandle = null) {
    const hasPlain = Boolean(plain && plain.trim());
    const imgSrcs = extractPasteImageUrls(html, hasPlain);
    if (imgSrcs.length > 0) {
      if (onWillHandle) onWillHandle();
      if (hasPlain) {
        ctx.editor.insertPlainTextAtCaret(plain);
      }
      for (const src of imgSrcs) {
        await handleWebImageUrl(src);
      }
      return true;
    }
    if (plain) {
      if (onWillHandle) onWillHandle();
      ctx.editor.insertPlainTextAtCaret(plain);
      return true;
    }
    return false;
  }

  async function handlePasteEvent(e) {
    if (e.target && e.target.classList?.contains('tab-title')) return;
    if (window.SlateMdViewer?.isMdView()) return;
    ctx.state.toastUndoFresh = false;
    const dt = e.clipboardData;
    if (!dt) return;

    const mediaFiles = [];
    if (dt.items) {
      for (const item of dt.items) {
        if (item.kind === 'file' && ctx.db.mediaKindFromMime(item.type)) {
          const f = item.getAsFile();
          if (f) mediaFiles.push(f);
        }
      }
    }
    if (!mediaFiles.length && dt.files) {
      for (const f of dt.files) {
        if (ctx.db.mediaKindFromMime(f.type)) mediaFiles.push(f);
      }
    }

    if (mediaFiles.length > 0) {
      e.preventDefault();
      for (const file of mediaFiles) {
        const ext = file.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
        const fallbackName = `clipboard-${Date.now()}.${ext}`;
        await saveBlobAndInsert(file, file.name || fallbackName, file.type);
      }
      return;
    }

    const html = dt.getData('text/html');
    const plain = dt.getData('text/plain');
    await applyPastedHtmlAndText(html, plain, () => e.preventDefault());
  }

  async function handlePasteButtonClick() {
    ctx.state.toastUndoFresh = false;
    let permissionDenied = false;

    if (navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        let inserted = false;
        let html = '';
        let plain = '';

        for (const item of items) {
          const mediaType = item.types.find((t) => ctx.db.mediaKindFromMime(t));
          if (mediaType) {
            const blob = await item.getType(mediaType);
            if (blob && blob.size > 0) {
              const ext = mediaType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'bin';
              await saveBlobAndInsert(blob, `clipboard-${Date.now()}.${ext}`, mediaType);
              inserted = true;
            }
          } else {
            if (!html && item.types.includes('text/html')) {
              const htmlBlob = await item.getType('text/html');
              html = await htmlBlob.text();
            }
            if (!plain && item.types.includes('text/plain')) {
              const textBlob = await item.getType('text/plain');
              plain = await textBlob.text();
            }
          }
        }

        if (!inserted && (html || plain)) {
          inserted = await applyPastedHtmlAndText(html, plain);
        }
        if (inserted) return;
      } catch {
        permissionDenied = true;
      }
    }

    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          ctx.editor.insertPlainTextAtCaret(text);
          return;
        }
        permissionDenied = false;
      } catch {
        permissionDenied = true;
      }
    } else if (!navigator.clipboard?.read) {
      permissionDenied = true;
    }

    ctx.showToast(
      permissionDenied
        ? 'Clipboard blocked — use + Media or long-press Paste'
        : 'Clipboard is empty'
    );
  }

  async function handleDroppedFiles(files) {
    for (const file of files) {
      const effectiveMime = ctx.db.mediaKindFromMime(file.type) ? file.type : ctx.db.inferMediaMime(file.name);
      if (ctx.db.mediaKindFromMime(effectiveMime)) {
        await saveBlobAndInsert(file, file.name || '', effectiveMime);
      } else if (ctx.db.isTextFile(file)) {
        const txt = await file.text();
        ctx.editor.insertPlainTextAtCaret(txt);
      } else {
        ctx.showToast(`Unsupported file type: ${file.name || 'file'}`);
      }
    }
  }

  // ---------- Actions, Resize & Lightbox ----------

  async function copyCardImageToClipboard(card) {
    const img = card.querySelector('img');
    const mediaId = card.dataset.mediaId;
    const mime = card.dataset.mime || '';

    if (mime === 'image/gif') {
      ctx.showToast('Animated GIFs cannot be copied as PNG — use Download');
      return;
    }

    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      ctx.showToast('Clipboard image write unsupported here — use Download');
      return;
    }

    try {
      let blob = null;
      if (mediaId) {
        const rec = await ctx.db.get(ctx.db.STORE_MEDIA, mediaId);
        blob = rec?.blob || null;
      }

      if (blob && blob.type === 'image/png') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        ctx.showToast('Image copied to clipboard');
        return;
      }

      if (!img || !img.complete || img.naturalWidth === 0) {
        ctx.showToast('Image not ready to copy');
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const canvasCtx = canvas.getContext('2d');
      canvasCtx.drawImage(img, 0, 0);

      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!pngBlob) throw new Error('Canvas conversion failed');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      ctx.showToast('Image copied to clipboard');
    } catch {
      ctx.showToast('Clipboard blocked for this image — use Download');
    }
  }

  async function downloadCardMedia(card) {
    const mediaId = card.dataset.mediaId;
    const remoteSrc = card.dataset.remoteSrc;
    const name = card.dataset.name || 'slate-media';

    if (mediaId) {
      const rec = await ctx.db.get(ctx.db.STORE_MEDIA, mediaId);
      if (rec?.blob) {
        ctx.db.triggerDownload(rec.blob, name);
        return;
      }
    }
    if (remoteSrc && ctx.db.isSafeHttpUrl(remoteSrc)) {
      ctx.db.triggerDownload(remoteSrc, name);
    }
  }

  function openLightbox(src, name) {
    ctx.els.lightboxImg.src = src;
    ctx.els.lightboxImg.alt = name || 'Preview';
    ctx.els.lightboxCaption.textContent = name || '';
    ctx.els.lightbox.hidden = false;
  }

  function closeLightbox() {
    if (ctx.els.lightbox.hidden) return;
    ctx.els.lightbox.hidden = true;
    ctx.els.lightboxImg.removeAttribute('src');
    ctx.els.lightboxCaption.textContent = '';
  }

  function initResizeHandler() {
    const editor = ctx.els.editor;
    let activeResize = null;

    editor.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.media-resize-handle');
      if (!handle) return;
      const card = handle.closest('.media-card');
      if (!card) return;

      e.preventDefault();
      e.stopPropagation();
      ctx.editor.pushHistorySnapshot({ immediate: true });

      const styles = getComputedStyle(editor);
      const pad = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
      const maxWidth = Math.max(120, Math.floor(editor.clientWidth - pad));
      const startWidth = card.getBoundingClientRect().width;

      activeResize = {
        card,
        handle,
        pointerId: e.pointerId,
        startX: e.clientX,
        startWidth,
        maxWidth
      };
      card.classList.add('is-resizing', 'is-active');
      handle.setPointerCapture(e.pointerId);
    });

    window.addEventListener('pointermove', (e) => {
      if (!activeResize || e.pointerId !== activeResize.pointerId) return;
      const dx = e.clientX - activeResize.startX;
      const next = Math.round(Math.min(activeResize.maxWidth, Math.max(120, activeResize.startWidth + dx)));
      activeResize.card.style.width = `${next}px`;
    });

    const finishResize = (e) => {
      if (!activeResize || e.pointerId !== activeResize.pointerId) return;
      activeResize.card.classList.remove('is-resizing');
      try {
        activeResize.handle.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if already released
      }
      activeResize = null;
      ctx.scheduleSave();
      ctx.editor.pushHistorySnapshot({ immediate: true });
    };

    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
  }

  window.SlateMedia = {
    init,
    buildMediaCardElement,
    populateMediaCardElement,
    revokeUnusedObjectUrls,
    insertMediaCard,
    handlePasteEvent,
    handlePasteButtonClick,
    handleDroppedFiles,
    copyCardImageToClipboard,
    downloadCardMedia,
    openLightbox,
    closeLightbox,
    initResizeHandler
  };
})();
