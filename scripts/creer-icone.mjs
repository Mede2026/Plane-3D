// Fabrique public/models/icone.glb : silhouette plate, posée à l'horizontale comme sur une carte.
import { writeFileSync } from 'node:fs';
import earcut from 'earcut';

// Demi-contour (x vers la droite, y vers le nez), reflété ensuite. Environ 40 unités de long.
const demi = [
  [0, 20], [0.9, 19.3], [1.6, 17.6], [2, 15], [2.05, 7.2], [17.5, -3.2], [17.9, -4.2], [17.8, -5.6], [2.05, -1.8], [1.5, -11.6],
  [6.6, -15.6], [6.8, -16.6], [6.6, -17.6], [1, -15.9], [0, -17.4],
];
const contour = [...demi, ...demi.slice(1, -1).reverse().map(([x, y]) => [-x, y])];
const n = contour.length;
/** Agrandit le contour de `e` unités, pour la bordure sombre. */
const agrandi = contour.map(([x, y], i) => {
  const a = contour[(i + n - 1) % n];
  const b = contour[(i + 1) % n];
  const nrm = ([p, q], [r, s]) => { const l = Math.hypot(r - p, s - q); return [-(s - q) / l, (r - p) / l]; };
  const [u, v] = [nrm(a, [x, y]), nrm([x, y], b)];
  const k = 1.5 / Math.max(0.55, 1 + u[0] * v[0] + u[1] * v[1]);
  return [x + (u[0] + v[0]) * k, y + (u[1] + v[1]) * k];
});
// glTF : l'avant est +Z et la droite de l'avion est -X.
const p3 = ([x, y]) => [-x, 0, y];
const formes = [
  { p: contour.map(p3), i: earcut(contour.flat()), c: [1, 1, 1, 1] },
  { p: [...contour, ...agrandi].map(p3), i: contour.flatMap((_, k) => { const s = (k + 1) % n; return [k, s, n + s, k, n + s, n + k]; }), c: [0.004, 0.012, 0.02, 1] },
];
const blocs = [];
const vues = [];
const acc = [];
let t = 0;
const ajouter = (tab, cible, d) => {
  const b = Buffer.from(tab.buffer);
  const pad = Buffer.alloc((4 - (b.length % 4)) % 4);
  vues.push({ buffer: 0, byteOffset: t, byteLength: b.length, target: cible });
  blocs.push(b, pad);
  t += b.length + pad.length;
  acc.push({ bufferView: vues.length - 1, ...d });
  return acc.length - 1;
};
const primitives = formes.map((f, material) => {
  const m = (g) => [0, 1, 2].map((d) => Math.fround(g(...f.p.map((v) => v[d]))));
  return {
    attributes: { POSITION: ajouter(new Float32Array(f.p.flat()), 34962, { componentType: 5126, count: f.p.length, type: 'VEC3', min: m(Math.min), max: m(Math.max) }) },
    indices: ajouter(new Uint16Array(f.i), 34963, { componentType: 5123, count: f.i.length, type: 'SCALAR' }),
    material,
  };
});
const gltf = {
  asset: { version: '2.0', generator: 'Plane-3D' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives }],
  extensionsUsed: ['KHR_materials_unlit'],
  materials: formes.map((f) => ({ doubleSided: true, extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: f.c, metallicFactor: 0 } })),
  accessors: acc, bufferViews: vues, buffers: [{ byteLength: t }],
};
let j = Buffer.from(JSON.stringify(gltf));
j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(blocs);
const e = Buffer.alloc(20);
[0x46546c67, 2, 28 + j.length + bin.length, j.length, 0x4e4f534a].forEach((v, k) => e.writeUInt32LE(v, k * 4));
const f = Buffer.alloc(8);
f.writeUInt32LE(bin.length, 0);
f.writeUInt32LE(0x004e4942, 4);
writeFileSync(new URL('../public/models/icone.glb', import.meta.url), Buffer.concat([e, j, f, bin]));
console.log('icone.glb :', 28 + j.length + bin.length, 'octets');
