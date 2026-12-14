const CACHE_NAME = 'drrkm-slate-v16';
const SHARE_DB_NAME = 'slate-share-queue';
const SHARE_DB_VERSION = 1;
const SHARE_STORE = 'queue';
const ASSETS = [
  './',
  './index.html',
  './themes.css',
  './style.css',
  './core/db.js',
  './core/editor.js',
  './core/lists.js',
  './core/media.js',
  './core/export.js',
  './app.js',
  './md/viewer.css',
  './md/parser.js',
  './md/viewer.js',
  './manifest.json',
  './fonts/rishabhkrm.woff2',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function enqueueShareRecord(record) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, SHARE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE, { autoIncrement: true });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(SHARE_STORE, 'readwrite');
      tx.objectStore(SHARE_STORE).add(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
    req.onerror = () => reject(req.error);
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (
    req.method === 'POST' &&
    url.origin === self.location.origin &&
    url.pathname.endsWith('/share-target')
  ) {
    event.respondWith((async () => {
      try {
        const fd = await req.formData();
        const title = String(fd.get('title') || '').trim();
        const text = String(fd.get('text') || '').trim();
        const sharedUrl = String(fd.get('url') || '').trim();
        const files = fd.getAll('media').filter((item) => item instanceof Blob && item.size > 0);

        if (title || text || sharedUrl || files.length > 0) {
          await enqueueShareRecord({
            title,
            text,
            url: sharedUrl,
            files,
            createdAt: Date.now()
          });
        }
      } catch {
        // Always redirect cleanly to app shell even if formData fails
      }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => new Response('', { status: 504 }));
    })
  );
});
