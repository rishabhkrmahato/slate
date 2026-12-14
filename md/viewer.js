(() => {
  'use strict';

  const hasFS = typeof window.showOpenFilePicker === 'function';
  const SPLIT_MIN_WIDTH = 760;
  const MOBILE_TOC_MAX = 860;
  const RAW_DEBOUNCE_MS = 500;
  const MAX_MD_HISTORY = 30;

  let host = null;
  let els = {};
  let currentParsed = { html: '', headings: [], tasks: [], frontmatter: [] };
  let taskFilter = 'all';
  let rawTimer = null;
  let rawPendingPadId = null;
  let findQuery = '';
  let findHits = [];
  let findIdx = -1;
  let diskCheckBusy = false;
  let diskWriteBusy = false;
  let diskWriteQueuedPad = null;
  let tocRaf = 0;
  let rawTocLockUntil = 0;
  const mdHistory = new Map();
  let scrollSyncLock = null;
  let scrollSyncTimer = null;
  let scrollSyncRaf = 0;
  let syncEchoEl = null;
  let syncEchoUntil = 0;
  let splitAnchors = null;

  function cacheElements() {
    els = {
      btnMdMode: document.getElementById('btn-md-mode'),
      mdStage: document.getElementById('md-stage'),
      segView: document.getElementById('md-seg-view'),
      segSplit: document.getElementById('md-seg-split'),
      segRaw: document.getElementById('md-seg-raw'),
      btnOpen: document.getElementById('btn-md-open'),
      btnReconnect: document.getElementById('btn-md-reconnect'),
      btnToc: document.getElementById('btn-md-toc'),
      btnFind: document.getElementById('btn-md-find'),
      btnPrint: document.getElementById('btn-md-print'),
      fileStatus: document.getElementById('md-file-status'),
      taskBar: document.getElementById('md-task-bar'),
      taskFill: document.getElementById('md-task-fill'),
      taskCount: document.getElementById('md-task-count'),
      taskDoing: document.getElementById('md-task-doing'),
      taskFilterGroup: document.getElementById('md-task-filters'),
      findBar: document.getElementById('md-find-bar'),
      findInput: document.getElementById('md-find-input'),
      findCount: document.getElementById('md-find-count'),
      findPrev: document.getElementById('md-find-prev'),
      findNext: document.getElementById('md-find-next'),
      findClose: document.getElementById('md-find-close'),
      workspace: document.getElementById('md-workspace'),
      toc: document.getElementById('md-toc'),
      preview: document.getElementById('md-preview'),
      raw: document.getElementById('md-raw'),
      fileInput: document.getElementById('md-file-input')
    };
  }

  function isMdView() {
    return document.body.classList.contains('is-md-view');
  }

  function isFindOpen() {
    return Boolean(els.findBar && !els.findBar.hidden);
  }

  function isTocFloating() {
    return window.innerWidth <= MOBILE_TOC_MAX
      || Boolean(els.workspace?.classList.contains('is-split'))
      || (document.body.dataset.width === 'focus' && window.innerWidth <= 1379);
  }

  function isTocFloatingOpen() {
    return Boolean(els.toc && !els.toc.hidden && isTocFloating());
  }

  function getActiveScrollEl() {
    return els.workspace?.classList.contains('is-raw-only') ? els.raw : els.preview;
  }

  function onLayoutPrefsChanged({ closeFloatingToc = true } = {}) {
    splitAnchors = null;
    if (closeFloatingToc && els.toc && !els.toc.hidden && isTocFloating()) {
      closeToc();
    }
  }

  function closeToc() {
    if (!els.toc) return;
    els.toc.hidden = true;
    els.btnToc?.classList.remove('is-active');
  }

  function getActiveMdSource(pad) {
    if (!pad) return '';
    if (pad.kind === 'md') return pad.md || '';
    return window.SlateMarkdown.normalizeBareChecklistsForMd(host.getPlainTextExport());
  }

  function updateFileStatus(label, state = 'ok') {
    if (!els.fileStatus) return;
    els.fileStatus.textContent = label;
    els.fileStatus.dataset.sync = state;
  }

  async function refreshFileLinkUi(pad) {
    if (!pad || pad.kind !== 'md' || !pad.hasFileHandle || !hasFS) {
      if (els.btnReconnect) els.btnReconnect.hidden = true;
      updateFileStatus(pad?.kind === 'md' ? `${pad.title} (local)` : 'Scratchpad preview', 'idle');
      return;
    }

    const rec = await host.getHandle(pad.id);
    if (!rec?.handle) {
      if (els.btnReconnect) els.btnReconnect.hidden = true;
      updateFileStatus(`${pad.title} (local)`, 'idle');
      return;
    }

    const perm = await rec.handle.queryPermission({ mode: 'readwrite' });
    const needs = perm !== 'granted';
    if (els.btnReconnect) els.btnReconnect.hidden = !needs;
    updateFileStatus(needs ? `Reconnect · ${rec.name}` : `Synced · ${rec.name}`, needs ? 'warn' : 'ok');
    host.updateTabLinkState?.(pad.id, needs ? 'warn' : 'ok');
  }

  function applyLayoutMode(pad) {
    const canSplit = window.innerWidth >= SPLIT_MIN_WIDTH;
    const isMediaPad = pad?.kind !== 'md' && host.hasActiveMedia();
    let mode = pad?.viewMode || (pad?.kind === 'md' ? 'view' : 'editor');

    if (mode === 'editor' && pad?.kind === 'md') mode = 'view';
    if (mode === 'split' && !canSplit) mode = 'view';
    if (isMediaPad && (mode === 'split' || mode === 'raw')) mode = 'view';

    if (els.segSplit) {
      els.segSplit.hidden = !canSplit;
      els.segSplit.disabled = isMediaPad;
      els.segSplit.title = isMediaPad
        ? 'Media pad — view-only MD preview (media stays safe)'
        : 'Side-by-side Split view';
    }
    if (els.segRaw) {
      els.segRaw.disabled = false;
      els.segRaw.title = pad?.kind === 'md' ? 'Edit raw Markdown' : 'Return to Slate editor';
    }

    const active = mode === 'raw' ? 'raw' : mode === 'split' ? 'split' : 'view';
    const wasSplit = Boolean(els.workspace?.classList.contains('is-split'));
    els.segView?.classList.toggle('is-active', active === 'view');
    els.segSplit?.classList.toggle('is-active', active === 'split');
    els.segRaw?.classList.toggle('is-active', active === 'raw');

    if (els.workspace) {
      els.workspace.classList.toggle('is-split', active === 'split');
      els.workspace.classList.toggle('is-raw-only', active === 'raw');
    }
    if (els.preview) els.preview.hidden = active === 'raw';
    if (els.raw) {
      els.raw.hidden = active === 'view';
      if (!els.raw.hidden && document.activeElement !== els.raw) {
        const nextVal = getActiveMdSource(pad);
        if (els.raw.value !== nextVal) els.raw.value = nextVal;
      }
    }
    if (active === 'raw') {
      if (els.taskBar) els.taskBar.hidden = true;
      closeFind();
      if (els.btnFind) {
        els.btnFind.disabled = true;
        els.btnFind.title = 'Use Ctrl+F in Raw editor';
      }
    } else if (els.btnFind) {
      els.btnFind.disabled = false;
      els.btnFind.title = 'Find in Markdown (Ctrl+F)';
    }
    if (active === 'split' && !wasSplit) {
      closeToc();
    }
    host.updateCursorPos?.();
  }

  function renderTaskBarAndSectionBadges() {
    const tasks = currentParsed.tasks;
    if (!tasks.length) {
      if (els.taskBar) els.taskBar.hidden = true;
      return;
    }

    const isRawOnly = Boolean(els.workspace?.classList.contains('is-raw-only'));
    if (els.taskBar) els.taskBar.hidden = isRawOnly || tasks.length <= 1;
    if (tasks.length <= 1 && taskFilter !== 'all') {
      taskFilter = 'all';
    }
    const total = tasks.length;
    let done = 0;
    let doing = 0;
    const bySection = new Map();

    tasks.forEach((t) => {
      if (t.state === 'done') done++;
      else if (t.state === 'doing') doing++;
      if (t.sectionId) {
        const s = bySection.get(t.sectionId) || { done: 0, total: 0 };
        s.total++;
        if (t.state === 'done') s.done++;
        bySection.set(t.sectionId, s);
      }
    });

    const pct = Math.round((done / total) * 100);
    if (els.taskFill) {
      els.taskFill.style.width = `${pct}%`;
      els.taskFill.classList.toggle('is-complete', pct === 100);
    }
    if (els.taskCount) els.taskCount.textContent = `${done}/${total}`;
    if (els.taskDoing) {
      els.taskDoing.hidden = doing === 0;
      els.taskDoing.textContent = `${doing} doing`;
    }

    bySection.forEach((counts, secId) => {
      const h = els.preview?.querySelector(`#${CSS.escape(secId)}`);
      if (!h) return;
      const badge = document.createElement('span');
      badge.className = `md-h-badge${counts.done === counts.total ? ' is-complete' : ''}`;
      badge.textContent = `${counts.done}/${counts.total}`;
      h.appendChild(badge);
    });

    applyTaskFilter();
  }

  function applyTaskFilter() {
    if (!els.preview) return;
    els.taskFilterGroup?.querySelectorAll('[data-task-filter]').forEach((btn) => {
      const on = btn.dataset.taskFilter === taskFilter;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });

    const tasks = Array.from(els.preview.querySelectorAll('.md-task'));
    for (let i = tasks.length - 1; i >= 0; i--) {
      const li = tasks[i];
      const st = li.dataset.mdState || 'todo';
      const matches = taskFilter === 'all' || st === taskFilter;
      const hasVisibleChild = Boolean(li.querySelector('.md-task:not(.is-filtered-out)'));
      li.classList.toggle('is-filtered-out', !(matches || hasVisibleChild));
    }

    els.preview.querySelectorAll('ul.md-task-list, ol.md-task-list').forEach((list) => {
      const items = Array.from(list.children).filter((c) => c.tagName === 'LI');
      const visible = items.some((li) => !li.classList.contains('is-filtered-out'));
      list.classList.toggle('is-empty-group', items.length > 0 && !visible);
    });
  }

  function renderToc() {
    if (!els.toc) return;
    const headings = currentParsed.headings;
    if (!headings.length) {
      els.toc.innerHTML = '<div class="md-toc-empty">No headings</div>';
      return;
    }
    const minLevel = headings.reduce((m, h) => Math.min(m, h.level), 6);
    const frag = document.createDocumentFragment();
    headings.forEach((h) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'md-toc-item';
      btn.dataset.targetId = h.id;
      btn.dataset.line = String(h.line);
      btn.style.paddingLeft = `${10 + Math.max(0, h.level - minLevel) * 12}px`;
      btn.textContent = h.text;
      frag.appendChild(btn);
    });
    els.toc.innerHTML = '';
    els.toc.appendChild(frag);
    updateActiveTocHeading(els.workspace?.classList.contains('is-raw-only') ? 'raw-caret' : 'preview');
  }

  function updateActiveTocHeading(source = 'preview') {
    if (!els.toc || els.toc.hidden) return;
    const items = Array.from(els.toc.querySelectorAll('.md-toc-item'));
    if (!items.length || !currentParsed.headings.length) return;

    if (els.workspace?.classList.contains('is-raw-only') && els.raw) {
      if (source === 'raw-scroll' && Date.now() < rawTocLockUntil) return;
      const { line, totalLines } = getRawCursorPos();
      let curLine = Math.max(0, line - 1);
      if (source === 'raw-scroll') {
        const maxScroll = Math.max(0, els.raw.scrollHeight - els.raw.clientHeight);
        if (els.raw.scrollTop <= 8) {
          curLine = 0;
        } else if (maxScroll > 0 && els.raw.scrollTop >= maxScroll - 4) {
          curLine = totalLines;
        } else {
          curLine = Math.floor(((els.raw.scrollTop + 32) / Math.max(1, els.raw.scrollHeight)) * totalLines);
        }
      }
      let activeId = currentParsed.headings[0].id;
      for (const h of currentParsed.headings) {
        if (h.line <= curLine) activeId = h.id;
        else break;
      }
      items.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.targetId === activeId));
      return;
    }

    if (!els.preview) return;
    const topThreshold = els.preview.getBoundingClientRect().top + 72;
    let activeId = items[0].dataset.targetId;
    for (const h of currentParsed.headings) {
      const el = els.preview.querySelector(`#${CSS.escape(h.id)}`);
      if (el && el.getBoundingClientRect().top <= topThreshold) {
        activeId = h.id;
      }
    }
    items.forEach((btn) => btn.classList.toggle('is-active', btn.dataset.targetId === activeId));
  }

  function updateMdStats(pad, src) {
    if (pad?.kind === 'md') {
      const lines = src ? src.split(/\r\n|\n|\r/).length : 0;
      const words = src.trim() ? src.trim().split(/\s+/).length : 0;
      host.updateStatsOverride?.(`${lines} lines · ${words} words · ${src.length} chars · MD`);
      host.updateCursorPos?.();
    } else {
      host.updateStats?.();
    }
  }

  function refreshRawOnlyMeta(pad, nextText) {
    if (pad.viewMode !== 'raw' || !window.SlateMarkdown) return;
    currentParsed = window.SlateMarkdown.parse(nextText);
    if (els.toc && !els.toc.hidden) renderToc();
    if (pad.kind === 'md') updateMdStats(pad, nextText);
  }

  function renderPreview(pad, { preserveScroll = true, popLine = null } = {}) {
    if (!els.preview || !window.SlateMarkdown) return;
    const prevTop = preserveScroll && els.preview ? els.preview.scrollTop : 0;
    const src = getActiveMdSource(pad);
    currentParsed = window.SlateMarkdown.parse(src);
    splitAnchors = null;

    els.preview.innerHTML = currentParsed.html || '<p class="md-empty-hint">Empty Markdown document — switch to <strong>Raw</strong> or <strong>Split</strong> to write.</p>';
    if (popLine !== null && popLine !== undefined) {
      const popCb = els.preview.querySelector(`.md-task[data-md-line="${popLine}"] > .md-task-cb`);
      if (popCb) {
        popCb.classList.add('is-pop');
        popCb.addEventListener('animationend', () => {
          popCb.classList.remove('is-pop');
        }, { once: true });
      }
    }
    renderTaskBarAndSectionBadges();
    renderToc();
    if (isFindOpen() && findQuery) applyFindHighlights();
    if (preserveScroll && els.preview) els.preview.scrollTop = prevTop;
    updateMdStats(pad, src);
  }

  function refreshPreview() {
    const pad = host.getActivePad();
    if (!pad) return;
    if (els.raw && !els.raw.hidden && document.activeElement !== els.raw) {
      const rawTop = els.raw.scrollTop;
      els.raw.value = getActiveMdSource(pad);
      els.raw.scrollTop = rawTop;
    }
    renderPreview(pad, { preserveScroll: true });
  }

  function syncTopbarPill(active) {
    if (!els.btnMdMode) return;
    els.btnMdMode.classList.toggle('is-alt', active);
    els.btnMdMode.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  async function syncForActivePad(pad, { anchorLine = null } = {}) {
    if (!pad) return;
    const enterMd = pad.kind === 'md' || (pad.viewMode && pad.viewMode !== 'editor');
    document.body.classList.toggle('is-md-view', enterMd);
    syncTopbarPill(enterMd);

    if (els.mdStage) els.mdStage.hidden = !enterMd;
    const editorEl = document.getElementById('editor');
    if (editorEl) editorEl.hidden = enterMd;

    if (!enterMd) {
      if (isTocFloating()) closeToc();
      closeFind();
      host.updateStats?.();
      if (anchorLine !== null) {
        host.jumpToEditorLine?.(anchorLine, { behavior: 'auto', align: 'top', focus: true });
      }
      host.updateCursorPos?.();
      host.resetScrollPill?.();
      return;
    }

    if (isTocFloating()) closeToc();
    if (els.preview) els.preview.scrollTop = 0;
    if (els.raw) {
      els.raw.value = getActiveMdSource(pad);
      els.raw.setSelectionRange(0, 0);
      els.raw.scrollTop = 0;
    }
    applyLayoutMode(pad);
    if (els.raw && !els.raw.hidden) {
      els.raw.scrollTop = 0;
    }
    renderPreview(pad, { preserveScroll: false });
    if (anchorLine !== null) {
      const mode = pad.viewMode === 'raw' ? 'raw' : pad.viewMode === 'split' ? 'split' : 'view';
      if (mode === 'view') {
        scrollPreviewToLine(anchorLine);
        updateActiveTocHeading('preview');
      } else if (mode === 'raw') {
        jumpToRawLine(anchorLine, { behavior: 'auto', align: 'top' });
      } else if (mode === 'split') {
        scrollPreviewToLine(anchorLine);
        jumpToRawLine(anchorLine, { behavior: 'auto', align: 'top' });
      }
    }
    await refreshFileLinkUi(pad);
    host.updateCursorPos?.();
    if (pad.kind === 'md' && pad.hasFileHandle) {
      checkExternalDiskChanges();
    }
    host.resetScrollPill?.();
  }

  function isSyncEcho(el) {
    if (!isMdView() || !els.workspace?.classList.contains('is-split')) return false;
    if (scrollSyncLock === 'raw' && el === els.preview) return true;
    if (scrollSyncLock === 'preview' && el === els.raw) return true;
    return syncEchoEl === el && Date.now() <= syncEchoUntil;
  }

  function getSplitAnchors() {
    if (splitAnchors) return splitAnchors;
    const totalLines = Math.max(1, getRawCursorPos().totalLines);
    const maxTop = Math.max(0, els.preview.scrollHeight - els.preview.clientHeight);
    const pRect = els.preview.getBoundingClientRect();
    const pts = [{ line: 0, top: 0 }];
    let lastLine = 0;
    els.preview.querySelectorAll('[data-md-line]').forEach((el) => {
      const line = Number(el.dataset.mdLine);
      if (Number.isNaN(line) || line <= lastLine) return;
      const top = Math.min(maxTop, Math.max(0, el.getBoundingClientRect().top - pRect.top + els.preview.scrollTop));
      if (top < maxTop && top >= pts[pts.length - 1].top) {
        pts.push({ line, top });
        lastLine = line;
      }
    });
    if (pts[pts.length - 1].line < totalLines - 1) pts.push({ line: totalLines - 1, top: maxTop });
    splitAnchors = { pts, totalLines: Math.max(1, totalLines - 1), maxTop };
    return splitAnchors;
  }

  function syncSplitScroll(source) {
    if (!isMdView() || !els.workspace?.classList.contains('is-split')) return;
    if (scrollSyncLock && scrollSyncLock !== source) return;
    if (!els.raw || !els.preview) return;

    scrollSyncLock = source;
    clearTimeout(scrollSyncTimer);
    scrollSyncTimer = setTimeout(() => {
      scrollSyncLock = null;
    }, 120);

    cancelAnimationFrame(scrollSyncRaf);
    scrollSyncRaf = requestAnimationFrame(() => {
      if (!els.workspace?.classList.contains('is-split')) return;
      const { pts, totalLines, maxTop } = getSplitAnchors();
      const dst = source === 'raw' ? els.preview : els.raw;
      let nextTop = 0;

      if (source === 'raw') {
        const rawMax = Math.max(0, els.raw.scrollHeight - els.raw.clientHeight);
        if (rawMax <= 0) {
          nextTop = 0;
        } else if (els.raw.scrollTop >= rawMax - 1) {
          nextTop = maxTop;
        } else {
          const rawLine = (els.raw.scrollTop / rawMax) * totalLines;
          let a = pts[0];
          let b = pts[pts.length - 1];
          for (let i = 0; i < pts.length - 1; i++) {
            if (rawLine >= pts[i].line && rawLine <= pts[i + 1].line) {
              a = pts[i];
              b = pts[i + 1];
              break;
            }
          }
          const span = Math.max(1, b.line - a.line);
          const t = Math.min(1, Math.max(0, (rawLine - a.line) / span));
          nextTop = Math.round(a.top + t * (b.top - a.top));
        }
      } else {
        const pTop = els.preview.scrollTop;
        const rawMax = Math.max(0, els.raw.scrollHeight - els.raw.clientHeight);
        if (maxTop <= 0) {
          nextTop = 0;
        } else if (pTop >= maxTop - 1) {
          nextTop = rawMax;
        } else {
          let a = pts[0];
          let b = pts[pts.length - 1];
          for (let i = 0; i < pts.length - 1; i++) {
            if (pTop >= pts[i].top && pTop <= pts[i + 1].top) {
              a = pts[i];
              b = pts[i + 1];
              break;
            }
          }
          const span = b.top - a.top;
          const t = span > 0 ? Math.min(1, Math.max(0, (pTop - a.top) / span)) : 0;
          const line = a.line + t * (b.line - a.line);
          nextTop = Math.round((line / totalLines) * rawMax);
        }
      }

      if (Math.abs(dst.scrollTop - nextTop) >= 1) {
        const before = dst.scrollTop;
        dst.scrollTop = nextTop;
        if (dst.scrollTop !== before) {
          syncEchoEl = dst;
          syncEchoUntil = Date.now() + 140;
        }
      }
    });
  }

  async function commitRawTextChange(pad, nextText, { clearScratchpadIndicator = false } = {}) {
    const isCurrent = host.getActivePad()?.id === pad.id;
    if (pad.kind === 'md') {
      if (nextText !== (pad.md || '')) {
        pushMdSnapshot(pad.id, pad.md || '');
        pad.md = nextText;
        pushMdSnapshot(pad.id, pad.md);
        pad.updatedAt = Date.now();
        if (isCurrent) {
          host.setActivePadUpdatedAt?.(pad.updatedAt);
          if (pad.viewMode === 'split') renderPreview(pad);
          else if (pad.viewMode === 'raw') refreshRawOnlyMeta(pad, nextText);
        }
        return await persistMdPadAndDisk(pad);
      }
      host.setSaveIndicator(false);
    } else if (isCurrent) {
      await host.applyRawTextToScratchpad(nextText);
      if (pad.viewMode === 'split') renderPreview(pad);
      else if (pad.viewMode === 'raw') refreshRawOnlyMeta(pad, nextText);
      if (clearScratchpadIndicator) host.setSaveIndicator(false);
    }
    return false;
  }

  async function flushRawPending() {
    if (!rawTimer) return false;
    clearTimeout(rawTimer);
    rawTimer = null;
    const targetId = rawPendingPadId;
    rawPendingPadId = null;

    const pad = (targetId ? host.getPads().find((p) => p.id === targetId) : null) || host.getActivePad();
    if (!pad || !els.raw || els.raw.hidden) return false;
    return await commitRawTextChange(pad, els.raw.value, { clearScratchpadIndicator: true });
  }

  function captureAnchorLine(prevMode) {
    if (prevMode === 'raw') {
      if (!els.raw || els.raw.scrollTop <= 8) return 1;
      const { totalLines } = getRawCursorPos();
      const est = Math.floor((els.raw.scrollTop / Math.max(1, els.raw.scrollHeight)) * totalLines) + 1;
      return Math.max(1, Math.min(totalLines, est));
    }
    if (!els.preview || els.preview.scrollTop <= 12) return 1;
    const threshold = els.preview.getBoundingClientRect().top + 12;
    const blocks = els.preview.querySelectorAll('[data-md-line]');
    if (!blocks.length) return 1;
    let match = null;
    for (const el of blocks) {
      const r = el.getBoundingClientRect();
      if (r.bottom > threshold) {
        match = el;
        if (r.top >= threshold || !el.querySelector('[data-md-line]')) break;
      }
    }
    if (!match) match = blocks[blocks.length - 1];
    const line = Number(match.dataset.mdLine);
    return Number.isNaN(line) ? 1 : line + 1;
  }

  function scrollPreviewToLine(lineNum) {
    if (!els.preview) return;
    if (lineNum <= 1) {
      els.preview.scrollTop = 0;
      return;
    }
    const blocks = els.preview.querySelectorAll('[data-md-line]');
    if (!blocks.length) {
      els.preview.scrollTop = 0;
      return;
    }
    let target = null;
    for (const el of blocks) {
      if (Number(el.dataset.mdLine) + 1 >= lineNum) {
        target = el;
        break;
      }
    }
    if (!target) target = blocks[blocks.length - 1];
    const delta = target.getBoundingClientRect().top - (els.preview.getBoundingClientRect().top + 16);
    els.preview.scrollTop = Math.max(0, els.preview.scrollTop + delta);
  }

  async function setViewMode(mode) {
    await flushRawPending();
    const pad = host.getActivePad();
    if (!pad) return;
    if (pad.kind !== 'md' && host.hasActiveMedia() && mode === 'split') {
      host.showToast('Media pad — view-only MD preview (media stays safe)');
      return;
    }
    const prevMode = els.workspace?.classList.contains('is-raw-only')
      ? 'raw'
      : els.workspace?.classList.contains('is-split')
        ? 'split'
        : 'view';
    const anchorLine = captureAnchorLine(prevMode);

    if (mode === 'raw' && pad.kind !== 'md') {
      pad.viewMode = 'editor';
      pad.updatedAt = Date.now();
      await host.savePad(pad);
      await syncForActivePad(pad, { anchorLine });
      return;
    }

    scrollSyncLock = 'mode-switch';
    clearTimeout(scrollSyncTimer);
    scrollSyncTimer = setTimeout(() => {
      if (scrollSyncLock === 'mode-switch') scrollSyncLock = null;
    }, 180);

    pad.viewMode = mode;
    pad.updatedAt = Date.now();
    await host.savePad(pad);
    applyLayoutMode(pad);
    if (mode !== 'raw') renderPreview(pad, { preserveScroll: false });

    if (mode === 'view') {
      scrollPreviewToLine(anchorLine);
      updateActiveTocHeading('preview');
    } else if (mode === 'raw') {
      jumpToRawLine(anchorLine, { behavior: 'auto', align: 'top' });
    } else if (mode === 'split') {
      scrollPreviewToLine(anchorLine);
      jumpToRawLine(anchorLine, { behavior: 'auto', align: 'top' });
    }
    host.resetScrollPill?.();
  }

  async function toggleMdMode() {
    await flushRawPending();
    const pad = host.getActivePad();
    if (!pad) return;
    if (pad.kind === 'md') {
      const next = pad.viewMode === 'raw' ? 'view' : 'raw';
      await setViewMode(next);
      return;
    }
    const entering = !isMdView();
    let anchorLine = 1;
    if (entering) {
      anchorLine = host.getEditorTopVisibleLine?.() || 1;
    } else {
      const prevMode = els.workspace?.classList.contains('is-raw-only')
        ? 'raw'
        : els.workspace?.classList.contains('is-split')
          ? 'split'
          : 'view';
      anchorLine = captureAnchorLine(prevMode);
    }
    pad.viewMode = entering ? 'view' : 'editor';
    pad.updatedAt = Date.now();
    await host.savePad(pad);
    await syncForActivePad(pad, { anchorLine });
  }

  function getMdHistory(padId) {
    let entry = mdHistory.get(padId);
    if (!entry) {
      entry = { stack: [], index: -1 };
      mdHistory.set(padId, entry);
    }
    return entry;
  }

  function pushMdSnapshot(padId, mdText) {
    const entry = getMdHistory(padId);
    const top = entry.index >= 0 ? entry.stack[entry.index] : null;
    if (top === mdText) return;
    if (entry.index < entry.stack.length - 1) {
      entry.stack.length = entry.index + 1;
    }
    entry.stack.push(mdText);
    while (entry.stack.length > MAX_MD_HISTORY) {
      entry.stack.shift();
    }
    entry.index = entry.stack.length - 1;
  }

  async function commitTaskToggle(lineIndex, nextState) {
    const pad = host.getActivePad();
    if (!pad) return;
    const popLine = nextState === 'done' ? lineIndex : null;

    if (pad.kind !== 'md') {
      await host.applyScratchpadTaskToggle(lineIndex, nextState);
      renderPreview(pad, { popLine });
      return;
    }

    const prevMd = pad.md || '';
    const nextMd = window.SlateMarkdown.patchTaskLine(prevMd, lineIndex, nextState);
    if (nextMd === prevMd) return;

    pushMdSnapshot(pad.id, prevMd);
    pad.md = nextMd;
    pushMdSnapshot(pad.id, pad.md);
    pad.updatedAt = Date.now();
    host.setActivePadUpdatedAt?.(pad.updatedAt);
    if (els.raw && !els.raw.hidden) {
      const rawTop = els.raw.scrollTop;
      els.raw.value = pad.md;
      els.raw.scrollTop = rawTop;
    }
    renderPreview(pad, { popLine });
    await persistMdPadAndDisk(pad);
  }

  async function undoMdTask() {
    await flushRawPending();
    const pad = host.getActivePad();
    if (!pad || pad.kind !== 'md') return;
    const entry = mdHistory.get(pad.id);
    if (!entry || entry.index <= 0) return;
    if (entry.stack[entry.index] !== (pad.md || '')) {
      pushMdSnapshot(pad.id, pad.md || '');
    }
    if (entry.index <= 0) return;
    entry.index--;
    pad.md = entry.stack[entry.index];
    pad.updatedAt = Date.now();
    host.setActivePadUpdatedAt?.(pad.updatedAt);
    if (els.raw && !els.raw.hidden) {
      const rawTop = els.raw.scrollTop;
      els.raw.value = pad.md;
      els.raw.scrollTop = rawTop;
    }
    renderPreview(pad, { preserveScroll: true });
    await persistMdPadAndDisk(pad);
  }

  async function redoMdTask() {
    await flushRawPending();
    const pad = host.getActivePad();
    if (!pad || pad.kind !== 'md') return;
    const entry = mdHistory.get(pad.id);
    if (!entry || entry.index >= entry.stack.length - 1) return;
    entry.index++;
    pad.md = entry.stack[entry.index];
    pad.updatedAt = Date.now();
    host.setActivePadUpdatedAt?.(pad.updatedAt);
    if (els.raw && !els.raw.hidden) {
      const rawTop = els.raw.scrollTop;
      els.raw.value = pad.md;
      els.raw.scrollTop = rawTop;
    }
    renderPreview(pad, { preserveScroll: true });
    await persistMdPadAndDisk(pad);
  }

  async function persistMdPadAndDisk(pad) {
    host.setSaveIndicator(true);
    await host.savePad(pad);
    host.broadcastSync?.(pad.id, pad.updatedAt, 'save');
    if (pad.hasFileHandle && hasFS) {
      const res = await writePadToHandle(pad);
      return Boolean(res?.ok);
    }
    host.setSaveIndicator(false);
    return false;
  }

  async function writePadToHandle(pad) {
    if (diskWriteBusy) {
      diskWriteQueuedPad = pad;
      return { ok: false };
    }
    diskWriteBusy = true;
    let result = { ok: false };
    try {
      const rec = await host.getHandle(pad.id);
      if (!rec?.handle) {
        host.setSaveIndicator(false);
        return { ok: false };
      }

      const perm = await rec.handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') {
        if (els.btnReconnect) els.btnReconnect.hidden = false;
        updateFileStatus(`Reconnect · ${rec.name}`, 'warn');
        host.updateTabLinkState?.(pad.id, 'warn');
        host.setSaveIndicator(false);
        return { ok: false, needsPermission: true };
      }

      try {
        const diskFile = await rec.handle.getFile();
        if (rec.lastModified && diskFile.lastModified > rec.lastModified) {
          const diskText = await diskFile.text();
          pad.md = diskText;
          pad.updatedAt = Date.now();
          host.setActivePadUpdatedAt?.(pad.updatedAt);
          rec.lastModified = diskFile.lastModified;
          await host.putHandle(rec);
          await host.savePad(pad);
          if (els.raw && !els.raw.hidden && host.getActivePad()?.id === pad.id) els.raw.value = diskText;
          if (host.getActivePad()?.id === pad.id) renderPreview(pad);
          host.setSaveIndicator(false);
          host.showToast('Updated externally — reloaded from disk');
          return { ok: false };
        }

        const writable = await rec.handle.createWritable();
        await writable.write(pad.md || '');
        await writable.close();

        const updatedFile = await rec.handle.getFile();
        rec.lastModified = updatedFile.lastModified;
        await host.putHandle(rec);
        updateFileStatus(`Synced · ${rec.name}`, 'ok');
        host.updateTabLinkState?.(pad.id, 'ok');
        host.pulseTabFileDot?.(pad.id);
        host.setSaveIndicator(false);
        result = { ok: true, name: rec.name };
      } catch {
        host.setSaveIndicator(false);
        host.showToast('Could not write .md file to disk');
        result = { ok: false };
      }
    } finally {
      diskWriteBusy = false;
      const queued = diskWriteQueuedPad;
      diskWriteQueuedPad = null;
      if (queued) {
        await writePadToHandle(queued);
      }
    }
    return result;
  }

  async function saveToDiskNow() {
    const flushedToDisk = await flushRawPending();
    const pad = host.getActivePad();
    if (!pad || pad.kind !== 'md') return false;
    if (els.raw && !els.raw.hidden && els.raw.value !== pad.md) {
      pushMdSnapshot(pad.id, pad.md || '');
      pad.md = els.raw.value;
      pushMdSnapshot(pad.id, pad.md);
      pad.updatedAt = Date.now();
      await host.savePad(pad);
    }
    if (pad.hasFileHandle && hasFS) {
      if (flushedToDisk) {
        const rec = await host.getHandle(pad.id);
        const diskName = rec?.name || pad.title;
        host.showToast(`Saved ${diskName} to disk`);
        return true;
      }
      let res = await writePadToHandle(pad);
      if (!res?.ok && res?.needsPermission && await reconnectDisk()) {
        res = await writePadToHandle(pad);
      }
      if (res?.ok) {
        const diskName = res.name || pad.title;
        host.showToast(`Saved ${diskName} to disk`);
        return true;
      }
      return false;
    }
    return false;
  }

  async function checkExternalDiskChanges() {
    if (diskCheckBusy || !hasFS) return;
    const pad = host.getActivePad();
    if (!pad || pad.kind !== 'md' || !pad.hasFileHandle) return;
    diskCheckBusy = true;
    try {
      const rec = await host.getHandle(pad.id);
      if (!rec?.handle) return;
      const perm = await rec.handle.queryPermission({ mode: 'read' });
      if (perm !== 'granted') {
        await refreshFileLinkUi(pad);
        return;
      }
      const diskFile = await rec.handle.getFile();
      if (rec.lastModified && diskFile.lastModified > rec.lastModified) {
        const diskText = await diskFile.text();
        rec.lastModified = diskFile.lastModified;
        await host.putHandle(rec);
        if (diskText !== (pad.md || '')) {
          pad.md = diskText;
          pad.updatedAt = Date.now();
          host.setActivePadUpdatedAt?.(pad.updatedAt);
          await host.savePad(pad);
          if (els.raw && !els.raw.hidden) els.raw.value = diskText;
          if (isMdView()) renderPreview(pad);
          host.showToast('Synced external changes');
        }
      }
    } catch {
      // Ignore transient file access errors on focus
    } finally {
      diskCheckBusy = false;
    }
  }

  async function reconnectDisk() {
    const pad = host.getActivePad();
    if (!pad || !hasFS) return false;
    const rec = await host.getHandle(pad.id);
    if (!rec?.handle) return false;
    try {
      const perm = await rec.handle.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        await refreshFileLinkUi(pad);
        await checkExternalDiskChanges();
        host.showToast(`Reconnected ${rec.name}`);
        return true;
      }
    } catch {
      host.showToast('Disk permission denied');
    }
    return false;
  }

  async function openLocalHandle(handle, { replacePadId = null } = {}) {
    if (!handle || handle.kind !== 'file') return;

    // Reuse existing tab if same handle already open
    for (const p of host.getPads()) {
      if (p.kind !== 'md' || !p.hasFileHandle) continue;
      const existing = await host.getHandle(p.id);
      if (existing?.handle && typeof existing.handle.isSameEntry === 'function') {
        try {
          if (await existing.handle.isSameEntry(handle)) {
            await host.switchPad(p.id);
            await checkExternalDiskChanges();
            return;
          }
        } catch {
          // Continue checking other pads
        }
      }
    }

    let rwPerm = 'prompt';
    try {
      rwPerm = await handle.queryPermission({ mode: 'readwrite' });
      if (rwPerm === 'prompt') {
        rwPerm = await handle.requestPermission({ mode: 'readwrite' });
      }
    } catch {
      rwPerm = await handle.queryPermission({ mode: 'read' }).catch(() => 'prompt');
    }

    const file = await handle.getFile();
    const mdText = await file.text();
    await host.openFilePad({
      title: file.name,
      md: mdText,
      handle,
      lastModified: file.lastModified,
      replacePadId
    });
    if (rwPerm !== 'granted') {
      const active = host.getActivePad();
      if (active) await refreshFileLinkUi(active);
    }
  }

  async function openLocalFileDialog() {
    if (hasFS) {
      try {
        const [handle] = await window.showOpenFilePicker({
          multiple: false,
          types: [{
            description: 'Markdown Documents',
            accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.md'] }
          }]
        });
        if (handle) await openLocalHandle(handle);
      } catch (err) {
        if (err?.name !== 'AbortError') host.showToast('Could not open .md file');
      }
    } else {
      els.fileInput?.click();
    }
  }

  async function handleInputFile(file, { replacePadId = null } = {}) {
    if (!file) return;
    const text = await file.text();
    await host.openFilePad({
      title: file.name || 'Imported.md',
      md: text,
      handle: null,
      lastModified: file.lastModified || Date.now(),
      replacePadId
    });
  }

  // ---------- Find in Preview ----------

  function clearFindMarks() {
    if (!els.preview) return;
    els.preview.querySelectorAll('mark.md-hit').forEach((m) => {
      const parent = m.parentNode;
      if (parent) {
        parent.replaceChild(document.createTextNode(m.textContent || ''), m);
        parent.normalize();
      }
    });
    findHits = [];
    findIdx = -1;
  }

  function applyFindHighlights() {
    clearFindMarks();
    const q = findQuery.trim();
    if (!q || !els.preview) {
      if (els.findCount) els.findCount.textContent = '0/0';
      return;
    }

    const lowerQ = q.toLowerCase();
    const walker = document.createTreeWalker(els.preview, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || parent.closest('.md-code-copy, .md-doing-btn, .md-anchor, .md-h-badge')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue.toLowerCase().includes(lowerQ)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      }
    });

    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);

    nodes.forEach((textNode) => {
      const val = textNode.nodeValue;
      const lower = val.toLowerCase();
      const frag = document.createDocumentFragment();
      let pos = 0;
      let hitPos;
      while ((hitPos = lower.indexOf(lowerQ, pos)) !== -1) {
        if (hitPos > pos) frag.appendChild(document.createTextNode(val.slice(pos, hitPos)));
        const mark = document.createElement('mark');
        mark.className = 'md-hit';
        mark.textContent = val.slice(hitPos, hitPos + q.length);
        frag.appendChild(mark);
        findHits.push(mark);
        pos = hitPos + q.length;
      }
      if (pos < val.length) frag.appendChild(document.createTextNode(val.slice(pos)));
      textNode.parentNode.replaceChild(frag, textNode);
    });

    if (findHits.length) {
      jumpFindHit(0);
    } else if (els.findCount) {
      els.findCount.textContent = '0/0';
    }
  }

  function jumpFindHit(nextIdx) {
    if (!findHits.length) {
      if (els.findCount) els.findCount.textContent = '0/0';
      return;
    }
    if (findHits[findIdx]) findHits[findIdx].classList.remove('is-current');
    findIdx = (nextIdx + findHits.length) % findHits.length;
    const hit = findHits[findIdx];
    hit.classList.add('is-current');
    hit.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (els.findCount) els.findCount.textContent = `${findIdx + 1}/${findHits.length}`;
  }

  function focusFind() {
    if (!els.findBar) return;
    els.findBar.hidden = false;
    els.btnFind?.classList.add('is-active');
    els.findInput?.focus();
    els.findInput?.select();
    if (findQuery) applyFindHighlights();
  }

  function closeFind() {
    if (!els.findBar || els.findBar.hidden) return;
    els.findBar.hidden = true;
    els.btnFind?.classList.remove('is-active');
    clearFindMarks();
  }

  function getHtmlForExport(pad) {
    const src = getActiveMdSource(pad);
    const parsed = window.SlateMarkdown.parse(src);
    return parsed.html;
  }

  function bindMdEvents() {
    if (els.btnOpen) {
      els.btnOpen.textContent = hasFS ? 'Open .md' : 'Import .md';
      els.btnOpen.addEventListener('click', openLocalFileDialog);
    }

    els.fileInput?.addEventListener('change', async () => {
      const f = els.fileInput.files?.[0];
      els.fileInput.value = '';
      if (f) await handleInputFile(f);
    });

    els.btnReconnect?.addEventListener('click', reconnectDisk);
    els.segView?.addEventListener('click', () => setViewMode('view'));
    els.segSplit?.addEventListener('click', () => setViewMode('split'));
    els.segRaw?.addEventListener('click', () => setViewMode('raw'));

    els.btnToc?.addEventListener('click', () => {
      if (!els.toc) return;
      const nextHidden = !els.toc.hidden;
      els.toc.hidden = nextHidden;
      els.btnToc.classList.toggle('is-active', !nextHidden);
      if (!nextHidden) {
        renderToc();
      }
    });

    els.toc?.addEventListener('click', (e) => {
      const btn = e.target.closest('.md-toc-item');
      if (!btn) return;
      if (els.workspace?.classList.contains('is-raw-only')) {
        const line = Number(btn.dataset.line);
        if (!Number.isNaN(line)) {
          jumpToRawLine(line + 1, { behavior: 'smooth', align: 'top' });
        }
      } else if (els.preview) {
        const target = els.preview.querySelector(`#${CSS.escape(btn.dataset.targetId)}`);
        if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
      if (isTocFloating()) {
        closeToc();
      }
    });

    document.addEventListener('click', (e) => {
      if (!isTocFloatingOpen()) return;
      if (e.target.closest('#md-toc, #btn-md-toc')) return;
      closeToc();
    });

    els.btnFind?.addEventListener('click', () => {
      if (isFindOpen()) closeFind();
      else focusFind();
    });
    els.findInput?.addEventListener('input', () => {
      findQuery = els.findInput.value;
      applyFindHighlights();
    });
    els.findInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        jumpFindHit(e.shiftKey ? findIdx - 1 : findIdx + 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeFind();
      }
    });
    els.findPrev?.addEventListener('click', () => jumpFindHit(findIdx - 1));
    els.findNext?.addEventListener('click', () => jumpFindHit(findIdx + 1));
    els.findClose?.addEventListener('click', closeFind);

    els.btnPrint?.addEventListener('click', printDocument);

    els.taskFilterGroup?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-task-filter]');
      if (!btn) return;
      taskFilter = btn.dataset.taskFilter;
      applyTaskFilter();
    });

    els.preview?.addEventListener('change', async (e) => {
      const cb = e.target.closest('.md-task-cb');
      if (!cb) return;
      const li = cb.closest('.md-task');
      if (!li) return;
      const lineIdx = Number(li.dataset.mdLine);
      if (Number.isNaN(lineIdx)) return;
      await commitTaskToggle(lineIdx, cb.checked ? 'done' : 'todo');
    });

    els.preview?.addEventListener('click', async (e) => {
      const doingBtn = e.target.closest('[data-md-doing]');
      if (doingBtn) {
        const li = doingBtn.closest('.md-task');
        if (!li) return;
        const lineIdx = Number(li.dataset.mdLine);
        const curState = li.dataset.mdState;
        await commitTaskToggle(lineIdx, curState === 'doing' ? 'todo' : 'doing');
        return;
      }

      const copyBtn = e.target.closest('[data-md-copy-code]');
      if (copyBtn) {
        const codeEl = copyBtn.closest('.md-code-wrap')?.querySelector('pre > code');
        if (!codeEl) return;
        try {
          await navigator.clipboard.writeText(codeEl.textContent || '');
          copyBtn.textContent = 'Copied';
          copyBtn.classList.add('is-copied');
          setTimeout(() => {
            copyBtn.textContent = 'Copy';
            copyBtn.classList.remove('is-copied');
          }, 1200);
        } catch {
          host.showToast('Copy failed');
        }
        return;
      }

      const img = e.target.closest('.md-img');
      if (img && img.src) {
        host.openLightbox(img.src, img.alt || 'Markdown image');
      }
    });

    // Raw textarea editing + Tab 2-space indent
    els.raw?.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        const start = els.raw.selectionStart;
        const end = els.raw.selectionEnd;
        const val = els.raw.value;
        els.raw.value = val.slice(0, start) + '  ' + val.slice(end);
        els.raw.selectionStart = els.raw.selectionEnd = start + 2;
        els.raw.dispatchEvent(new Event('input'));
      }
    });

    els.raw?.addEventListener('input', () => {
      host.updateCursorPos?.();
      const pad = host.getActivePad();
      if (!pad) return;
      const nextText = els.raw.value;
      host.setSaveIndicator(true);
      clearTimeout(rawTimer);
      rawPendingPadId = pad.id;
      rawTimer = setTimeout(async () => {
        rawTimer = null;
        rawPendingPadId = null;
        await commitRawTextChange(pad, nextText);
      }, RAW_DEBOUNCE_MS);
    });

    const syncRawCaretUi = () => {
      host.updateCursorPos?.();
      if (els.workspace?.classList.contains('is-raw-only') && els.toc && !els.toc.hidden) {
        updateActiveTocHeading('raw-caret');
      }
    };
    els.raw?.addEventListener('keyup', syncRawCaretUi);
    els.raw?.addEventListener('click', syncRawCaretUi);
    els.raw?.addEventListener('focus', syncRawCaretUi);

    const clearRawTocLock = () => { rawTocLockUntil = 0; };
    els.raw?.addEventListener('wheel', clearRawTocLock, { passive: true });
    els.raw?.addEventListener('touchstart', clearRawTocLock, { passive: true });

    els.raw?.addEventListener('scroll', () => {
      if (isMdView()) syncSplitScroll('raw');
      if (isMdView() && els.workspace?.classList.contains('is-raw-only') && els.toc && !els.toc.hidden) {
        cancelAnimationFrame(tocRaf);
        tocRaf = requestAnimationFrame(() => updateActiveTocHeading('raw-scroll'));
      }
    }, { passive: true });

    els.preview?.addEventListener('scroll', () => {
      if (!isMdView()) return;
      syncSplitScroll('preview');
      if (!els.toc || els.toc.hidden) return;
      cancelAnimationFrame(tocRaf);
      tocRaf = requestAnimationFrame(() => updateActiveTocHeading('preview'));
    }, { passive: true });

    window.addEventListener('resize', () => {
      splitAnchors = null;
      if (!isMdView()) return;
      const pad = host.getActivePad();
      if (pad) applyLayoutMode(pad);
    });

    if ('launchQueue' in window) {
      window.launchQueue.setConsumer(async (launchParams) => {
        if (!launchParams?.files?.length) return;
        for (const handle of launchParams.files) {
          if (handle.kind === 'file') await openLocalHandle(handle);
        }
      });
    }
  }

  async function printDocument() {
    await flushRawPending();
    if (host.isActivePadEmpty?.()) {
      host.showToast('Nothing to print — pad is empty');
      return;
    }
    const pad = host.getActivePad();
    if (pad && pad.viewMode === 'raw') {
      await setViewMode('view');
    }
    window.print();
  }

  function isRawVisible() {
    return Boolean(isMdView() && els.raw && !els.raw.hidden);
  }

  function getRawCursorPos() {
    if (!els.raw) return { line: 1, col: 1, totalLines: 1 };
    const val = els.raw.value || '';
    const pos = els.raw.selectionStart ?? 0;
    let line = 1;
    let lineStart = 0;
    let idx = val.indexOf('\n');
    while (idx !== -1 && idx < pos) {
      line++;
      lineStart = idx + 1;
      idx = val.indexOf('\n', lineStart);
    }
    const col = pos - lineStart + 1;
    let totalLines = line;
    let tailIdx = idx;
    while (tailIdx !== -1) {
      totalLines++;
      tailIdx = val.indexOf('\n', tailIdx + 1);
    }
    return { line, col, totalLines };
  }

  function jumpToRawLine(lineNum, { behavior = 'smooth', align = 'center' } = {}) {
    if (!els.raw || els.raw.hidden) return;
    const val = els.raw.value || '';
    const { totalLines } = getRawCursorPos();
    const target = Math.max(1, Math.min(totalLines, Number(lineNum) || 1));
    let curLine = 1;
    let offset = 0;
    while (curLine < target) {
      const nl = val.indexOf('\n', offset);
      if (nl === -1) break;
      offset = nl + 1;
      curLine++;
    }

    els.raw.focus({ preventScroll: true });
    els.raw.setSelectionRange(offset, offset);

    // Measure wrapped caret Y offset via an offscreen mirror matching textarea typography
    const cs = getComputedStyle(els.raw);
    const mirror = document.createElement('div');
    mirror.style.cssText =
      `position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;` +
      `white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box;` +
      `width:${els.raw.clientWidth}px;padding:${cs.padding};font:${cs.font};` +
      `letter-spacing:${cs.letterSpacing};line-height:${cs.lineHeight};tab-size:${cs.tabSize};`;
    mirror.textContent = val.slice(0, offset);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const caretY = marker.offsetTop;
    mirror.remove();

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scrollBehavior = reducedMotion ? 'auto' : behavior;
    rawTocLockUntil = Date.now() + (scrollBehavior === 'smooth' ? 650 : 150);
    if (!els.workspace?.classList.contains('is-split') && !els.workspace?.classList.contains('is-raw-only')) {
      els.raw.scrollIntoView({ block: 'nearest', behavior: scrollBehavior });
    }
    const targetTop = align === 'top'
      ? Math.max(0, caretY - 16)
      : Math.max(0, caretY - els.raw.clientHeight / 2);
    if (scrollBehavior === 'auto') {
      els.raw.scrollTop = targetTop;
    } else {
      els.raw.scrollTo({
        top: targetTop,
        behavior: scrollBehavior
      });
    }
    host.updateCursorPos?.();
    updateActiveTocHeading('raw-caret');
  }

  function init(hostBridge) {
    host = hostBridge;
    cacheElements();
    bindMdEvents();
  }

  window.SlateMdViewer = {
    init,
    syncForActivePad,
    refreshPreview,
    flushRawPending,
    undoMdTask,
    redoMdTask,
    toggleMdMode,
    openLocalFileDialog,
    openLocalHandle,
    handleInputFile,
    reconnectDisk,
    saveToDiskNow,
    checkExternalDiskChanges,
    focusFind,
    closeFind,
    isFindOpen,
    closeToc,
    isTocFloatingOpen,
    isMdView,
    isRawVisible,
    isSyncEcho,
    getActiveScrollEl,
    onLayoutPrefsChanged,
    getRawCursorPos,
    jumpToRawLine,
    printDocument,
    getHtmlForExport
  };
})();
