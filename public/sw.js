// Garde les gros fichiers du site dans le navigateur. Les avions et les cartes ne passent pas par ici.
const CACHE = `plane3d-${new URL(location.href).searchParams.get('v')}`;
const BASE = new URL('./', location.href).pathname;
const GARDES = ['models/', 'assets/', 'cesium/'].map((d) => BASE + d);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  const nettoyer = async () => {
    for (const nom of await caches.keys()) if (nom.startsWith('plane3d-') && nom !== CACHE) await caches.delete(nom);
    await self.clients.claim();
  };
  e.waitUntil(nettoyer());
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !GARDES.some((d) => url.pathname.startsWith(d))) return;
  const repondre = async () => {
    const cache = await caches.open(CACHE);
    const connu = await cache.match(e.request);
    if (connu) return connu;
    const rep = await fetch(e.request);
    // Mémoire pleine : le site continue normalement.
    if (rep.status === 200) e.waitUntil(cache.put(e.request, rep.clone()).catch(() => {}));
    return rep;
  };
  e.respondWith(repondre());
});
