// Lit les modèles de public/models et écrit src/carte/catalogue.json : animations présentes et dimensions utiles.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const racine = new URL('../public/models/', import.meta.url);
const lire = (serie, f) => {
  const b = readFileSync(new URL(`${serie}/${f}`, racine));
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)));
};

function mat(n) {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [a, b, c] = n.scale ?? [1, 1, 1];
  const t = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0,
    2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0,
    2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0,
    ...t, 1,
  ];
}
const mul = (a, b) => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[(i % 4) + k * 4] * b[(i >> 2) * 4 + k], 0));
const arrondi = (v) => Math.round(v * 100) / 100;

/** Boîte de chaque noeud, dans le repère de l'avion (Y vers le haut, nez vers +Z). */
function boites(g) {
  const res = {};
  const visiter = (i, parent) => {
    const n = g.nodes[i];
    const m = mul(parent, mat(n));
    if (n.mesh !== undefined) {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (const p of g.meshes[n.mesh].primitives) {
        const a = g.accessors[p.attributes.POSITION];
        // Positions compressées (KHR_mesh_quantization) : à diviser si elles sont normalisées.
        const d = a.normalized ? { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[a.componentType] : 1;
        for (let c = 0; c < 8; c++) {
          const v = [0, 1, 2].map((k) => ((c >> k) & 1 ? a.max[k] : a.min[k]) / d);
          for (let k = 0; k < 3; k++) {
            const w = m[k] * v[0] + m[k + 4] * v[1] + m[k + 8] * v[2] + m[k + 12];
            min[k] = Math.min(min[k], w);
            max[k] = Math.max(max[k], w);
          }
        }
      }
      res[n.name] = { min, max };
    } else res[n.name] = { min: m.slice(12, 15), max: m.slice(12, 15) };
    for (const e of n.children ?? []) visiter(e, m);
  };
  for (const i of g.scenes[g.scene ?? 0].nodes) visiter(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return res;
}

const noms = (serie) => readdirSync(new URL(`${serie}/`, racine)).filter((f) => f.endsWith('.glb')).sort();
const catalogue = {};
for (const f of noms('leger')) {
  const g = lire('leger', f);
  const anim = (s) => (s.animations ?? []).map((a) => a.name).sort();
  if (anim(g).join() !== anim(lire('detaille', f)).join()) throw new Error(`${f} : animations différentes entre les deux séries`);
  const b = boites(g);
  const roue = Object.entries(b).find(([n]) => /^roue_(g|d|\d*_?[gd])/.test(n))?.[1];
  const milieu = (n) => b[n].min.map((v, k) => arrondi((v + b[n].max[k]) / 2));
  const tous = (re) => Object.keys(b).filter((n) => re.test(n)).sort().map(milieu);
  const infos = g.nodes[g.scenes[0].nodes[0]].extras;
  catalogue[f.replace('.glb', '')] = {
    nom: infos.modele,
    longueur: infos.longueur_m,
    envergure: infos.envergure_m,
    rayonRoue: roue ? arrondi((roue.max[1] - roue.min[1]) / 2) : 0.5,
    // Positions dans le repère du modèle : x vers la gauche, y vers le haut, z vers le nez.
    contrails: tous(/^contrail_/),
    contacts: tous(/^roue_contact_[gd]$/),
    contactAvant: milieu('roue_contact_avant'),
    porte: b.porte_g ? [arrondi(b.porte_g.max[0]), arrondi(b.porte_g.min[1]), arrondi(b.porte_g.max[2])] : null,
    demarrageS: arrondi(Math.max(...g.animations.find((a) => a.name === 'demarrage').samplers.map((x) => g.accessors[x.input].max[0]))),
    animations: g.animations.map((a) => a.name),
    // Sur les 737, la roue rentrée reste visible : on ne cache pas les jambes principales.
    trainCache: g.nodes.map((n) => n.name).filter((n) => (/^puits_/.test(n) || n === 'train_avant' || (/^train_/.test(n) && !f.startsWith('b737')))),
  };
}
writeFileSync(new URL('../src/carte/catalogue.json', import.meta.url), `{\n${Object.entries(catalogue).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
console.log(Object.keys(catalogue).length, 'modèles');
