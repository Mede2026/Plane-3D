import { createHash } from 'node:crypto';
import { cpSync, createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { type Plugin, defineConfig } from 'vite';
import { urlMeteo } from './supabase/functions/avions/logique.ts';

const CESIUM = join(import.meta.dirname, 'node_modules/cesium/Build/Cesium');
const DOSSIERS = ['Workers', 'ThirdParty', 'Assets'];
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.jpg': 'image/jpeg', '.png': 'image/png' };

/** Rend les fichiers internes de Cesium disponibles sous /cesium/. */
function fichiersCesium(): Plugin {
  let sortie = 'dist';
  return {
    name: 'fichiers-cesium',
    configResolved: (c) => void (sortie = c.build.outDir),
    configureServer(serveur) {
      serveur.middlewares.use('/cesium', (req, res, suite) => {
        const f = join(CESIUM, normalize(decodeURIComponent((req.url ?? '').split('?')[0])));
        if (!f.startsWith(CESIUM) || !existsSync(f) || !statSync(f).isFile()) return suite();
        res.setHeader('Content-Type', TYPES[extname(f)] ?? 'application/octet-stream');
        createReadStream(f).pipe(res);
      });
    },
    closeBundle() {
      for (const d of DOSSIERS) cpSync(join(CESIUM, d), join(sortie, 'cesium', d), { recursive: true });
    },
  };
}

/** Change dès qu'un modèle ou Cesium change : les anciens fichiers gardés en mémoire sont alors jetés. */
function version(): string {
  const h = createHash('sha1').update(readFileSync(join(import.meta.dirname, 'package-lock.json')));
  const dossier = join(import.meta.dirname, 'public/models');
  for (const f of (readdirSync(dossier, { recursive: true }) as string[]).sort()) {
    if (f.endsWith('.glb')) h.update(f).update(readFileSync(join(dossier, f)));
  }
  return h.digest('hex').slice(0, 10);
}

export default defineConfig(({ command }) => ({
  define: { __VERSION_SITE__: JSON.stringify(command === 'build' ? new Date().toISOString().slice(0, 16) : 'dev'), __VERSION_FICHIERS__: JSON.stringify(command === 'build' ? version() : 'dev') },
  base: './',
  plugins: [fichiersCesium()],
  // Cesium dans son propre fichier : après une mise à jour du site, il n'est pas téléchargé de nouveau.
  build: { chunkSizeWarningLimit: 6000, rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'cesium', test: /node_modules[\\/](@?cesium|@zip|protobufjs|autolinker|dompurify|kdbush|rbush|ktx-parse|meshoptimizer|draco3d|grapheme|jsep|mersenne|nosleep|topojson|urijs|bitmap-sdf|lerc|earcut|tween|pako)/ }] } } } },
  server: {
    proxy: {
      // adsb.fi n'autorise pas les autres sites à lire ses données (CORS) : Vite fait le relais.
      '/api/meteo': { target: 'https://aviationweather.gov', changeOrigin: true, rewrite: (p) => {
        const q = new URL(p, 'http://x').searchParams;
        const u = new URL(urlMeteo(Number(q.get('lat')), Number(q.get('lon'))));
        return u.pathname + u.search;
      } },
      '/api/adsb': { target: 'https://opendata.adsb.fi', changeOrigin: true, rewrite: (p) => p.replace('/api/adsb', '/api') },
    },
  },
}));
