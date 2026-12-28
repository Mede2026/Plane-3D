import { CustomHeightmapTerrainProvider, WebMercatorTilingScheme } from 'cesium';

const URL_TUILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const N = 65;
const ZOOM_MAX = 13;
const CACHE_MAX = 80;

const cache = new Map<string, Promise<Float32Array | null>>();

async function decoder(z: number, x: number, y: number): Promise<Float32Array | null> {
  try {
    const rep = await fetch(`${URL_TUILES}/${z}/${x}/${y}.png`);
    if (!rep.ok) return null;
    const img = await createImageBitmap(await rep.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const toile = document.createElement('canvas');
    toile.width = toile.height = 256;
    const ctx = toile.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    img.close();
    const p = ctx.getImageData(0, 0, 256, 256).data;
    const h = new Float32Array(256 * 256);
    // Format Terrarium : rouge × 256 + vert + bleu ÷ 256 − 32768. Le fond marin est ramené à 0.
    for (let i = 0; i < h.length; i++) h[i] = Math.max(0, p[i * 4] * 256 + p[i * 4 + 1] + p[i * 4 + 2] / 256 - 32768);
    return h;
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

/** Relief mondial gratuit et sans clé (AWS Terrain Tiles). */
export function creerRelief(): CustomHeightmapTerrainProvider {
  return new CustomHeightmapTerrainProvider({
    width: N,
    height: N,
    tilingScheme: new WebMercatorTilingScheme(),
    async callback(x, y, niveau) {
      // Une image de 256 pixels nourrit 16 tuiles de 65 points : 16 fois moins de téléchargements.
      const recul = Math.max(Math.min(2, niveau), niveau - ZOOM_MAX);
      const part = 2 ** recul;
      const h = await tuile(niveau - recul, Math.floor(x / part), Math.floor(y / part));
      const sortie = new Float32Array(N * N);
      if (!h) return sortie;
      const pas = 256 / part / (N - 1);
      const x0 = ((x % part) * 256) / part;
      const y0 = ((y % part) * 256) / part;
      for (let j = 0; j < N; j++) {
        const py = Math.min(255, y0 + j * pas);
        const j0 = Math.floor(py);
        const j1 = Math.min(255, j0 + 1);
        const fy = py - j0;
        for (let i = 0; i < N; i++) {
          const px = Math.min(255, x0 + i * pas);
          const i0 = Math.floor(px);
          const i1 = Math.min(255, i0 + 1);
          const fx = px - i0;
          sortie[j * N + i] =
            (h[j0 * 256 + i0] * (1 - fx) + h[j0 * 256 + i1] * fx) * (1 - fy) +
            (h[j1 * 256 + i0] * (1 - fx) + h[j1 * 256 + i1] * fx) * fy;
        }
      }
      return sortie;
    },
  });
}
