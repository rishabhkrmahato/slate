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

  let db = null;

  // ---------- Pure Utilities ----------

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

  // ---------- IndexedDB v2 Layer ----------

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
        const upgradeDb = req.result;
        if (!upgradeDb.objectStoreNames.contains(STORE_PADS)) {
          upgradeDb.createObjectStore(STORE_PADS, { keyPath: 'id' });
        }
        if (!upgradeDb.objectStoreNames.contains(STORE_MEDIA)) {
          upgradeDb.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
        }
        if (!upgradeDb.objectStoreNames.contains(STORE_META)) {
          upgradeDb.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        if (!upgradeDb.objectStoreNames.contains(STORE_HANDLES)) {
          upgradeDb.createObjectStore(STORE_HANDLES, { keyPath: 'padId' });
        }
      };
      req.onsuccess = () => {
        db = req.result;
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function getDb() {
    return db;
  }

  async function dbGet(storeName, key) {
    const tx = db.transaction(storeName, 'readonly');
    return reqPromise(tx.objectStore(storeName).get(key));
  }

  async function dbGetAll(storeName) {
    const tx = db.transaction(storeName, 'readonly');
    return reqPromise(tx.objectStore(storeName).getAll());
  }

  async function dbGetAllKeys(storeName) {
    const tx = db.transaction(storeName, 'readonly');
    return reqPromise(tx.objectStore(storeName).getAllKeys());
  }

  async function dbPut(storeName, value) {
    const tx = db.transaction(storeName, 'readwrite');
    return reqPromise(tx.objectStore(storeName).put(value));
  }

  async function dbDelete(storeName, key) {
    const tx = db.transaction(storeName, 'readwrite');
    return reqPromise(tx.objectStore(storeName).delete(key));
  }

  async function dbDeleteMany(storeName, keys) {
    if (!keys.length) return;
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    keys.forEach((k) => store.delete(k));
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  async function getTotalMediaBytes() {
    let total = 0;
    const tx = db.transaction(STORE_MEDIA, 'readonly');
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
    return total;
  }

  // ---------- Share Queue Helpers ----------

  function openShareDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(SHARE_DB_NAME, SHARE_DB_VERSION);
      req.onupgradeneeded = () => {
        const shareDb = req.result;
        if (!shareDb.objectStoreNames.contains(SHARE_STORE)) {
          shareDb.createObjectStore(SHARE_STORE, { autoIncrement: true });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function readAndClearShareQueue() {
    const shareDb = await openShareDb();
    try {
      const tx = shareDb.transaction(SHARE_STORE, 'readwrite');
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
      shareDb.close();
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

  window.SlateDb = {
    DB_NAME,
    DB_VERSION,
    STORE_PADS,
    STORE_MEDIA,
    STORE_META,
    STORE_HANDLES,
    SHARE_DB_NAME,
    SHARE_DB_VERSION,
    SHARE_STORE,
    CHANNEL_NAME,
    TEXT_EXTENSIONS,
    MEDIA_MIME_BY_EXT,
    makeId,
    escapeHtml,
    formatBytes,
    isSafeHttpUrl,
    isTextFile,
    mediaKindFromMime,
    inferMediaMime,
    extractMediaIdsFromHtml,
    extractMediaIdsFromNode,
    blobToDataUrl,
    triggerDownload,
    sanitizeFragment,
    reqPromise,
    openDb,
    getDb,
    get: dbGet,
    getAll: dbGetAll,
    getAllKeys: dbGetAllKeys,
    put: dbPut,
    delete: dbDelete,
    deleteMany: dbDeleteMany,
    getTotalMediaBytes,
    openShareDb,
    readAndClearShareQueue,
    stripSharedQueryParam,
    assembleSharedText
  };
})();
