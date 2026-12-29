import { CustomHeightmapTerrainProvider, WebMercatorTilingScheme } from 'cesium';
import { enleverPics } from './nettoyage';

/** Mapterhorn : le plus précis (lidar par endroits). AWS Terrain Tiles prend la relève s'il ne répond pas. */
const SOURCES = [
  { url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp', nettoyer: false },
  { url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', nettoyer: true },
];
const N = 65;
/** Côté d'une image de relief, en pixels. Une image d'un autre format est ramenée à cette taille. */
const COTE = 512;
const ZOOM_MAX = 13;
const CACHE_MAX = 40;

const cache = new Map<string, Promise<Float32Array | null>>();

async function decoder(z: number, x: number, y: number): Promise<Float32Array | null> {
  for (const source of SOURCES) {
    const h = await lire(source, z, x, y);
    if (h) return h;
  }
  return null;
}

async function lire(source: (typeof SOURCES)[number], z: number, x: number, y: number): Promise<Float32Array | null> {
  try {
    const url = source.url.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
    const rep = await fetch(url, { signal: AbortSignal.timeout(12_000) });
    if (!rep.ok) return null;
    const img = await createImageBitmap(await rep.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cote = img.width;
    const toile = document.createElement('canvas');
    toile.width = toile.height = cote;
    const ctx = toile.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    img.close();
    const p = ctx.getImageData(0, 0, cote, cote).data;
    const h = new Float32Array(cote * cote);
    // Format Terrarium : rouge × 256 + vert + bleu ÷ 256 − 32768. Le fond marin est ramené à 0.
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, p[i * 4] * 256 + p[i * 4 + 1] + p[i * 4 + 2] / 256 - 32768);
    // Écart accepté : 1,2 fois la largeur d'un pixel, soit une pente de 50°.
    if (source.nettoyer) enleverPics(h, cote, (1.2 * 40_075_017) / cote / 2 ** z);
    if (cote === COTE) return h;
    const pas = cote / COTE;
    return Float32Array.from({ length: COTE * COTE }, (_, i) => h[Math.floor(Math.floor(i / COTE) * pas) * cote + Math.floor((i % COTE) * pas)]);
  } catch {
    return null;
  }
}

function tuile(z: number, x: number, y: number): Promise<Float32Array | null> {
  const cle = `${z}/${x}/${y}`;
  let t = cache.get(cle);
  if (t) cache.delete(cle);
  else {
    t = decoder(z, x, y);
    void t.then((h) => h ?? cache.delete(cle));
  }
  cache.set(cle, t);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return t;
}

/** Relief mondial gratuit et sans clé (Mapterhorn, puis AWS Terrain Tiles). */
export function creerRelief(): CustomHeightmapTerrainProvider {
  return new CustomHeightmapTerrainProvider({
    width: N,
    height: N,
    tilingScheme: new WebMercatorTilingScheme(),
    async callback(x, y, niveau) {
      // Une image de 512 pixels nourrit 64 tuiles de 65 points : 64 fois moins de téléchargements.
      const recul = Math.max(Math.min(3, niveau), niveau - ZOOM_MAX);
      const part = 2 ** recul;
      const h = await tuile(niveau - recul, Math.floor(x / part), Math.floor(y / part));
      const sortie = new Float32Array(N * N);
      if (!h) return sortie;
      const pas = COTE / part / (N - 1);
      const x0 = ((x % part) * COTE) / part;
      const y0 = ((y % part) * COTE) / part;
      for (let j = 0; j < N; j++) {
        const py = Math.min(COTE - 1, y0 + j * pas);
        const j0 = Math.floor(py);
        const j1 = Math.min(COTE - 1, j0 + 1);
        const fy = py - j0;
        for (let i = 0; i < N; i++) {
          const px = Math.min(COTE - 1, x0 + i * pas);
          const i0 = Math.floor(px);
          const i1 = Math.min(COTE - 1, i0 + 1);
          const fx = px - i0;
          sortie[j * N + i] =
            (h[j0 * COTE + i0] * (1 - fx) + h[j0 * COTE + i1] * fx) * (1 - fy) +
            (h[j1 * COTE + i0] * (1 - fx) + h[j1 * COTE + i1] * fx) * fy;
        }
      }
      return sortie;
    },
  });
}

/** Altitude du sol autour d'un point (case de 5 km), lue dans les mêmes images que le relief affiché. */
export async function altitudesAutour(lat: number, lon: number): Promise<(lat: number, lon: number) => number> {
  const z = ZOOM_MAX;
  const enCase = (la: number, lo: number) => [((lo + 180) / 360) * 2 ** z, ((1 - Math.asinh(Math.tan((la * Math.PI) / 180)) / Math.PI) / 2) * 2 ** z];
  const [cx, cy] = enCase(lat, lon).map(Math.floor);
  const h = await tuile(z, cx, cy);
  return (la, lo) => {
    if (!h) return 0;
    const [x, y] = enCase(la, lo);
    const borne = (v: number) => Math.min(COTE - 1, Math.max(0, Math.round(v * COTE)));
    return h[borne(y - cy) * COTE + borne(x - cx)];
  };
}
