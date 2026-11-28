// Service worker: lets the app open without a connection.
// It tries the network first so updates show up right away, and falls back to the saved copy.
const CACHE = 'ivylee-v3';
const APP_FILES = [
  './',
  './index.html',
  './css/styles.css',
  './js/app.js',
  './js/config.js',
  './js/logic.js',
  './js/reminders.js',
  './js/store.js',
  './manifest.webmanifest',
  './fonts/archivo-latin.woff2',
  './icons/icon-192.png',
  './icons/apple-touch-icon.png',
];
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(APP_FILES)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await withTimeout(fetch(request), NETWORK_TIMEOUT_MS);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached =
      (await cache.match(request, { ignoreSearch: true })) ||
      (request.mode === 'navigate' ? await cache.match('./index.html') : undefined);
    return cached || Response.error();
  }
}

// ---------- Reminders ----------

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    // Not JSON; show the default reminder.
  }
  // No tag: a repeat that replaced the last one might arrive silently, and repeats need
  // to be noticed. The app clears them all when it opens.
  event.waitUntil(
    self.registration.showNotification(message.title || 'Plan tomorrow', {
      body: message.body || 'Write down the six most important things to do tomorrow, in order.',
      icon: './icons/icon-192.png',
      data: { view: message.view === 'today' ? 'today' : 'plan' },
    }),
  );
});

// Opens the planner for tomorrow, reusing the app if it's already open.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const view = event.notification.data?.view ?? 'plan';
  event.waitUntil(
    (async () => {
      const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (open) {
        await open.focus().catch(() => {});
        open.postMessage({ type: 'open', view });
        return;
      }
      await self.clients.openWindow(new URL(`./?view=${view}`, self.registration.scope).href);
    })(),
  );
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
