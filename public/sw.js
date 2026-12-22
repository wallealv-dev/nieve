// The build writes these two lines (src/pwa/stampServiceWorker.ts): any change in what is published
// changes this file, and that is what makes browsers install the new version.
const VERSION = 'dev';
const ASSETS = [];

const PREFIX = 'snow-monitor-';
const SHELL_CACHE = `${PREFIX}${VERSION}-shell`;
// Not tied to the version: an update must not take away the last data saved for use without signal.
const DATA_CACHE = `${PREFIX}data`;
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/icons/icon-192.svg', '/icons/icon-512.svg'];

// With bad signal, how long to wait for the current answer before showing the saved one.
const NETWORK_TIMEOUT_MS = 4000;
// An answer this recent is served as is: the page asks again right after a late one arrives.
const JUST_SAVED_MS = 30 * 1000;
const SAVED_AT = 'x-snow-monitor-saved-at';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll([...SHELL, ...ASSETS])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        // Pages opened before the update still ask for their own bundles, which the server no longer
        // has: the shell just before this one stays until the next update.
        const previousShell = keys.filter((key) => key.endsWith('-shell') && key !== SHELL_CACHE).pop();
        const keep = [SHELL_CACHE, DATA_CACHE, previousShell];
        return Promise.all(keys.filter((key) => !keep.includes(key)).map((key) => caches.delete(key)));
      })
      .then(() => self.clients.claim()),
  );
});

async function save(cache, request, response) {
  const headers = new Headers(response.headers);
  headers.set(SAVED_AT, String(Date.now()));
  await cache.put(request, new Response(await response.clone().text(), { status: response.status, headers }));
}

function wasJustSaved(response) {
  return Date.now() - Number(response.headers.get(SAVED_AT) || 0) < JUST_SAVED_MS;
}

async function announceNewData() {
  const pages = await self.clients.matchAll({ type: 'window' });
  pages.forEach((page) => page.postMessage({ type: 'snow-monitor:data-updated' }));
}

/** Resolves to null when the network takes too long, so the caller can fall back to what it saved. */
function withTimeout(network) {
  return Promise.race([network, new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS))]);
}

/** Current data first. What was saved is only for no signal, a slow one, or a server error. */
async function freshData(event) {
  const { request } = event;
  const cache = await caches.open(DATA_CACHE);
  const saved = await cache.match(request);
  if (saved && wasJustSaved(saved)) return saved;

  let late = false;
  const network = fetch(request)
    .then(async (response) => {
      if (response.ok && (response.headers.get('content-type') || '').includes('application/json')) {
        await save(cache, request, response);
        if (late) await announceNewData();
      }
      return response;
    })
    .catch(() => null);

  if (!saved) {
    return (await network) || new Response(JSON.stringify({ error: 'OFFLINE', message: 'Sin conexión y sin datos guardados.' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }

  const response = await withTimeout(network);
  if (response && response.status < 500) return response;
  late = true;
  event.waitUntil(network);
  return saved;
}

/** The published page first, so an installed app opens the current version whenever there is signal. */
async function freshPage(event) {
  const cache = await caches.open(SHELL_CACHE);
  const network = fetch(event.request)
    .then(async (response) => {
      if (response.ok) await cache.put('/', response.clone());
      return response;
    })
    .catch(() => null);
  const saved = await cache.match('/');
  if (!saved) return (await network) || Response.error();

  const response = await withTimeout(network);
  if (response && response.status < 500) return response;
  event.waitUntil(network);
  return saved;
}

/** Bundles carry a hash in their name, so a saved one never goes stale. */
async function savedFile(request) {
  const saved = await caches.match(request);
  if (saved) return saved;
  try {
    const response = await fetch(request);
    if (response.ok) await (await caches.open(SHELL_CACHE)).put(request, response.clone());
    return response;
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(freshData(event));
  } else if (request.mode === 'navigate') {
    event.respondWith(freshPage(event));
  } else if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname)) {
    event.respondWith(savedFile(request));
  }
});
