// Écrit public/ombres.png : la silhouette vue de dessus de chaque modèle léger, une case de 128 pixels par avion.
// La taille de chaque case (mètres) et son rang vont dans src/carte/ombres.json.
import { readdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const dossier = new URL('../public/models/leger/', import.meta.url);
const N = 128;
const S = 4; // chaque pixel est calculé 4 × 4 fois, pour des bords doux
const COL = 8;
const CACHES = /^(feux|phare|porte|ouverture|soute|logo|hublots_nuit|faisceau|halo)/;
const fichiers = readdirSync(dossier).filter((f) => f.endsWith('.glb')).sort();
const lignes = Math.ceil(fichiers.length / COL);
const image = new Uint8Array(N * COL * N * lignes);
const infos = {};
for (const [k, f] of fichiers.entries()) {
  const doc = await io.read(new URL(f, dossier).pathname);
  const tri = [];
  let demi = 0;
  for (const noeud of doc.getRoot().listNodes()) {
    if (!noeud.getMesh() || CACHES.test(noeud.getName())) continue;
    const m = noeud.getWorldMatrix();
    for (const p of noeud.getMesh().listPrimitives()) {
      const pos = p.getAttribute('POSITION');
      const ind = p.getIndices();
      const pts = Array.from({ length: pos.getCount() }, (_, i) => {
        const [x, y, z] = pos.getElement(i, []);
        const q = [m[0] * x + m[4] * y + m[8] * z + m[12], m[2] * x + m[6] * y + m[10] * z + m[14]];
        demi = Math.max(demi, Math.abs(q[0]), Math.abs(q[1]));
        return q;
      });
      const nb = ind ? ind.getCount() : pts.length;
      for (let i = 0; i < nb; i += 3) tri.push([0, 1, 2].map((j) => pts[ind ? ind.getScalar(i + j) : i + j]));
    }
  }
  demi *= 1.06;
  const G = N * S;
  const grille = new Uint8Array(G * G);
  for (const t of tri) {
    // Nez vers le haut, aile gauche (x positif) à gauche.
    const [a, b, c] = t.map(([x, z]) => [((-x / demi + 1) / 2) * G, ((-z / demi + 1) / 2) * G]);
    const aire = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(aire) < 1e-6) continue;
    const borne = (v) => Math.max(0, Math.min(G - 1, v));
    for (let y = borne(Math.floor(Math.min(a[1], b[1], c[1]))); y <= borne(Math.ceil(Math.max(a[1], b[1], c[1]))); y++) {
      for (let x = borne(Math.floor(Math.min(a[0], b[0], c[0]))); x <= borne(Math.ceil(Math.max(a[0], b[0], c[0]))); x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const u = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / aire;
        const v = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / aire;
        if (u >= 0 && v >= 0 && u + v <= 1) grille[y * G + x] = 1;
      }
    }
  }
  const [ox, oy] = [(k % COL) * N, Math.floor(k / COL) * N];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let s = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) s += grille[(y * S + j) * G + x * S + i];
    image[(oy + y) * N * COL + ox + x] = Math.round((s / (S * S)) * 255);
  }
  infos[f.slice(0, -4)] = [k, Math.round(demi * 10) / 10];
}
// PNG gris 8 bits
const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const o of b) c = table[(c ^ o) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const bloc = (type, corps) => {
  const b = Buffer.concat([Buffer.from(type), corps]);
  const t = Buffer.alloc(4); t.writeUInt32BE(corps.length);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(b));
  return Buffer.concat([t, b, c]);
};
const [L, H] = [N * COL, N * lignes];
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(L, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8;
const brut = Buffer.alloc((L + 1) * H);
for (let y = 0; y < H; y++) brut.set(image.subarray(y * L, (y + 1) * L), y * (L + 1) + 1);
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloc('IHDR', ihdr), bloc('IDAT', deflateSync(brut, { level: 9 })), bloc('IEND', Buffer.alloc(0))]);
writeFileSync(new URL('../public/ombres.png', import.meta.url), png);
writeFileSync(new URL('../src/carte/ombres.json', import.meta.url), JSON.stringify(infos));
console.log(fichiers.length, 'silhouettes,', png.length, 'octets');
