// Pizzeria Empire V2 — service worker de transition :
// purge l'ancien cache V1 puis s'auto-désenregistre pour ne plus
// servir de contenu périmé aux joueurs déjà passés par la V1.
const CACHE = 'pizzeria-empire-v2';
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.registration.unregister())
  );
});
