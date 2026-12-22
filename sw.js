/* SabbaticalBros offline shell.
 * Put this file in the SAME folder as index.html on the live site. It caches the page, Tailwind,
 * the fonts and the Firebase scripts so the planner can open with no connection. Trip data itself
 * is kept offline by Firestore's own cache. Bump CACHE_NAME if you ever need to force a clean cache.
 */
const CACHE_NAME = 'sabbaticalbros-shell-v1';

const PRECACHE_SAME_ORIGIN = ['./', './config.json'];
const PRECACHE_CORS = [
  'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js',
  'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js'
];
const PRECACHE_NO_CORS = [
  'https://cdn.tailwindcss.com',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap'
];

// Static assets on these hosts are served cache-first and refreshed in the background.
function isStaticAsset(url) {
  if (url.hostname === 'www.gstatic.com') return url.pathname.startsWith('/firebasejs/');
  return url.hostname === 'cdn.tailwindcss.com'
    || url.hostname === 'fonts.googleapis.com'
    || url.hostname === 'fonts.gstatic.com';
}

// A redirected response can't be replayed for a page navigation, so store a clean copy.
async function cleanCopy(response) {
  if (!response.redirected) return response;
  const body = await response.blob();
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const put = async (url, init) => {
      try {
        const res = await fetch(url, init);
        if (res.ok) await cache.put(url, await cleanCopy(res));
        else if (res.type === 'opaque') await cache.put(url, res);
      } catch (err) { /* offline or missing file: it is cached on a later visit instead */ }
    };
    await Promise.all([
      ...PRECACHE_SAME_ORIGIN.map((u) => put(u, { cache: 'reload' })),
      ...PRECACHE_CORS.map((u) => put(u)),
      ...PRECACHE_NO_CORS.map((u) => put(u, { mode: 'no-cors' }))
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('sabbaticalbros-shell-') && n !== CACHE_NAME).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(request).then(
      (res) => { clearTimeout(timer); resolve(res); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

// The app's own files: always try the network first (so new versions show up immediately),
// and fall back to the cached copy when offline or the connection is very slow.
async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const isNavigation = request.mode === 'navigate';
  try {
    const res = await (isNavigation ? fetchWithTimeout(request, 5000) : fetch(request));
    if (res && res.ok) cache.put(request, await cleanCopy(res.clone())).catch(() => {});
    return res;
  } catch (err) {
    const hit = (await cache.match(request, { ignoreSearch: true })) || (isNavigation ? await cache.match('./') : null);
    if (hit) return hit;
    throw err;
  }
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(event.request);
  const refresh = fetch(event.request).then((res) => {
    if (res && (res.ok || res.type === 'opaque')) cache.put(event.request, res.clone()).catch(() => {});
    return res;
  }).catch(() => null);
  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  return (await refresh) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (err) { return; }

  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
  } else if (isStaticAsset(url)) {
    event.respondWith(staleWhileRevalidate(event));
  }
  // Everything else (Firestore, Google sign-in, Open-Meteo, Gemini) goes straight to the network.
});
