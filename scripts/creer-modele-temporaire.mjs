// Fabrique public/models/avion-temporaire.glb : un biréacteur simple aux dimensions d'un A320.
// Repère glTF : +Y vers le haut, +Z vers l'avant. Origine au sol, sous le centre de l'avion.
import { writeFileSync } from 'node:fs';

const TAU = Math.PI * 2;
const matieres = [
  { nom: 'fuselage', c: [0.86, 0.89, 0.92, 1], m: 0.1, r: 0.35 },
  { nom: 'ailes', c: [0.56, 0.61, 0.67, 1], m: 0.3, r: 0.4 },
  { nom: 'accent', c: [0.05, 0.3, 0.55, 1], m: 0.1, r: 0.35 },
  { nom: 'sombre', c: [0.02, 0.03, 0.04, 1], m: 0.4, r: 0.25 },
];
const maillages = matieres.map(() => ({ p: [], i: [] }));

/** Relie une suite d'anneaux de points. */
function peau(mat, anneaux, { ferme = true, bouts = true } = {}) {
  const { p, i } = maillages[mat];
  const n = anneaux[0].length;
  const base = p.length / 3;
  anneaux.forEach((a) => a.forEach((v) => p.push(...v)));
  for (let a = 0; a < anneaux.length - 1; a++)
    for (let k = 0; k < (ferme ? n : n - 1); k++) {
      const [q, r] = [base + a * n + k, base + a * n + ((k + 1) % n)];
      i.push(q, r, r + n, q, r + n, q + n);
    }
  if (bouts)
    for (const [a, sens] of [[0, -1], [anneaux.length - 1, 1]]) {
      const c = p.length / 3;
      p.push(...[0, 1, 2].map((d) => anneaux[a].reduce((s, v) => s + v[d], 0) / n));
      const b0 = p.length / 3;
      anneaux[a].forEach((v) => p.push(...v));
      for (let k = 0; k < n; k++) i.push(c, b0 + ((k + (sens > 0 ? 0 : 1)) % n), b0 + ((k + (sens > 0 ? 1 : 0)) % n));
    }
}
const cercle = (x, y, z, rx, ry, n = 28) =>
  Array.from({ length: n }, (_, k) => [x + rx * Math.cos((k / n) * TAU), y + ry * Math.sin((k / n) * TAU), z]);

// Fuselage
const H = 3.75;
peau(0, [
  [18.8, -0.55, 0.05], [18.5, -0.5, 0.5], [17.8, -0.38, 0.98], [16.6, -0.2, 1.45], [15, -0.05, 1.8], [13, 0, 1.98],
  [-6, 0, 1.98], [-9, 0.12, 1.85], [-12, 0.42, 1.5], [-15, 0.85, 1], [-17.6, 1.2, 0.5], [-18.7, 1.3, 0.18],
].reverse().map(([z, dy, r]) => cercle(0, H + dy, z, r, r * 1.03)));
// Pare-brise : une bande sombre posée sur le nez
for (const s of [1, -1]) {
  const bande = [];
  for (let k = 0; k <= 8; k++) {
    const a = Math.PI / 2 - s * (0.06 + (k / 8) * 1.0);
    const haut = [17.0, -0.27, 1.36], bas = [17.72, -0.37, 1.04];
    bande.push([haut, bas].map(([z, dy, r]) => [Math.cos(a) * r * 1.02, H + dy + Math.sin(a) * r * 1.05, z - (k / 8) * 0.25]));
  }
  peau(3, s > 0 ? bande.map((b) => b.reverse()) : bande, { ferme: false, bouts: false });
}

/** Profil d'aile : corde le long de Z, épaisseur le long de `axe`. */
const profil = ([x, y, z], corde, ep, vertical = false) =>
  [[0, 0], [0.08, 0.55], [0.3, 1], [0.6, 0.7], [1, 0.04], [1, -0.04], [0.6, -0.4], [0.3, -0.6], [0.08, -0.4]].map(([c, e]) =>
    vertical ? [x + (e * ep * corde) / 2, y, z - c * corde] : [x, y + (e * ep * corde) / 2, z - c * corde]);
