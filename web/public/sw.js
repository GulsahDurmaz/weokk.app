// The service worker does two things:
//   1. App shell cache: pages are network-first (falling back to the cached shell when
//      offline), other same-origin GETs are cache-first. API calls are never cached.
//   2. Web Push: shows the notifications the server sends and opens the app when one is tapped.
const CACHE = 'weok-v6';
const SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/logo.svg', '/icon-dot-180.png', '/icon-dot-192.png'];
// On localhost (development) nothing is cached, so the dev server is never served stale;
// the worker is still registered there so that push can be tried in desktop Chrome.
const LOCAL = self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1';

self.addEventListener('install', (event) => {
  if (!LOCAL) event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE || LOCAL).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (LOCAL) return;
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname === '/health') return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put('/', copy));
          return response;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});

// The server sends {title, body, url, tag}. A push must always show a notification.
self.addEventListener('push', (event) => {
  let message = { title: 'weokk', body: '' };
  try {
    message = { ...message, ...event.data.json() };
  } catch {
    // Not JSON: show what there is.
  }
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: '/icon-dot-192.png',
      badge: '/favicon-48.png',
      data: { url: message.url || '/' },
    }),
  );
});

// Tapping a notification brings the app to the front, on the screen it is about.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => 'focus' in client);
      if (open) return open.focus().then((client) => ('navigate' in client ? client.navigate(url) : undefined));
      return self.clients.openWindow(url);
    }),
  );
});
