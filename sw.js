/*
 * sw.js – Service Worker: macht die App offline nutzbar.
 *
 * Strategie "stale-while-revalidate":
 *   Die App startet sofort aus dem Zwischenspeicher (auch ohne Internet im Gym).
 *   Ist Internet da, wird im Hintergrund die neueste Version geladen –
 *   sie ist dann beim nächsten Öffnen der App aktiv.
 *
 * Alle Pfade sind relativ, damit es unter https://NAME.github.io/gym-tracker/ funktioniert.
 * Tipp: Nach größeren Änderungen die Versionsnummer in CACHE erhöhen.
 */
const CACHE = 'gym-tracker-v1';
const FILES = [
  './',
  './index.html',
  './style.css',
  './db.js',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

// Beim Installieren alle Dateien in den Zwischenspeicher laden
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
  self.skipWaiting();
});

// Alte Zwischenspeicher entfernen
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  // Nur eigene Dateien (GET) behandeln
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: true });
    const fromNetwork = fetch(req)
      .then(res => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      })
      .catch(() => cached || (req.mode === 'navigate' ? cache.match('./index.html') : Response.error()));

    if (cached) {
      event.waitUntil(fromNetwork.catch(() => {})); // im Hintergrund aktualisieren
      return cached;
    }
    return fromNetwork;
  }));
});
