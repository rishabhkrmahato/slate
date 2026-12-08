(() => {
  'use strict';

  const DB_NAME = 'slate-db';
  const DB_VERSION = 1;
  const STORE_PADS = 'pads';
  const STORE_MEDIA = 'media';
  const STORE_META = 'meta';
  const SHARE_DB_NAME = 'slate-share-queue';
  const SHARE_DB_VERSION = 1;
  const SHARE_STORE = 'queue';
  const CHANNEL_NAME = 'drrkm-slate-sync';

  const SAVE_DEBOUNCE_MS = 300;
  const UNDO_TIMEOUT_MS = 5000;
  const GC_STARTUP_DELAY_MS = 2000;
  const FONT_MIN = 0.85;
  const FONT_MAX = 2.2;
  const FONT_STEP = 0.1;
  const FONT_DEFAULT = 1.15;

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
    btnSaveTxt: $('btn-save-txt'),
    btnSaveHtml: $('btn-save-html'),
    btnClear: $('btn-clear'),
    dropOverlay: $('drop-overlay'),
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
    dragDepth: 0,
    savedRange: null,
    zenPeekTimer: null,
    deferredInstallPrompt: null,
    shareDrainPromise: null,
    lastCreatedPadId: null,
    senderId: typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    channel: 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL_NAME) : null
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

  function updateTopPillVisibility() {
    if (els.btnTop && els.stage) {
      els.btnTop.classList.toggle('is-visible', els.stage.scrollTop > 360);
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

      els.editor.innerHTML = '';
      if (!rawHtml) {
        updateStats();
        updateTopPillVisibility();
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
        if (mediaRecords.has(mediaId)) {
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
      updateTopPillVisibility();
      syncQuickFormatState();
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
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!state.isDirty || state.isHydrating) {
      setSaveIndicator(false);
      return;
    }
    const pad = getActivePad();
    if (!pad) return;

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
    state.pendingUndoMediaIds.clear();
    hideToast();
    await pending.commit();
  }

  function registerPendingUndo({ message, mediaIds = [], restore, commit, syncCommit = null }) {
    clearTimeout(state.pendingUndo?.timer);
    state.pendingUndoMediaIds = new Set(mediaIds);

    const timer = setTimeout(async () => {
      if (!state.pendingUndo || state.pendingUndo.timer !== timer) return;
      state.pendingUndo = null;
      state.pendingUndoMediaIds.clear();
      await commit();
    }, UNDO_TIMEOUT_MS);

    state.pendingUndo = { timer, restore, commit, syncCommit };

    showToast(message, 'Undo', async () => {
      if (!state.pendingUndo || state.pendingUndo.timer !== timer) return;
      clearTimeout(timer);
      state.pendingUndo = null;
      state.pendingUndoMediaIds.clear();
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
      titleSpan.title = `${pad.title} (Double-click to rename)`;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'tab-close';
      closeBtn.title = `Close ${pad.title} (Alt+W)`;
      closeBtn.setAttribute('aria-label', `Close ${pad.title}`);
      closeBtn.appendChild(createCloseIconSvg(10));

      tab.append(titleSpan, closeBtn);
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

  async function switchPad(padId) {
    if (padId === state.activePadId) {
      els.editor.focus();
      return;
    }
    const target = state.pads.find((p) => p.id === padId);
    if (!target) return;

    await flushSave();
    state.activePadId = target.id;
    state.activePadUpdatedAt = target.updatedAt;
    state.savedRange = null;
    await saveActivePadMeta();
    renderTabs();
    await hydrateEditorHtml(target.html);
    els.editor.focus();
    broadcastSync(target.id, target.updatedAt, 'switch');
  }

  async function createNewPad() {
    await flushSave();
    const maxOrder = state.pads.reduce((max, p) => Math.max(max, p.order || 0), -1);
    const pad = {
      id: makeId(),
      title: nextPadTitle(),
      html: '',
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
    renderTabs();
    await hydrateEditorHtml('');
    els.editor.focus();
    broadcastSync(pad.id, pad.updatedAt, 'create');
  }

  function startTabRename(tabEl, pad) {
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
      els.editor.focus();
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

  async function closePad(padId) {
    const idx = state.pads.findIndex((p) => p.id === padId);
    if (idx === -1) return;

    await commitPendingUndo();

    if (padId === state.activePadId) {
      await flushSave();
    }

    const closedPad = { ...state.pads[idx] };
    const mediaIds = extractMediaIdsFromHtml(closedPad.html);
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
      await hydrateEditorHtml(nextActive.html);
    }

    renderTabs();
    els.editor.focus();

    registerPendingUndo({
      message: `Closed "${closedPad.title}"`,
      mediaIds,
      restore: async () => {
        if (replacementPad) {
          const repLive = state.pads.find((p) => p.id === replacementPad.id);
          const repEmpty = repLive && !repLive.html && (
            state.activePadId !== replacementPad.id || !serializeEditorHtml()
          );
          if (repEmpty) {
            state.pads = state.pads.filter((p) => p.id !== replacementPad.id);
            await dbDelete(STORE_PADS, replacementPad.id);
          }
        }
        state.pads.push(closedPad);
        state.pads.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        await dbPut(STORE_PADS, closedPad);
        state.activePadId = closedPad.id;
        state.activePadUpdatedAt = closedPad.updatedAt;
        await saveActivePadMeta();
        renderTabs();
        await hydrateEditorHtml(closedPad.html);
        els.editor.focus();
        broadcastSync(closedPad.id, closedPad.updatedAt, 'restore');
      },
      commit: async () => {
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
      els.editor.focus();
    }
    broadcastSync(target.id, target.updatedAt, 'restore');
  }

  async function clearActivePad() {
    const pad = getActivePad();
    if (!pad) return;

    await commitPendingUndo();
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    state.isDirty = false;

    const prevHtml = serializeEditorHtml();
    if (!prevHtml && els.editor.innerHTML === '') {
      showToast('Pad is already empty');
      return;
    }

    const padId = pad.id;
    const mediaIds = extractMediaIdsFromHtml(prevHtml);

    pad.html = '';
    pad.updatedAt = Date.now();
    state.activePadUpdatedAt = pad.updatedAt;
    await dbPut(STORE_PADS, pad);
    await hydrateEditorHtml('');
    setSaveIndicator(false);
    broadcastSync(pad.id, pad.updatedAt, 'clear');
    els.editor.focus();

    registerPendingUndo({
      message: 'Pad cleared',
      mediaIds,
      restore: () => restorePadSnapshot(padId, prevHtml),
      commit: async () => {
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
    } else if (lineStartText.startsWith('- ') && normText.startsWith('- ') && !beforeText.includes('\n')) {
      if (!block || textNode === block.firstChild) {
        const caretOffset = range.startOffset;
        textNode.nodeValue = '• ' + textNode.nodeValue.slice(2);
        const r = document.createRange();
        r.setStart(textNode, Math.min(caretOffset, textNode.nodeValue.length));
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
        state.savedRange = r.cloneRange();
      }
    }
  }

  let lastListEnterAt = 0;

  function handleChecklistEnter(e, range, checkRow) {
    e.preventDefault();
    lastListEnterAt = performance.now();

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

  function getActiveBulletLine(range) {
    if (!range || !isRangeInsideEditor(range)) return null;
    const block = topLevelBlockForNode(range.startContainer);
    if (block) {
      if (block.classList.contains('slate-check') || block.classList.contains('media-card')) {
        return null;
      }
      const lead = peekLeadingTextNode(block.firstChild);
      if (lead && /^•[ \u00a0]/.test(lead.nodeValue)) {
        return { kind: 'block', block, textNode: lead };
      }
      return null;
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
    if (lead && /^•[ \u00a0]/.test(lead.nodeValue)) {
      return { kind: 'inline', block: null, textNode: lead };
    }
    return null;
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

  function stripLeadingBullet(block) {
    const lead = getLeadingTextNode(block);
    if (!lead) return false;
    const norm = lead.nodeValue.replace(/\u00a0/g, ' ');
    if (!norm.startsWith('• ')) return false;
    lead.nodeValue = lead.nodeValue.slice(2);
    if (lead.nodeValue === '') {
      lead.remove();
    }
    if (!block.firstChild) {
      block.appendChild(document.createElement('br'));
    }
    return true;
  }

  function handleBulletEnter(e, range, bulletInfo) {
    e.preventDefault();
    lastListEnterAt = performance.now();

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
  }

  function isCaretRightAfterBullet(range, bulletInfo) {
    if (!range.collapsed) return false;
    const lead = bulletInfo.textNode;
    if (range.startContainer === lead) {
      return range.startOffset === 2;
    }
    try {
      const before = document.createRange();
      before.setStart(lead, 0);
      before.setEnd(range.startContainer, range.startOffset);
      return before.toString().replace(/\u00a0/g, ' ') === '• ';
    } catch {
      return false;
    }
  }

  function handleBulletBackspace(e, range, bulletInfo) {
    if (!isCaretRightAfterBullet(range, bulletInfo)) return;
    e.preventDefault();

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
  }

  function toggleChecklistOnActiveLine() {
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
      const trailing = Array.from(block.childNodes).filter(
        (n) => !(n.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR')
      );
      const row = createChecklistRow(trailing);
      block.replaceWith(row);
      setCaretAtEndOfLine(row);
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
  }

  function toggleBulletOnActiveLine() {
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
      }
    }

    updateStats();
    scheduleSave();
    syncQuickFormatState();
  }

  function handleEditorKeydown(e) {
    const sel = window.getSelection();
    const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;

    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      if (range && isRangeInsideEditor(range)) {
        range.deleteContents();
        const spaces = document.createTextNode('    ');
        range.insertNode(spaces);
        setCaretAfter(spaces);
        updateStats();
        scheduleSave();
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
    if (!bulletInfo) return;

    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      handleBulletEnter(e, range, bulletInfo);
      return;
    }

    if (e.key === 'Backspace' && range.collapsed && !e.ctrlKey && !e.altKey && !e.metaKey) {
      handleBulletBackspace(e, range, bulletInfo);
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
    els.editor.focus();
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
    };

    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
  }

  // ---------- Exports ----------

  function getExportFilename(ext) {
    const pad = getActivePad();
    const d = new Date();
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    const cleanTitle = (pad?.title || 'pad')
      .trim()
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'pad';
    return `${cleanTitle}-${dd}-${mm}-${yyyy}_${hh}${min}.${ext}`;
  }

  async function copyPadText() {
    const text = getPlainTextExport();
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

  function savePadAsTxt() {
    const text = getPlainTextExport();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    triggerDownload(blob, getExportFilename('txt'));
  }

  async function savePadAsHtml() {
    const pad = getActivePad();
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

    const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
    triggerDownload(blob, getExportFilename('html'));

    if (skippedHeavyMedia) {
      showToast('Video/audio skipped to keep .html fast and portable', '', null, 4200);
    }
  }

  // ---------- Event Wiring ----------

  function bindEvents() {
    els.btnAbout?.addEventListener('click', openAboutModal);
    els.btnChecklist?.addEventListener('mousedown', (e) => e.preventDefault());
    els.btnBullet?.addEventListener('mousedown', (e) => e.preventDefault());
    els.btnChecklist?.addEventListener('click', toggleChecklistOnActiveLine);
    els.btnBullet?.addEventListener('click', toggleBulletOnActiveLine);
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
        closePad(padId);
        return;
      }
      if (e.target.getAttribute('contenteditable') === 'true') return;
      switchPad(padId);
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
      await savePrefs();
      els.editor.focus();
    });

    els.btnFont.addEventListener('click', async () => {
      state.prefs.font = state.prefs.font === 'mono' ? 'sans' : 'mono';
      applyPrefs();
      await savePrefs();
      els.editor.focus();
    });

    els.btnTheme.addEventListener('click', async () => {
      state.prefs.theme = state.prefs.theme === 'dark' ? 'light' : 'dark';
      applyPrefs();
      await savePrefs();
      els.editor.focus();
    });

    els.btnZen.addEventListener('click', () => toggleZen(true));
    els.btnExitZen.addEventListener('click', () => {
      toggleZen(false);
      els.editor.focus();
    });

    els.btnFontDown.addEventListener('click', async () => {
      state.prefs.fontSize = Math.max(FONT_MIN, +(state.prefs.fontSize - FONT_STEP).toFixed(2));
      applyPrefs();
      await savePrefs();
    });

    els.btnFontUp.addEventListener('click', async () => {
      state.prefs.fontSize = Math.min(FONT_MAX, +(state.prefs.fontSize + FONT_STEP).toFixed(2));
      applyPrefs();
      await savePrefs();
    });

    els.btnCopy.addEventListener('click', copyPadText);
    els.btnSaveTxt.addEventListener('click', savePadAsTxt);
    els.btnSaveHtml.addEventListener('click', savePadAsHtml);
    els.btnClear.addEventListener('click', clearActivePad);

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

    els.stage.addEventListener('scroll', updateTopPillVisibility, { passive: true });
    els.btnTop?.addEventListener('click', () => {
      els.stage.scrollTo({ top: 0, behavior: 'smooth' });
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

    els.editor.addEventListener('input', () => {
      if (state.isHydrating) return;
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
    });

    els.editor.addEventListener('beforeinput', handleEditorBeforeInput);
    els.editor.addEventListener('keydown', handleEditorKeydown);
    els.editor.addEventListener('keyup', syncQuickFormatState);

    els.editor.addEventListener('change', (e) => {
      if (e.target.matches('.slate-check > input[type="checkbox"]')) {
        e.target.toggleAttribute('checked', e.target.checked);
        e.target.closest('.slate-check')?.classList.toggle('is-checked', e.target.checked);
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
        return;
      }

      els.editor.querySelectorAll('.media-card.is-active').forEach((c) => {
        if (c !== card) c.classList.remove('is-active');
      });
      card.classList.add('is-active');

      if (!actionBtn) {
        syncQuickFormatState();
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
        const prevHtml = serializeEditorHtml();
        const padId = state.activePadId;
        const mediaId = card.dataset.mediaId || '';

        card.remove();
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
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0);
        if (isRangeInsideEditor(r)) {
          state.savedRange = r.cloneRange();
          syncQuickFormatState();
        }
      }
    });

    document.addEventListener('paste', handlePasteEvent);

    // Global drag-and-drop shield
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      state.dragDepth++;
      els.dropOverlay.classList.add('is-visible');
    });

    window.addEventListener('dragover', (e) => {
      if (hasFiles(e) || e.target === els.dropOverlay || els.dropOverlay.contains(e.target)) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      }
    });

    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      state.dragDepth = Math.max(0, state.dragDepth - 1);
      if (state.dragDepth === 0) {
        els.dropOverlay.classList.remove('is-visible');
      }
    });

    window.addEventListener('drop', async (e) => {
      const filesPresent = hasFiles(e);
      if (filesPresent || e.target === els.dropOverlay || !els.editor.contains(e.target)) {
        e.preventDefault();
      }
      state.dragDepth = 0;
      els.dropOverlay.classList.remove('is-visible');

      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) {
        await handleDroppedFiles(files);
        return;
      }
      if (!els.editor.contains(e.target)) {
        const txt = e.dataTransfer?.getData('text/plain');
        if (txt) insertPlainTextAtCaret(txt);
      }
    });

    window.addEventListener('dragend', () => {
      state.dragDepth = 0;
      els.dropOverlay.classList.remove('is-visible');
    });

    // Lightbox close
    els.lightboxClose.addEventListener('click', closeLightbox);
    els.lightbox.addEventListener('click', (e) => {
      if (e.target === els.lightbox) closeLightbox();
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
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
        if (document.body.classList.contains('zen')) {
          e.preventDefault();
          toggleZen(false);
          els.editor.focus();
          return;
        }
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'n') {
          e.preventDefault();
          createNewPad();
          return;
        }
        if (key === 'w') {
          e.preventDefault();
          if (state.activePadId) closePad(state.activePadId);
          return;
        }
        if (key === 's') {
          e.preventDefault();
          savePadAsHtml();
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

      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        savePadAsTxt();
      }
    });

    // Immediate flush on page hide / visibility hidden; drain Share queue on focus/visible
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        flushSave();
      } else if (document.visibilityState === 'visible') {
        drainShareQueue();
      }
    });
    window.addEventListener('focus', () => {
      drainShareQueue();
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
              renderTabs();
              await refreshTotalMediaBytes();
              await hydrateEditorHtml(latest.html);
            }, 8000);
          }
        } else {
          const currentActive = getActivePad();
          state.pads = allPads;
          if (currentActive && !state.pads.some((p) => p.id === currentActive.id) && state.pads.length > 0) {
            state.activePadId = state.pads[0].id;
            state.activePadUpdatedAt = state.pads[0].updatedAt;
            await hydrateEditorHtml(state.pads[0].html);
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
    renderTabs();
    await hydrateEditorHtml(active.html);
    bindEvents();
    els.editor.focus();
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
