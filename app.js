(() => {
  'use strict';

  const DB_NAME = 'slate-db';
  const DB_VERSION = 2;
  const STORE_PADS = 'pads';
  const STORE_MEDIA = 'media';
  const STORE_META = 'meta';
  const STORE_HANDLES = 'handles';
  const SHARE_DB_NAME = 'slate-share-queue';
  const SHARE_DB_VERSION = 1;
  const SHARE_STORE = 'queue';
  const CHANNEL_NAME = 'drrkm-slate-sync';

  const SAVE_DEBOUNCE_MS = 300;
  const UNDO_TIMEOUT_MS = 5000;
  const ARM_TIMEOUT_MS = 3000;
  const HISTORY_DEBOUNCE_MS = 450;
  const MAX_HISTORY_ENTRIES = 50;
  const MAX_HISTORY_BYTES = 150000;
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

  const TEXT_EXTENSIONS = new Set([
    '.txt', '.md', '.markdown', '.json', '.csv', '.log',
    '.js', '.ts', '.css', '.html', '.xml', '.yml', '.yaml', '.ini', '.ps1', '.sh'
  ]);

  const MEDIA_MIME_BY_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.avif': 'image/avif',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.m4v': 'video/mp4',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4'
  };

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
    channel: 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL_NAME) : null
  };

  const scrollPill = {
    activeEl: null,
    fadeTimer: null,
    ignoreUntil: 0,
    jump: null,
    hovering: false,
    trackers: new WeakMap()
  };

  // ---------- Utilities ----------

  function makeId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 MB';
    if (bytes < 1024 * 1024) {
      const kb = bytes / 1024;
      return `${kb < 10 ? kb.toFixed(1).replace(/\.0$/, '') : Math.round(kb)} KB`;
    }
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(2).replace(/\.?0+$/, '')} MB`;
  }

  function isSafeHttpUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function isTextFile(file) {
    if (file.type && file.type.startsWith('text/')) return true;
    const name = file.name || '';
    const dot = name.lastIndexOf('.');
    if (dot === -1) return false;
    return TEXT_EXTENSIONS.has(name.slice(dot).toLowerCase());
  }

  function mediaKindFromMime(mime) {
    if (!mime) return null;
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('video/')) return 'video';
    if (mime.startsWith('audio/')) return 'audio';
    return null;
  }

  function inferMediaMime(filename) {
    const name = filename || '';
    const dot = name.lastIndexOf('.');
    if (dot === -1) return '';
    return MEDIA_MIME_BY_EXT[name.slice(dot).toLowerCase()] || '';
  }

  function getActivePad() {
    return state.pads.find((p) => p.id === state.activePadId) || null;
  }

  function nextPadTitle() {
    let n = 1;
    const existing = new Set(state.pads.map((p) => p.title));
    while (existing.has(`Pad ${n}`)) n++;
    return `Pad ${n}`;
  }

  function extractMediaIdsFromHtml(html) {
    const ids = new Set();
    if (!html) return ids;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('[data-media-id]').forEach((el) => {
      const id = el.getAttribute('data-media-id');
      if (id) ids.add(id);
    });
    return ids;
  }

  function extractMediaIdsFromNode(root) {
    const ids = new Set();
    root.querySelectorAll('[data-media-id]').forEach((el) => {
      const id = el.getAttribute('data-media-id');
      if (id) ids.add(id);
    });
    return ids;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function triggerDownload(blobOrUrl, filename) {
    const a = document.createElement('a');
    let revoke = null;
    if (blobOrUrl instanceof Blob) {
      revoke = URL.createObjectURL(blobOrUrl);
      a.href = revoke;
    } else {
      a.href = blobOrUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    }
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (revoke) {
      setTimeout(() => URL.revokeObjectURL(revoke), 1000);
    }
  }

  // ---------- IndexedDB Layer ----------

  function reqPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PADS)) {
          db.createObjectStore(STORE_PADS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_HANDLES)) {
          db.createObjectStore(STORE_HANDLES, { keyPath: 'padId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbGet(storeName, key) {
    const tx = state.db.transaction(storeName, 'readonly');
    return reqPromise(tx.objectStore(storeName).get(key));
  }

  async function dbGetAll(storeName) {
    const tx = state.db.transaction(storeName, 'readonly');
    return reqPromise(tx.objectStore(storeName).getAll());
  }

  async function dbGetAllKeys(storeName) {
    const tx = state.db.transaction(storeName, 'readonly');
    return reqPromise(tx.objectStore(storeName).getAllKeys());
  }

  async function dbPut(storeName, value) {
    const tx = state.db.transaction(storeName, 'readwrite');
    return reqPromise(tx.objectStore(storeName).put(value));
  }

  async function dbDelete(storeName, key) {
    const tx = state.db.transaction(storeName, 'readwrite');
    return reqPromise(tx.objectStore(storeName).delete(key));
  }

  async function dbDeleteMany(storeName, keys) {
    if (!keys.length) return;
    const tx = state.db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    keys.forEach((k) => store.delete(k));
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function refreshTotalMediaBytes() {
    let total = 0;
    const tx = state.db.transaction(STORE_MEDIA, 'readonly');
    const store = tx.objectStore(STORE_MEDIA);
    await new Promise((resolve, reject) => {
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          total += Number(cursor.value?.size || cursor.value?.blob?.size || 0);
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => reject(req.error);
    });
    state.totalMediaBytes = total;
  }

  // ---------- Toast & Save Indicator ----------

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
    await dbPut(STORE_META, { key: 'prefs', value: state.prefs });
  }

  async function saveActivePadMeta() {
    await dbPut(STORE_META, { key: 'activePadId', value: state.activePadId });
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

  // ---------- Serialization & Media Rehydration ----------

  function sanitizeFragment(root) {
    root.querySelectorAll('script, iframe, object, embed, style, link').forEach((n) => n.remove());
    root.querySelectorAll('*').forEach((el) => {
      Array.from(el.attributes).forEach((attr) => {
        if (attr.name.toLowerCase().startsWith('on')) {
          el.removeAttribute(attr.name);
        }
      });
    });
  }

  function serializeEditorHtml() {
    const clone = els.editor.cloneNode(true);
    sanitizeFragment(clone);

    const liveInputs = els.editor.querySelectorAll('.slate-check > input[type="checkbox"]');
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
      } else if (remoteSrc && mediaEl && isSafeHttpUrl(remoteSrc)) {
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

  function createActionButton(action, label, extraClass = '') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `media-action-btn ${extraClass}`.trim();
    btn.dataset.action = action;
    btn.textContent = label;
    return btn;
  }

  function buildMediaCardElement({ mediaId = '', remoteSrc = '', url, mime, name, size = 0, loop = false, width = '' }) {
    const kind = mediaKindFromMime(mime) || 'image';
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
      actions.appendChild(createActionButton('copy', 'Copy'));
    } else if (kind === 'video') {
      actions.appendChild(createActionButton('toggle-loop', 'Loop/GIF', isLoop ? 'is-on' : ''));
    }
    actions.appendChild(createActionButton('download', 'Download'));
    actions.appendChild(createActionButton('delete', 'Delete', 'is-danger'));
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
    for (const [id, url] of state.objectUrls.entries()) {
      if (!keepIds.has(id)) {
        URL.revokeObjectURL(url);
        state.objectUrls.delete(id);
      }
    }
  }

  function syncBodyPadKindClass(pad) {
    document.body.classList.toggle('is-md-pad', pad?.kind === 'md');
  }

  function isPadEmpty(pad) {
    if (!pad) return true;
    if (pad.kind === 'md') return !(pad.md || '').trim();
    if (pad.id === state.activePadId) return isEffectivelyEmptyEditor();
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

  function applyEditorFragFromHtml(rawHtml, mediaRecords = null) {
    els.editor.innerHTML = '';
    if (!rawHtml) {
      updateStats();
      resetScrollPill();
      syncQuickFormatState();
      return;
    }

    const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
    sanitizeFragment(doc.body);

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
      const url = mediaId ? state.objectUrls.get(mediaId) || '' : remoteSrc;

      if (mediaId && !url) {
        const missing = document.createElement('div');
        missing.className = 'media-audio-head';
        missing.textContent = `Missing local media (${card.dataset.name || mediaId})`;
        card.innerHTML = '';
        card.appendChild(missing);
        return;
      }
      if (!mediaId && remoteSrc && !isSafeHttpUrl(remoteSrc)) {
        card.remove();
        return;
      }
      if (mediaRecords && mediaRecords.has(mediaId)) {
        const rec = mediaRecords.get(mediaId);
        card.dataset.mime = card.dataset.mime || rec.mime;
        card.dataset.name = card.dataset.name || rec.name;
        card.dataset.size = card.dataset.size || String(rec.size || rec.blob.size || 0);
      }
      populateMediaCardElement(card, url);
    });

    els.editor.innerHTML = '';
    els.editor.appendChild(frag);
    ensureEditableEdges();
    updateStats();
    resetScrollPill();
    syncQuickFormatState();
  }

  async function hydrateEditorHtml(rawHtml) {
    const seq = ++state.hydrateSeq;
    state.isHydrating = true;
    try {
      const neededIds = extractMediaIdsFromHtml(rawHtml);
      revokeUnusedObjectUrls(neededIds);

      const mediaRecords = new Map();
      for (const id of neededIds) {
        if (!state.objectUrls.has(id)) {
          const record = await dbGet(STORE_MEDIA, id);
          if (seq !== state.hydrateSeq) return;
          if (record && record.blob) {
            state.objectUrls.set(id, URL.createObjectURL(record.blob));
            mediaRecords.set(id, record);
          }
        }
      }

      if (seq !== state.hydrateSeq) return;
      applyEditorFragFromHtml(rawHtml, mediaRecords);
      const pad = getActivePad();
      if (pad && pad.kind !== 'md') ensureInitialHistory(pad.id);
    } finally {
      if (seq === state.hydrateSeq) {
        state.isHydrating = false;
      }
    }
  }

  // ---------- Telemetry & Plain Text Extraction ----------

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
    return extractLineTexts(els.editor, { includeCheckboxPrefix: true }).join('\n');
  }

  function updateStats() {
    const mediaCount = els.editor.querySelectorAll('.media-card').length;
    const rawLines = extractLineTexts(els.editor, { includeCheckboxPrefix: false });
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

    els.stats.textContent = `${lines} lines · ${words} words · ${chars} chars · ${mediaCount} media · ${formatBytes(state.totalMediaBytes)}`;
    updateCursorPos();
  }

  function getEditorCursorPos() {
    const range = getSyncRange();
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

    const rootLimit = targetNode === els.editor ? Math.min(targetOffset, els.editor.childNodes.length) : els.editor.childNodes.length;
    for (let i = 0; i < rootLimit; i++) {
      const child = els.editor.childNodes[i];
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

    els.editor.childNodes.forEach((child, idx) => {
      if (child.nodeType === Node.TEXT_NODE) {
        walkInlineTextBreaks(child, els.editor);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.classList.contains('media-card')) {
          inlineStarted = false;
          return;
        }
        if (child.tagName === 'BR') {
          if (!inlineStarted) {
            lines.push({ node: els.editor, offset: idx, scrollEl: child });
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
      lines.push({ node: els.editor, offset: 0, scrollEl: els.editor });
    }
    return lines;
  }

  function getEditorTopVisibleLine() {
    if (!els.stage || els.stage.scrollTop <= 12) return 1;
    const lines = getEditorLineMap();
    const threshold = els.stage.getBoundingClientRect().top + 12;
    for (let i = 0; i < lines.length; i++) {
      const entry = lines[i];
      let rect = null;
      if (entry.scrollEl && entry.scrollEl !== els.editor && entry.scrollEl.getBoundingClientRect) {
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
    const lines = getEditorLineMap();
    const idx = Math.max(0, Math.min(lines.length - 1, (Number(lineNum) || 1) - 1));
    const target = lines[idx];
    if (!target) return;

    if (focus) els.editor.focus({ preventScroll: true });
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
    state.savedRange = r.cloneRange();

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scrollBehavior = reducedMotion ? 'auto' : behavior;
    let rect = null;
    if (target.scrollEl && target.scrollEl !== els.editor && target.scrollEl.getBoundingClientRect) {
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
        els.stage.scrollTop = 0;
      } else {
        els.stage.scrollTo({ top: 0, behavior: scrollBehavior });
      }
    } else if (rect && (rect.height > 0 || rect.top !== 0)) {
      const stageRect = els.stage.getBoundingClientRect();
      const nextTop = align === 'top'
        ? els.stage.scrollTop + (rect.top - stageRect.top) - 16
        : els.stage.scrollTop + (rect.top - stageRect.top) - (els.stage.clientHeight / 2) + (rect.height / 2);
      if (scrollBehavior === 'auto') {
        els.stage.scrollTop = Math.max(0, nextTop);
      } else {
        els.stage.scrollTo({ top: Math.max(0, nextTop), behavior: scrollBehavior });
      }
    } else {
      if (scrollBehavior === 'auto') {
        els.stage.scrollTop = 0;
      } else {
        els.stage.scrollTo({ top: 0, behavior: scrollBehavior });
      }
    }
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
    const pos = getEditorCursorPos();
    els.btnLinePos.hidden = false;
    els.btnLinePos.textContent = `Line ${pos.line}`;
  }

  // ---------- Per-Pad Undo/Redo History ----------

  function getPadHistory(padId) {
    let entry = state.history.get(padId);
    if (!entry) {
      entry = { stack: [], index: -1, timer: null };
      state.history.set(padId, entry);
    }
    return entry;
  }

  function computeEditorCaretOffset() {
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
      if (node.nodeType === Node.ELEMENT_NODE && node !== els.editor &&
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

    walk(els.editor);
    return found ? count : null;
  }

  function restoreCaretOffset(targetOffset) {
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
      state.savedRange = r.cloneRange();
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
        if (node !== els.editor && (node.tagName === 'DIV' || node.tagName === 'P' || node.tagName === 'BR')) {
          count += 1;
          if (count === targetOffset) {
            if (node.classList.contains('slate-check')) {
              setCaretInChecklist(node, 0);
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

    walk(els.editor);
    if (!placed) setCaretInside(els.editor, true);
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
    const pad = getActivePad();
    if (!pad || pad.kind === 'md' || state.isHydrating) return;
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
    const neededIds = extractMediaIdsFromHtml(snap.html);
    const allCached = Array.from(neededIds).every((id) => state.objectUrls.has(id));

    if (allCached) {
      state.isHydrating = true;
      try {
        applyEditorFragFromHtml(snap.html);
        restoreCaretOffset(snap.caretOffset);
      } finally {
        state.isHydrating = false;
      }
    } else {
      await hydrateEditorHtml(snap.html);
      restoreCaretOffset(snap.caretOffset);
    }
    scheduleSave();
  }

  async function undoActivePad() {
    const pad = getActivePad();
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
    const pad = getActivePad();
    if (!pad || pad.kind === 'md') return;
    const entry = getPadHistory(pad.id);
    clearTimeout(entry.timer);
    entry.timer = null;
    if (entry.index >= entry.stack.length - 1) return;
    entry.index++;
    await applyHistoryEntry(entry.stack[entry.index]);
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

    pad.html = serializeEditorHtml();
    pad.updatedAt = Date.now();
    state.activePadUpdatedAt = pad.updatedAt;
    state.isDirty = false;

    await dbPut(STORE_PADS, pad);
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

  async function sweepOrphanMedia() {
    if (!state.db) return;
    const pads = await dbGetAll(STORE_PADS);
    const referenced = new Set(state.pendingUndoMediaIds);

    pads.forEach((pad) => {
      extractMediaIdsFromHtml(pad.html).forEach((id) => referenced.add(id));
    });
    extractMediaIdsFromNode(els.editor).forEach((id) => referenced.add(id));
    state.history.forEach((entry) => {
      entry.stack.forEach((snap) => {
        extractMediaIdsFromHtml(snap.html).forEach((id) => referenced.add(id));
      });
    });

    const allMediaKeys = await dbGetAllKeys(STORE_MEDIA);
    const orphans = allMediaKeys.filter((id) => !referenced.has(id));
    if (orphans.length) {
      await dbDeleteMany(STORE_MEDIA, orphans);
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
    const allHandleKeys = await dbGetAllKeys(STORE_HANDLES);
    const orphanHandles = allHandleKeys.filter((id) => !livePadIds.has(id));
    if (orphanHandles.length) {
      await dbDeleteMany(STORE_HANDLES, orphanHandles);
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
      await hydrateEditorHtml(target.html);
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
      id: makeId(),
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
    await dbPut(STORE_PADS, pad);
    await saveActivePadMeta();
    state.lastCreatedPadId = pad.id;
    syncBodyPadKindClass(pad);
    renderTabs();
    await hydrateEditorHtml('');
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
        id: makeId(),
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
      await dbPut(STORE_HANDLES, { padId: pad.id, handle, name: title, lastModified });
      state.tabLinkStates.set(pad.id, 'ok');
    } else if (replacePadId && pad) {
      await dbDelete(STORE_HANDLES, pad.id);
      state.tabLinkStates.delete(pad.id);
    }

    state.activePadId = pad.id;
    state.activePadUpdatedAt = pad.updatedAt;
    state.savedRange = null;
    await dbPut(STORE_PADS, pad);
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
        await dbPut(STORE_PADS, pad);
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
    const mediaIds = extractMediaIdsFromHtml(closedPad.html);
    const hadHandle = Boolean(closedPad.hasFileHandle);
    const closedHistory = state.history.get(closedPad.id) || null;
    state.pads.splice(idx, 1);
    await dbDelete(STORE_PADS, closedPad.id);
    broadcastSync(closedPad.id, Date.now(), 'delete');

    let replacementPad = null;
    let nextActive = null;

    if (state.pads.length === 0) {
      replacementPad = {
        id: makeId(),
        title: 'Pad 1',
        html: '',
        kind: 'pad',
        viewMode: 'editor',
        order: 0,
        updatedAt: Date.now()
      };
      state.pads.push(replacementPad);
      await dbPut(STORE_PADS, replacementPad);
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
        await hydrateEditorHtml(nextActive.html);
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
            await dbDelete(STORE_PADS, replacementPad.id);
          }
        }
        if (closedHistory) state.history.set(closedPad.id, closedHistory);
        state.pads.push(closedPad);
        state.pads.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        await dbPut(STORE_PADS, closedPad);
        state.activePadId = closedPad.id;
        state.activePadUpdatedAt = closedPad.updatedAt;
        await saveActivePadMeta();
        syncBodyPadKindClass(closedPad);
        renderTabs();
        if (closedPad.kind !== 'md') await hydrateEditorHtml(closedPad.html);
        await window.SlateMdViewer?.syncForActivePad(closedPad);
        if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
        broadcastSync(closedPad.id, closedPad.updatedAt, 'restore');
      },
      commit: async () => {
        state.history.delete(closedPad.id);
        if (hadHandle) await dbDelete(STORE_HANDLES, closedPad.id);
        await sweepOrphanMedia();
      }
    });
  }

  async function restorePadSnapshot(padId, html) {
    const target = state.pads.find((p) => p.id === padId);
    if (!target) return;
    target.html = html;
    target.updatedAt = Date.now();
    await dbPut(STORE_PADS, target);
    if (state.activePadId === padId) {
      state.activePadUpdatedAt = target.updatedAt;
      await hydrateEditorHtml(html);
      pushHistorySnapshot({ immediate: true });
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
      await dbPut(STORE_PADS, pad);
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
          await dbPut(STORE_PADS, t);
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

    const prevHtml = serializeEditorHtml();
    if (!prevHtml && els.editor.innerHTML === '') {
      showToast('Pad is already empty');
      return;
    }
    pushHistorySnapshot({ immediate: true });

    const padId = pad.id;
    const mediaIds = extractMediaIdsFromHtml(prevHtml);

    pad.html = '';
    pad.updatedAt = Date.now();
    state.activePadUpdatedAt = pad.updatedAt;
    await dbPut(STORE_PADS, pad);
    await hydrateEditorHtml('');
    pushHistorySnapshot({ immediate: true });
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
    closeSaveMenu();
    if (!els.confirmModal) return;
    await flushSave();
    const nonEmptyCount = state.pads.filter((p) => !isPadEmpty(p)).length;
    const mediaIds = new Set();
    state.pads.forEach((p) => {
      const h = p.id === state.activePadId && p.kind !== 'md' ? serializeEditorHtml() : p.html;
      extractMediaIdsFromHtml(h).forEach((id) => mediaIds.add(id));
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
        return { ...p, html: serializeEditorHtml() };
      }
      return { ...p };
    });
    const prevActiveId = state.activePadId;
    const prevHistory = new Map(state.history);
    const mediaIds = new Set();
    const handleIds = [];

    prevPads.forEach((p) => {
      extractMediaIdsFromHtml(p.html).forEach((id) => mediaIds.add(id));
      if (p.hasFileHandle) handleIds.push(p.id);
    });
    prevHistory.forEach((entry) => {
      entry.stack.forEach((snap) => extractMediaIdsFromHtml(snap.html).forEach((id) => mediaIds.add(id)));
    });

    await dbDeleteMany(STORE_PADS, prevPads.map((p) => p.id));
    state.history.clear();

    const freshPad = {
      id: makeId(),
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
    await dbPut(STORE_PADS, freshPad);
    await saveActivePadMeta();
    syncBodyPadKindClass(freshPad);
    renderTabs();
    await hydrateEditorHtml('');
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
        await dbDelete(STORE_PADS, freshPad.id);
        state.pads = prevPads.map((p) => ({ ...p }));
        state.history = prevHistory;
        for (const p of state.pads) {
          await dbPut(STORE_PADS, p);
        }
        const restoreActive = state.pads.find((p) => p.id === prevActiveId) || state.pads[0];
        state.activePadId = restoreActive.id;
        state.activePadUpdatedAt = restoreActive.updatedAt;
        await saveActivePadMeta();
        syncBodyPadKindClass(restoreActive);
        renderTabs();
        if (restoreActive.kind !== 'md') await hydrateEditorHtml(restoreActive.html);
        await window.SlateMdViewer?.syncForActivePad(restoreActive);
        if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
        broadcastSync(restoreActive.id, restoreActive.updatedAt, 'restore');
      },
      commit: async () => {
        if (handleIds.length) await dbDeleteMany(STORE_HANDLES, handleIds);
        await sweepOrphanMedia();
      }
    });
  }

  // ---------- Caret & Editor Insertion Helpers ----------

  function isRangeInsideEditor(range) {
    return range && (els.editor === range.commonAncestorContainer || els.editor.contains(range.commonAncestorContainer));
  }

  function getTargetRange() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (isRangeInsideEditor(r)) return r;
    }
    if (state.savedRange && isRangeInsideEditor(state.savedRange)) {
      return state.savedRange.cloneRange();
    }
    const r = document.createRange();
    r.selectNodeContents(els.editor);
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
    state.savedRange = r.cloneRange();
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
    state.savedRange = r.cloneRange();
  }

  function makeEmptyLine() {
    const div = document.createElement('div');
    div.appendChild(document.createElement('br'));
    return div;
  }

  function ensureEditableEdges() {
    const cards = els.editor.querySelectorAll('.media-card');
    if (!cards.length) return;

    const first = els.editor.firstElementChild;
    if (first && first.classList.contains('media-card')) {
      els.editor.insertBefore(makeEmptyLine(), first);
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
    let cur = node;
    while (cur && cur.parentNode !== els.editor) {
      cur = cur.parentNode;
    }
    return cur && cur.nodeType === Node.ELEMENT_NODE && cur.parentNode === els.editor ? cur : null;
  }

  function insertMediaCard(card) {
    pushHistorySnapshot({ immediate: true });
    els.editor.focus({ preventScroll: true });
    const range = getTargetRange();
    const block = topLevelBlockForNode(range.startContainer);

    if (!els.editor.firstChild) {
      els.editor.appendChild(makeEmptyLine());
      els.editor.appendChild(card);
      const trailing = makeEmptyLine();
      els.editor.appendChild(trailing);
      setCaretInside(trailing, false);
    } else if (block && block.nodeType === Node.ELEMENT_NODE && !block.classList.contains('media-card')) {
      const isBlockEmpty = block.textContent.replace(/\u200B/g, '') === '' && !block.querySelector('input');
      if (isBlockEmpty) {
        if (!block.previousSibling) {
          els.editor.insertBefore(makeEmptyLine(), block);
        }
        els.editor.insertBefore(card, block);
        if (!block.nextSibling || (block.nextSibling.nodeType === Node.ELEMENT_NODE && block.nextSibling.classList.contains('media-card'))) {
          setCaretInside(block, false);
        } else {
          const trailing = makeEmptyLine();
          els.editor.insertBefore(trailing, block);
          block.remove();
          setCaretInside(trailing, false);
        }
      } else {
        els.editor.insertBefore(card, block.nextSibling);
        const trailing = makeEmptyLine();
        els.editor.insertBefore(trailing, card.nextSibling);
        setCaretInside(trailing, false);
      }
    } else {
      els.editor.appendChild(card);
      const trailing = makeEmptyLine();
      els.editor.appendChild(trailing);
      setCaretInside(trailing, false);
    }

    ensureEditableEdges();
    card.classList.add('is-entering');
    card.addEventListener('animationend', () => {
      card.classList.remove('is-entering');
    }, { once: true });
    card.scrollIntoView({ block: 'nearest' });
    updateStats();
    scheduleSave();
    pushHistorySnapshot({ immediate: true });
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
      if (isSafeHttpUrl(url)) {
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
    pushHistorySnapshot({ immediate: true });
    const normalized = rawText.replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
    els.editor.focus({ preventScroll: true });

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
        const targetEditorChild = savedEndContainer === els.editor
          ? (els.editor.childNodes[savedEndOffset] || null)
          : null;

        let anchor = range.startContainer;
        while (anchor && anchor.parentNode !== els.editor) {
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
          if (savedEndContainer !== els.editor) {
            range.setStart(savedEndContainer, savedEndOffset);
          } else if (targetEditorChild && targetEditorChild.parentNode === wrap) {
            const childIdx = Array.prototype.indexOf.call(wrap.childNodes, targetEditorChild);
            range.setStart(wrap, childIdx);
          } else {
            range.setStart(wrap, wrap.childNodes.length);
          }
          range.collapse(true);
        } else {
          const refNode = els.editor.childNodes[range.startOffset] || null;
          els.editor.insertBefore(wrap, refNode);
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
        els.editor.insertBefore(div, lastDiv.nextSibling);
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
        state.savedRange = caretRange.cloneRange();
      } else {
        setCaretInside(lastDiv, true);
      }
    }

    updateStats();
    scheduleSave();
    pushHistorySnapshot({ immediate: true });
  }

  // ---------- Media Storage & Paste / Drop Pipelines ----------

  async function saveBlobAndInsert(blob, name, mimeOverride = '') {
    const mime = mimeOverride || blob.type || 'application/octet-stream';
    const kind = mediaKindFromMime(mime);
    if (!kind) return false;

    const id = makeId();
    const record = {
      id,
      blob,
      mime,
      name: name || `${kind}-${Date.now()}`,
      size: blob.size,
      createdAt: Date.now()
    };

    await dbPut(STORE_MEDIA, record);
    const url = URL.createObjectURL(blob);
    state.objectUrls.set(id, url);
    state.totalMediaBytes += blob.size;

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
    if (!isSafeHttpUrl(src)) return false;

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
      if (src.startsWith('data:image/') || isSafeHttpUrl(src)) {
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
        insertPlainTextAtCaret(plain);
      }
      for (const src of imgSrcs) {
        await handleWebImageUrl(src);
      }
      return true;
    }
    if (plain) {
      if (onWillHandle) onWillHandle();
      insertPlainTextAtCaret(plain);
      return true;
    }
    return false;
  }

  async function handlePasteEvent(e) {
    if (e.target && e.target.classList?.contains('tab-title')) return;
    if (window.SlateMdViewer?.isMdView()) return;
    state.toastUndoFresh = false;
    const dt = e.clipboardData;
    if (!dt) return;

    const mediaFiles = [];
    if (dt.items) {
      for (const item of dt.items) {
        if (item.kind === 'file' && mediaKindFromMime(item.type)) {
          const f = item.getAsFile();
          if (f) mediaFiles.push(f);
        }
      }
    }
    if (!mediaFiles.length && dt.files) {
      for (const f of dt.files) {
        if (mediaKindFromMime(f.type)) mediaFiles.push(f);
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
    state.toastUndoFresh = false;
    let permissionDenied = false;

    if (navigator.clipboard?.read) {
      try {
        const items = await navigator.clipboard.read();
        let inserted = false;
        let html = '';
        let plain = '';

        for (const item of items) {
          const mediaType = item.types.find((t) => mediaKindFromMime(t));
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
          insertPlainTextAtCaret(text);
          return;
        }
        permissionDenied = false;
      } catch {
        permissionDenied = true;
      }
    } else if (!navigator.clipboard?.read) {
      permissionDenied = true;
    }

    showToast(
      permissionDenied
        ? 'Clipboard blocked — use + Media or long-press Paste'
        : 'Clipboard is empty'
    );
  }

  async function handleDroppedFiles(files) {
    for (const file of files) {
      const effectiveMime = mediaKindFromMime(file.type) ? file.type : inferMediaMime(file.name);
      if (mediaKindFromMime(effectiveMime)) {
        await saveBlobAndInsert(file, file.name || '', effectiveMime);
      } else if (isTextFile(file)) {
        const txt = await file.text();
        insertPlainTextAtCaret(txt);
      } else {
        showToast(`Unsupported file type: ${file.name || 'file'}`);
      }
    }
  }

  // ---------- Android Share Target Queue ----------

  function openShareDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(SHARE_DB_NAME, SHARE_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SHARE_STORE)) {
          db.createObjectStore(SHARE_STORE, { autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function readAndClearShareQueue() {
    const db = await openShareDb();
    try {
      const tx = db.transaction(SHARE_STORE, 'readwrite');
      const store = tx.objectStore(SHARE_STORE);
      const records = await reqPromise(store.getAll());
      if (records.length > 0) {
        store.clear();
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return records;
    } finally {
      db.close();
    }
  }

  function stripSharedQueryParam() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('shared')) return;
    params.delete('shared');
    const query = params.toString();
    const cleanUrl = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
    window.history.replaceState(null, '', cleanUrl);
  }

  function assembleSharedText(record) {
    const title = String(record?.title || '').trim();
    const text = String(record?.text || '').trim();
    const url = String(record?.url || '').trim();
    const lines = [];

    const textLines = text ? text.split(/\r?\n/).map((line) => line.trim()) : [];
    if (title && title !== text && title !== url && !textLines.includes(title)) {
      lines.push(title);
    }
    if (text) {
      lines.push(text);
    }
    if (url && !lines.some((part) => part === url || part.includes(url))) {
      lines.push(url);
    }
    return lines.join('\n');
  }

  function moveCaretToEndOfEditor() {
    const hasContent =
      els.editor.querySelector('.media-card, .slate-check') !== null ||
      els.editor.textContent.replace(/\u200B/g, '') !== '';
    if (!hasContent) return;

    const last = els.editor.lastElementChild;
    const lastIsEmptyBlock = last &&
      (last.tagName === 'DIV' || last.tagName === 'P') &&
      !last.classList.contains('media-card') &&
      !last.classList.contains('slate-check') &&
      last.textContent.replace(/\u200B/g, '') === '';
    if (lastIsEmptyBlock) {
      setCaretInside(last, false);
    } else {
      const line = makeEmptyLine();
      els.editor.appendChild(line);
      setCaretInside(line, false);
    }
  }

  function drainShareQueue() {
    if (state.shareDrainPromise) return state.shareDrainPromise;
    state.shareDrainPromise = (async () => {
      try {
        stripSharedQueryParam();
        const records = await readAndClearShareQueue();
        if (!records.length) return;

        let added = false;
        for (const record of records) {
          const sharedText = assembleSharedText(record);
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

          moveCaretToEndOfEditor();
          if (sharedText) {
            insertPlainTextAtCaret(sharedText);
            added = true;
          }
          if (files.length > 0) {
            await handleDroppedFiles(files);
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

  // ---------- Checklists & Inline Triggers ----------

  function createChecklistRow(trailingNodes = []) {
    const row = document.createElement('div');
    row.className = 'slate-check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('contenteditable', 'false');
    row.appendChild(cb);

    if (trailingNodes.length) {
      trailingNodes.forEach((n) => row.appendChild(n));
    } else {
      row.appendChild(document.createElement('br'));
    }
    return row;
  }

  function setCaretInChecklist(row, offset = 0) {
    const sel = window.getSelection();
    const r = document.createRange();
    const textNode = Array.from(row.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    if (textNode) {
      r.setStart(textNode, Math.min(offset, textNode.nodeValue.length));
    } else {
      const cb = row.querySelector('input[type="checkbox"]');
      r.setStartAfter(cb);
    }
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    state.savedRange = r.cloneRange();
  }

  function getChecklistTextLength(row) {
    let text = '';
    row.childNodes.forEach((n) => {
      if (n.nodeType === Node.TEXT_NODE) text += n.nodeValue;
      else if (n.nodeType === Node.ELEMENT_NODE && n.tagName !== 'INPUT' && n.tagName !== 'BR') {
        text += n.textContent;
      }
    });
    return text.replace(/\u200B/g, '').trim().length;
  }

  function tryInlineMarkdownTrigger() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;

    const range = sel.getRangeAt(0);
    if (!isRangeInsideEditor(range)) return;
    if (range.startContainer.nodeType !== Node.TEXT_NODE) return;

    const textNode = range.startContainer;
    if (textNode.parentElement?.closest('.slate-check, .media-card')) return;

    const block = topLevelBlockForNode(textNode);
    const beforeRange = document.createRange();
    if (block) {
      beforeRange.setStart(block, 0);
    } else if (
      !textNode.previousSibling ||
      textNode.previousSibling.tagName === 'BR' ||
      (textNode.previousSibling.nodeType === Node.ELEMENT_NODE &&
        ['DIV', 'P'].includes(textNode.previousSibling.tagName))
    ) {
      beforeRange.setStart(textNode, 0);
    } else {
      beforeRange.setStart(els.editor, 0);
    }
    beforeRange.setEnd(textNode, range.startOffset);

    const beforeText = beforeRange.toString().replace(/\u00a0/g, ' ');
    const lineStartText = beforeText.includes('\n')
      ? beforeText.slice(beforeText.lastIndexOf('\n') + 1)
      : beforeText;

    const normText = textNode.nodeValue.replace(/\u00a0/g, ' ');

    if (lineStartText.startsWith('[] ') && normText.startsWith('[] ') && !beforeText.includes('\n')) {
      pushHistorySnapshot({ immediate: true });
      const rest = textNode.nodeValue.slice(3);
      const caretOffset = Math.max(0, range.startOffset - 3);
      if (block && (block.tagName === 'DIV' || block.tagName === 'P') && textNode === block.firstChild) {
        const trailing = [];
        let node = textNode.nextSibling;
        while (node) {
          const next = node.nextSibling;
          trailing.push(node);
          node = next;
        }
        if (rest) trailing.unshift(document.createTextNode(rest));
        const row = createChecklistRow(trailing);
        block.replaceWith(row);
        setCaretInChecklist(row, caretOffset);
      } else if (!block) {
        const row = createChecklistRow(rest ? [document.createTextNode(rest)] : []);
        textNode.replaceWith(row);
        setCaretInChecklist(row, caretOffset);
      }
      pushHistorySnapshot({ immediate: true });
    } else if (lineStartText.startsWith('- ') && normText.startsWith('- ') && !beforeText.includes('\n')) {
      if (!block || textNode === block.firstChild) {
        pushHistorySnapshot({ immediate: true });
        const caretOffset = range.startOffset;
        textNode.nodeValue = '• ' + textNode.nodeValue.slice(2);
        const r = document.createRange();
        r.setStart(textNode, Math.min(caretOffset, textNode.nodeValue.length));
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        state.savedRange = r.cloneRange();
        pushHistorySnapshot({ immediate: true });
      }
    }
  }

  let lastListEnterAt = 0;

  function handleChecklistEnter(e, range, checkRow) {
    e.preventDefault();
    lastListEnterAt = performance.now();
    pushHistorySnapshot({ immediate: true });

    if (getChecklistTextLength(checkRow) === 0) {
      const plainLine = makeEmptyLine();
      checkRow.replaceWith(plainLine);
      setCaretInside(plainLine, false);
    } else {
      const tailRange = document.createRange();
      tailRange.setStart(range.endContainer, range.endOffset);
      tailRange.setEnd(checkRow, checkRow.childNodes.length);
      const tailFrag = tailRange.extractContents();
      const cleanNodes = Array.from(tailFrag.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'INPUT') return false;
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue === '') return false;
        return true;
      });
      if (getChecklistTextLength(checkRow) === 0) {
        checkRow.appendChild(document.createElement('br'));
      }
      const nextRow = createChecklistRow(cleanNodes);
      checkRow.parentNode.insertBefore(nextRow, checkRow.nextSibling);
      setCaretInChecklist(nextRow, 0);
    }
    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function handleChecklistBackspace(e, range, checkRow) {
    const cb = checkRow.querySelector('input[type="checkbox"]');
    let atStart = false;
    if (range.startContainer === checkRow && range.startOffset <= 1) {
      atStart = true;
    } else if (cb) {
      const before = document.createRange();
      before.setStartAfter(cb);
      before.setEnd(range.startContainer, range.startOffset);
      atStart = before.toString().length === 0;
    }
    if (atStart) {
      e.preventDefault();
      pushHistorySnapshot({ immediate: true });
      const div = document.createElement('div');
      Array.from(checkRow.childNodes).forEach((n) => {
        if (n !== cb) div.appendChild(n);
      });
      if (!div.firstChild) div.appendChild(document.createElement('br'));
      checkRow.replaceWith(div);
      setCaretInside(div, false);
      updateStats();
      scheduleSave();
      syncQuickFormatState();
      pushHistorySnapshot({ immediate: true });
    }
  }

  function getActiveCheckRow(range) {
    if (!range || !isRangeInsideEditor(range)) return null;
    const node = range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement;
    return node?.closest('.slate-check') || null;
  }

  function isInlineEditorNode(n) {
    return Boolean(n && !(
      n.nodeType === Node.ELEMENT_NODE &&
      (n.tagName === 'DIV' || n.tagName === 'P' || n.tagName === 'BR' || n.classList.contains('media-card'))
    ));
  }

  function peekLeadingTextNode(firstNode) {
    let cur = firstNode;
    while (cur && cur.nodeType === Node.TEXT_NODE && cur.nodeValue === '') {
      cur = cur.nextSibling;
    }
    return cur && cur.nodeType === Node.TEXT_NODE ? cur : null;
  }

  const ORDERED_PREFIX_RE = /^(\d{1,3})\.([ \u00a0])/;

  function findLeadingLineInfo(range) {
    if (!range || !isRangeInsideEditor(range)) return null;
    const block = topLevelBlockForNode(range.startContainer);
    if (block) {
      if (block.classList.contains('slate-check') || block.classList.contains('media-card')) {
        return null;
      }
      const lead = peekLeadingTextNode(block.firstChild);
      return lead ? { kind: 'block', block, textNode: lead } : null;
    }

    let anchor = range.startContainer;
    if (anchor === els.editor) {
      const idx = range.startOffset;
      const atIdx = els.editor.childNodes[idx] || null;
      const beforeIdx = idx > 0 ? els.editor.childNodes[idx - 1] : null;
      anchor = isInlineEditorNode(atIdx) ? atIdx : (isInlineEditorNode(beforeIdx) ? beforeIdx : null);
    } else {
      while (anchor && anchor.parentNode !== els.editor) {
        anchor = anchor.parentNode;
      }
    }
    if (!isInlineEditorNode(anchor)) return null;

    let firstInline = anchor;
    while (firstInline.previousSibling && isInlineEditorNode(firstInline.previousSibling)) {
      firstInline = firstInline.previousSibling;
    }
    const lead = peekLeadingTextNode(firstInline);
    return lead ? { kind: 'inline', block: null, textNode: lead } : null;
  }

  function getActiveBulletLine(range) {
    const info = findLeadingLineInfo(range);
    if (!info || !/^•[ \u00a0]/.test(info.textNode.nodeValue)) return null;
    return info;
  }

  function getActiveNumberedLine(range) {
    const info = findLeadingLineInfo(range);
    if (!info) return null;
    const m = info.textNode.nodeValue.match(ORDERED_PREFIX_RE);
    if (!m) return null;
    return {
      kind: info.kind,
      block: info.block,
      textNode: info.textNode,
      num: parseInt(m[1], 10),
      prefixLen: m[0].length
    };
  }

  function getSyncRange() {
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0);
      if (isRangeInsideEditor(r)) return r;
    }
    if (state.savedRange && isRangeInsideEditor(state.savedRange)) {
      return state.savedRange;
    }
    return null;
  }

  function syncQuickFormatState() {
    const range = getSyncRange();
    const isCheck = Boolean(range && getActiveCheckRow(range));
    const isBullet = Boolean(range && !isCheck && getActiveBulletLine(range));
    if (els.btnChecklist) {
      els.btnChecklist.classList.toggle('is-active', isCheck);
      els.btnChecklist.setAttribute('aria-pressed', isCheck ? 'true' : 'false');
    }
    if (els.btnBullet) {
      els.btnBullet.classList.toggle('is-active', isBullet);
      els.btnBullet.setAttribute('aria-pressed', isBullet ? 'true' : 'false');
    }
  }

  function isEffectivelyEmptyEditor() {
    return (
      els.editor.querySelectorAll('.media-card, .slate-check').length === 0 &&
      els.editor.textContent.replace(/\u200B/g, '') === '' &&
      els.editor.querySelectorAll('div, p').length <= 1 &&
      els.editor.querySelectorAll('br').length <= 1
    );
  }

  function setCaretAtEndOfLine(el) {
    const children = Array.from(el.childNodes).filter(
      (n) => !(n.nodeType === Node.ELEMENT_NODE && (n.tagName === 'BR' || n.tagName === 'INPUT'))
    );
    if (!children.length) {
      const cb = el.querySelector(':scope > input[type="checkbox"]');
      if (cb) {
        setCaretAfter(cb);
      } else {
        setCaretInside(el, false);
      }
      return;
    }
    const last = children[children.length - 1];
    if (last.nodeType === Node.TEXT_NODE) {
      setCaretInside(last, true);
    } else {
      setCaretAfter(last);
    }
  }

  function ensureActiveLineTarget(range) {
    if (isEffectivelyEmptyEditor()) {
      return { emptyEditor: true };
    }

    const directBlock = topLevelBlockForNode(range.startContainer);
    if (directBlock) {
      if (directBlock.classList.contains('media-card')) {
        return { card: directBlock };
      }
      return { block: directBlock };
    }

    let anchor = range.startContainer;
    if (anchor === els.editor) {
      const idx = range.startOffset;
      const atIdx = els.editor.childNodes[idx] || null;
      const beforeIdx = idx > 0 ? els.editor.childNodes[idx - 1] : null;
      if (isInlineEditorNode(atIdx)) {
        anchor = atIdx;
      } else if (isInlineEditorNode(beforeIdx)) {
        anchor = beforeIdx;
      } else {
        const line = makeEmptyLine();
        const ref = atIdx && atIdx.tagName === 'BR' ? atIdx.nextSibling : atIdx;
        els.editor.insertBefore(line, ref);
        if (atIdx && atIdx.tagName === 'BR') {
          atIdx.remove();
        } else if (beforeIdx && beforeIdx.tagName === 'BR' && !beforeIdx.previousSibling) {
          beforeIdx.remove();
        }
        return { block: line };
      }
    } else {
      while (anchor && anchor.parentNode !== els.editor) {
        anchor = anchor.parentNode;
      }
    }

    if (!anchor || !isInlineEditorNode(anchor)) {
      const line = makeEmptyLine();
      els.editor.appendChild(line);
      return { block: line };
    }

    let firstInline = anchor;
    while (firstInline.previousSibling && isInlineEditorNode(firstInline.previousSibling)) {
      firstInline = firstInline.previousSibling;
    }

    const wrap = document.createElement('div');
    els.editor.insertBefore(wrap, firstInline);
    let cur = firstInline;
    while (cur && isInlineEditorNode(cur)) {
      const next = cur.nextSibling;
      wrap.appendChild(cur);
      cur = next;
    }
    if (cur && cur.nodeType === Node.ELEMENT_NODE && cur.tagName === 'BR') {
      cur.remove();
    }
    if (!wrap.firstChild) {
      wrap.appendChild(document.createElement('br'));
    }
    return { block: wrap };
  }

  function unwrapChecklistRow(checkRow) {
    const cb = checkRow.querySelector(':scope > input[type="checkbox"]');
    const div = document.createElement('div');
    Array.from(checkRow.childNodes).forEach((n) => {
      if (n !== cb) div.appendChild(n);
    });
    if (!div.firstChild) div.appendChild(document.createElement('br'));
    checkRow.replaceWith(div);
    return div;
  }

  function getLeadingTextNode(block) {
    let cur = block.firstChild;
    while (cur && cur.nodeType === Node.TEXT_NODE && cur.nodeValue === '') {
      const next = cur.nextSibling;
      cur.remove();
      cur = next;
    }
    return cur && cur.nodeType === Node.TEXT_NODE ? cur : null;
  }

  function stripLeadingPrefix(block, prefixLen) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    lead.nodeValue = lead.nodeValue.slice(prefixLen);
    if (lead.nodeValue === '') {
      lead.remove();
    }
    if (!block.firstChild) {
      block.appendChild(document.createElement('br'));
    }
    return true;
  }

  function stripLeadingBullet(block) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    const norm = lead.nodeValue.replace(/\u00a0/g, ' ');
    if (!norm.startsWith('• ')) return false;
    return stripLeadingPrefix(block, 2);
  }

  function stripLeadingNumbered(block) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    const m = lead.nodeValue.match(ORDERED_PREFIX_RE);
    if (!m) return false;
    return stripLeadingPrefix(block, m[0].length);
  }

  function renumberFollowingOrderedLines(startEl, baseNum) {
    let cur = startEl?.nextElementSibling;
    let nextNum = baseNum + 1;
    while (cur) {
      if (
        (cur.tagName !== 'DIV' && cur.tagName !== 'P') ||
        cur.classList.contains('slate-check') ||
        cur.classList.contains('media-card')
      ) {
        break;
      }
      const lead = peekLeadingTextNode(cur.firstChild);
      const m = lead ? lead.nodeValue.match(ORDERED_PREFIX_RE) : null;
      if (!m) break;
      const nextPrefix = `${nextNum}. `;
      if (m[0] !== nextPrefix) {
        lead.nodeValue = nextPrefix + lead.nodeValue.slice(m[0].length);
      }
      nextNum++;
      cur = cur.nextElementSibling;
    }
  }

  function handleBulletEnter(e, range, bulletInfo) {
    e.preventDefault();
    lastListEnterAt = performance.now();
    pushHistorySnapshot({ immediate: true });

    let block = bulletInfo.block;
    let leadText = bulletInfo.textNode;
    if (!block) {
      const wasOnEditor = range.startContainer === els.editor;
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      leadText = getLeadingTextNode(block);
      if (wasOnEditor) {
        setCaretAtEndOfLine(block);
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          range = sel.getRangeAt(0);
        }
      }
    }

    const tailAfterPrefix = leadText ? leadText.nodeValue.slice(2).replace(/\u200B/g, '') : '';
    const hasExtraNodes = Array.from(block.childNodes).some((n) => {
      if (n === leadText) return false;
      if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
      if (n.nodeType === Node.TEXT_NODE && n.nodeValue.replace(/\u200B/g, '') === '') return false;
      return true;
    });

    if (!tailAfterPrefix.trim() && !hasExtraNodes) {
      const plainLine = makeEmptyLine();
      block.replaceWith(plainLine);
      setCaretInside(plainLine, false);
    } else {
      const tailRange = document.createRange();
      tailRange.setStart(range.endContainer, range.endOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();

      const cleanTailNodes = Array.from(tailFrag.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue === '') return false;
        return true;
      });

      const curLead = getLeadingTextNode(block);
      if (!curLead || !/^•[ \u00a0]/.test(curLead.nodeValue)) {
        if (cleanTailNodes.length && cleanTailNodes[0].nodeType === Node.TEXT_NODE) {
          cleanTailNodes[0].nodeValue = cleanTailNodes[0].nodeValue.replace(/^•?[ \u00a0]?/, '');
          if (!cleanTailNodes[0].nodeValue) cleanTailNodes.shift();
        }
        if (!block.textContent.replace(/\u200B/g, '')) {
          block.innerHTML = '';
          block.appendChild(document.createTextNode('• '));
        }
      }

      const nextLine = document.createElement('div');
      const prefixText = document.createTextNode('• ');
      nextLine.appendChild(prefixText);

      if (cleanTailNodes.length > 0) {
        if (cleanTailNodes[0].nodeType === Node.TEXT_NODE) {
          prefixText.nodeValue = '• ' + cleanTailNodes[0].nodeValue;
          for (let i = 1; i < cleanTailNodes.length; i++) {
            nextLine.appendChild(cleanTailNodes[i]);
          }
        } else {
          cleanTailNodes.forEach((n) => nextLine.appendChild(n));
        }
      }

      block.parentNode.insertBefore(nextLine, block.nextSibling);

      const sel = window.getSelection();
      const r = document.createRange();
      r.setStart(prefixText, 2);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      state.savedRange = r.cloneRange();
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function isCaretRightAfterPrefix(range, lead, prefixLen) {
    if (!range.collapsed) return false;
    if (range.startContainer === lead) {
      return range.startOffset === prefixLen;
    }
    try {
      const before = document.createRange();
      before.setStart(lead, 0);
      before.setEnd(range.startContainer, range.startOffset);
      return before.toString().length === prefixLen;
    } catch {
      return false;
    }
  }

  function isCaretRightAfterBullet(range, bulletInfo) {
    return isCaretRightAfterPrefix(range, bulletInfo.textNode, 2);
  }

  function isCaretRightAfterNumbered(range, numInfo) {
    return isCaretRightAfterPrefix(range, numInfo.textNode, numInfo.prefixLen);
  }

  function handleBulletBackspace(e, range, bulletInfo) {
    if (!isCaretRightAfterBullet(range, bulletInfo)) return;
    e.preventDefault();
    pushHistorySnapshot({ immediate: true });

    let block = bulletInfo.block;
    let lead = bulletInfo.textNode;
    if (!block) {
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      lead = getLeadingTextNode(block);
    }
    if (!lead) return;

    lead.nodeValue = lead.nodeValue.slice(2);
    if (lead.nodeValue === '') {
      lead.remove();
      if (!block.firstChild) {
        block.appendChild(document.createElement('br'));
      }
      setCaretInside(block, false);
    } else {
      setCaretInside(lead, false);
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function handleNumberedEnter(e, range, numInfo) {
    e.preventDefault();
    lastListEnterAt = performance.now();
    pushHistorySnapshot({ immediate: true });

    let block = numInfo.block;
    let leadText = numInfo.textNode;
    if (!block) {
      const wasOnEditor = range.startContainer === els.editor;
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      leadText = getLeadingTextNode(block);
      if (wasOnEditor) {
        setCaretAtEndOfLine(block);
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          range = sel.getRangeAt(0);
        }
      }
    }

    const atLineStart = Boolean(
      leadText &&
      ((range.startContainer === leadText && range.startOffset === 0) ||
        (range.startContainer === block && range.startOffset === 0))
    );
    if (atLineStart) {
      block.parentNode.insertBefore(makeEmptyLine(), block);
      updateStats();
      scheduleSave();
      syncQuickFormatState();
      pushHistorySnapshot({ immediate: true });
      return;
    }

    const tailAfterPrefix = leadText ? leadText.nodeValue.slice(numInfo.prefixLen).replace(/\u200B/g, '') : '';
    const hasExtraNodes = Array.from(block.childNodes).some((n) => {
      if (n === leadText) return false;
      if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
      if (n.nodeType === Node.TEXT_NODE && n.nodeValue.replace(/\u200B/g, '') === '') return false;
      return true;
    });

    if (!tailAfterPrefix.trim() && !hasExtraNodes) {
      const plainLine = makeEmptyLine();
      block.replaceWith(plainLine);
      setCaretInside(plainLine, false);
      renumberFollowingOrderedLines(plainLine, 0);
    } else {
      let splitContainer = range.endContainer;
      let splitOffset = range.endOffset;
      if (leadText && range.startContainer === leadText && range.startOffset < numInfo.prefixLen) {
        splitContainer = leadText;
        splitOffset = numInfo.prefixLen;
      }
      const tailRange = document.createRange();
      tailRange.setStart(splitContainer, splitOffset);
      tailRange.setEnd(block, block.childNodes.length);
      const tailFrag = tailRange.extractContents();

      const cleanTailNodes = Array.from(tailFrag.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR') return false;
        if (n.nodeType === Node.TEXT_NODE && n.nodeValue === '') return false;
        return true;
      });

      const nextPrefix = `${numInfo.num + 1}. `;
      const nextLine = document.createElement('div');
      const prefixText = document.createTextNode(nextPrefix);
      nextLine.appendChild(prefixText);

      if (cleanTailNodes.length > 0) {
        if (cleanTailNodes[0].nodeType === Node.TEXT_NODE) {
          prefixText.nodeValue = nextPrefix + cleanTailNodes[0].nodeValue;
          for (let i = 1; i < cleanTailNodes.length; i++) {
            nextLine.appendChild(cleanTailNodes[i]);
          }
        } else {
          cleanTailNodes.forEach((n) => nextLine.appendChild(n));
        }
      }

      block.parentNode.insertBefore(nextLine, block.nextSibling);

      const sel = window.getSelection();
      const r = document.createRange();
      r.setStart(prefixText, nextPrefix.length);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      state.savedRange = r.cloneRange();

      renumberFollowingOrderedLines(nextLine, numInfo.num + 1);
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function handleNumberedBackspace(e, range, numInfo) {
    if (!isCaretRightAfterNumbered(range, numInfo)) return;
    e.preventDefault();
    pushHistorySnapshot({ immediate: true });

    let block = numInfo.block;
    let lead = numInfo.textNode;
    if (!block) {
      const wrapped = ensureActiveLineTarget(range);
      block = wrapped.block;
      if (!block) return;
      lead = getLeadingTextNode(block);
    }
    if (!lead) return;

    lead.nodeValue = lead.nodeValue.slice(numInfo.prefixLen);
    if (lead.nodeValue === '') {
      lead.remove();
      if (!block.firstChild) {
        block.appendChild(document.createElement('br'));
      }
      setCaretInside(block, false);
    } else {
      setCaretInside(lead, false);
    }
    renumberFollowingOrderedLines(block, 0);

    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function toggleChecklistOnActiveLine() {
    state.toastUndoFresh = false;
    pushHistorySnapshot({ immediate: true });
    els.editor.focus({ preventScroll: true });
    const range = getTargetRange();
    const target = ensureActiveLineTarget(range);

    if (target.emptyEditor) {
      els.editor.innerHTML = '';
      const row = createChecklistRow();
      els.editor.appendChild(row);
      setCaretInChecklist(row, 0);
    } else if (target.card) {
      const row = createChecklistRow();
      els.editor.insertBefore(row, target.card.nextSibling);
      setCaretInChecklist(row, 0);
    } else if (target.block.classList.contains('slate-check')) {
      const div = unwrapChecklistRow(target.block);
      setCaretAtEndOfLine(div);
    } else {
      const block = target.block;
      stripLeadingBullet(block);
      const hadNum = stripLeadingNumbered(block);
      const trailing = Array.from(block.childNodes).filter(
        (n) => !(n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR')
      );
      const row = createChecklistRow(trailing);
      block.replaceWith(row);
      if (hadNum) renumberFollowingOrderedLines(row, 0);
      setCaretAtEndOfLine(row);
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function toggleBulletOnActiveLine() {
    state.toastUndoFresh = false;
    pushHistorySnapshot({ immediate: true });
    els.editor.focus({ preventScroll: true });
    const range = getTargetRange();
    const target = ensureActiveLineTarget(range);

    if (target.emptyEditor) {
      els.editor.innerHTML = '';
      const line = document.createElement('div');
      const bulletNode = document.createTextNode('• ');
      line.appendChild(bulletNode);
      els.editor.appendChild(line);
      setCaretInside(bulletNode, true);
    } else if (target.card) {
      const line = document.createElement('div');
      const bulletNode = document.createTextNode('• ');
      line.appendChild(bulletNode);
      els.editor.insertBefore(line, target.card.nextSibling);
      setCaretInside(bulletNode, true);
    } else {
      const wasCheck = target.block.classList.contains('slate-check');
      const block = wasCheck ? unwrapChecklistRow(target.block) : target.block;

      if (!wasCheck && stripLeadingBullet(block)) {
        setCaretAtEndOfLine(block);
      } else {
        const hadNum = !wasCheck && stripLeadingNumbered(block);
        const isEmptyBlock = block.textContent.replace(/\u200B/g, '') === '' &&
          block.querySelectorAll('.media-card').length === 0 &&
          Array.from(block.childNodes).every((n) => n.nodeType === Node.TEXT_NODE || n.tagName === 'BR');
        if (isEmptyBlock) {
          block.innerHTML = '';
          const bulletNode = document.createTextNode('• ');
          block.appendChild(bulletNode);
          setCaretInside(bulletNode, true);
        } else {
          const lead = getLeadingTextNode(block);
          if (lead) {
            lead.nodeValue = '• ' + lead.nodeValue;
          } else {
            block.insertBefore(document.createTextNode('• '), block.firstChild);
          }
          setCaretAtEndOfLine(block);
        }
        if (hadNum) renumberFollowingOrderedLines(block, 0);
      }
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
    pushHistorySnapshot({ immediate: true });
  }

  function handleEditorKeydown(e) {
    const sel = window.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;

    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (range && isRangeInsideEditor(range)) {
        pushHistorySnapshot({ immediate: true });
        range.deleteContents();
        const spaces = document.createTextNode('    ');
        range.insertNode(spaces);
        setCaretAfter(spaces);
        updateStats();
        scheduleSave();
        pushHistorySnapshot({ immediate: true });
      }
      return;
    }

    const checkRow = getActiveCheckRow(range);
    if (checkRow) {
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleChecklistEnter(e, range, checkRow);
        return;
      }
      if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleChecklistBackspace(e, range, checkRow);
      }
      return;
    }

    const bulletInfo = getActiveBulletLine(range);
    if (bulletInfo) {
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleBulletEnter(e, range, bulletInfo);
        return;
      }
      if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
        handleBulletBackspace(e, range, bulletInfo);
      }
      return;
    }

    const numInfo = getActiveNumberedLine(range);
    if (!numInfo) return;

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      handleNumberedEnter(e, range, numInfo);
      return;
    }

    if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
      handleNumberedBackspace(e, range, numInfo);
    }
  }

  function handleEditorBeforeInput(e) {
    const isBreak =
      e.inputType === 'insertParagraph' ||
      e.inputType === 'insertLineBreak' ||
      (e.inputType === 'insertText' && (e.data === '\n' || e.data === '\r'));
    if (!isBreak) return;
    if (performance.now() - lastListEnterAt < 50) {
      e.preventDefault();
      return;
    }
    const sel = window.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const checkRow = getActiveCheckRow(range);
    if (checkRow) {
      handleChecklistEnter(e, range, checkRow);
      return;
    }
    const bulletInfo = getActiveBulletLine(range);
    if (bulletInfo) {
      handleBulletEnter(e, range, bulletInfo);
      return;
    }
    const numInfo = getActiveNumberedLine(range);
    if (numInfo) {
      handleNumberedEnter(e, range, numInfo);
    }
  }

  // ---------- Media Card Actions, Lightbox & Drag-Resize ----------

  async function copyCardImageToClipboard(card) {
    const img = card.querySelector('img');
    const mediaId = card.dataset.mediaId;
    const mime = card.dataset.mime || '';

    if (mime === 'image/gif') {
      showToast('Animated GIFs cannot be copied as PNG — use Download');
      return;
    }

    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      showToast('Clipboard image write unsupported here — use Download');
      return;
    }

    try {
      let blob = null;
      if (mediaId) {
        const rec = await dbGet(STORE_MEDIA, mediaId);
        blob = rec?.blob || null;
      }

      if (blob && blob.type === 'image/png') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        showToast('Image copied to clipboard');
        return;
      }

      if (!img || !img.complete || img.naturalWidth === 0) {
        showToast('Image not ready to copy');
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!pngBlob) throw new Error('Canvas conversion failed');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      showToast('Image copied to clipboard');
    } catch {
      showToast('Clipboard blocked for this image — use Download');
    }
  }

  async function downloadCardMedia(card) {
    const mediaId = card.dataset.mediaId;
    const remoteSrc = card.dataset.remoteSrc;
    const name = card.dataset.name || 'slate-media';

    if (mediaId) {
      const rec = await dbGet(STORE_MEDIA, mediaId);
      if (rec?.blob) {
        triggerDownload(rec.blob, name);
        return;
      }
    }
    if (remoteSrc && isSafeHttpUrl(remoteSrc)) {
      triggerDownload(remoteSrc, name);
    }
  }

  function openLightbox(src, name) {
    els.lightboxImg.src = src;
    els.lightboxImg.alt = name || 'Preview';
    els.lightboxCaption.textContent = name || '';
    els.lightbox.hidden = false;
  }

  function closeLightbox() {
    if (els.lightbox.hidden) return;
    els.lightbox.hidden = true;
    els.lightboxImg.removeAttribute('src');
    els.lightboxCaption.textContent = '';
  }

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
      currentLine = getEditorCursorPos().line;
      totalLines = Math.max(1, getEditorLineMap().length);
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
      if (state.savedRange && isRangeInsideEditor(state.savedRange)) {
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
      jumpToEditorLine(lineNum);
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

  function initResizeHandler() {
    let activeResize = null;

    els.editor.addEventListener('pointerdown', (e) => {
      const handle = e.target.closest('.media-resize-handle');
      if (!handle) return;
      const card = handle.closest('.media-card');
      if (!card) return;

      e.preventDefault();
      e.stopPropagation();
      pushHistorySnapshot({ immediate: true });

      const styles = getComputedStyle(els.editor);
      const pad = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
      const maxWidth = Math.max(120, Math.floor(els.editor.clientWidth - pad));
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
      scheduleSave();
      pushHistorySnapshot({ immediate: true });
    };

    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
  }

  // ---------- Exports ----------

  function getExportFilename(ext) {
    const pad = getActivePad();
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
      els.editor.querySelectorAll('.media-card, .slate-check').length === 0 &&
      !getPlainTextExport().trim()
    );
  }

  async function copyPadText() {
    await window.SlateMdViewer?.flushRawPending();
    const pad = getActivePad();
    const text = pad?.kind === 'md' ? (pad.md || '') : getPlainTextExport();
    if (!text.trim()) {
      showToast('Nothing to copy — pad is empty');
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
    const prev = els.btnCopy.textContent;
    els.btnCopy.textContent = 'Copied!';
    els.btnCopy.classList.add('is-copied');
    setTimeout(() => {
      els.btnCopy.textContent = prev;
      els.btnCopy.classList.remove('is-copied');
    }, 1300);
  }

  function closeSaveMenu() {
    if (!els.saveMenu || els.saveMenu.hidden) return;
    els.saveMenu.hidden = true;
    els.btnSave?.setAttribute('aria-expanded', 'false');
  }

  function positionSaveMenu() {
    if (!els.saveMenu || !els.btnSave) return;
    const isMd = document.body.classList.contains('is-md-view');
    if (els.saveOptPrint) els.saveOptPrint.hidden = !isMd;
    els.saveMenu.hidden = false;
    els.btnSave.setAttribute('aria-expanded', 'true');

    const btnRect = els.btnSave.getBoundingClientRect();
    const menuRect = els.saveMenu.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - menuRect.width - 8, btnRect.right - menuRect.width));
    const top = Math.max(8, btnRect.top - menuRect.height - 8);
    els.saveMenu.style.left = `${Math.round(left)}px`;
    els.saveMenu.style.top = `${Math.round(top)}px`;
  }

  function toggleSaveMenu() {
    if (!els.saveMenu) return;
    if (els.saveMenu.hidden) positionSaveMenu();
    else closeSaveMenu();
  }

  async function buildRichHtmlExport(pad) {
    const clone = els.editor.cloneNode(true);
    sanitizeFragment(clone);

    const liveInputs = els.editor.querySelectorAll('.slate-check > input[type="checkbox"]');
    const cloneInputs = clone.querySelectorAll('.slate-check > input[type="checkbox"]');
    liveInputs.forEach((live, i) => {
      const target = cloneInputs[i];
      if (!target) return;
      target.toggleAttribute('checked', live.checked);
      target.setAttribute('disabled', '');
      target.closest('.slate-check')?.classList.toggle('is-checked', live.checked);
    });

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
          const rec = await dbGet(STORE_MEDIA, mediaId);
          if (rec?.blob) {
            img.src = await blobToDataUrl(rec.blob);
          }
        } else if (img && remoteSrc && isSafeHttpUrl(remoteSrc)) {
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

    const fontStack = state.prefs.font === 'sans'
      ? "system-ui, -apple-system, 'Segoe UI', sans-serif"
      : "'Cascadia Code', Consolas, 'JetBrains Mono', ui-monospace, monospace";
    const maxW = state.prefs.width === 'focus' ? '900px' : 'min(96vw, 1800px)';
    const title = escapeHtml(`${pad?.title || 'Slate'} — DRRKM Slate`);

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
      color: #F4F4F5;
      font-family: ${fontStack};
      font-size: ${state.prefs.fontSize.toFixed(2)}rem;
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
    a { color: #22D3EE; text-underline-offset: 3px; }
    .slate-check { position: relative; padding-left: 1.7em; min-height: 1.65em; margin: 0.1em 0; }
    .slate-check > input[type="checkbox"] {
      position: absolute; left: 0.1em; top: 0.34em; width: 1.02em; height: 1.02em; accent-color: #22D3EE;
    }
    .slate-check.is-checked { color: #71717A; text-decoration: line-through; }
    .media-card {
      display: block; width: fit-content; max-width: 100%; margin: 0.75em 0;
      border-radius: 10px; border: 1px solid #1D1D26; background: #0B0B0F; overflow: hidden;
    }
    .media-card img { display: block; max-width: 100%; height: auto; }
    .media-card[style*="width"] img { width: 100%; }
    .omitted-media {
      display: inline-block; margin: 0.5em 0; padding: 8px 12px; border-radius: 8px;
      border: 1px dashed #1D1D26; background: #0B0B0F; color: #71717A; font-size: 0.85em;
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
    const isLight = state.prefs.theme === 'light';
    const fontStack = state.prefs.font === 'sans'
      ? "system-ui, -apple-system, 'Segoe UI', sans-serif"
      : "'Cascadia Code', Consolas, 'JetBrains Mono', ui-monospace, monospace";
    const maxW = state.prefs.width === 'focus' ? '900px' : 'min(96vw, 1800px)';
    const title = escapeHtml(`${pad?.title || 'Slate'} — DRRKM Slate`);
    const docHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: clamp(20px, 4vw, 44px) clamp(16px, 4vw, 36px); background: ${isLight ? '#F8FAFC' : '#000000'}; color: ${isLight ? '#09090B' : '#F4F4F5'}; font-family: ${fontStack}; font-size: ${state.prefs.fontSize.toFixed(2)}rem; line-height: 1.7; }
    .md-preview { width: 100%; max-width: ${maxW}; margin: 0 auto; word-break: break-word; overflow-wrap: anywhere; }
    a { color: ${isLight ? '#0891B2' : '#22D3EE'}; text-underline-offset: 3px; }
    .md-h1, .md-h2 { border-bottom: 1px solid ${isLight ? '#E2E8F0' : '#1D1D26'}; padding-bottom: 0.24em; }
    .md-anchor, .md-code-copy, .md-doing-btn { display: none; }
    .md-code-wrap { margin: 1em 0; border-radius: 10px; border: 1px solid ${isLight ? '#E2E8F0' : '#1D1D26'}; background: ${isLight ? '#FFFFFF' : '#0B0B0F'}; overflow: hidden; }
    .md-code-head { padding: 6px 12px; font-family: system-ui, sans-serif; font-size: 11.5px; color: #71717A; border-bottom: 1px solid ${isLight ? '#E2E8F0' : '#1D1D26'}; }
    pre { margin: 0; padding: 12px 14px; overflow-x: auto; font-family: 'Cascadia Code', Consolas, ui-monospace, monospace; font-size: 0.88em; }
    code:not(pre code) { padding: 0.12em 0.38em; border-radius: 6px; border: 1px solid ${isLight ? '#E2E8F0' : '#1D1D26'}; background: ${isLight ? '#FFFFFF' : '#0B0B0F'}; font-size: 0.86em; }
    .md-table { width: 100%; border-collapse: collapse; margin: 1em 0; }
    .md-table th, .md-table td { padding: 8px 12px; border: 1px solid ${isLight ? '#E2E8F0' : '#1D1D26'}; }
    .md-callout { margin: 1em 0; padding: 10px 14px; border-radius: 10px; border: 1px solid ${isLight ? '#E2E8F0' : '#1D1D26'}; border-left: 3.5px solid #22D3EE; background: ${isLight ? '#FFFFFF' : '#0B0B0F'}; }
    .md-task-list { list-style: none; padding-left: 0.25em; }
    .md-task { display: flex; gap: 8px; margin: 4px 0; }
    .md-task.is-done { color: #71717A; text-decoration: line-through; }
    .tok-kw { color: #22D3EE; font-weight: 600; } .tok-str { color: #34D399; } .tok-num { color: #FBBF24; } .tok-com { color: #71717A; font-style: italic; } .tok-tag { color: #FB7185; } .tok-key { color: #93C5FD; }
  </style>
</head>
<body><article class="md-preview">${bodyHtml}</article></body>
</html>`;
    return { blob: new Blob([docHtml], { type: 'text/html;charset=utf-8' }), ext: 'html', skippedHeavyMedia: false };
  }

  async function buildExportPayload(format) {
    const pad = getActivePad();
    if (format === 'txt') {
      const text = pad?.kind === 'md' ? (pad.md || '') : getPlainTextExport();
      return { blob: new Blob([text], { type: 'text/plain;charset=utf-8' }), ext: 'txt', skippedHeavyMedia: false };
    }
    if (format === 'md') {
      const mdText = pad?.kind === 'md'
        ? (pad.md || '')
        : (window.SlateMarkdown ? window.SlateMarkdown.normalizeBareChecklistsForMd(getPlainTextExport()) : getPlainTextExport());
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
    const pad = getActivePad();
    if (isPadExportEmpty(pad)) {
      showToast('Nothing to save — pad is empty');
      return;
    }
    const { blob, ext, skippedHeavyMedia } = await buildExportPayload(format);
    if ((format === 'txt' || format === 'md') && blob.size === 0) {
      showToast('Nothing to save — pad has no text');
      return;
    }
    triggerDownload(blob, getExportFilename(ext));
    if (skippedHeavyMedia) {
      showToast('Video/audio skipped to keep .html fast and portable', '', null, 4200);
    }
  }

  function setSaveAsFormat(fmt) {
    state.saveAsFmt = fmt;
    document.querySelectorAll('.save-as-fmt').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.saveFmt === fmt);
    });
  }

  function closeSaveAsModal() {
    if (!els.saveAsModal || els.saveAsModal.hidden) return;
    els.saveAsModal.hidden = true;
    if (!window.SlateMdViewer?.isMdView()) els.editor.focus();
  }

  async function openSaveAsDialog() {
    closeSaveMenu();
    await window.SlateMdViewer?.flushRawPending();
    const pad = getActivePad();
    if (isPadExportEmpty(pad)) {
      showToast('Nothing to save — pad is empty');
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
          showToast('Nothing to save — pad has no text');
          return;
        }
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        showToast(`Saved ${handle.name}`);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }

    if (!els.saveAsModal) return;
    const baseName = getExportFilename(defaultExt).replace(/\.[^.]+$/, '');
    if (els.saveAsName) els.saveAsName.value = baseName;
    setSaveAsFormat(defaultExt);
    els.saveAsModal.hidden = false;
    els.saveAsName?.focus();
    els.saveAsName?.select();
  }

  // ---------- Markdown Studio Host Helpers ----------

  function applyScratchpadTaskToggle(lineIndex, nextState) {
    let idx = 0;
    let found = null;
    let inInlineRun = false;

    for (const child of els.editor.childNodes) {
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
    updateStats();
    scheduleSave();
    pushHistorySnapshot({ immediate: true });
  }

  function applyRawTextToScratchpad(rawText) {
    const pad = getActivePad();
    if (!pad || pad.kind === 'md' || els.editor.querySelector('.media-card')) return;
    pushHistorySnapshot({ immediate: true });
    const lines = String(rawText || '').split(/\r\n|\n|\r/);
    state.isHydrating = true;
    try {
      els.editor.innerHTML = '';
      lines.forEach((line) => {
        const task = line.match(/^\s*(?:[-*+]\s+)?\[([ xX\/])\](?:\s+(.*)|$)/);
        if (task) {
          const checked = task[1] === 'x' || task[1] === 'X';
          const frag = buildLinkifiedNodes(task[2] || '');
          const row = createChecklistRow(Array.from(frag.childNodes));
          const cb = row.querySelector('input[type="checkbox"]');
          if (cb) {
            cb.checked = checked;
            cb.toggleAttribute('checked', checked);
            row.classList.toggle('is-checked', checked);
          }
          els.editor.appendChild(row);
        } else if (!line) {
          els.editor.appendChild(makeEmptyLine());
        } else {
          const div = document.createElement('div');
          div.appendChild(buildLinkifiedNodes(line));
          els.editor.appendChild(div);
        }
      });
      updateStats();
      syncQuickFormatState();
    } finally {
      state.isHydrating = false;
    }
    scheduleSave();
    pushHistorySnapshot({ immediate: true });
  }

  // ---------- Event Wiring ----------

  function bindEvents() {
    els.btnAbout?.addEventListener('click', openAboutModal);
    els.btnChecklist?.addEventListener('mousedown', (e) => e.preventDefault());
    els.btnBullet?.addEventListener('mousedown', (e) => e.preventDefault());
    els.btnChecklist?.addEventListener('click', toggleChecklistOnActiveLine);
    els.btnBullet?.addEventListener('click', toggleBulletOnActiveLine);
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

    els.btnCopy.addEventListener('click', copyPadText);
    els.btnSave?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSaveMenu();
    });
    els.saveOptTxt?.addEventListener('click', () => savePadAs('txt'));
    els.saveOptMd?.addEventListener('click', () => savePadAs('md'));
    els.saveOptHtml?.addEventListener('click', () => savePadAs('html'));
    els.saveOptPrint?.addEventListener('click', async () => {
      closeSaveMenu();
      await window.SlateMdViewer?.printDocument();
    });
    els.saveOptAs?.addEventListener('click', openSaveAsDialog);

    els.saveAsClose?.addEventListener('click', closeSaveAsModal);
    els.saveAsCancel?.addEventListener('click', closeSaveAsModal);
    els.saveAsModal?.addEventListener('click', (e) => {
      if (e.target === els.saveAsModal) closeSaveAsModal();
    });
    document.querySelectorAll('.save-as-fmt').forEach((btn) => {
      btn.addEventListener('click', () => setSaveAsFormat(btn.dataset.saveFmt));
    });
    const submitSaveAsModal = async () => {
      await window.SlateMdViewer?.flushRawPending();
      const pad = getActivePad();
      if (isPadExportEmpty(pad)) {
        showToast('Nothing to save — pad is empty');
        closeSaveAsModal();
        return;
      }
      const cleanName = (els.saveAsName?.value || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\.(txt|md|html)$/i, '') || 'slate-note';
      const { blob, ext } = await buildExportPayload(state.saveAsFmt);
      if ((state.saveAsFmt === 'txt' || state.saveAsFmt === 'md') && blob.size === 0) {
        showToast('Nothing to save — pad has no text');
        return;
      }
      triggerDownload(blob, `${cleanName}.${ext}`);
      closeSaveAsModal();
      showToast(`Saved ${cleanName}.${ext}`);
    };
    els.saveAsConfirm?.addEventListener('click', submitSaveAsModal);
    els.saveAsName?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitSaveAsModal();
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
        closeSaveMenu();
      }
      if (state.armedAction && !e.target.closest('.tab-close') && !e.target.closest('#btn-clear')) {
        clearArmedAction();
      }
    });
    window.addEventListener('resize', closeSaveMenu);

    els.btnAddMedia?.addEventListener('click', () => {
      els.mediaInput?.click();
    });
    els.mediaInput?.addEventListener('change', async () => {
      const files = Array.from(els.mediaInput.files || []);
      els.mediaInput.value = '';
      if (files.length > 0) {
        await handleDroppedFiles(files);
      }
    });
    els.btnPaste?.addEventListener('click', handlePasteButtonClick);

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
        setCaretInside(els.editor, true);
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
      tryInlineMarkdownTrigger();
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
      syncQuickFormatState();
      const isBreak = e?.inputType === 'insertParagraph' || e?.inputType === 'insertLineBreak';
      pushHistorySnapshot({ immediate: isBreak });
    });

    els.editor.addEventListener('beforeinput', handleEditorBeforeInput);
    els.editor.addEventListener('keydown', handleEditorKeydown);
    els.editor.addEventListener('keyup', () => {
      syncQuickFormatState();
      updateCursorPos();
    });

    els.editor.addEventListener('change', (e) => {
      if (e.target.matches('.slate-check > input[type="checkbox"]')) {
        const nextChecked = e.target.checked;
        e.target.checked = !nextChecked;
        e.target.toggleAttribute('checked', !nextChecked);
        e.target.closest('.slate-check')?.classList.toggle('is-checked', !nextChecked);
        pushHistorySnapshot({ immediate: true });

        e.target.checked = nextChecked;
        e.target.toggleAttribute('checked', nextChecked);
        e.target.closest('.slate-check')?.classList.toggle('is-checked', nextChecked);
        pushHistorySnapshot({ immediate: true });
        scheduleSave();
      }
    });

    els.editor.addEventListener('click', async (e) => {
      const anchor = e.target.closest('a[href]');
      if (anchor && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        if (isSafeHttpUrl(anchor.href)) {
          window.open(anchor.href, '_blank', 'noopener,noreferrer');
        }
        return;
      }

      const actionBtn = e.target.closest('.media-action-btn');
      const card = e.target.closest('.media-card');
      if (!card) {
        syncQuickFormatState();
        updateCursorPos();
        return;
      }

      els.editor.querySelectorAll('.media-card.is-active').forEach((c) => {
        if (c !== card) c.classList.remove('is-active');
      });
      card.classList.add('is-active');

      if (!actionBtn) {
        syncQuickFormatState();
        updateCursorPos();
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const action = actionBtn.dataset.action;
      if (action === 'copy') {
        await copyCardImageToClipboard(card);
      } else if (action === 'download') {
        await downloadCardMedia(card);
      } else if (action === 'delete') {
        await commitPendingUndo();
        pushHistorySnapshot({ immediate: true });
        const prevHtml = serializeEditorHtml();
        const padId = state.activePadId;
        const mediaId = card.dataset.mediaId || '';

        card.remove();
        pushHistorySnapshot({ immediate: true });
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
        pushHistorySnapshot({ immediate: true });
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
        pushHistorySnapshot({ immediate: true });
        scheduleSave();
      }
    });

    els.editor.addEventListener('dblclick', (e) => {
      const card = e.target.closest('.media-card');
      const img = e.target.closest('.media-card img');
      if (card && img && img.src) {
        openLightbox(img.src, card.dataset.name || 'Image');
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
        if (isRangeInsideEditor(r)) {
          state.savedRange = r.cloneRange();
          syncQuickFormatState();
          updateCursorPos();
        }
      }
    });

    document.addEventListener('paste', handlePasteEvent);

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
        pushHistorySnapshot({ immediate: true });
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
          insertPlainTextAtCaret(await fileObj.text());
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
        await handleDroppedFiles(dtFiles);
        return;
      }
      if (dtText && active?.kind !== 'md' && (isNewPadDrop || tabEl || !els.editor.contains(e.target))) {
        insertPlainTextAtCaret(dtText);
      }
    });

    window.addEventListener('dragend', () => {
      state.internalEditorDrag = false;
      state.dragDepth = 0;
      els.dropOverlay.classList.remove('is-visible');
      clearDropTargetUi();
    });

    // Lightbox close
    els.lightboxClose.addEventListener('click', closeLightbox);
    els.lightbox.addEventListener('click', (e) => {
      if (e.target === els.lightbox) closeLightbox();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') {
        if (els.saveMenu && !els.saveMenu.hidden) {
          e.preventDefault();
          closeSaveMenu();
          return;
        }
        if (els.saveAsModal && !els.saveAsModal.hidden) {
          e.preventDefault();
          closeSaveAsModal();
          return;
        }
        if (els.confirmModal && !els.confirmModal.hidden) {
          e.preventDefault();
          closeConfirmModal();
          return;
        }
        if (!els.lightbox.hidden) {
          e.preventDefault();
          closeLightbox();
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
        openSaveAsDialog();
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
              await undoActivePad();
              window.SlateMdViewer.refreshPreview();
            }
          } else {
            await undoActivePad();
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
              await redoActivePad();
              window.SlateMdViewer.refreshPreview();
            }
          } else {
            await redoActivePad();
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
            await savePadAs('md');
          } else {
            await savePadAs('txt');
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
          savePadAs('html');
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

        const allPads = await dbGetAll(STORE_PADS);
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
              if (latest.kind !== 'md') await hydrateEditorHtml(latest.html);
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
            if (state.pads[0].kind !== 'md') await hydrateEditorHtml(state.pads[0].html);
            await window.SlateMdViewer?.syncForActivePad(state.pads[0]);
          }
          renderTabs();
        }
      });
    }

    initResizeHandler();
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
    state.db = await openDb();

    const savedPrefs = await dbGet(STORE_META, 'prefs');
    if (savedPrefs?.value) {
      state.prefs = { ...state.prefs, ...savedPrefs.value };
    }
    applyPrefs();

    let pads = await dbGetAll(STORE_PADS);
    pads.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

    if (pads.length === 0) {
      const firstPad = {
        id: makeId(),
        title: 'Pad 1',
        html: '',
        kind: 'pad',
        viewMode: 'editor',
        order: 0,
        updatedAt: Date.now()
      };
      await dbPut(STORE_PADS, firstPad);
      pads = [firstPad];
    }

    state.pads = pads;
    const savedActive = await dbGet(STORE_META, 'activePadId');
    const active = pads.find((p) => p.id === savedActive?.value) || pads[0];
    state.activePadId = active.id;
    state.activePadUpdatedAt = active.updatedAt;

    await refreshTotalMediaBytes();
    syncBodyPadKindClass(active);
    renderTabs();
    if (active.kind !== 'md') {
      await hydrateEditorHtml(active.html);
    }
    bindEvents();

    window.SlateMdViewer?.init({
      getActivePad,
      getPads: () => state.pads,
      switchPad,
      savePad: (pad) => dbPut(STORE_PADS, pad),
      openFilePad,
      getHandle: (padId) => dbGet(STORE_HANDLES, padId),
      putHandle: (rec) => dbPut(STORE_HANDLES, rec),
      deleteHandle: (padId) => dbDelete(STORE_HANDLES, padId),
      openLightbox,
      showToast,
      setSaveIndicator,
      updateStats,
      updateCursorPos,
      updateStatsOverride: (txt) => { els.stats.textContent = txt; },
      updateTabLinkState,
      pulseTabFileDot,
      getPlainTextExport,
      applyScratchpadTaskToggle,
      applyRawTextToScratchpad,
      hasActiveMedia: () => els.editor.querySelectorAll('.media-card').length > 0,
      isActivePadEmpty: () => isPadExportEmpty(getActivePad()),
      broadcastSync,
      resetScrollPill,
      getEditorTopVisibleLine,
      jumpToEditorLine,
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
