// Service worker: lets the app open without a connection.
// It tries the network first so updates show up right away, and falls back to the saved copy.
// Change CACHE with every release: a changed service worker is how the app notices an update.
const CACHE = 'ivylee-v5';
const DATA_CACHE = 'ivylee-data'; // the app's copy of today's list, for reminders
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
  // 'reload' skips the browser's own cache, so a new version never saves old files.
  const fresh = APP_FILES.map((url) => new Request(url, { cache: 'reload' }));
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(fresh)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE && key !== DATA_CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(event));
});

async function networkFirst(event) {
  const { request } = event;
  const cache = await caches.open(CACHE);
  // GitHub Pages lets browsers reuse files for 10 minutes without asking, which kept the
  // home-screen app on old versions. 'no-cache' always asks the server whether a file
  // changed (a quick "no" when it hasn't).
  const fresh =
    request.mode === 'navigate'
      ? new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' })
      : new Request(request, { cache: 'no-cache' });
  const network = fetch(fresh).then((response) => {
    if (response.ok) return cache.put(request, response.clone()).then(() => response);
    return response;
  });
  // Even if the page gives up waiting and uses the saved copy, finish saving the new one.
  event.waitUntil(network.catch(() => {}));
  try {
    return await withTimeout(network, NETWORK_TIMEOUT_MS);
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
  const ready = message.kind === 'task' ? taskMessage(message.phase) : Promise.resolve(message);
  event.waitUntil(
    ready.then((m) =>
      self.registration.showNotification(m.title || 'Plan tomorrow', {
        body: m.body || 'Write down the six most important things to do tomorrow, in order.',
        icon: './icons/icon-192.png',
        data: { view: m.view === 'today' ? 'today' : 'plan' },
      }),
    ),
  );
});

// A reminder about today's top 3. The server only says how pressing it is (phase 1-3); the
// task itself comes from the app's copy of the list on this phone.
async function taskMessage(phase = 1) {
  let data = null;
  try {
    const response = await (await caches.open(DATA_CACHE)).match('./__tasks.json');
    data = response ? await response.json() : null;
  } catch {
    // Use the general message below.
  }
  if (!data?.lists) return { title: 'Today’s top 3', body: 'Open Ivy Lee to see what’s next.', view: 'today' };

  const today = logicalToday(data.dayStartHour ?? 4);
  let items = data.lists[today];
  if (!items) {
    // No list written for today: the app carries over what's unfinished from the last one.
    const earlier = Object.keys(data.lists).filter((d) => d < today).sort().pop();
    items = earlier ? data.lists[earlier].filter((t) => !t.done) : [];
  }
  if (!items.length) {
    return { title: 'No list for today yet', body: 'Write down the most important things to do today, in order.', view: 'today' };
  }
  const top = items.slice(0, 3);
  const index = top.findIndex((t) => !t.done);
  if (index < 0) return { title: 'Today’s top 3 are done', body: 'No more reminders about them today.', view: 'today' };

  const left = top.filter((t) => !t.done).length;
  const bodies =
    index === 0
      ? ['Your most important task today.', 'Still not done. Make it the next thing you do.', 'The day is running out, and #1 isn’t done.']
      : [`${left} of today’s top 3 to go.`, `${left} of today’s top 3 to go. Keep going.`, `The day is running out. ${left} of the top 3 to go.`];
  return { title: `#${index + 1} ${top[index].text}`, body: bodies[phase - 1] ?? bodies[0], view: 'today' };
}

// The app's day, which ends at 4am unless changed. Same rule as logicalToday in logic.js.
function logicalToday(startHour) {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (now.getHours() < startHour) day.setDate(day.getDate() - 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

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
