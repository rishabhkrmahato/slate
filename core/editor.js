(() => {
  'use strict';

  const HISTORY_DEBOUNCE_MS = 450;
  const MAX_HISTORY_ENTRIES = 50;
  const MAX_HISTORY_BYTES = 150000;

  let ctx = null;

  function init(appCtx) {
    ctx = appCtx;
  }

  // ---------- Serialization & Hydration ----------

  function serializeEditorHtml() {
    const editor = ctx.els.editor;
    const clone = editor.cloneNode(true);
    ctx.db.sanitizeFragment(clone);

    const liveInputs = editor.querySelectorAll('.slate-check > input[type="checkbox"]');
    const cloneInputs = clone.querySelectorAll('.slate-check > input[type="checkbox"]');
    liveInputs.forEach((live, i) => {
      const target = cloneInputs[i];
      if (!target) return;
      target.toggleAttribute('checked', live.checked);
      target.closest('.slate-check')?.classList.toggle('is-checked', live.checked);
    });

    clone.querySelectorAll('.media-card').forEach((card) => {
      card.classList.remove('is-active', 'is-resizing', 'is-entering');
      card.querySelectorAll('.media-actions, .media-resize-handle').forEach((n) => n.remove());

      const mediaId = card.getAttribute('data-media-id');
      const remoteSrc = card.getAttribute('data-remote-src');
      const mediaEl = card.querySelector('img, video, audio');

      if (mediaId && mediaEl) {
        mediaEl.removeAttribute('src');
        if (mediaEl.tagName === 'VIDEO') {
          mediaEl.removeAttribute('autoplay');
        }
      } else if (remoteSrc && mediaEl && ctx.db.isSafeHttpUrl(remoteSrc)) {
        mediaEl.setAttribute('src', remoteSrc);
      }
    });

    if (
      clone.querySelectorAll('.media-card, .slate-check').length === 0 &&
      clone.textContent.replace(/\u200B/g, '') === '' &&
      clone.querySelectorAll('div, p').length <= 1 &&
      clone.querySelectorAll('br').length <= 1
    ) {
      return '';
    }

    return clone.innerHTML;
  }

  function applyEditorFragFromHtml(rawHtml, mediaRecords = null) {
    const editor = ctx.els.editor;
    editor.innerHTML = '';
    if (!rawHtml) {
      ctx.updateStats();
      ctx.resetScrollPill();
      ctx.lists.syncQuickFormatState();
      return;
    }

    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    ctx.db.sanitizeFragment(doc.body);

    const frag = document.createDocumentFragment();
    Array.from(doc.body.childNodes).forEach((node) => {
      frag.appendChild(document.importNode(node, true));
    });

    frag.querySelectorAll('.slate-check').forEach((row) => {
      const input = row.querySelector('input[type="checkbox"]');
      if (input) {
        input.setAttribute('contenteditable', 'false');
        row.classList.toggle('is-checked', input.checked);
      }
    });

    frag.querySelectorAll('.media-card').forEach((card) => {
      const mediaId = card.getAttribute('data-media-id') || '';
      const remoteSrc = card.getAttribute('data-remote-src') || '';
      const url = mediaId ? ctx.state.objectUrls.get(mediaId) || '' : remoteSrc;

      if (mediaId && !url) {
        const missing = document.createElement('div');
        missing.className = 'media-audio-head';
        missing.textContent = `Missing local media (${card.dataset.name || mediaId})`;
        card.innerHTML = '';
        card.appendChild(missing);
        return;
      }
      if (!mediaId && remoteSrc && !ctx.db.isSafeHttpUrl(remoteSrc)) {
        card.remove();
        return;
      }
      if (mediaRecords && mediaRecords.has(mediaId)) {
        const rec = mediaRecords.get(mediaId);
        card.dataset.mime = card.dataset.mime || rec.mime;
        card.dataset.name = card.dataset.name || rec.name;
        card.dataset.size = card.dataset.size || String(rec.size || rec.blob.size || 0);
      }
      ctx.media.populateMediaCardElement(card, url);
    });

    editor.innerHTML = '';
    editor.appendChild(frag);
    ensureEditableEdges();
    ctx.updateStats();
    ctx.resetScrollPill();
    ctx.lists.syncQuickFormatState();
  }

  async function hydrateEditorHtml(rawHtml) {
    const seq = ++ctx.state.hydrateSeq;
    ctx.state.isHydrating = true;
    try {
      const neededIds = ctx.db.extractMediaIdsFromHtml(rawHtml);
      ctx.media.revokeUnusedObjectUrls(neededIds);

      const mediaRecords = new Map();
      for (const id of neededIds) {
        if (!ctx.state.objectUrls.has(id)) {
          const record = await ctx.db.get(ctx.db.STORE_MEDIA, id);
          if (seq !== ctx.state.hydrateSeq) return;
          if (record && record.blob) {
            ctx.state.objectUrls.set(id, URL.createObjectURL(record.blob));
            mediaRecords.set(id, record);
          }
        }
      }

      if (seq !== ctx.state.hydrateSeq) return;
      applyEditorFragFromHtml(rawHtml, mediaRecords);
      const pad = ctx.getActivePad();
      if (pad && pad.kind !== 'md') ensureInitialHistory(pad.id);
    } finally {
      if (seq === ctx.state.hydrateSeq) {
        ctx.state.isHydrating = false;
      }
    }
  }

  // ---------- Telemetry & Line Navigation ----------

  function extractLineTexts(root, { includeCheckboxPrefix = false } = {}) {
    const lines = [];

    function readInlineText(node) {
      let buf = '';
      node.childNodes.forEach((child) => {
        if (child.nodeType === Node.TEXT_NODE) {
          buf += child.nodeValue.replace(/\u200B/g, '');
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.classList.contains('media-card')) return;
          if (child.tagName === 'BR') {
            buf += '\n';
          } else if (child.tagName === 'INPUT') {
            return;
          } else {
            buf += readInlineText(child);
          }
        }
      });
      return buf;
    }

    let currentInline = '';
    const flushInline = () => {
      if (currentInline) {
        currentInline.split('\n').forEach((part) => lines.push(part));
        currentInline = '';
      }
    };

    root.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        currentInline += child.nodeValue.replace(/\u200B/g, '');
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList.contains('media-card')) {
          flushInline();
          return;
        }
        if (child.tagName === 'BR') {
          lines.push(currentInline);
          currentInline = '';
          return;
        }
        if (child.tagName === 'DIV' || child.tagName === 'P') {
          flushInline();
          if (child.classList.contains('slate-check')) {
            const cb = child.querySelector('input[type="checkbox"]');
            const prefix = includeCheckboxPrefix ? `[${cb?.checked ? 'x' : ' '}] ` : '';
            const txt = readInlineText(child).replace(/\n+$/, '');
            lines.push(prefix + txt);
          } else {
            const txt = readInlineText(child).replace(/\n$/, '');
            txt.split('\n').forEach((part) => lines.push(part));
          }
          return;
        }
        currentInline += readInlineText(child);
      }
    });
    flushInline();

    return lines;
  }

  function getPlainTextExport() {
    return extractLineTexts(ctx.els.editor, { includeCheckboxPrefix: true }).join('\n');
  }

  function getEditorCursorPos() {
    const editor = ctx.els.editor;
    const range = ctx.lists.getSyncRange();
    if (!range) return { line: 1, col: 1 };

    const targetNode = range.startContainer;
    const targetOffset = range.startOffset;
    let line = 1;
    let col = 1;
    let hasLineStarted = false;
    let found = false;

    const countTextSegment = (str) => {
      const clean = str.replace(/\u200B/g, '');
      const parts = clean.split('\n');
      if (parts.length > 1) {
        line += parts.length - 1;
        col = 1 + parts[parts.length - 1].length;
      } else {
        col += clean.length;
      }
      return clean.length > 0;
    };

    const hasMeaningfulFollowing = (brNode, blockRoot) => {
      let cur = brNode;
      while (cur && cur !== blockRoot) {
        let sib = cur.nextSibling;
        while (sib) {
          if (sib.nodeType === Node.TEXT_NODE) {
            if (sib.nodeValue.replace(/\u200B/g, '').length > 0) return true;
          } else if (sib.nodeType === Node.ELEMENT_NODE && !sib.classList.contains('media-card') && sib.tagName !== 'INPUT') {
            if (sib.tagName === 'BR' || sib.textContent.replace(/\u200B/g, '').length > 0 || sib.querySelector('br')) {
              return true;
            }
          }
          sib = sib.nextSibling;
        }
        cur = cur.parentNode;
      }
      return false;
    };

    const walkBlock = (block) => {
      if (hasLineStarted) {
        line++;
        col = 1;
      }
      hasLineStarted = true;
      const isCheck = block.classList.contains('slate-check');

      const walkInner = (node) => {
        if (found) return;
        if (node.nodeType === Node.ELEMENT_NODE && (node.classList.contains('media-card') || node.tagName === 'INPUT')) {
          return;
        }
        if (node === targetNode) {
          if (node.nodeType === Node.TEXT_NODE) {
            countTextSegment(node.nodeValue.slice(0, targetOffset));
            found = true;
            return;
          }
          for (let i = 0; i < targetOffset && i < node.childNodes.length; i++) {
            walkInner(node.childNodes[i]);
            if (found) return;
          }
          found = true;
          return;
        }
        if (node.nodeType === Node.TEXT_NODE) {
          countTextSegment(node.nodeValue);
          return;
        }
        if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
          if (!isCheck && hasMeaningfulFollowing(node, block)) {
            line++;
            col = 1;
          }
          return;
        }
        for (let i = 0; i < node.childNodes.length; i++) {
          walkInner(node.childNodes[i]);
          if (found) return;
        }
      };

      walkInner(block);
    };

    const walkInlineNode = (node) => {
      if (found) return;
      if (node.nodeType === Node.ELEMENT_NODE && (node.classList.contains('media-card') || node.tagName === 'INPUT')) {
        return;
      }
      if (node === targetNode) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (countTextSegment(node.nodeValue.slice(0, targetOffset))) hasLineStarted = true;
          found = true;
          return;
        }
        for (let i = 0; i < targetOffset && i < node.childNodes.length; i++) {
          walkInlineNode(node.childNodes[i]);
          if (found) return;
        }
        found = true;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        if (countTextSegment(node.nodeValue)) hasLineStarted = true;
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR') {
        line++;
        col = 1;
        hasLineStarted = true;
        return;
      }
      for (let i = 0; i < node.childNodes.length; i++) {
        walkInlineNode(node.childNodes[i]);
        if (found) return;
      }
    };

    const rootLimit = targetNode === editor ? Math.min(targetOffset, editor.childNodes.length) : editor.childNodes.length;
    for (let i = 0; i < rootLimit; i++) {
      const child = editor.childNodes[i];
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList.contains('media-card')) continue;
        if (child.tagName === 'BR') {
          line++;
          col = 1;
          hasLineStarted = true;
          continue;
        }
        if (child.tagName === 'DIV' || child.tagName === 'P') {
          walkBlock(child);
          if (found) break;
          continue;
        }
      }
      walkInlineNode(child);
      if (found) break;
    }

    return { line, col };
  }

  function getEditorLineMap() {
    const editor = ctx.els.editor;
    const lines = [];
    let inlineStarted = false;

    const findFirstCaretIn = (root) => {
      for (const child of root.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (child.nodeValue.length > 0) {
            return { node: child, offset: child.nodeValue.startsWith('\u200B') ? 1 : 0 };
          }
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          if (child.classList.contains('media-card') || child.tagName === 'INPUT' || child.tagName === 'BR') continue;
          const found = findFirstCaretIn(child);
          if (found) return found;
        }
      }
      return null;
    };

    const hasFollowingBlockContent = (brNode, blockRoot) => {
      let cur = brNode;
      while (cur && cur !== blockRoot) {
        let sib = cur.nextSibling;
        while (sib) {
          if (sib.nodeType === Node.TEXT_NODE) {
            if (sib.nodeValue.replace(/\u200B/g, '').length > 0) return true;
          } else if (sib.nodeType === Node.ELEMENT_NODE && !sib.classList.contains('media-card') && sib.tagName !== 'INPUT') {
            if (sib.tagName === 'BR' || sib.textContent.replace(/\u200B/g, '').length > 0 || sib.querySelector('br')) {
              return true;
            }
          }
          sib = sib.nextSibling;
        }
        cur = cur.parentNode;
      }
      return false;
    };

    const walkInlineTextBreaks = (node, scrollEl) => {
      const val = node.nodeValue;
      let start = 0;
      let nl = val.indexOf('\n');
      if (!inlineStarted && val.replace(/\u200B/g, '').length > 0) {
        lines.push({ node, offset: val.startsWith('\u200B') ? 1 : 0, scrollEl });
        inlineStarted = true;
      }
      while (nl !== -1) {
        start = nl + 1;
        lines.push({ node, offset: start, scrollEl });
        inlineStarted = true;
        nl = val.indexOf('\n', start);
      }
    };

    const walkBlockLines = (block) => {
      const isCheck = block.classList.contains('slate-check');
      const firstCaret = findFirstCaretIn(block);
      if (firstCaret) {
        lines.push({ ...firstCaret, scrollEl: block });
      } else {
        const cb = isCheck ? block.querySelector(':scope > input[type="checkbox"]') : null;
        const offset = cb ? Array.prototype.indexOf.call(block.childNodes, cb) + 1 : 0;
        lines.push({ node: block, offset, scrollEl: block });
      }
      if (isCheck) return;

      const walkInner = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            let nl = child.nodeValue.indexOf('\n');
            while (nl !== -1) {
              const nextOffset = nl + 1;
              if (nextOffset < child.nodeValue.length || hasFollowingBlockContent(child, block)) {
                lines.push({ node: child, offset: nextOffset, scrollEl: block });
              }
              nl = child.nodeValue.indexOf('\n', nextOffset);
            }
          } else if (child.nodeType === Node.ELEMENT_NODE) {
            if (child.classList.contains('media-card') || child.tagName === 'INPUT') continue;
            if (child.tagName === 'BR') {
              if (hasFollowingBlockContent(child, block)) {
                const parent = child.parentNode;
                const nextIdx = Array.prototype.indexOf.call(parent.childNodes, child) + 1;
                const nextSib = parent.childNodes[nextIdx];
                if (nextSib?.nodeType === Node.TEXT_NODE) {
                  lines.push({ node: nextSib, offset: 0, scrollEl: block });
                } else {
                  lines.push({ node: parent, offset: nextIdx, scrollEl: block });
                }
              }
            } else {
              walkInner(child);
            }
          }
        }
      };
      walkInner(block);
    };

    editor.childNodes.forEach((child, idx) => {
      if (child.nodeType === Node.TEXT_NODE) {
        walkInlineTextBreaks(child, editor);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList.contains('media-card')) {
          inlineStarted = false;
          return;
        }
        if (child.tagName === 'BR') {
          if (!inlineStarted) {
            lines.push({ node: editor, offset: idx, scrollEl: child });
          }
          inlineStarted = false;
          return;
        }
        if (child.tagName === 'DIV' || child.tagName === 'P') {
          inlineStarted = false;
          walkBlockLines(child);
          return;
        }
        if (!inlineStarted && child.textContent.replace(/\u200B/g, '').length > 0) {
          const inner = findFirstCaretIn(child);
          lines.push(inner ? { ...inner, scrollEl: child } : { node: child, offset: 0, scrollEl: child });
          inlineStarted = true;
        }
      }
    });

    if (lines.length === 0) {
      lines.push({ node: editor, offset: 0, scrollEl: editor });
    }
    return lines;
  }

  function getEditorTopVisibleLine() {
    const stage = ctx.els.stage;
    const editor = ctx.els.editor;
    if (!stage || stage.scrollTop <= 12) return 1;
    const lines = getEditorLineMap();
    const threshold = stage.getBoundingClientRect().top + 12;
    for (let i = 0; i < lines.length; i++) {
      const entry = lines[i];
      let rect = null;
      if (entry.scrollEl && entry.scrollEl !== editor && entry.scrollEl.getBoundingClientRect) {
        rect = entry.scrollEl.getBoundingClientRect();
      } else {
        const r = document.createRange();
        if (entry.node.nodeType === Node.TEXT_NODE) {
          const len = entry.node.nodeValue.length;
          if (len > 0) {
            const start = Math.min(entry.offset, len - 1);
            r.setStart(entry.node, start);
            r.setEnd(entry.node, start + 1);
          } else {
            r.setStart(entry.node, 0);
            r.collapse(true);
          }
        } else {
          r.setStart(entry.node, Math.min(entry.offset, entry.node.childNodes.length));
          r.collapse(true);
        }
        rect = r.getBoundingClientRect();
      }
      if (rect && rect.height > 0 && rect.bottom > threshold) {
        return i + 1;
      }
    }
    return lines.length || 1;
  }

  function jumpToEditorLine(lineNum, { behavior = 'smooth', align = 'center', focus = true } = {}) {
    const editor = ctx.els.editor;
    const stage = ctx.els.stage;
    const lines = getEditorLineMap();
    const idx = Math.max(0, Math.min(lines.length - 1, (Number(lineNum) || 1) - 1));
    const target = lines[idx];
    if (!target) return;

    if (focus) editor.focus({ preventScroll: true });
    const sel = window.getSelection();
    const r = document.createRange();
    if (target.node.nodeType === Node.TEXT_NODE) {
      r.setStart(target.node, Math.min(target.offset, target.node.nodeValue.length));
    } else {
      r.setStart(target.node, Math.min(target.offset, target.node.childNodes.length));
    }
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    ctx.state.savedRange = r.cloneRange();

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scrollBehavior = reducedMotion ? 'auto' : behavior;
    let rect = null;
    if (target.scrollEl && target.scrollEl !== editor && target.scrollEl.getBoundingClientRect) {
      rect = target.scrollEl.getBoundingClientRect();
    } else {
      rect = r.getBoundingClientRect();
      if ((!rect || rect.height === 0) && target.node.nodeType === Node.TEXT_NODE && target.node.nodeValue.length > 0) {
        const probe = document.createRange();
        const start = Math.min(target.offset, target.node.nodeValue.length - 1);
        probe.setStart(target.node, start);
        probe.setEnd(target.node, start + 1);
        rect = probe.getBoundingClientRect();
      }
    }
    if (align === 'top' && idx === 0) {
      if (scrollBehavior === 'auto') {
        stage.scrollTop = 0;
      } else {
        stage.scrollTo({ top: 0, behavior: scrollBehavior });
      }
    } else if (rect && (rect.height > 0 || rect.top !== 0)) {
      const stageRect = stage.getBoundingClientRect();
      const nextTop = align === 'top'
        ? stage.scrollTop + (rect.top - stageRect.top) - 16
        : stage.scrollTop + (rect.top - stageRect.top) - (stage.clientHeight / 2) + (rect.height / 2);
      if (scrollBehavior === 'auto') {
        stage.scrollTop = Math.max(0, nextTop);
      } else {
        stage.scrollTo({ top: Math.max(0, nextTop), behavior: scrollBehavior });
      }
    } else {
      if (scrollBehavior === 'auto') {
        stage.scrollTop = 0;
      } else {
        stage.scrollTo({ top: 0, behavior: scrollBehavior });
      }
    }
    ctx.updateCursorPos();
  }

  // ---------- Per-Pad Undo/Redo History ----------

  function getPadHistory(padId) {
    let entry = ctx.state.history.get(padId);
    if (!entry) {
      entry = { stack: [], index: -1, timer: null };
      ctx.state.history.set(padId, entry);
    }
    return entry;
  }

  function computeEditorCaretOffset() {
    const editor = ctx.els.editor;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!isRangeInsideEditor(range)) return null;

    const targetNode = range.startContainer;
    const targetOffset = range.startOffset;
    let count = 0;
    let found = false;

    function walk(node) {
      if (found) return;
      if (node.nodeType === Node.ELEMENT_NODE && (node.classList.contains('media-card') || node.tagName === 'INPUT')) {
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE && node !== editor &&
        (node.tagName === 'DIV' || node.tagName === 'P' || node.tagName === 'BR')) {
        count += 1;
      }
      if (node === targetNode) {
        if (node.nodeType === Node.TEXT_NODE) {
          count += Math.min(targetOffset, node.nodeValue.length);
          found = true;
          return;
        }
        for (let i = 0; i < targetOffset && i < node.childNodes.length; i++) {
          walk(node.childNodes[i]);
          if (found) return;
        }
        found = true;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        count += node.nodeValue.length;
        return;
      }
      for (let i = 0; i < node.childNodes.length; i++) {
        walk(node.childNodes[i]);
        if (found) return;
      }
    }

    walk(editor);
    return found ? count : null;
  }

  function restoreCaretOffset(targetOffset) {
    const editor = ctx.els.editor;
    if (targetOffset === null || targetOffset === undefined) return;
    let count = 0;
    let placed = false;
    const sel = window.getSelection();
    const r = document.createRange();

    function setAt(node, offset) {
      r.setStart(node, offset);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      ctx.state.savedRange = r.cloneRange();
      placed = true;
    }

    function walk(node) {
      if (placed) return;
      if (node.nodeType === Node.ELEMENT_NODE && (node.classList.contains('media-card') || node.tagName === 'INPUT')) {
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        const len = node.nodeValue.length;
        if (count + len >= targetOffset) {
          setAt(node, Math.max(0, targetOffset - count));
          return;
        }
        count += len;
        return;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node !== editor && (node.tagName === 'DIV' || node.tagName === 'P' || node.tagName === 'BR')) {
          count += 1;
          if (count === targetOffset) {
            if (node.classList.contains('slate-check')) {
              ctx.lists.setCaretInChecklist(node, 0);
              placed = true;
            } else if (node.tagName === 'BR') {
              const parent = node.parentNode;
              const idx = Array.prototype.indexOf.call(parent.childNodes, node);
              setAt(parent, idx);
            } else {
              const firstText = Array.from(node.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
              if (firstText) setAt(firstText, 0);
              else setAt(node, 0);
            }
            return;
          }
        }
        for (let i = 0; i < node.childNodes.length; i++) {
          walk(node.childNodes[i]);
          if (placed) return;
        }
      }
    }

    walk(editor);
    if (!placed) setCaretInside(editor, true);
  }

  function ensureInitialHistory(padId) {
    if (!padId) return;
    const entry = getPadHistory(padId);
    if (entry.stack.length > 0) return;
    const html = serializeEditorHtml();
    if (html.length > MAX_HISTORY_BYTES) return;
    entry.stack.push({ html, caretOffset: computeEditorCaretOffset() });
    entry.index = 0;
  }

  function pushHistorySnapshot({ immediate = false } = {}) {
    const pad = ctx.getActivePad();
    if (!pad || pad.kind === 'md' || ctx.state.isHydrating) return;
    const entry = getPadHistory(pad.id);

    if (!immediate) {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = null;
        pushHistorySnapshot({ immediate: true });
      }, HISTORY_DEBOUNCE_MS);
      return;
    }

    clearTimeout(entry.timer);
    entry.timer = null;
    const html = serializeEditorHtml();
    if (html.length > MAX_HISTORY_BYTES) return;

    const current = entry.index >= 0 ? entry.stack[entry.index] : null;
    if (current && current.html === html) return;

    if (entry.index < entry.stack.length - 1) {
      entry.stack.length = entry.index + 1;
    }
    entry.stack.push({ html, caretOffset: computeEditorCaretOffset() });
    while (entry.stack.length > MAX_HISTORY_ENTRIES) {
      entry.stack.shift();
    }
    entry.index = entry.stack.length - 1;
  }

  async function applyHistoryEntry(snap) {
    if (!snap) return;
    const neededIds = ctx.db.extractMediaIdsFromHtml(snap.html);
    const allCached = Array.from(neededIds).every((id) => ctx.state.objectUrls.has(id));

    if (allCached) {
      ctx.state.isHydrating = true;
      try {
        applyEditorFragFromHtml(snap.html);
        restoreCaretOffset(snap.caretOffset);
      } finally {
        ctx.state.isHydrating = false;
      }
    } else {
      await hydrateEditorHtml(snap.html);
      restoreCaretOffset(snap.caretOffset);
    }
    ctx.scheduleSave();
  }

  async function undoActivePad() {
    const pad = ctx.getActivePad();
    if (!pad || pad.kind === 'md') return;
    const entry = getPadHistory(pad.id);
    clearTimeout(entry.timer);
    entry.timer = null;

    const curHtml = serializeEditorHtml();
    const top = entry.index >= 0 ? entry.stack[entry.index] : null;
    if (curHtml.length <= MAX_HISTORY_BYTES && (!top || top.html !== curHtml)) {
      if (entry.index < entry.stack.length - 1) entry.stack.length = entry.index + 1;
      entry.stack.push({ html: curHtml, caretOffset: computeEditorCaretOffset() });
      while (entry.stack.length > MAX_HISTORY_ENTRIES) entry.stack.shift();
      entry.index = entry.stack.length - 1;
    }
    if (entry.index <= 0) return;
    entry.index--;
    await applyHistoryEntry(entry.stack[entry.index]);
  }

  async function redoActivePad() {
    const pad = ctx.getActivePad();
    if (!pad || pad.kind === 'md') return;
    const entry = getPadHistory(pad.id);
    clearTimeout(entry.timer);
    entry.timer = null;
    if (entry.index >= entry.stack.length - 1) return;
    entry.index++;
    await applyHistoryEntry(entry.stack[entry.index]);
  }

  // ---------- Caret, Linkify & Insertion ----------

  function isRangeInsideEditor(range) {
    const editor = ctx.els.editor;
    return range && (editor === range.commonAncestorContainer || editor.contains(range.commonAncestorContainer));
  }

  function getTargetRange() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (isRangeInsideEditor(r)) return r;
    }
    if (ctx.state.savedRange && isRangeInsideEditor(ctx.state.savedRange)) {
      return ctx.state.savedRange.cloneRange();
    }
    const r = document.createRange();
    r.selectNodeContents(ctx.els.editor);
    r.collapse(false);
    return r;
  }

  function setCaretAfter(node) {
    const sel = window.getSelection();
    const r = document.createRange();
    r.setStartAfter(node);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    ctx.state.savedRange = r.cloneRange();
  }

  function setCaretInside(node, atEnd = false) {
    const sel = window.getSelection();
    const r = document.createRange();
    if (node.nodeType === Node.TEXT_NODE) {
      r.setStart(node, atEnd ? node.nodeValue.length : 0);
    } else {
      r.selectNodeContents(node);
      r.collapse(!atEnd);
    }
    sel.removeAllRanges();
    sel.addRange(r);
    ctx.state.savedRange = r.cloneRange();
  }

  function makeEmptyLine() {
    const div = document.createElement('div');
    div.appendChild(document.createElement('br'));
    return div;
  }

  function ensureEditableEdges() {
    const editor = ctx.els.editor;
    const cards = editor.querySelectorAll('.media-card');
    if (!cards.length) return;

    const first = editor.firstElementChild;
    if (first && first.classList.contains('media-card')) {
      editor.insertBefore(makeEmptyLine(), first);
    }

    cards.forEach((card) => {
      const next = card.nextSibling;
      if (!next || (next.nodeType === Node.ELEMENT_NODE && next.classList.contains('media-card'))) {
        const line = makeEmptyLine();
        card.parentNode.insertBefore(line, next);
      }
    });
  }

  function topLevelBlockForNode(node) {
    const editor = ctx.els.editor;
    let cur = node;
    while (cur && cur.parentNode !== editor) {
      cur = cur.parentNode;
    }
    return cur && cur.nodeType === Node.ELEMENT_NODE && cur.parentNode === editor ? cur : null;
  }

  function buildLinkifiedNodes(text) {
    const frag = document.createDocumentFragment();
    const urlRe = /https?:\/\/[^\s<>"'`]+/g;
    let last = 0;
    let match;

    while ((match = urlRe.exec(text)) !== null) {
      let url = match[0];
      let trailing = '';
      while (/[.,;:!?)]$/.test(url)) {
        if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) {
          break;
        }
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }

      if (match.index > last) {
        frag.appendChild(document.createTextNode(text.slice(last, match.index)));
      }
      if (ctx.db.isSafeHttpUrl(url)) {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = 'Ctrl+Click to open';
        a.textContent = url;
        frag.appendChild(a);
      } else {
        frag.appendChild(document.createTextNode(url));
      }
      if (trailing) {
        frag.appendChild(document.createTextNode(trailing));
      }
      last = match.index + match[0].length;
    }

    if (last < text.length) {
      frag.appendChild(document.createTextNode(text.slice(last)));
    }
    return frag;
  }

  function insertPlainTextAtCaret(rawText) {
    const editor = ctx.els.editor;
    pushHistorySnapshot({ immediate: true });
    const normalized = rawText.replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
    editor.focus({ preventScroll: true });

    const range = getTargetRange();
    range.deleteContents();

    if (lines.length === 1) {
      const frag = buildLinkifiedNodes(lines[0]);
      const lastNode = frag.lastChild;
      range.insertNode(frag);
      if (lastNode) {
        setCaretAfter(lastNode);
      } else {
        range.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } else {
      let block = topLevelBlockForNode(range.startContainer);
      if (!block) {
        const wrap = document.createElement('div');
        const isInlineNode = (n) => n && !(
          n.nodeType === Node.ELEMENT_NODE &&
          (n.tagName === 'DIV' || n.tagName === 'P' || n.tagName === 'BR' || n.classList.contains('media-card'))
        );

        const savedEndContainer = range.endContainer;
        const savedEndOffset = range.endOffset;
        const targetEditorChild = savedEndContainer === editor
          ? (editor.childNodes[savedEndOffset] || null)
          : null;

        let anchor = range.startContainer;
        while (anchor && anchor.parentNode !== editor) {
          anchor = anchor.parentNode;
        }

        if (anchor && isInlineNode(anchor)) {
          let firstInline = anchor;
          while (firstInline.previousSibling && isInlineNode(firstInline.previousSibling)) {
            firstInline = firstInline.previousSibling;
          }
          anchor.parentNode.insertBefore(wrap, firstInline);
          let cur = firstInline;
          while (cur && isInlineNode(cur)) {
            const next = cur.nextSibling;
            wrap.appendChild(cur);
            cur = next;
          }
          if (cur && cur.nodeType === Node.ELEMENT_NODE && cur.tagName === 'BR') {
            cur.remove();
          }
          if (savedEndContainer !== editor) {
            range.setStart(savedEndContainer, savedEndOffset);
          } else if (targetEditorChild && targetEditorChild.parentNode === wrap) {
            const childIdx = Array.prototype.indexOf.call(wrap.childNodes, targetEditorChild);
            range.setStart(wrap, childIdx);
          } else {
            range.setStart(wrap, wrap.childNodes.length);
          }
          range.collapse(true);
        } else {
          const refNode = editor.childNodes[range.startOffset] || null;
          editor.insertBefore(wrap, refNode);
          range.setStart(wrap, 0);
          range.collapse(true);
        }
        block = wrap;
      }

      const tailRange = document.createRange();
      tailRange.setStart(range.endContainer, range.endOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();

      const firstFrag = buildLinkifiedNodes(lines[0]);
      range.insertNode(firstFrag);
      if (!block.firstChild) {
        block.appendChild(document.createElement('br'));
      }

      let lastDiv = block;
      for (let i = 1; i < lines.length; i++) {
        const div = document.createElement('div');
        if (lines[i].length > 0) {
          div.appendChild(buildLinkifiedNodes(lines[i]));
        }
        editor.insertBefore(div, lastDiv.nextSibling);
        lastDiv = div;
      }

      const tailNodes = Array.from(tailFrag.childNodes).filter((n) => !(
        n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR' && !n.nextSibling
      ));
      const firstTailNode = tailNodes[0] || null;
      if (tailNodes.length > 0) {
        tailNodes.forEach((n) => lastDiv.appendChild(n));
      } else if (!lastDiv.firstChild) {
        lastDiv.appendChild(document.createElement('br'));
      }

      const sel = window.getSelection();
      const caretRange = document.createRange();
      if (firstTailNode && firstTailNode.parentNode === lastDiv) {
        caretRange.setStartBefore(firstTailNode);
        caretRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(caretRange);
        ctx.state.savedRange = caretRange.cloneRange();
      } else {
        setCaretInside(lastDiv, true);
      }
    }

    ctx.updateStats();
    ctx.scheduleSave();
    pushHistorySnapshot({ immediate: true });
  }

  function moveCaretToEndOfEditor() {
    const editor = ctx.els.editor;
    const hasContent =
      editor.querySelector('.media-card, .slate-check') !== null ||
      editor.textContent.replace(/\u200B/g, '') !== '';
    if (!hasContent) return;

    const last = editor.lastElementChild;
    const lastIsEmptyBlock = last &&
      (last.tagName === 'DIV' || last.tagName === 'P') &&
      !last.classList.contains('media-card') &&
      !last.classList.contains('slate-check') &&
      last.textContent.replace(/\u200B/g, '') === '';
    if (lastIsEmptyBlock) {
      setCaretInside(last, false);
    } else {
      const line = makeEmptyLine();
      editor.appendChild(line);
      setCaretInside(line, false);
    }
  }

  function isEffectivelyEmptyEditor() {
    const editor = ctx.els.editor;
    return (
      editor.querySelectorAll('.media-card, .slate-check').length === 0 &&
      editor.textContent.replace(/\u200B/g, '') === '' &&
      editor.querySelectorAll('div, p').length <= 1 &&
      editor.querySelectorAll('br').length <= 1
    );
  }

  // ---------- Scratchpad MD Bridge Helpers ----------

  function applyScratchpadTaskToggle(lineIndex, nextState) {
    const editor = ctx.els.editor;
    let idx = 0;
    let found = null;
    let inInlineRun = false;

    for (const child of editor.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.nodeValue.replace(/\u200B/g, '')) {
          inInlineRun = true;
          if (idx === lineIndex) {
            found = { kind: 'inlineText', node: child };
            break;
          }
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList.contains('media-card')) {
          if (inInlineRun) { idx++; inInlineRun = false; }
          continue;
        }
        if (child.tagName === 'BR') {
          if (idx === lineIndex) {
            found = { kind: 'br', node: child };
            break;
          }
          idx++;
          inInlineRun = false;
          continue;
        }
        if (child.tagName === 'DIV' || child.tagName === 'P') {
          if (inInlineRun) { idx++; inInlineRun = false; }
          if (child.classList.contains('slate-check')) {
            if (idx === lineIndex) {
              found = { kind: 'check', el: child };
              break;
            }
            idx++;
          } else {
            const rawParts = (child.innerText || child.textContent || '').replace(/\u200B/g, '').replace(/\n$/, '').split('\n');
            if (lineIndex >= idx && lineIndex < idx + rawParts.length) {
              found = { kind: 'block', el: child };
              break;
            }
            idx += Math.max(1, rawParts.length);
          }
          continue;
        }
        inInlineRun = true;
      }
    }

    if (!found) return;
    pushHistorySnapshot({ immediate: true });
    if (found.kind === 'check') {
      const cb = found.el.querySelector('input[type="checkbox"]');
      if (cb) {
        cb.checked = nextState === 'done';
        cb.toggleAttribute('checked', cb.checked);
        found.el.classList.toggle('is-checked', cb.checked);
      }
    } else if (found.kind === 'block' || found.kind === 'inlineText') {
      const targetNode = found.kind === 'inlineText'
        ? found.node
        : Array.from(found.el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
      if (targetNode) {
        const mark = nextState === 'done' ? 'x' : nextState === 'doing' ? '/' : ' ';
        targetNode.nodeValue = targetNode.nodeValue.replace(/^(\s*(?:(?:[-*+]|\d+\.)\s+)?)\[[ xX\/~-]\]/, `$1[${mark}]`);
      }
    }
    ctx.updateStats();
    ctx.scheduleSave();
    pushHistorySnapshot({ immediate: true });
  }

  function applyRawTextToScratchpad(rawText) {
    const editor = ctx.els.editor;
    const pad = ctx.getActivePad();
    if (!pad || pad.kind === 'md' || editor.querySelector('.media-card')) return;
    pushHistorySnapshot({ immediate: true });
    const lines = String(rawText || '').split(/\r\n|\n|\r/);
    ctx.state.isHydrating = true;
    try {
      editor.innerHTML = '';
      lines.forEach((line) => {
        const task = line.match(/^\s*(?:[-*+]\s+)?\[([ xX\/])\](?:\s+(.*)|$)/);
        if (task) {
          const checked = task[1] === 'x' || task[1] === 'X';
          const frag = buildLinkifiedNodes(task[2] || '');
          const row = ctx.lists.createChecklistRow(Array.from(frag.childNodes));
          const cb = row.querySelector('input[type="checkbox"]');
          if (cb) {
            cb.checked = checked;
            cb.toggleAttribute('checked', checked);
            row.classList.toggle('is-checked', checked);
          }
          editor.appendChild(row);
        } else if (!line) {
          editor.appendChild(makeEmptyLine());
        } else {
          const div = document.createElement('div');
          div.appendChild(buildLinkifiedNodes(line));
          editor.appendChild(div);
        }
      });
      ctx.updateStats();
      ctx.lists.syncQuickFormatState();
    } finally {
      ctx.state.isHydrating = false;
    }
    ctx.scheduleSave();
    pushHistorySnapshot({ immediate: true });
  }

  window.SlateEditor = {
    init,
    serializeEditorHtml,
    applyEditorFragFromHtml,
    hydrateEditorHtml,
    extractLineTexts,
    getPlainTextExport,
    getEditorCursorPos,
    getEditorLineMap,
    getEditorTopVisibleLine,
    jumpToEditorLine,
    getPadHistory,
    computeEditorCaretOffset,
    restoreCaretOffset,
    ensureInitialHistory,
    pushHistorySnapshot,
    applyHistoryEntry,
    undoActivePad,
    redoActivePad,
    isRangeInsideEditor,
    getTargetRange,
    setCaretAfter,
    setCaretInside,
    makeEmptyLine,
    ensureEditableEdges,
    topLevelBlockForNode,
    buildLinkifiedNodes,
    insertPlainTextAtCaret,
    moveCaretToEndOfEditor,
    isEffectivelyEmptyEditor,
    applyScratchpadTaskToggle,
    applyRawTextToScratchpad
  };
})();
