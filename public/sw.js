// Garde les gros fichiers du site dans le navigateur. Les avions et les cartes ne passent pas par ici.
const CACHE = `plane3d-${new URL(location.href).searchParams.get('v')}`;
const BASE = new URL('./', location.href).pathname;
const GARDES = ['models/', 'assets/', 'cesium/'].map((d) => BASE + d);

// Pendant une mise en ligne, Cloudflare peut répondre l'accueil (HTML) à la place d'un fichier : ne jamais garder cette copie.
const page = (r) => (r.headers.get('content-type') ?? '').includes('text/html');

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
    if (connu && !page(connu)) return connu;
    const rep = await fetch(e.request);
    // Mémoire pleine : le site continue normalement.
    if (rep.status === 200 && !page(rep)) {
      const copie = rep.clone();
      const garder = async () => {
        await cache.put(e.request, copie);
        // Les anciennes versions du même fichier (nom-XXXXXXXX.js) ne serviront plus : elles prenaient 4 Mo chacune.
        const nom = (u) => /\/assets\/(.+)-[\w-]{8}\.(js|css|woff2)$/.exec(new URL(u).pathname)?.slice(1).join('.');
        const ici = nom(url.href);
        if (!ici) return;
        for (const r of await cache.keys()) if (r.url !== url.href && nom(r.url) === ici) await cache.delete(r);
      };
      e.waitUntil(garder().catch(() => {}));
    }
    return rep;
  };
  e.respondWith(repondre());
});
