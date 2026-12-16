/* EduTrack web offline shell. Native Capacitor builds use their bundled assets. */
const SHELL_CACHE = 'edutrack-shell-v1';
const ASSET_CACHE = 'edutrack-assets-v1';
const APP_SCOPE_URL = new URL(self.registration.scope);
const APP_SHELL_URL = APP_SCOPE_URL.href;

async function cacheAppShell() {
  const cache = await caches.open(SHELL_CACHE);
  const response = await fetch(APP_SHELL_URL, { cache: 'reload' });
  if (!response.ok) throw new Error('Unable to cache EduTrack app shell');
  const html = await response.clone().text();
  await cache.put(APP_SHELL_URL, response);

  // Vite's manifest contains entry points and lazy-loaded chunks, so offline
  // navigation can open sections that were not visited before the connection dropped.
  const assets = new Set();
  try {
    const manifestResponse = await fetch(new URL('edutrack-manifest.json', APP_SHELL_URL), { cache: 'reload' });
    if (manifestResponse.ok) {
      const manifest = await manifestResponse.json();
      for (const entry of Object.values(manifest)) {
        if (entry && typeof entry.file === 'string') assets.add(entry.file);
        for (const file of [...(entry?.css || []), ...(entry?.assets || [])]) {
          if (typeof file === 'string') assets.add(file);
        }
      }
    }
  } catch {
    // Fall back to the initial HTML references if the build manifest is unavailable.
  }

  const candidates = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map(match => match[1])
    .filter(value => /\.(?:js|mjs|css)(?:[?#].*)?$/i.test(value));
  for (const value of candidates) assets.add(value);

  const resolvedAssets = new Set();
  for (const value of assets) {
    const url = new URL(value, APP_SHELL_URL);
    if (url.origin === APP_SCOPE_URL.origin && url.pathname.startsWith(APP_SCOPE_URL.pathname)) {
      resolvedAssets.add(url.href);
    }
  }

  const assetCache = await caches.open(ASSET_CACHE);
  await Promise.all([...resolvedAssets].map(async url => {
    try {
      const assetResponse = await fetch(url, { cache: 'reload' });
      if (assetResponse.ok) await assetCache.put(url, assetResponse);
    } catch {
      // A single optional chunk must not prevent the rest of the shell being cached.
    }
  }));
}

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith('edutrack-') && ![SHELL_CACHE, ASSET_CACHE].includes(name))
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  // Only accept cache-priming requests from pages on this app's own origin.
  if (event.origin !== APP_SCOPE_URL.origin) return;
  if (event.data?.type !== 'PRECACHE_EDUTRACK_SHELL') return;
  event.waitUntil(cacheAppShell().catch(error => {
    console.warn('[EduTrack] Could not prime offline shell:', error);
  }));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== APP_SCOPE_URL.origin || !url.pathname.startsWith(APP_SCOPE_URL.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put(APP_SHELL_URL, response.clone());
        }
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match(APP_SHELL_URL)) || Response.error();
      }
    })());
    return;
  }

  const isAppAsset =
    ['script', 'style', 'image', 'font', 'worker'].includes(request.destination) ||
    /\.(?:js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp|avif|ico)$/i.test(url.pathname);
  if (!isAppAsset) return;

  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone());
      return response;
    } catch {
      return cached || Response.error();
    }
  })());
});
