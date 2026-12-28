/* 墨衡 PDF PWA · 仅缓存静态界面外壳；/api/、用户文档、图片、导出文件永远不进入缓存。 */
const CACHE = 'mohpdf-shell-6.4.0-r1';
const SHELL = [
  '/', '/index.html', '/app.css', '/workspace.css', '/extensions.css', '/translation.css', '/mobile.css',
  '/desktop.css', '/editorial.css', '/merge.css', '/richcopy.css', '/workspace54.css', '/page-setup.css', '/file-center.css', '/suite.css', '/ext-host.css', '/batch6.css', '/cad.css', '/cad-office.css', '/app.js', '/workflows.js', '/actions.js', '/merge-tools.js', '/extensions.js', '/translation.js', '/mobile.js', '/ingest.js', '/editorial.js', '/richcopy.js', '/menu-kit.js', '/workspace54.js', '/page-setup.js', '/file-center.js', '/suite.js', '/batch6.js', '/cad.js', '/cad-office.js', '/shell.js', '/i18n.js', '/i18n.extra.js', '/ext-host.js',
  '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/icon-maskable-512.png', '/icons/apple-touch-icon.png'
];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(res => {
      if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('/index.html', copy)); }
      return res;
    }).catch(async () => (await caches.match('/index.html')) || Response.error()));
    return;
  }
  if (req.headers.has('range')) return;
  // Stale-while-revalidate would keep an older desktop shell alive after an
  // upgrade; use network-first so a newly compiled native build is visible on
  // its first launch, while still falling back to cache for offline PWA use.
  event.respondWith(fetch(req).then(res => {
    if (res && res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  }).catch(async () => (await caches.match(req)) || Response.error()));
});
