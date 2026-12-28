import { cpSync, createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { type Plugin, defineConfig } from 'vite';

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

export default defineConfig({
  base: './',
  plugins: [fichiersCesium()],
  build: { chunkSizeWarningLimit: 6000 },
  server: {
    proxy: {
      // adsb.fi n'autorise pas les autres sites à lire ses données (CORS) : Vite fait le relais.
      '/api/adsb': { target: 'https://opendata.adsb.fi', changeOrigin: true, rewrite: (p) => p.replace('/api/adsb', '/api') },
    },
  },
});