for (const s of [1, -1]) {
  const ordre = (a) => (s > 0 ? a : a.map((r) => [...r].reverse()));
  peau(1, ordre([profil([0, 2.55, 5.6], 7.4, 0.13), profil([s * 1.9, 2.6, 5.2], 7, 0.13), profil([s * 6.3, 3.1, 2.6], 3.9, 0.12), profil([s * 16.6, 4.25, -2.9], 1.6, 0.1)]));
  // Ailette recourbée
  peau(2, ordre([profil([s * 16.6, 4.25, -2.9], 1.6, 0.1), profil([s * 17.3, 4.6, -3.3], 1.4, 0.1), profil([s * 17.75, 5.5, -3.9], 1.05, 0.1), profil([s * 17.95, 6.7, -4.6], 0.55, 0.1)]));
  peau(1, ordre([profil([0, 4.75, -13.4], 3.9, 0.1), profil([s * 6.2, 5.35, -16.4], 1.4, 0.1)]));
  // Moteur, mât et entrée d'air
  const [ex, ey] = [s * 5.75, 1.75];
  peau(0, [[0.9, 0.62], [1.6, 0.82], [3, 1.1], [4.6, 1.2], [5.6, 1.12], [5.9, 1.02]].map(([z, r]) => cercle(ex, ey, z, r, r, 24)));
  peau(3, [[5.86, 0.9], [5.93, 0.9]].map(([z, r]) => cercle(ex, ey, z, r, r, 24)));
  peau(3, [[-0.1, 0.22], [1, 0.52]].map(([z, r]) => cercle(ex, ey, z, r, r, 16)));
  peau(1, ordre([[ey + 0.8, 4.6, 4], [ey + 1.35, 3, 3]].map(([y, z, c]) => profil([ex, y, z], c, 0.09, true))).map((r) => (s > 0 ? [...r].reverse() : r)));
}
// Dérive
peau(2, [[5.2, -9.6, 7.2], [6.4, -11.6, 5.6], [11.75, -16, 2.2]].map(([y, z, c]) => profil([0, y, z], c, 0.09, true).reverse()));
// Hublots
for (const s of [1, -1])
  for (let k = 0; k < 34; k++) {
    const z = 12.6 - k * 0.62;
    if (Math.abs(z - 1.5) < 0.4) continue;
    const pt = (a, zz) => [s * 1.995 * Math.cos(a), H + 1.995 * 1.03 * Math.sin(a), zz];
    const q = [pt(0.19, z), pt(0.19, z - 0.26), pt(0.36, z - 0.26), pt(0.36, z)];
    const { p, i } = maillages[3];
    const b = p.length / 3;
    q.forEach((v) => p.push(...v));
    i.push(...(s > 0 ? [b, b + 1, b + 2, b, b + 2, b + 3] : [b, b + 2, b + 1, b, b + 3, b + 2]));
  }

/** Normales lissées : moyenne des faces autour de chaque point. */
function normales({ p, i }) {
  const n = new Float32Array(p.length);
  for (let t = 0; t < i.length; t += 3) {
    const [a, b, c] = [i[t] * 3, i[t + 1] * 3, i[t + 2] * 3];
    const u = [0, 1, 2].map((d) => p[b + d] - p[a + d]);
    const v = [0, 1, 2].map((d) => p[c + d] - p[a + d]);
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const s of [a, b, c]) for (let d = 0; d < 3; d++) n[s + d] += f[d];
  }
  for (let k = 0; k < n.length; k += 3) {
    const l = Math.hypot(n[k], n[k + 1], n[k + 2]) || 1;
    for (let d = 0; d < 3; d++) n[k + d] /= l;
  }
  return n;
}

const blocs = [];
let taille = 0;
const vues = [];
const accesseurs = [];
function ajouter(tab, cible, desc) {
  const b = Buffer.from(tab.buffer, tab.byteOffset, tab.byteLength);
  vues.push({ buffer: 0, byteOffset: taille, byteLength: b.length, target: cible });
  const pad = (4 - (b.length % 4)) % 4;
  blocs.push(b, Buffer.alloc(pad));
  taille += b.length + pad;
  accesseurs.push({ bufferView: vues.length - 1, ...desc });
  return accesseurs.length - 1;
}
const primitives = maillages.map((m, material) => {
  const pos = new Float32Array(m.p);
  const bornes = (f) => [0, 1, 2].map((d) => f(...m.p.filter((_, k) => k % 3 === d)));
  return {
    attributes: {
      POSITION: ajouter(pos, 34962, { componentType: 5126, count: pos.length / 3, type: 'VEC3', min: bornes(Math.min).map(Math.fround), max: bornes(Math.max).map(Math.fround) }),
      NORMAL: ajouter(normales(m), 34962, { componentType: 5126, count: pos.length / 3, type: 'VEC3' }),
    },
    indices: ajouter(new Uint16Array(m.i), 34963, { componentType: 5123, count: m.i.length, type: 'SCALAR' }),
    material,
  };
});
const gltf = {
  asset: { version: '2.0', generator: 'Plane-3D' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'avion-temporaire' }],
  meshes: [{ primitives }],
  materials: matieres.map((m) => ({ name: m.nom, doubleSided: m.nom === 'sombre', pbrMetallicRoughness: { baseColorFactor: m.c, metallicFactor: m.m, roughnessFactor: m.r } })),
  accessors: accesseurs,
  bufferViews: vues,
  buffers: [{ byteLength: taille }],
};
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(blocs);
const entete = (long, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(long, 0); b.writeUInt32LE(type, 4); return b; };
const tete = Buffer.alloc(12);
tete.writeUInt32LE(0x46546c67, 0);
tete.writeUInt32LE(2, 4);
tete.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
const glb = Buffer.concat([tete, entete(json.length, 0x4e4f534a), json, entete(bin.length, 0x004e4942), bin]);
writeFileSync(new URL('../public/models/avion-temporaire.glb', import.meta.url), glb);
console.log(`${(glb.length / 1024).toFixed(0)} Ko, ${maillages.reduce((s, m) => s + m.i.length / 3, 0)} triangles`);
