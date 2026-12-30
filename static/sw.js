'use strict';
// Offline support. __VERSION__ is replaced by the server with a hash of every embedded asset,
// so any deploy produces a new worker, a new shell cache and drops the old one.
const VERSION = '__VERSION__';
const SHELL_CACHE = `shell-${VERSION}`, ASSET_CACHE = 'assets-v1', META_CACHE = 'meta-v1', API_PREFIX = 'api-';
const SHELL = ['/', '/app.js', '/experience.js', '/platform.js', '/reading.js', '/reports.js', '/roadmap.js', '/session.js', '/cjk.js', '/zh.js', '/ja.js', '/ko.js', '/style.css', '/manifest.webmanifest', '/icon.svg'];
// Allow-list of GET endpoints that never carry unsubmitted answers. Practice, tests, sessions, srs, speech,
// auth and /api/me are deliberately absent and always go to the network. The cache key includes the query string, so every
// language-dependent endpoint must be requested with ?exam= (see api() in app.js) or offline reads could cross languages.
const API_CACHEABLE = /^\/api\/(catalog|lessons|vocab|courses(\/[^/]+)?|course-lessons\/[^/]+|topics(\/[^/]+)?|tasks(\/[^/]+)?|study|resources|grammar|youtube\/videos\/[^/]+|dashboard|progress|profiles?|plan|(zh|ja|ko)\/.*|submissions(\/\d+)?|reading(\/.*)?|reports\/(summary|weekly)|roadmap(\/calendar)?)$/;
const USER_KEY = '/__user';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== SHELL_CACHE && name !== ASSET_CACHE && name !== META_CACHE && !name.startsWith(API_PREFIX)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function currentUser() {
  const hit = await (await caches.open(META_CACHE)).match(USER_KEY);
  return hit ? hit.text() : null;
}
async function dropApiCaches(except) {
  for (const name of await caches.keys()) if (name.startsWith(API_PREFIX) && name !== except) await caches.delete(name);
}
async function setUser(id) {
  const meta = await caches.open(META_CACHE);
  await dropApiCaches(`${API_PREFIX}${id}`);
  await meta.put(USER_KEY, new Response(String(id)));
}
async function clearUser() {
  await dropApiCaches();
  await (await caches.open(META_CACHE)).delete(USER_KEY);
}
self.addEventListener('message', event => {
  const data = event.data || {}, done = () => event.ports[0]?.postMessage('ok');
  if (data.type === 'set-user') event.waitUntil(setUser(data.id).then(done));
  else if (data.type === 'clear-user') event.waitUntil(clearUser().then(done));
});

async function networkFirst(request, cacheName, key = request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(key, {ignoreSearch: key === '/' });
    if (hit) return hit;
    throw error;
  }
}
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName), hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}
async function apiFetch(request) {
  const user = await currentUser();
  // Without a known user nothing may be stored: the cache is partitioned per account.
  if (!user) return fetch(request);
  return networkFirst(request, `${API_PREFIX}${user}`);
}

self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const path = url.pathname;
  if (SHELL.includes(path)) event.respondWith(networkFirst(request, SHELL_CACHE, path === '/' ? '/' : request));
  else if (path.startsWith('/api/assets/')) event.respondWith(cacheFirst(request, ASSET_CACHE));
  else if (API_CACHEABLE.test(path)) event.respondWith(apiFetch(request));
});
