// Vérifie un modèle : node scripts/inspecter-modele.mjs public/models/a320.glb
import { readFileSync } from 'node:fs';
const chemin = process.argv[2];
if (!chemin) throw new Error('Donne le chemin d’un fichier .glb');
const b = readFileSync(chemin);
if (b.readUInt32LE(0) !== 0x46546c67) throw new Error('Ce n’est pas un fichier .glb');
const g = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());

const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mul = (a, c) => id.map((_, n) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (n % 4)] * c[(n >> 2) * 4 + k], 0));
function matrice(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [a, d, c] = n.scale ?? [1, 1, 1];
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * d, (1 - 2 * (x * x + z * z)) * d, 2 * (y * z + x * w) * d, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, tx, ty, tz, 1,
  ];
}
const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
let triangles = 0;
let dessins = 0;
function visiter(i, parent) {
  const n = g.nodes[i];
  const m = mul(parent, matrice(n));
  for (const p of n.mesh === undefined ? [] : g.meshes[n.mesh].primitives) {
    const a = g.accessors[p.attributes.POSITION];
    dessins++;
    triangles += (p.indices === undefined ? a.count : g.accessors[p.indices].count) / 3;
    for (let k = 0; k < 8; k++) {
      const v = [0, 1, 2].map((d) => ((k >> d) & 1 ? a.max : a.min)[d]);
      for (let d = 0; d < 3; d++) {
        const q = m[d] * v[0] + m[4 + d] * v[1] + m[8 + d] * v[2] + m[12 + d];
        min[d] = Math.min(min[d], q);
        max[d] = Math.max(max[d], q);
      }
    }
  }
  (n.children ?? []).forEach((e) => visiter(e, m));
}
g.scenes[g.scene ?? 0].nodes.forEach((n) => visiter(n, id));
const [L, H, P] = [0, 1, 2].map((d) => max[d] - min[d]);
console.log(`Poids           : ${(b.length / 1e6).toFixed(2)} Mo ${b.length > 5e6 ? '⚠ lourd pour un iPhone (vise moins de 5 Mo)' : '✓'}`);
console.log(`Triangles       : ${Math.round(triangles)}, en ${dessins} morceaux ${triangles > 60000 ? '⚠ beaucoup' : '✓'}`);
console.log(`Dimensions      : X ${L.toFixed(2)}  Y ${H.toFixed(2)}  Z ${P.toFixed(2)}`);
console.log(`Bas du modèle   : Y = ${min[1].toFixed(2)}`);
console.log(`Extensions      : ${(g.extensionsUsed ?? []).join(', ') || 'aucune'}`);
console.log(`Animations      : ${(g.animations ?? []).length}`);
const longueur = Math.max(L, P);
console.log(`Échelle A320    : ${(37.57 / longueur).toFixed(5)} (si le plus long côté est le fuselage)`);
console.log(H > Math.min(L, P) ? '⚠ Le modèle semble debout ou mal tourné.' : 'Vérifie dans le site que le nez pointe vers l’avant (+Z).');
if (g.asset?.extras) console.log('Auteur/licence  :', g.asset.extras);
