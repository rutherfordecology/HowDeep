/* HowDeep's service worker, only there while an area is saved for offline (appOffline in depth-core.js): keeps the app itself (pages, scripts, styles, libraries, fonts) so it opens with no connection.
   Depths aren't handled here: the pages keep those on the device themselves (depth-core.js). Pages: network first, then the
   kept copy; everything else: the kept copy at once, refreshed from the network for next time. */
const SHELL = 'howdeep-app-v2';
const APP = /^(https:\/\/(unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|occurd\.rutherfordecology\.co\.nz)\/)/;
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(prime()); });
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('howdeep-app-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
async function prime() { // both pages and what they load, so either opens offline after one visit to either
  const c = await caches.open(SHELL);
  await c.add(new URL('depth-worker.js', self.registration.scope)).catch(() => {}); // the pages start it from script
  for (const page of ['./', 'map.html']) {
    try {
      const url = new URL(page, self.registration.scope), res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const html = await res.clone().text();
      await c.put(url, res);
      const deps = [...html.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => new URL(m[1], url).href)
        .filter(u => /\.(js|css|svg|png|json)(\?|$)/.test(u) || /fonts\.googleapis/.test(u));
      await Promise.all(deps.map(u => c.add(u).catch(() => {})));
    } catch (e) { /* next time */ }
  }
}
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || r.headers.has('range')) return;
  const u = new URL(r.url), mine = u.origin === location.origin;
  if (!(mine || APP.test(r.url)) || (mine && /\/(gebco|surveys)\//.test(u.pathname))) return; // data: the page keeps it
  if (mine && u.pathname.endsWith('/depth-worker.js')) { // asked for with the libraries' addresses on the end, which don't matter to the kept copy
    e.respondWith(fetch(r).then(res => { const copy = res.clone(); if (res.ok) caches.open(SHELL).then(c => c.put(u.origin + u.pathname, copy)); return res; })
      .catch(async () => (await caches.match(u.origin + u.pathname)) || Response.error()));
    return;
  }
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).then(res => { const copy = res.clone(); if (res.ok) caches.open(SHELL).then(c => c.put(u.origin + u.pathname, copy)); return res; })
      .catch(async () => (await caches.match(u.origin + u.pathname)) || (await caches.match(r, { ignoreSearch: true })) || Response.error()));
    return;
  }
  e.respondWith(caches.match(r).then(hit => {
    const net = fetch(r).then(res => { if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(async c => { if (u.search.startsWith('?v=')) await c.delete(r, { ignoreSearch: true }); await c.put(r, copy); }); } return res; });
    if (hit) { net.catch(() => {}); return hit; }
    return net;
  }));
});
