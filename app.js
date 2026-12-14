(() => {
  'use strict';

  const db = window.SlateDb;
  const editorMod = window.SlateEditor;
  const listsMod = window.SlateLists;
  const mediaMod = window.SlateMedia;
  const exportMod = window.SlateExport;

  const SAVE_DEBOUNCE_MS = 300;
  const UNDO_TIMEOUT_MS = 5000;
  const ARM_TIMEOUT_MS = 3000;
  const GC_STARTUP_DELAY_MS = 2000;
  const FONT_MIN = 0.85;
  const FONT_MAX = 2.2;
  const FONT_STEP = 0.1;
  const FONT_DEFAULT = 1.15;
  const SCROLL_MIN_OVERFLOW = 360;
  const SCROLL_DEADZONE_PX = 28;
  const SCROLL_EDGE_HIDE_PX = 140;
  const SCROLL_IDLE_HIDE_MS = 1800;
  const SCROLL_JUMP_GUARD_MS = 550;

  const $ = (id) => document.getElementById(id);

  const els = {
    btnAbout: $('btn-about'),
    btnChecklist: $('btn-checklist'),
    btnBullet: $('btn-bullet'),
    btnMdMode: $('btn-md-mode'),
    btnInstall: $('btn-install'),
    tabList: $('tab-list'),
    btnNewPad: $('btn-new-pad'),
    btnWidth: $('btn-width'),
    btnFont: $('btn-font'),
    btnTheme: $('btn-theme'),
    btnZen: $('btn-zen'),
    btnExitZen: $('btn-exit-zen'),
    btnTop: $('btn-top'),
    stage: $('stage'),
    editor: $('editor'),
    mdPreview: $('md-preview'),
    mdRaw: $('md-raw'),
    btnLinePos: $('btn-line-pos'),
    stats: $('stats'),
    saveDot: $('save-dot'),
    saveLabel: $('save-label'),
    saveLocalSuffix: $('save-local-suffix'),
    btnAddMedia: $('btn-add-media'),
    btnPaste: $('btn-paste'),
    mediaInput: $('media-input'),
    btnFontDown: $('btn-font-down'),
    btnFontUp: $('btn-font-up'),
    btnCopy: $('btn-copy'),
    btnSave: $('btn-save'),
    btnClear: $('btn-clear'),
    btnClearAll: $('btn-clear-all'),
    dropOverlay: $('drop-overlay'),
    dropLabel: $('drop-label'),
    saveMenu: $('save-menu'),
    saveOptTxt: $('save-opt-txt'),
    saveOptMd: $('save-opt-md'),
    saveOptHtml: $('save-opt-html'),
    saveOptPrint: $('save-opt-print'),
    saveOptAs: $('save-opt-as'),
    saveAsModal: $('save-as-modal'),
    saveAsClose: $('save-as-close'),
    saveAsName: $('save-as-name'),
    saveAsCancel: $('save-as-cancel'),
    saveAsConfirm: $('save-as-confirm'),
    confirmModal: $('confirm-modal'),
    confirmClose: $('confirm-close'),
    confirmMsg: $('confirm-msg'),
    confirmCancel: $('confirm-cancel'),
    confirmOk: $('confirm-ok'),
    gotoModal: $('goto-modal'),
    gotoSubtitle: $('goto-subtitle'),
    gotoClose: $('goto-close'),
    gotoForm: $('goto-form'),
    gotoLineInput: $('goto-line-input'),
    gotoCancel: $('goto-cancel'),
    lightbox: $('lightbox'),
    lightboxImg: $('lightbox-img'),
    lightboxCaption: $('lightbox-caption'),
    lightboxClose: $('lightbox-close'),
    aboutModal: $('about-modal'),
    aboutClose: $('about-close'),
    btnHardRefresh: $('btn-hard-refresh'),
    toast: $('toast'),
    toastMsg: $('toast-msg'),
    toastAction: $('toast-action'),
    themeMeta: document.querySelector('meta[name="theme-color"]')
  };

  const state = {
    db: null,
    pads: [],
    activePadId: null,
    activePadUpdatedAt: 0,
    prefs: {
      theme: 'dark',
      width: 'full',
      font: 'mono',
      fontSize: FONT_DEFAULT
    },
    objectUrls: new Map(),
    totalMediaBytes: 0,
    saveTimer: null,
    isDirty: false,
    isHydrating: false,
    hydrateSeq: 0,
    toastTimer: null,
    pendingUndo: null,
    pendingUndoMediaIds: new Set(),
    pendingUndoHandleIds: new Set(),
    toastUndoFresh: false,
    armedAction: null,
    history: new Map(),
    tabLinkStates: new Map(),
    saveAsFmt: 'txt',
    dragDepth: 0,
    internalEditorDrag: false,
    activeDropTarget: null,
    savedRange: null,
    gotoTarget: 'editor',
    zenPeekTimer: null,
    deferredInstallPrompt: null,
    shareDrainPromise: null,
    lastCreatedPadId: null,
    senderId: typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    channel: 'BroadcastChannel' in window ? new BroadcastChannel(db.CHANNEL_NAME) : null
  };

  const scrollPill = {
    activeEl: null,
    fadeTimer: null,
    ignoreUntil: 0,
    jump: null,
    hovering: false,
    trackers: new WeakMap()
  };

  // ---------- Pad Helpers ----------

  function getActivePad() {
    return state.pads.find((p) => p.id === state.activePadId) || null;
  }

  function nextPadTitle() {
    let n = 1;
    const existing = new Set(state.pads.map((p) => p.title));
    while (existing.has(`Pad ${n}`)) n++;
    return `Pad ${n}`;
  }

  function syncBodyPadKindClass(pad) {
    document.body.classList.toggle('is-md-pad', pad?.kind === 'md');
  }

  function isPadEmpty(pad) {
    if (!pad) return true;
    if (pad.kind === 'md') return !(pad.md || '').trim();
    if (pad.id === state.activePadId) return editorMod.isEffectivelyEmptyEditor();
    return !pad.html;
  }

  function clearArmedAction() {
    if (!state.armedAction) return;
    clearTimeout(state.armedAction.timer);
    if (state.armedAction.el) {
      state.armedAction.el.classList.remove('is-armed');
      if (state.armedAction.type === 'clear' && state.armedAction.el === els.btnClear) {
        els.btnClear.textContent = 'Clear';
      }
    }
    state.armedAction = null;
  }

  function armAction(type, padId, el) {
    clearArmedAction();
    if (!el) return;
    el.classList.add('is-armed');
    if (type === 'clear' && el === els.btnClear) {
      els.btnClear.textContent = 'Sure?';
    }
    const timer = setTimeout(() => {
      clearArmedAction();
    }, ARM_TIMEOUT_MS);
    state.armedAction = { type, padId, el, timer };
  }

  // ---------- Toast, Save Indicator & Scroll Pill ----------

  function showToast(message, actionLabel = '', onAction = null, duration = 3200) {
    clearTimeout(state.toastTimer);
    els.toastMsg.textContent = message;
    if (actionLabel && typeof onAction === 'function') {
      els.toastAction.textContent = actionLabel;
      els.toastAction.hidden = false;
      els.toastAction.onclick = async () => {
        hideToast();
        await onAction();
      };
    } else {
      els.toastAction.hidden = true;
      els.toastAction.onclick = null;
    }
    els.toast.hidden = false;
    state.toastTimer = setTimeout(() => {
      hideToast();
    }, duration);
  }

  function hideToast() {
    clearTimeout(state.toastTimer);
    state.toastTimer = null;
    els.toast.hidden = true;
    els.toastAction.hidden = true;
    els.toastAction.onclick = null;
  }

  function setSaveIndicator(saving) {
    if (saving) {
      els.saveDot.classList.remove('is-saved', 'is-pulse');
      els.saveDot.classList.add('is-saving');
      els.saveLabel.textContent = 'Saving...';
      if (els.saveLocalSuffix) els.saveLocalSuffix.hidden = true;
    } else {
      els.saveDot.classList.remove('is-saving');
      els.saveDot.classList.add('is-saved');
      els.saveDot.classList.remove('is-pulse');
      void els.saveDot.offsetWidth;
      els.saveDot.classList.add('is-pulse');
      els.saveLabel.textContent = 'Saved';
      if (els.saveLocalSuffix) els.saveLocalSuffix.hidden = false;
    }
  }

  function getScrollContainers() {
    return [els.stage, els.mdPreview, els.mdRaw].filter(Boolean);
  }

  function getScrollTracker(el) {
    let tracker = scrollPill.trackers.get(el);
    if (!tracker) {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const clamped = Math.min(Math.max(0, el.scrollTop), maxScroll);
      tracker = { lastTop: clamped, acc: 0, dir: null };
      scrollPill.trackers.set(el, tracker);
    }
    return tracker;
  }

  function resolvePrimaryScrollContainer() {
    if (window.SlateMdViewer?.isMdView()) {
      return window.SlateMdViewer.getActiveScrollEl?.() || els.stage;
    }
    return els.stage;
  }

  function hideTopPill({ resetAcc = true } = {}) {
    clearTimeout(scrollPill.fadeTimer);
    scrollPill.fadeTimer = null;
    scrollPill.hovering = false;
    if (els.btnTop) {
      els.btnTop.classList.remove('is-visible');
    }
    if (resetAcc) {
      getScrollContainers().forEach((el) => {
        const tracker = scrollPill.trackers.get(el);
        if (tracker) tracker.acc = 0;
      });
    }
  }

  function scheduleTopPillFade() {
    clearTimeout(scrollPill.fadeTimer);
    scrollPill.fadeTimer = null;
    if (scrollPill.hovering || !els.btnTop?.classList.contains('is-visible')) return;
    scrollPill.fadeTimer = setTimeout(() => {
      scrollPill.fadeTimer = null;
      hideTopPill({ resetAcc: true });
    }, SCROLL_IDLE_HIDE_MS);
  }

  function showTopPill(dir) {
    if (!els.btnTop) return;
    const isDown = dir === 'down';
    const label = isDown ? 'Jump to bottom' : 'Back to top';
    els.btnTop.dataset.dir = isDown ? 'down' : 'up';
    els.btnTop.setAttribute('aria-label', label);
    els.btnTop.setAttribute('title', label);
    els.btnTop.classList.add('is-visible');
    scheduleTopPillFade();
  }

  function resetScrollPill() {
    scrollPill.jump = null;
    scrollPill.ignoreUntil = 0;
    hideTopPill({ resetAcc: false });
    scrollPill.activeEl = null;
    getScrollContainers().forEach((el) => {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const clamped = Math.min(Math.max(0, el.scrollTop), maxScroll);
      scrollPill.trackers.set(el, { lastTop: clamped, acc: 0, dir: null });
    });
  }

  function handleContainerScroll(el) {
    if (!els.btnTop || !el) return;
    if ((el === els.mdRaw || el === els.mdPreview) && el.hidden) return;

    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const clampedTop = Math.min(Math.max(0, el.scrollTop), maxScroll);
    const tracker = getScrollTracker(el);
    if (window.SlateMdViewer?.isSyncEcho?.(el)) {
      tracker.lastTop = clampedTop;
      tracker.acc = 0;
      return;
    }

    const jumpingThisEl = Boolean(
      scrollPill.jump &&
      scrollPill.jump.el === el &&
      Date.now() < scrollPill.jump.until
    );
    if (jumpingThisEl && Math.abs(clampedTop - scrollPill.jump.targetTop) <= 2) {
      scrollPill.jump = null;
      scrollPill.ignoreUntil = 0;
      tracker.lastTop = clampedTop;
      tracker.acc = 0;
      return;
    }

    if (Date.now() < scrollPill.ignoreUntil || jumpingThisEl) {
      tracker.lastTop = clampedTop;
      tracker.acc = 0;
      return;
    }
    if (scrollPill.jump && Date.now() >= scrollPill.jump.until) {
      scrollPill.jump = null;
    }

    if (maxScroll < SCROLL_MIN_OVERFLOW) {
      tracker.lastTop = clampedTop;
      tracker.acc = 0;
      tracker.dir = null;
      hideTopPill({ resetAcc: false });
      return;
    }

    const delta = clampedTop - tracker.lastTop;
    tracker.lastTop = clampedTop;
    if (delta === 0) return;

    scrollPill.activeEl = el;

    if ((delta > 0 && tracker.acc < 0) || (delta < 0 && tracker.acc > 0)) {
      tracker.acc = delta;
    } else {
      tracker.acc += delta;
    }

    if (tracker.acc >= SCROLL_DEADZONE_PX) {
      tracker.dir = 'down';
    } else if (tracker.acc <= -SCROLL_DEADZONE_PX) {
      tracker.dir = 'up';
    }

    if (!tracker.dir) return;

    const nearTop = clampedTop <= SCROLL_EDGE_HIDE_PX;
    const nearBottom = maxScroll - clampedTop <= SCROLL_EDGE_HIDE_PX;
    if ((tracker.dir === 'up' && nearTop) || (tracker.dir === 'down' && nearBottom)) {
      hideTopPill({ resetAcc: true });
      return;
    }

    const isVisible = els.btnTop.classList.contains('is-visible');
    const movingWithDir = (tracker.dir === 'up' && delta < 0) || (tracker.dir === 'down' && delta > 0);
    if (isVisible ? movingWithDir : Math.abs(tracker.acc) >= SCROLL_DEADZONE_PX) {
      showTopPill(tracker.dir);
    }
  }

  function isStandaloneMode() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  // ---------- Preferences & UI Controls ----------

  function applyPrefs() {
    const { theme, width, font, fontSize } = state.prefs;
    document.documentElement.dataset.theme = theme;
    if (els.themeMeta) {
      els.themeMeta.setAttribute('content', theme === 'light' ? '#F8FAFC' : '#000000');
    }
    document.body.dataset.width = width;
    document.body.dataset.font = font;
    document.documentElement.style.setProperty('--editor-fs', `${fontSize.toFixed(2)}rem`);

    els.btnWidth.textContent = width === 'focus' ? 'Focus' : 'Full';
    els.btnWidth.classList.toggle('is-alt', width === 'focus');

    els.btnFont.textContent = font === 'sans' ? 'Sans' : 'Mono';
    els.btnFont.classList.toggle('is-alt', font === 'sans');

    els.btnTheme.textContent = theme === 'light' ? 'Light' : 'Dark';
    els.btnTheme.classList.toggle('is-alt', theme === 'light');
  }

  async function savePrefs() {
    await db.put(db.STORE_META, { key: 'prefs', value: state.prefs });
  }

  async function saveActivePadMeta() {
    await db.put(db.STORE_META, { key: 'activePadId', value: state.activePadId });
  }

  function toggleZen(force) {
    const next = typeof force === 'boolean' ? force : !document.body.classList.contains('zen');
    document.body.classList.toggle('zen', next);
    window.SlateMdViewer?.onLayoutPrefsChanged?.({ closeFloatingToc: false });
    if (!next) {
      document.body.classList.remove('zen-peek');
      clearTimeout(state.zenPeekTimer);
    } else {
      peekZenPill();
    }
  }

  function peekZenPill() {
    if (!document.body.classList.contains('zen')) return;
    document.body.classList.add('zen-peek');
    clearTimeout(state.zenPeekTimer);
    state.zenPeekTimer = setTimeout(() => {
      document.body.classList.remove('zen-peek');
    }, 1800);
  }

  // ---------- Telemetry ----------

  function updateStats() {
    const mediaCount = els.editor.querySelectorAll('.media-card').length;
    const rawLines = editorMod.extractLineTexts(els.editor, { includeCheckboxPrefix: false });
    const hasChecklists = els.editor.querySelectorAll('.slate-check').length > 0;
    const joined = rawLines.join('\n');
    const noNewline = joined.replace(/\n/g, '');
    const chars = noNewline.length;
    const trimmed = joined.trim();
    const words = trimmed ? trimmed.split(/\s+/).length : 0;

    let lines = 0;
    if (chars > 0 || hasChecklists) {
      lines = rawLines.length;
    }

    els.stats.textContent = `${lines} lines · ${words} words · ${chars} chars · ${mediaCount} media · ${db.formatBytes(state.totalMediaBytes)}`;
    updateCursorPos();
  }

  function updateCursorPos() {
    if (!els.btnLinePos) return;
    if (window.SlateMdViewer?.isMdView()) {
      if (window.SlateMdViewer.isRawVisible?.()) {
        const pos = window.SlateMdViewer.getRawCursorPos();
        els.btnLinePos.hidden = false;
        els.btnLinePos.textContent = `Line ${pos.line}`;
      } else {
        els.btnLinePos.hidden = true;
      }
      return;
    }
    const pos = editorMod.getEditorCursorPos();
    els.btnLinePos.hidden = false;
    els.btnLinePos.textContent = `Line ${pos.line}`;
  }

  // ---------- Persistence & BroadcastChannel ----------

  function broadcastSync(padId, updatedAt, action = 'sync') {
    if (!state.channel) return;
    state.channel.postMessage({
      type: 'sync',
      padId,
      action,
      updatedAt,
      senderId: state.senderId
    });
  }

  function scheduleSave() {
    state.isDirty = true;
    setSaveIndicator(true);
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      flushSave();
    }, SAVE_DEBOUNCE_MS);
  }

  async function flushSave() {
    await window.SlateMdViewer?.flushRawPending();
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!state.isDirty || state.isHydrating) {
      setSaveIndicator(false);
      return;
    }
    const pad = getActivePad();
    if (!pad) return;
    if (pad.kind === 'md') {
      state.isDirty = false;
      setSaveIndicator(false);
      return;
    }

    pad.html = editorMod.serializeEditorHtml();
    pad.updatedAt = Date.now();
    state.activePadUpdatedAt = pad.updatedAt;
    state.isDirty = false;

    await db.put(db.STORE_PADS, pad);
    setSaveIndicator(false);
    broadcastSync(pad.id, pad.updatedAt, 'save');
  }

  // ---------- Undo & Orphan Garbage Collector ----------

  async function commitPendingUndo() {
    if (!state.pendingUndo) return;
    const pending = state.pendingUndo;
    clearTimeout(pending.timer);
    state.pendingUndo = null;
    state.toastUndoFresh = false;
    state.pendingUndoMediaIds.clear();
    state.pendingUndoHandleIds.clear();
    hideToast();
    await pending.commit();
  }

  function registerPendingUndo({ message, mediaIds = [], handleIds = [], restore, commit, syncCommit = null }) {
    clearTimeout(state.pendingUndo?.timer);
    state.pendingUndoMediaIds = new Set(mediaIds);
    state.pendingUndoHandleIds = new Set(handleIds);
    state.toastUndoFresh = true;

    const timer = setTimeout(async () => {
      if (!state.pendingUndo || state.pendingUndo.timer !== timer) return;
      state.pendingUndo = null;
      state.toastUndoFresh = false;
      state.pendingUndoMediaIds.clear();
      state.pendingUndoHandleIds.clear();
      await commit();
    }, UNDO_TIMEOUT_MS);

    state.pendingUndo = { timer, restore, commit, syncCommit };

    showToast(message, 'Undo', async () => {
      if (!state.pendingUndo || state.pendingUndo.timer !== timer) return;
      clearTimeout(timer);
      state.pendingUndo = null;
      state.toastUndoFresh = false;
      state.pendingUndoMediaIds.clear();
      state.pendingUndoHandleIds.clear();
      await restore();
    }, UNDO_TIMEOUT_MS);
  }

  async function refreshTotalMediaBytes() {
    state.totalMediaBytes = await db.getTotalMediaBytes();
  }

  async function sweepOrphanMedia() {
    if (!db.getDb()) return;
    const pads = await db.getAll(db.STORE_PADS);
    const referenced = new Set(state.pendingUndoMediaIds);

    pads.forEach((pad) => {
      db.extractMediaIdsFromHtml(pad.html).forEach((id) => referenced.add(id));
    });
    db.extractMediaIdsFromNode(els.editor).forEach((id) => referenced.add(id));
    state.history.forEach((entry) => {
      entry.stack.forEach((snap) => {
        db.extractMediaIdsFromHtml(snap.html).forEach((id) => referenced.add(id));
      });
    });

    const allMediaKeys = await db.getAllKeys(db.STORE_MEDIA);
    const orphans = allMediaKeys.filter((id) => !referenced.has(id));
    if (orphans.length) {
      await db.deleteMany(db.STORE_MEDIA, orphans);
      for (const id of orphans) {
        if (state.objectUrls.has(id)) {
          URL.revokeObjectURL(state.objectUrls.get(id));
          state.objectUrls.delete(id);
        }
      }
      await refreshTotalMediaBytes();
      updateStats();
    }

    const livePadIds = new Set(pads.map((p) => p.id));
    state.pendingUndoHandleIds.forEach((id) => livePadIds.add(id));
    const allHandleKeys = await db.getAllKeys(db.STORE_HANDLES);
    const orphanHandles = allHandleKeys.filter((id) => !livePadIds.has(id));
    if (orphanHandles.length) {
      await db.deleteMany(db.STORE_HANDLES, orphanHandles);
    }
  }

  // ---------- Multi-Pad Tabs ----------

  function createCloseIconSvg(size = 10) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M4 4l8 8M12 4l-8 8');
    svg.appendChild(path);
    return svg;
  }

  function renderTabs() {
    const frag = document.createDocumentFragment();
    state.pads.forEach((pad) => {
      const tab = document.createElement('div');
      const isNew = pad.id === state.lastCreatedPadId;
      tab.className = `tab${pad.id === state.activePadId ? ' is-active' : ''}${isNew ? ' is-new' : ''}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', pad.id === state.activePadId ? 'true' : 'false');
      tab.dataset.padId = pad.id;

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tab-title';
      titleSpan.textContent = pad.title;
      titleSpan.title = pad.hasFileHandle
        ? `${pad.title} (Live-synced disk file)`
        : `${pad.title} (Double-click to rename)`;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close';
      closeBtn.title = `Close ${pad.title} (Alt+W)`;
      closeBtn.setAttribute('aria-label', `Close ${pad.title}`);
      closeBtn.appendChild(createCloseIconSvg(10));

      if (pad.kind === 'md' && pad.hasFileHandle) {
        const dot = document.createElement('span');
        const linkState = state.tabLinkStates.get(pad.id) || 'ok';
        dot.className = `tab-file-dot${linkState === 'warn' ? ' is-warn' : ''}`;
        dot.title = linkState === 'warn' ? 'Disk permission needed' : 'Live-synced .md file';
        tab.append(dot, titleSpan, closeBtn);
      } else {
        tab.append(titleSpan, closeBtn);
      }
      frag.appendChild(tab);
    });
    state.lastCreatedPadId = null;
    els.tabList.innerHTML = '';
    els.tabList.appendChild(frag);

    const activeTabEl = els.tabList.querySelector('.tab.is-active');
    if (activeTabEl) {
      activeTabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function updateTabLinkState(padId, linkState) {
    state.tabLinkStates.set(padId, linkState);
    const tab = els.tabList.querySelector(`.tab[data-pad-id="${CSS.escape(padId)}"]`);
    const dot = tab?.querySelector('.tab-file-dot');
    if (dot) {
      dot.classList.toggle('is-warn', linkState === 'warn');
      dot.title = linkState === 'warn' ? 'Disk permission needed' : 'Live-synced .md file';
    }
  }

  function pulseTabFileDot(padId) {
    const tab = els.tabList.querySelector(`.tab[data-pad-id="${CSS.escape(padId)}"]`);
    const dot = tab?.querySelector('.tab-file-dot');
    if (!dot) return;
    dot.classList.remove('is-sync-pulse');
    void dot.offsetWidth;
    dot.classList.add('is-sync-pulse');
  }

  async function switchPad(padId) {
    clearArmedAction();
    if (padId === state.activePadId) {
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
      return;
    }
    const target = state.pads.find((p) => p.id === padId);
    if (!target) return;

    await window.SlateMdViewer?.flushRawPending();
    await flushSave();
    state.activePadId = target.id;
    state.activePadUpdatedAt = target.updatedAt;
    state.savedRange = null;
    await saveActivePadMeta();
    syncBodyPadKindClass(target);
    renderTabs();
    if (target.kind !== 'md') {
      await editorMod.hydrateEditorHtml(target.html);
    }
    await window.SlateMdViewer?.syncForActivePad(target);
    if (!window.SlateMdViewer?.isMdView()) {
      els.editor.focus();
    }
    broadcastSync(target.id, target.updatedAt, 'switch');
  }

  async function createNewPad() {
    clearArmedAction();
    state.toastUndoFresh = false;
    await flushSave();
    const maxOrder = state.pads.reduce((max, p) => Math.max(max, p.order || 0), -1);
    const pad = {
      id: db.makeId(),
      title: nextPadTitle(),
      html: '',
      kind: 'pad',
      viewMode: 'editor',
      order: maxOrder + 1,
      updatedAt: Date.now()
    };
    state.pads.push(pad);
    state.activePadId = pad.id;
    state.activePadUpdatedAt = pad.updatedAt;
    state.savedRange = null;
    await db.put(db.STORE_PADS, pad);
    await saveActivePadMeta();
    state.lastCreatedPadId = pad.id;
    syncBodyPadKindClass(pad);
    renderTabs();
    await editorMod.hydrateEditorHtml('');
    await window.SlateMdViewer?.syncForActivePad(pad);
    els.editor.focus();
    broadcastSync(pad.id, pad.updatedAt, 'create');
  }

  async function openFilePad({ title, md, handle = null, lastModified = Date.now(), replacePadId = null }) {
    clearArmedAction();
    state.toastUndoFresh = false;
    await flushSave();

    let pad = replacePadId ? state.pads.find((p) => p.id === replacePadId) : null;
    if (pad) {
      pad.title = title;
      pad.html = '';
      pad.kind = 'md';
      pad.md = md;
      pad.viewMode = 'view';
      pad.hasFileHandle = Boolean(handle);
      pad.updatedAt = Date.now();
      state.history.delete(pad.id);
    } else {
      const maxOrder = state.pads.reduce((max, p) => Math.max(max, p.order || 0), -1);
      pad = {
        id: db.makeId(),
        title,
        html: '',
        kind: 'md',
        md,
        viewMode: 'view',
        hasFileHandle: Boolean(handle),
        order: maxOrder + 1,
        updatedAt: Date.now()
      };
      state.pads.push(pad);
      state.lastCreatedPadId = pad.id;
    }

    if (handle) {
      await db.put(db.STORE_HANDLES, { padId: pad.id, handle, name: title, lastModified });
      state.tabLinkStates.set(pad.id, 'ok');
    } else if (replacePadId && pad) {
      await db.delete(db.STORE_HANDLES, pad.id);
      state.tabLinkStates.delete(pad.id);
    }

    state.activePadId = pad.id;
    state.activePadUpdatedAt = pad.updatedAt;
    state.savedRange = null;
    await db.put(db.STORE_PADS, pad);
    await saveActivePadMeta();
    syncBodyPadKindClass(pad);
    renderTabs();
    await window.SlateMdViewer?.syncForActivePad(pad);
    broadcastSync(pad.id, pad.updatedAt, 'create');
  }

  function startTabRename(tabEl, pad) {
    if (pad.kind === 'md' && pad.hasFileHandle) {
      showToast('Disk-linked file — rename in Explorer or use Save As (Ctrl+Alt+S)');
      return;
    }
    const titleSpan = tabEl.querySelector('.tab-title');
    if (!titleSpan || titleSpan.getAttribute('contenteditable') === 'true') return;

    const prevTitle = pad.title;
    titleSpan.setAttribute('contenteditable', 'true');
    titleSpan.focus();

    const range = document.createRange();
    range.selectNodeContents(titleSpan);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);

    let finished = false;
    const finish = async (commit) => {
      if (finished) return;
      finished = true;
      titleSpan.removeAttribute('contenteditable');
      titleSpan.removeEventListener('keydown', onKey);
      titleSpan.removeEventListener('blur', onBlur);

      const nextTitle = commit ? titleSpan.textContent.trim().slice(0, 60) : prevTitle;
      const finalTitle = nextTitle || prevTitle;
      titleSpan.textContent = finalTitle;
      titleSpan.title = `${finalTitle} (Double-click to rename)`;

      if (finalTitle !== prevTitle) {
        pad.title = finalTitle;
        pad.updatedAt = Date.now();
        const closeBtn = tabEl.querySelector('.tab-close');
        if (closeBtn) {
          closeBtn.title = `Close ${finalTitle} (Alt+W)`;
          closeBtn.setAttribute('aria-label', `Close ${finalTitle}`);
        }
        await db.put(db.STORE_PADS, pad);
        broadcastSync(pad.id, pad.updatedAt, 'rename');
      }
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
    };

    const onKey = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
    };
    const onBlur = () => finish(true);

    titleSpan.addEventListener('keydown', onKey);
    titleSpan.addEventListener('blur', onBlur);
  }

  function requestClosePad(padId) {
    const pad = state.pads.find((p) => p.id === padId);
    if (!pad) return;
    if (isPadEmpty(pad)) {
      clearArmedAction();
      closePad(padId);
      return;
    }
    if (state.armedAction?.type === 'close' && state.armedAction.padId === padId) {
      clearArmedAction();
      closePad(padId);
      return;
    }
    const tabCloseEl = els.tabList.querySelector(`.tab[data-pad-id="${CSS.escape(padId)}"] .tab-close`);
    armAction('close', padId, tabCloseEl);
    showToast(`Press again to close "${pad.title}"`, '', null, ARM_TIMEOUT_MS);
  }

  async function closePad(padId) {
    const idx = state.pads.findIndex((p) => p.id === padId);
    if (idx === -1) return;

    await commitPendingUndo();

    if (padId === state.activePadId) {
      await flushSave();
    }

    const closedPad = { ...state.pads[idx] };
    const mediaIds = db.extractMediaIdsFromHtml(closedPad.html);
    const hadHandle = Boolean(closedPad.hasFileHandle);
    const closedHistory = state.history.get(closedPad.id) || null;
    state.pads.splice(idx, 1);
    await db.delete(db.STORE_PADS, closedPad.id);
    broadcastSync(closedPad.id, Date.now(), 'delete');

    let replacementPad = null;
    let nextActive = null;

    if (state.pads.length === 0) {
      replacementPad = {
        id: db.makeId(),
        title: 'Pad 1',
        html: '',
        kind: 'pad',
        viewMode: 'editor',
        order: 0,
        updatedAt: Date.now()
      };
      state.pads.push(replacementPad);
      await db.put(db.STORE_PADS, replacementPad);
      nextActive = replacementPad;
    } else if (padId === state.activePadId) {
      nextActive = state.pads[Math.min(idx, state.pads.length - 1)];
    }

    if (nextActive) {
      state.activePadId = nextActive.id;
      state.activePadUpdatedAt = nextActive.updatedAt;
      state.savedRange = null;
      await saveActivePadMeta();
      syncBodyPadKindClass(nextActive);
      if (nextActive.kind !== 'md') {
        await editorMod.hydrateEditorHtml(nextActive.html);
      }
      await window.SlateMdViewer?.syncForActivePad(nextActive);
    }

    renderTabs();
    if (!window.SlateMdViewer?.isMdView()) els.editor.focus();

    registerPendingUndo({
      message: hadHandle ? `Closed "${closedPad.title}" (disk file untouched)` : `Closed "${closedPad.title}"`,
      mediaIds,
      handleIds: hadHandle ? [closedPad.id] : [],
      restore: async () => {
        if (replacementPad) {
          const repLive = state.pads.find((p) => p.id === replacementPad.id);
          const repEmpty = repLive && isPadEmpty(repLive);
          if (repEmpty) {
            state.pads = state.pads.filter((p) => p.id !== replacementPad.id);
            await db.delete(db.STORE_PADS, replacementPad.id);
          }
        }
        if (closedHistory) state.history.set(closedPad.id, closedHistory);
        state.pads.push(closedPad);
        state.pads.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        await db.put(db.STORE_PADS, closedPad);
        state.activePadId = closedPad.id;
        state.activePadUpdatedAt = closedPad.updatedAt;
        await saveActivePadMeta();
        syncBodyPadKindClass(closedPad);
        renderTabs();
        if (closedPad.kind !== 'md') await editorMod.hydrateEditorHtml(closedPad.html);
        await window.SlateMdViewer?.syncForActivePad(closedPad);
        if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
        broadcastSync(closedPad.id, closedPad.updatedAt, 'restore');
      },
      commit: async () => {
        state.history.delete(closedPad.id);
        if (hadHandle) await db.delete(db.STORE_HANDLES, closedPad.id);
        await sweepOrphanMedia();
      }
    });
  }

  async function restorePadSnapshot(padId, html) {
    const target = state.pads.find((p) => p.id === padId);
    if (!target) return;
    target.html = html;
    target.updatedAt = Date.now();
    await db.put(db.STORE_PADS, target);
    if (state.activePadId === padId) {
      state.activePadUpdatedAt = target.updatedAt;
      await editorMod.hydrateEditorHtml(html);
      editorMod.pushHistorySnapshot({ immediate: true });
      await window.SlateMdViewer?.syncForActivePad(target);
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
    }
    broadcastSync(target.id, target.updatedAt, 'restore');
  }

  function requestClearActivePad() {
    const pad = getActivePad();
    if (!pad) return;
    if (isPadEmpty(pad)) {
      clearArmedAction();
      showToast('Pad is already empty');
      return;
    }
    if (state.armedAction?.type === 'clear' && state.armedAction.padId === pad.id) {
      clearArmedAction();
      clearActivePad();
      return;
    }
    armAction('clear', pad.id, els.btnClear);
    showToast(
      pad.kind === 'md' && pad.hasFileHandle
        ? `Click Clear again to empty "${pad.title}" on disk`
        : 'Click Clear again to empty pad',
      '',
      null,
      ARM_TIMEOUT_MS
    );
  }

  async function clearActivePad() {
    const pad = getActivePad();
    if (!pad) return;

    await commitPendingUndo();
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    state.isDirty = false;
    await window.SlateMdViewer?.flushRawPending();

    if (pad.kind === 'md') {
      const prevMd = pad.md || '';
      if (!prevMd.trim()) {
        showToast('Pad is already empty');
        return;
      }
      const padId = pad.id;
      pad.md = '';
      pad.updatedAt = Date.now();
      state.activePadUpdatedAt = pad.updatedAt;
      await db.put(db.STORE_PADS, pad);
      await window.SlateMdViewer?.syncForActivePad(pad);
      resetScrollPill();
      if (pad.hasFileHandle) await window.SlateMdViewer?.saveToDiskNow();
      setSaveIndicator(false);
      broadcastSync(pad.id, pad.updatedAt, 'clear');

      registerPendingUndo({
        message: 'Pad cleared',
        restore: async () => {
          const t = state.pads.find((p) => p.id === padId);
          if (!t) return;
          t.md = prevMd;
          t.updatedAt = Date.now();
          await db.put(db.STORE_PADS, t);
          if (state.activePadId === padId) {
            state.activePadUpdatedAt = t.updatedAt;
            await window.SlateMdViewer?.syncForActivePad(t);
            if (t.hasFileHandle) await window.SlateMdViewer?.saveToDiskNow();
          }
          broadcastSync(t.id, t.updatedAt, 'restore');
        },
        commit: async () => {}
      });
      return;
    }

    const prevHtml = editorMod.serializeEditorHtml();
    if (!prevHtml && els.editor.innerHTML === '') {
      showToast('Pad is already empty');
      return;
    }
    editorMod.pushHistorySnapshot({ immediate: true });

    const padId = pad.id;
    const mediaIds = db.extractMediaIdsFromHtml(prevHtml);

    pad.html = '';
    pad.updatedAt = Date.now();
    state.activePadUpdatedAt = pad.updatedAt;
    await db.put(db.STORE_PADS, pad);
    await editorMod.hydrateEditorHtml('');
    editorMod.pushHistorySnapshot({ immediate: true });
    await window.SlateMdViewer?.syncForActivePad(pad);
    resetScrollPill();
    setSaveIndicator(false);
    broadcastSync(pad.id, pad.updatedAt, 'clear');
    if (!window.SlateMdViewer?.isMdView()) els.editor.focus();

    registerPendingUndo({
      message: 'Pad cleared',
      mediaIds,
      restore: () => restorePadSnapshot(padId, prevHtml),
      commit: async () => {
        await sweepOrphanMedia();
      }
    });
  }

  async function openClearAllModal() {
    clearArmedAction();
    exportMod.closeSaveMenu();
    if (!els.confirmModal) return;
    await flushSave();
    const nonEmptyCount = state.pads.filter((p) => !isPadEmpty(p)).length;
    const mediaIds = new Set();
    state.pads.forEach((p) => {
      const h = p.id === state.activePadId && p.kind !== 'md' ? editorMod.serializeEditorHtml() : p.html;
      db.extractMediaIdsFromHtml(h).forEach((id) => mediaIds.add(id));
    });
    if (state.pads.length === 1 && nonEmptyCount === 0 && mediaIds.size === 0) {
      showToast('All pads are already empty');
      return;
    }
    if (els.confirmMsg) {
      els.confirmMsg.textContent =
        `Clear all ${state.pads.length} pad${state.pads.length === 1 ? '' : 's'} ` +
        `(${nonEmptyCount} non-empty) and ${mediaIds.size} local media item${mediaIds.size === 1 ? '' : 's'}? ` +
        `Linked .md files on disk stay untouched.`;
    }
    els.confirmModal.hidden = false;
    els.confirmCancel?.focus();
  }

  function closeConfirmModal() {
    if (!els.confirmModal || els.confirmModal.hidden) return;
    els.confirmModal.hidden = true;
    if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
  }

  async function executeClearAllPads() {
    closeConfirmModal();
    await commitPendingUndo();
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    state.isDirty = false;

    const prevPads = state.pads.map((p) => {
      if (p.id === state.activePadId && p.kind !== 'md') {
        return { ...p, html: editorMod.serializeEditorHtml() };
      }
      return { ...p };
    });
    const prevActiveId = state.activePadId;
    const prevHistory = new Map(state.history);
    const mediaIds = new Set();
    const handleIds = [];

    prevPads.forEach((p) => {
      db.extractMediaIdsFromHtml(p.html).forEach((id) => mediaIds.add(id));
      if (p.hasFileHandle) handleIds.push(p.id);
    });
    prevHistory.forEach((entry) => {
      entry.stack.forEach((snap) => db.extractMediaIdsFromHtml(snap.html).forEach((id) => mediaIds.add(id)));
    });

    await db.deleteMany(db.STORE_PADS, prevPads.map((p) => p.id));
    state.history.clear();

    const freshPad = {
      id: db.makeId(),
      title: 'Pad 1',
      html: '',
      kind: 'pad',
      viewMode: 'editor',
      order: 0,
      updatedAt: Date.now()
    };
    state.pads = [freshPad];
    state.activePadId = freshPad.id;
    state.activePadUpdatedAt = freshPad.updatedAt;
    await db.put(db.STORE_PADS, freshPad);
    await saveActivePadMeta();
    syncBodyPadKindClass(freshPad);
    renderTabs();
    await editorMod.hydrateEditorHtml('');
    await window.SlateMdViewer?.syncForActivePad(freshPad);
    resetScrollPill();
    setSaveIndicator(false);
    broadcastSync(freshPad.id, freshPad.updatedAt, 'clear-all');
    els.editor.focus();

    registerPendingUndo({
      message: 'All pads cleared',
      mediaIds,
      handleIds,
      restore: async () => {
        await db.delete(db.STORE_PADS, freshPad.id);
        state.pads = prevPads.map((p) => ({ ...p }));
        state.history = prevHistory;
        for (const p of state.pads) {
          await db.put(db.STORE_PADS, p);
        }
        const restoreActive = state.pads.find((p) => p.id === prevActiveId) || state.pads[0];
        state.activePadId = restoreActive.id;
        state.activePadUpdatedAt = restoreActive.updatedAt;
        await saveActivePadMeta();
        syncBodyPadKindClass(restoreActive);
        renderTabs();
        if (restoreActive.kind !== 'md') await editorMod.hydrateEditorHtml(restoreActive.html);
        await window.SlateMdViewer?.syncForActivePad(restoreActive);
        if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
        broadcastSync(restoreActive.id, restoreActive.updatedAt, 'restore');
      },
      commit: async () => {
        if (handleIds.length) await db.deleteMany(db.STORE_HANDLES, handleIds);
        await sweepOrphanMedia();
      }
    });
  }

  // ---------- Android Share Target Queue ----------

  function drainShareQueue() {
    if (state.shareDrainPromise) return state.shareDrainPromise;
    state.shareDrainPromise = (async () => {
      try {
        db.stripSharedQueryParam();
        const records = await db.readAndClearShareQueue();
        if (!records.length) return;

        let added = false;
        for (const record of records) {
          const sharedText = db.assembleSharedText(record);
          const files = Array.isArray(record?.files) ? record.files : [];
          if (!sharedText && files.length === 0) continue;

          if (getActivePad()?.kind === 'md') {
            const scratch = state.pads.find((p) => p.kind !== 'md');
            if (scratch) await switchPad(scratch.id);
            else await createNewPad();
          }
          const curPad = getActivePad();
          if (curPad && curPad.kind !== 'md' && window.SlateMdViewer?.isMdView()) {
            curPad.viewMode = 'editor';
            await window.SlateMdViewer.syncForActivePad(curPad);
          }

          editorMod.moveCaretToEndOfEditor();
          if (sharedText) {
            editorMod.insertPlainTextAtCaret(sharedText);
            added = true;
          }
          if (files.length > 0) {
            await mediaMod.handleDroppedFiles(files);
            added = true;
          }
        }

        if (added) {
          state.isDirty = true;
          await flushSave();
          showToast('Added from Share');
        }
      } catch {
        // Ignore transient share queue read failures
      } finally {
        state.shareDrainPromise = null;
      }
    })();
    return state.shareDrainPromise;
  }

  // ---------- Modals & App Refresh ----------

  function openAboutModal() {
    if (!els.aboutModal) return;
    els.aboutModal.hidden = false;
    els.aboutClose?.focus();
  }

  function closeAboutModal() {
    if (!els.aboutModal || els.aboutModal.hidden) return;
    els.aboutModal.hidden = true;
    if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
  }

  function openGotoModal() {
    if (!els.gotoModal) return;
    const inMd = Boolean(window.SlateMdViewer?.isMdView());
    if (inMd && !window.SlateMdViewer?.isRawVisible?.()) return;

    let currentLine = 1;
    let totalLines = 1;
    if (inMd) {
      const pos = window.SlateMdViewer.getRawCursorPos();
      currentLine = pos.line;
      totalLines = pos.totalLines;
      state.gotoTarget = 'raw';
    } else {
      currentLine = editorMod.getEditorCursorPos().line;
      totalLines = Math.max(1, editorMod.getEditorLineMap().length);
      state.gotoTarget = 'editor';
    }

    if (els.gotoSubtitle) {
      els.gotoSubtitle.textContent = `Jump to line (1–${totalLines})`;
    }
    if (els.gotoLineInput) {
      els.gotoLineInput.value = String(currentLine);
    }
    els.gotoModal.hidden = false;
    els.gotoLineInput?.focus();
    els.gotoLineInput?.select();
  }

  function closeGotoModal({ restoreFocus = true } = {}) {
    if (!els.gotoModal || els.gotoModal.hidden) return;
    els.gotoModal.hidden = true;
    if (!restoreFocus) return;

    if (state.gotoTarget === 'raw' && window.SlateMdViewer?.isRawVisible?.()) {
      document.getElementById('md-raw')?.focus({ preventScroll: true });
    } else if (!window.SlateMdViewer?.isMdView()) {
      els.editor.focus({ preventScroll: true });
      if (state.savedRange && editorMod.isRangeInsideEditor(state.savedRange)) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(state.savedRange);
      }
    }
  }

  function submitGotoModal() {
    const lineNum = parseInt(els.gotoLineInput?.value || '', 10);
    if (Number.isNaN(lineNum)) {
      els.gotoLineInput?.focus();
      return;
    }
    const target = state.gotoTarget;
    closeGotoModal({ restoreFocus: false });
    if (target === 'raw' && window.SlateMdViewer?.isRawVisible?.()) {
      window.SlateMdViewer.jumpToRawLine(lineNum);
    } else if (!window.SlateMdViewer?.isMdView()) {
      editorMod.jumpToEditorLine(lineNum);
    }
  }

  async function hardRefreshApp() {
    if (!navigator.onLine) {
      showToast("You're offline — reconnect to refresh app");
      return;
    }
    if (els.btnHardRefresh) {
      els.btnHardRefresh.disabled = true;
      els.btnHardRefresh.classList.add('is-spinning');
    }
    try {
      await flushSave();
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith('drrkm-slate-')).map((k) => caches.delete(k))
        );
      }
      if ('serviceWorker' in navigator) {
        try {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((reg) => reg.update()));
        } catch {
          // Ignore transient SW update errors before reload
        }
      }
    } finally {
      window.location.reload();
    }
  }

  // ---------- Shared Module Context ----------

  const appCtx = {
    els, state, db,
    editor: editorMod, lists: listsMod, media: mediaMod, exporter: exportMod,
    getActivePad, updateStats, updateCursorPos, scheduleSave, showToast, resetScrollPill
  };
  editorMod.init(appCtx);
  listsMod.init(appCtx);
  mediaMod.init(appCtx);
  exportMod.init(appCtx);

  // ---------- Event Wiring ----------

  function bindEvents() {
    els.btnAbout?.addEventListener('click', openAboutModal);
    els.btnChecklist?.addEventListener('mousedown', (e) => e.preventDefault());
    els.btnBullet?.addEventListener('mousedown', (e) => e.preventDefault());
    els.btnChecklist?.addEventListener('click', listsMod.toggleChecklistOnActiveLine);
    els.btnBullet?.addEventListener('click', listsMod.toggleBulletOnActiveLine);
    els.btnMdMode?.addEventListener('click', () => window.SlateMdViewer?.toggleMdMode());
    els.aboutClose?.addEventListener('click', closeAboutModal);
    els.btnHardRefresh?.addEventListener('click', hardRefreshApp);
    els.aboutModal?.addEventListener('click', (e) => {
      if (e.target === els.aboutModal) closeAboutModal();
    });

    if (els.btnInstall) {
      if (isStandaloneMode()) {
        els.btnInstall.hidden = true;
      }
      els.btnInstall.addEventListener('click', async () => {
        const promptEvent = state.deferredInstallPrompt;
        if (!promptEvent) {
          els.btnInstall.hidden = true;
          return;
        }
        state.deferredInstallPrompt = null;
        try {
          await promptEvent.prompt();
          await promptEvent.userChoice;
        } catch {
          // Ignore prompt cancellation/rejection
        } finally {
          els.btnInstall.hidden = true;
        }
      });
    }

    els.btnNewPad.addEventListener('click', createNewPad);

    els.tabList.addEventListener('click', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab) return;
      const padId = tab.dataset.padId;
      if (e.target.closest('.tab-close')) {
        e.stopPropagation();
        requestClosePad(padId);
        return;
      }
      if (e.target.getAttribute('contenteditable') === 'true') return;
      switchPad(padId);
    });

    els.tabList.addEventListener('mousedown', (e) => {
      if (e.button === 1 && e.target.closest('.tab')) {
        e.preventDefault();
      }
    });

    els.tabList.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      const tab = e.target.closest('.tab');
      if (!tab || e.target.closest('[contenteditable="true"]')) return;
      e.preventDefault();
      requestClosePad(tab.dataset.padId);
    });

    els.tabList.addEventListener('dblclick', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab || e.target.closest('.tab-close')) return;
      const pad = state.pads.find((p) => p.id === tab.dataset.padId);
      if (pad) startTabRename(tab, pad);
    });

    els.tabList.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('.tab');
      if (!tab) return;
      e.preventDefault();
      const pad = state.pads.find((p) => p.id === tab.dataset.padId);
      if (pad) startTabRename(tab, pad);
    });

    els.btnWidth.addEventListener('click', async () => {
      state.prefs.width = state.prefs.width === 'full' ? 'focus' : 'full';
      applyPrefs();
      window.SlateMdViewer?.onLayoutPrefsChanged?.();
      await savePrefs();
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
    });

    els.btnFont.addEventListener('click', async () => {
      state.prefs.font = state.prefs.font === 'mono' ? 'sans' : 'mono';
      applyPrefs();
      window.SlateMdViewer?.onLayoutPrefsChanged?.({ closeFloatingToc: false });
      await savePrefs();
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
    });

    els.btnTheme.addEventListener('click', async () => {
      state.prefs.theme = state.prefs.theme === 'dark' ? 'light' : 'dark';
      applyPrefs();
      await savePrefs();
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
    });

    els.btnZen.addEventListener('click', () => toggleZen(true));
    els.btnExitZen.addEventListener('click', () => {
      toggleZen(false);
      if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
    });

    els.btnFontDown.addEventListener('click', async () => {
      state.prefs.fontSize = Math.max(FONT_MIN, +(state.prefs.fontSize - FONT_STEP).toFixed(2));
      applyPrefs();
      window.SlateMdViewer?.onLayoutPrefsChanged?.({ closeFloatingToc: false });
      await savePrefs();
    });

    els.btnFontUp.addEventListener('click', async () => {
      state.prefs.fontSize = Math.min(FONT_MAX, +(state.prefs.fontSize + FONT_STEP).toFixed(2));
      applyPrefs();
      window.SlateMdViewer?.onLayoutPrefsChanged?.({ closeFloatingToc: false });
      await savePrefs();
    });

    els.btnCopy.addEventListener('click', exportMod.copyPadText);
    els.btnSave?.addEventListener('click', (e) => {
      e.stopPropagation();
      exportMod.toggleSaveMenu();
    });
    els.saveOptTxt?.addEventListener('click', () => exportMod.savePadAs('txt'));
    els.saveOptMd?.addEventListener('click', () => exportMod.savePadAs('md'));
    els.saveOptHtml?.addEventListener('click', () => exportMod.savePadAs('html'));
    els.saveOptPrint?.addEventListener('click', async () => {
      exportMod.closeSaveMenu();
      await window.SlateMdViewer?.printDocument();
    });
    els.saveOptAs?.addEventListener('click', exportMod.openSaveAsDialog);

    els.saveAsClose?.addEventListener('click', exportMod.closeSaveAsModal);
    els.saveAsCancel?.addEventListener('click', exportMod.closeSaveAsModal);
    els.saveAsModal?.addEventListener('click', (e) => {
      if (e.target === els.saveAsModal) exportMod.closeSaveAsModal();
    });
    document.querySelectorAll('.save-as-fmt').forEach((btn) => {
      btn.addEventListener('click', () => exportMod.setSaveAsFormat(btn.dataset.saveFmt));
    });
    els.saveAsConfirm?.addEventListener('click', exportMod.submitSaveAsModal);
    els.saveAsName?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        exportMod.submitSaveAsModal();
      }
    });

    els.btnClear.addEventListener('click', requestClearActivePad);
    els.btnClearAll?.addEventListener('click', openClearAllModal);
    els.confirmClose?.addEventListener('click', closeConfirmModal);
    els.confirmCancel?.addEventListener('click', closeConfirmModal);
    els.confirmOk?.addEventListener('click', executeClearAllPads);
    els.confirmModal?.addEventListener('click', (e) => {
      if (e.target === els.confirmModal) closeConfirmModal();
    });

    els.btnLinePos?.addEventListener('click', openGotoModal);
    els.gotoClose?.addEventListener('click', () => closeGotoModal());
    els.gotoCancel?.addEventListener('click', () => closeGotoModal());
    els.gotoModal?.addEventListener('click', (e) => {
      if (e.target === els.gotoModal) closeGotoModal();
    });
    els.gotoForm?.addEventListener('submit', (e) => {
      e.preventDefault();
      submitGotoModal();
    });

    document.addEventListener('click', (e) => {
      if (els.saveMenu && !els.saveMenu.hidden && !e.target.closest('#save-menu') && !e.target.closest('#btn-save')) {
        exportMod.closeSaveMenu();
      }
      if (state.armedAction && !e.target.closest('.tab-close') && !e.target.closest('#btn-clear')) {
        clearArmedAction();
      }
    });
    window.addEventListener('resize', exportMod.closeSaveMenu);

    els.btnAddMedia?.addEventListener('click', () => {
      els.mediaInput?.click();
    });
    els.mediaInput?.addEventListener('change', async () => {
      const files = Array.from(els.mediaInput.files || []);
      els.mediaInput.value = '';
      if (files.length > 0) {
        await mediaMod.handleDroppedFiles(files);
      }
    });
    els.btnPaste?.addEventListener('click', mediaMod.handlePasteButtonClick);

    getScrollContainers().forEach((el) => {
      el.addEventListener('scroll', () => handleContainerScroll(el), { passive: true });
      el.addEventListener('scrollend', () => {
        if (scrollPill.jump?.el === el) {
          scrollPill.jump = null;
          scrollPill.ignoreUntil = 0;
        }
      }, { passive: true });
      const cancelJumpGuard = () => {
        if (scrollPill.jump) {
          scrollPill.jump = null;
          scrollPill.ignoreUntil = 0;
        }
      };
      el.addEventListener('wheel', cancelJumpGuard, { passive: true });
      el.addEventListener('touchstart', cancelJumpGuard, { passive: true });
    });
    els.btnTop?.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      scrollPill.hovering = true;
      clearTimeout(scrollPill.fadeTimer);
      scrollPill.fadeTimer = null;
    });
    els.btnTop?.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      scrollPill.hovering = false;
      scheduleTopPillFade();
    });
    els.btnTop?.addEventListener('click', () => {
      const targetEl = (scrollPill.activeEl && !scrollPill.activeEl.hidden)
        ? scrollPill.activeEl
        : resolvePrimaryScrollContainer();
      if (!targetEl) return;
      const dir = els.btnTop.dataset.dir === 'down' ? 'down' : 'up';
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const maxScroll = Math.max(0, targetEl.scrollHeight - targetEl.clientHeight);
      const targetTop = dir === 'down' ? maxScroll : 0;
      scrollPill.ignoreUntil = Date.now() + SCROLL_JUMP_GUARD_MS;
      scrollPill.jump = reducedMotion ? null : { el: targetEl, targetTop, until: Date.now() + 2500 };
      hideTopPill({ resetAcc: true });
      els.btnTop.blur();
      targetEl.scrollTo({
        top: targetTop,
        behavior: reducedMotion ? 'auto' : 'smooth'
      });
    });

    els.stage.addEventListener('click', (e) => {
      if (document.body.classList.contains('zen')) peekZenPill();
      if (e.target === els.stage) {
        els.editor.focus();
        editorMod.setCaretInside(els.editor, true);
      }
      if (!e.target.closest('.media-card')) {
        els.editor.querySelectorAll('.media-card.is-active').forEach((c) => c.classList.remove('is-active'));
      }
    });

    els.stage.addEventListener('mousemove', () => {
      if (document.body.classList.contains('zen')) peekZenPill();
    });

    els.editor.addEventListener('dragstart', () => {
      state.internalEditorDrag = true;
    });

    els.editor.addEventListener('input', (e) => {
      if (state.isHydrating) return;
      state.toastUndoFresh = false;
      listsMod.tryInlineMarkdownTrigger();
      els.editor.querySelectorAll('.slate-check').forEach((row) => {
        const cb = row.querySelector(':scope > input[type="checkbox"]');
        if (!cb) {
          row.classList.remove('slate-check', 'is-checked');
          return;
        }
        if (cb.nextSibling?.tagName === 'BR' && cb.nextSibling.nextSibling) {
          cb.nextSibling.remove();
        }
      });

      if (
        els.editor.querySelectorAll('.media-card, .slate-check').length === 0 &&
        els.editor.textContent.replace(/\u200B/g, '') === '' &&
        els.editor.querySelectorAll('div, p').length <= 1 &&
        els.editor.querySelectorAll('br').length <= 1
      ) {
        els.editor.innerHTML = '';
      }
      updateStats();
      scheduleSave();
      listsMod.syncQuickFormatState();
      const isBreak = e?.inputType === 'insertParagraph' || e?.inputType === 'insertLineBreak';
      editorMod.pushHistorySnapshot({ immediate: isBreak });
    });

    els.editor.addEventListener('beforeinput', listsMod.handleEditorBeforeInput);
    els.editor.addEventListener('keydown', listsMod.handleEditorKeydown);
    els.editor.addEventListener('keyup', () => {
      listsMod.syncQuickFormatState();
      updateCursorPos();
    });

    els.editor.addEventListener('change', (e) => {
      if (e.target.matches('.slate-check > input[type="checkbox"]')) {
        const nextChecked = e.target.checked;
        e.target.checked = !nextChecked;
        e.target.toggleAttribute('checked', !nextChecked);
        e.target.closest('.slate-check')?.classList.toggle('is-checked', !nextChecked);
        editorMod.pushHistorySnapshot({ immediate: true });

        e.target.checked = nextChecked;
        e.target.toggleAttribute('checked', nextChecked);
        e.target.closest('.slate-check')?.classList.toggle('is-checked', nextChecked);
        editorMod.pushHistorySnapshot({ immediate: true });
        scheduleSave();
      }
    });

    els.editor.addEventListener('click', async (e) => {
      const anchor = e.target.closest('a[href]');
      if (anchor && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (db.isSafeHttpUrl(anchor.href)) {
          window.open(anchor.href, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      const actionBtn = e.target.closest('.media-action-btn');
      const card = e.target.closest('.media-card');
      if (!card) {
        listsMod.syncQuickFormatState();
        updateCursorPos();
        return;
      }

      els.editor.querySelectorAll('.media-card.is-active').forEach((c) => {
        if (c !== card) c.classList.remove('is-active');
      });
      card.classList.add('is-active');

      if (!actionBtn) {
        listsMod.syncQuickFormatState();
        updateCursorPos();
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const action = actionBtn.dataset.action;
      if (action === 'copy') {
        await mediaMod.copyCardImageToClipboard(card);
      } else if (action === 'download') {
        await mediaMod.downloadCardMedia(card);
      } else if (action === 'delete') {
        await commitPendingUndo();
        editorMod.pushHistorySnapshot({ immediate: true });
        const prevHtml = editorMod.serializeEditorHtml();
        const padId = state.activePadId;
        const mediaId = card.dataset.mediaId || '';

        card.remove();
        editorMod.pushHistorySnapshot({ immediate: true });
        updateStats();
        state.isDirty = true;
        await flushSave();
        els.editor.focus();

        registerPendingUndo({
          message: 'Media removed',
          mediaIds: mediaId ? [mediaId] : [],
          restore: () => restorePadSnapshot(padId, prevHtml),
          commit: async () => {
            await sweepOrphanMedia();
          }
        });
      } else if (action === 'toggle-loop') {
        const video = card.querySelector('video');
        if (!video) return;
        editorMod.pushHistorySnapshot({ immediate: true });
        const nextLoop = card.dataset.loop !== '1';
        if (nextLoop) {
          card.dataset.loop = '1';
          video.loop = true;
          video.muted = true;
          video.autoplay = true;
          video.play().catch(() => {});
          actionBtn.classList.add('is-on');
        } else {
          delete card.dataset.loop;
          video.loop = false;
          video.autoplay = false;
          actionBtn.classList.remove('is-on');
        }
        editorMod.pushHistorySnapshot({ immediate: true });
        scheduleSave();
      }
    });

    els.editor.addEventListener('dblclick', (e) => {
      const card = e.target.closest('.media-card');
      const img = e.target.closest('.media-card img');
      if (card && img && img.src) {
        mediaMod.openLightbox(img.src, card.dataset.name || 'Image');
      }
    });

    document.addEventListener('selectionchange', () => {
      if (window.SlateMdViewer?.isMdView()) {
        if (document.activeElement?.id === 'md-raw') updateCursorPos();
        return;
      }
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0);
        if (editorMod.isRangeInsideEditor(r)) {
          state.savedRange = r.cloneRange();
          listsMod.syncQuickFormatState();
          updateCursorPos();
        }
      }
    });

    document.addEventListener('paste', mediaMod.handlePasteEvent);

    // Global drag-and-drop shield & direct tab drop routing
    const hasDroppablePayload = (e) => {
      if (state.internalEditorDrag) return false;
      const types = Array.from(e.dataTransfer?.types || []);
      return types.includes('Files') || types.includes('text/plain');
    };

    const clearDropTargetUi = () => {
      if (state.activeDropTarget) {
        state.activeDropTarget.classList.remove('is-drop-target');
        state.activeDropTarget = null;
      }
      if (els.dropLabel) els.dropLabel.textContent = 'Drop media or text onto Slate';
    };

    window.addEventListener('dragenter', (e) => {
      if (!hasDroppablePayload(e)) return;
      e.preventDefault();
      state.dragDepth++;
      els.dropOverlay.classList.add('is-visible');
    });

    window.addEventListener('dragover', (e) => {
      const droppable = hasDroppablePayload(e);
      if (droppable || e.target === els.dropOverlay || els.dropOverlay.contains(e.target)) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        const tabEl = e.target.closest('.tab');
        const newBtn = e.target.closest('#btn-new-pad');
        const targetEl = tabEl || newBtn || null;
        if (state.activeDropTarget !== targetEl) {
          state.activeDropTarget?.classList.remove('is-drop-target');
          targetEl?.classList.add('is-drop-target');
          state.activeDropTarget = targetEl;
        }
        if (els.dropLabel) {
          if (tabEl) {
            const tp = state.pads.find((p) => p.id === tabEl.dataset.padId);
            els.dropLabel.textContent = `Drop onto "${tp?.title || 'Pad'}"`;
          } else if (newBtn) {
            els.dropLabel.textContent = 'Drop into New Pad';
          } else {
            const ap = getActivePad();
            els.dropLabel.textContent = `Drop onto "${ap?.title || 'Slate'}"`;
          }
        }
      }
    });

    window.addEventListener('dragleave', (e) => {
      if (!hasDroppablePayload(e)) return;
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) {
        els.dropOverlay.classList.remove('is-visible');
        clearDropTargetUi();
      }
    });

    window.addEventListener('drop', async (e) => {
      if (state.internalEditorDrag) {
        state.internalEditorDrag = false;
        state.dragDepth = 0;
        els.dropOverlay.classList.remove('is-visible');
        clearDropTargetUi();
        editorMod.pushHistorySnapshot({ immediate: true });
        scheduleSave();
        return;
      }

      const tabEl = e.target.closest('.tab');
      const targetPadId = tabEl?.dataset.padId || '';
      const isNewPadDrop = Boolean(e.target.closest('#btn-new-pad'));

      let mdHandlePromise = null;
      const dtItems = Array.from(e.dataTransfer?.items || []);
      const dtFiles = Array.from(e.dataTransfer?.files || []);
      const dtText = e.dataTransfer?.getData('text/plain') || '';
      if (dtItems.length === 1 && typeof dtItems[0].getAsFileSystemHandle === 'function') {
        const firstFile = dtFiles[0];
        if (firstFile && /\.(md|markdown)$/i.test(firstFile.name || '')) {
          mdHandlePromise = dtItems[0].getAsFileSystemHandle().catch(() => null);
        }
      }

      const droppable = hasDroppablePayload(e);
      if (droppable || e.target === els.dropOverlay || !els.editor.contains(e.target)) {
        e.preventDefault();
      }
      state.dragDepth = 0;
      els.dropOverlay.classList.remove('is-visible');
      clearDropTargetUi();

      if (mdHandlePromise) {
        const fsHandle = await mdHandlePromise;
        if (fsHandle && fsHandle.kind === 'file') {
          if (isNewPadDrop) {
            await window.SlateMdViewer?.openLocalHandle(fsHandle);
            return;
          }
          const targetPad = targetPadId ? state.pads.find((p) => p.id === targetPadId) : getActivePad();
          if (targetPad && (isPadEmpty(targetPad) || targetPad.kind === 'md')) {
            await window.SlateMdViewer?.openLocalHandle(fsHandle, {
              replacePadId: isPadEmpty(targetPad) ? targetPad.id : null
            });
            return;
          }
          if (targetPad && targetPad.id !== state.activePadId) {
            await switchPad(targetPad.id);
          }
          const ap = getActivePad();
          if (ap && ap.kind !== 'md' && window.SlateMdViewer?.isMdView()) {
            ap.viewMode = 'editor';
            await window.SlateMdViewer.syncForActivePad(ap);
          }
          const fileObj = dtFiles[0] || await fsHandle.getFile();
          editorMod.insertPlainTextAtCaret(await fileObj.text());
          showToast('Markdown file dropped', 'Open Live MD', () => window.SlateMdViewer?.openLocalHandle(fsHandle), 5000);
          return;
        }
      }

      if (dtFiles.length === 1 && /\.(md|markdown)$/i.test(dtFiles[0].name || '')) {
        const targetPad = isNewPadDrop ? null : (targetPadId ? state.pads.find((p) => p.id === targetPadId) : getActivePad());
        if (isNewPadDrop || !targetPad || isPadEmpty(targetPad) || targetPad.kind === 'md') {
          await window.SlateMdViewer?.handleInputFile(dtFiles[0], {
            replacePadId: !isNewPadDrop && targetPad && isPadEmpty(targetPad) ? targetPad.id : null
          });
          return;
        }
      }

      if (!isNewPadDrop) {
        const resolvedTarget = targetPadId ? state.pads.find((p) => p.id === targetPadId) : getActivePad();
        if (resolvedTarget?.kind === 'md' && dtFiles.length > 0) {
          showToast('Markdown tabs are text-only — drop media onto a scratchpad or +');
          return;
        }
      }

      if (isNewPadDrop) {
        await createNewPad();
      } else if (targetPadId && targetPadId !== state.activePadId) {
        await switchPad(targetPadId);
      }

      const active = getActivePad();
      if (active && active.kind === 'pad' && window.SlateMdViewer?.isMdView()) {
        active.viewMode = 'editor';
        await window.SlateMdViewer.syncForActivePad(active);
      }

      if (dtFiles.length > 0) {
        if (active?.kind === 'md') {
          showToast('Markdown tabs are text-only — drop media onto a scratchpad or +');
          return;
        }
        await mediaMod.handleDroppedFiles(dtFiles);
        return;
      }
      if (dtText && active?.kind !== 'md' && (isNewPadDrop || tabEl || !els.editor.contains(e.target))) {
        editorMod.insertPlainTextAtCaret(dtText);
      }
    });

    window.addEventListener('dragend', () => {
      state.internalEditorDrag = false;
      state.dragDepth = 0;
      els.dropOverlay.classList.remove('is-visible');
      clearDropTargetUi();
    });

    // Lightbox close
    els.lightboxClose.addEventListener('click', mediaMod.closeLightbox);
    els.lightbox.addEventListener('click', (e) => {
      if (e.target === els.lightbox) mediaMod.closeLightbox();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') {
        if (els.saveMenu && !els.saveMenu.hidden) {
          e.preventDefault();
          exportMod.closeSaveMenu();
          return;
        }
        if (els.saveAsModal && !els.saveAsModal.hidden) {
          e.preventDefault();
          exportMod.closeSaveAsModal();
          return;
        }
        if (els.confirmModal && !els.confirmModal.hidden) {
          e.preventDefault();
          closeConfirmModal();
          return;
        }
        if (!els.lightbox.hidden) {
          e.preventDefault();
          mediaMod.closeLightbox();
          return;
        }
        if (els.aboutModal && !els.aboutModal.hidden) {
          e.preventDefault();
          closeAboutModal();
          return;
        }
        if (els.gotoModal && !els.gotoModal.hidden) {
          e.preventDefault();
          closeGotoModal();
          return;
        }
        if (window.SlateMdViewer?.isTocFloatingOpen?.()) {
          e.preventDefault();
          window.SlateMdViewer.closeToc();
          return;
        }
        if (window.SlateMdViewer?.isFindOpen()) {
          e.preventDefault();
          window.SlateMdViewer.closeFind();
          return;
        }
        if (document.body.classList.contains('zen')) {
          e.preventDefault();
          toggleZen(false);
          if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
          return;
        }
      }

      const activeEl = document.activeElement;
      const isTextControl = Boolean(
        activeEl && activeEl.matches('textarea, input:not([type="checkbox"]), .tab-title[contenteditable="true"]')
      );

      if ((e.key === 'Home' || e.key === 'End') && !e.altKey && !e.metaKey && !e.shiftKey) {
        const hasOpenOverlay = Boolean(
          (els.saveMenu && !els.saveMenu.hidden) ||
          (els.saveAsModal && !els.saveAsModal.hidden) ||
          (els.confirmModal && !els.confirmModal.hidden) ||
          (els.lightbox && !els.lightbox.hidden) ||
          (els.aboutModal && !els.aboutModal.hidden) ||
          (els.gotoModal && !els.gotoModal.hidden)
        );
        const isEditable = Boolean(
          activeEl && activeEl.closest('textarea, input:not([type="checkbox"]), [contenteditable="true"]')
        );
        if (!hasOpenOverlay && !isEditable) {
          const targetEl = resolvePrimaryScrollContainer();
          if (targetEl) {
            e.preventDefault();
            scrollPill.ignoreUntil = Date.now() + SCROLL_JUMP_GUARD_MS;
            scrollPill.jump = null;
            hideTopPill({ resetAcc: true });
            targetEl.scrollTo({
              top: e.key === 'End' ? targetEl.scrollHeight : 0,
              behavior: 'auto'
            });
          }
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        exportMod.openSaveAsDialog();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          if (isTextControl) return;
          if (state.pendingUndo && state.toastUndoFresh) {
            e.preventDefault();
            const pending = state.pendingUndo;
            clearTimeout(pending.timer);
            state.pendingUndo = null;
            state.toastUndoFresh = false;
            state.pendingUndoMediaIds.clear();
            state.pendingUndoHandleIds.clear();
            hideToast();
            await pending.restore();
            return;
          }
          e.preventDefault();
          const pad = getActivePad();
          if (window.SlateMdViewer?.isMdView()) {
            if (pad?.kind === 'md') {
              await window.SlateMdViewer.undoMdTask();
            } else {
              await editorMod.undoActivePad();
              window.SlateMdViewer.refreshPreview();
            }
          } else {
            await editorMod.undoActivePad();
          }
          return;
        }
        if ((key === 'y' && !e.shiftKey) || (key === 'z' && e.shiftKey)) {
          if (isTextControl) return;
          e.preventDefault();
          const pad = getActivePad();
          if (window.SlateMdViewer?.isMdView()) {
            if (pad?.kind === 'md') {
              await window.SlateMdViewer.redoMdTask();
            } else {
              await editorMod.redoActivePad();
              window.SlateMdViewer.refreshPreview();
            }
          } else {
            await editorMod.redoActivePad();
          }
          return;
        }
        if (key === 'f' && !e.shiftKey && window.SlateMdViewer?.isMdView() && !document.getElementById('md-preview')?.hidden) {
          e.preventDefault();
          window.SlateMdViewer.focusFind();
          return;
        }
        if (key === 's' && !e.shiftKey) {
          e.preventDefault();
          const pad = getActivePad();
          if (pad?.kind === 'md' && pad.hasFileHandle) {
            await window.SlateMdViewer?.saveToDiskNow();
          } else if (pad?.kind === 'md') {
            await exportMod.savePadAs('md');
          } else {
            await exportMod.savePadAs('txt');
          }
          return;
        }
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'm') {
          e.preventDefault();
          window.SlateMdViewer?.toggleMdMode();
          return;
        }
        if (key === 'n') {
          e.preventDefault();
          createNewPad();
          return;
        }
        if (key === 'w') {
          e.preventDefault();
          if (state.activePadId) requestClosePad(state.activePadId);
          return;
        }
        if (key === 's') {
          e.preventDefault();
          exportMod.savePadAs('html');
          return;
        }
        if (/^[1-9]$/.test(key)) {
          const idx = Number(key) - 1;
          if (idx < state.pads.length) {
            e.preventDefault();
            switchPad(state.pads[idx].id);
          }
          return;
        }
      }
    });

    // Immediate flush on page hide / visibility hidden; drain Share queue on focus/visible
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushSave();
      } else if (document.visibilityState === 'visible') {
        drainShareQueue();
        window.SlateMdViewer?.checkExternalDiskChanges();
      }
    });
    window.addEventListener('focus', () => {
      drainShareQueue();
      window.SlateMdViewer?.checkExternalDiskChanges();
    });
    window.addEventListener('pagehide', () => {
      state.pendingUndo?.syncCommit?.();
      flushSave();
    });

    // Cross-window BroadcastChannel sync
    if (state.channel) {
      state.channel.addEventListener('message', async (e) => {
        const msg = e.data;
        if (!msg || msg.senderId === state.senderId || msg.type !== 'sync') return;

        const allPads = await db.getAll(db.STORE_PADS);
        allPads.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

        if (msg.padId === state.activePadId && (msg.action === 'save' || msg.action === 'clear' || msg.action === 'restore')) {
          const latest = allPads.find((p) => p.id === state.activePadId);
          if (latest && latest.updatedAt > state.activePadUpdatedAt) {
            showToast('Updated in another window', 'Reload', async () => {
              state.pads = allPads;
              state.isDirty = false;
              clearTimeout(state.saveTimer);
              state.activePadUpdatedAt = latest.updatedAt;
              syncBodyPadKindClass(latest);
              renderTabs();
              await refreshTotalMediaBytes();
              if (latest.kind !== 'md') await editorMod.hydrateEditorHtml(latest.html);
              await window.SlateMdViewer?.syncForActivePad(latest);
            }, 8000);
          }
        } else {
          const currentActive = getActivePad();
          state.pads = allPads;
          if ((!currentActive || !state.pads.some((p) => p.id === currentActive.id)) && state.pads.length > 0) {
            state.activePadId = state.pads[0].id;
            state.activePadUpdatedAt = state.pads[0].updatedAt;
            syncBodyPadKindClass(state.pads[0]);
            if (state.pads[0].kind !== 'md') await editorMod.hydrateEditorHtml(state.pads[0].html);
            await window.SlateMdViewer?.syncForActivePad(state.pads[0]);
          }
          renderTabs();
        }
      });
    }

    mediaMod.initResizeHandler();
  }

  // ---------- Bootstrap ----------

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      await navigator.serviceWorker.register('./sw.js', { scope: './' });
    } catch {
      // Service worker registration skipped if disallowed in context
    }
  }

  function initInstallPromptListeners() {
    if (isStandaloneMode() && els.btnInstall) {
      els.btnInstall.hidden = true;
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      if (isStandaloneMode()) return;
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (els.btnInstall) els.btnInstall.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      if (els.btnInstall) els.btnInstall.hidden = true;
    });
  }

  async function init() {
    initInstallPromptListeners();
    state.db = await db.openDb();

    const savedPrefs = await db.get(db.STORE_META, 'prefs');
    if (savedPrefs?.value) {
      state.prefs = { ...state.prefs, ...savedPrefs.value };
    }
    applyPrefs();

    let pads = await db.getAll(db.STORE_PADS);
    pads.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    if (pads.length === 0) {
      const firstPad = {
        id: db.makeId(),
        title: 'Pad 1',
        html: '',
        kind: 'pad',
        viewMode: 'editor',
        order: 0,
        updatedAt: Date.now()
      };
      await db.put(db.STORE_PADS, firstPad);
      pads = [firstPad];
    }

    state.pads = pads;
    const savedActive = await db.get(db.STORE_META, 'activePadId');
    const active = pads.find((p) => p.id === savedActive?.value) || pads[0];
    state.activePadId = active.id;
    state.activePadUpdatedAt = active.updatedAt;

    await refreshTotalMediaBytes();
    syncBodyPadKindClass(active);
    renderTabs();
    if (active.kind !== 'md') {
      await editorMod.hydrateEditorHtml(active.html);
    }
    bindEvents();

    window.SlateMdViewer?.init({
      getActivePad,
      getPads: () => state.pads,
      switchPad,
      savePad: (pad) => db.put(db.STORE_PADS, pad),
      openFilePad,
      getHandle: (padId) => db.get(db.STORE_HANDLES, padId),
      putHandle: (rec) => db.put(db.STORE_HANDLES, rec),
      deleteHandle: (padId) => db.delete(db.STORE_HANDLES, padId),
      openLightbox: mediaMod.openLightbox,
      showToast,
      setSaveIndicator,
      updateStats,
      updateCursorPos,
      updateStatsOverride: (txt) => { els.stats.textContent = txt; },
      updateTabLinkState,
      pulseTabFileDot,
      getPlainTextExport: editorMod.getPlainTextExport,
      applyScratchpadTaskToggle: editorMod.applyScratchpadTaskToggle,
      applyRawTextToScratchpad: editorMod.applyRawTextToScratchpad,
      hasActiveMedia: () => els.editor.querySelectorAll('.media-card').length > 0,
      isActivePadEmpty: () => exportMod.isPadExportEmpty(getActivePad()),
      broadcastSync,
      resetScrollPill,
      getEditorTopVisibleLine: editorMod.getEditorTopVisibleLine,
      jumpToEditorLine: editorMod.jumpToEditorLine,
      setActivePadUpdatedAt: (ts) => { state.activePadUpdatedAt = ts; }
    });

    await window.SlateMdViewer?.syncForActivePad(active);
    if (!window.SlateMdViewer?.isMdView()) {
      els.editor.focus();
    }
    updateCursorPos();
    await drainShareQueue();

    registerServiceWorker();
    setTimeout(() => {
      sweepOrphanMedia();
    }, GC_STARTUP_DELAY_MS);
  }

  init().catch((err) => {
    console.error('DRRKM Slate failed to initialize:', err);
  });
})();
