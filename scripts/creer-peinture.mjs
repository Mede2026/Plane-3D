// Écrit src/carte/peinture.json : où se trouvent le fuselage et la queue de chaque modèle, et la couleur de sa queue.
// Usage : node scripts/creer-peinture.mjs
import { readdirSync, writeFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const dossier = new URL('../public/models/detaille/', import.meta.url);
const a = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const sortie = {};
for (const f of readdirSync(dossier).filter((f) => f.endsWith('.glb')).sort()) {
  const racine = (await io.read(new URL(f, dossier).pathname)).getRoot();
  const [min, max] = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]];
  let sommet = 0;
  const points = [];
  // Droite qui relie l'avancée dans la planche (0 à 1) à la position en mètres.
  const [somme, produit] = [[0, 0, 0], [0, 0]];
  for (const n of racine.listNodes().filter((n) => n.getName() === 'corps' && n.getMesh())) {
    const m = n.getWorldMatrix();
    for (const p of n.getMesh().listPrimitives().filter((p) => p.getAttribute('_ZONE') && p.getAttribute('TEXCOORD_0'))) {
      const [pos, zone, uv] = ['POSITION', '_ZONE', 'TEXCOORD_0'].map((x) => p.getAttribute(x));
      for (let i = 0; i < pos.getCount(); i++) {
        const quoi = Math.round(zone.getScalar(i) * 10);
        if (quoi !== 1 && quoi !== 2) continue;
        const [x, y, z] = pos.getElement(i, []);
        const v = [0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]);
        sommet = Math.max(sommet, v[1]);
        points.push(v);
        const [u, h] = uv.getElement(i, []);
        if (h > 0.47) continue;
        somme[0]++; somme[1] += u; somme[2] += v[2];
        produit[0] += u * u; produit[1] += u * v[2];
      }
    }
  }
  for (const v of points) {
    min[2] = Math.min(min[2], v[2]);
    max[2] = Math.max(max[2], v[2]);
  }
  // Rond du fuselage, mesuré devant l'aile : le cercle le plus proche des points, sans les antennes (au milieu).
  let [c, y1, y2, r1, r2] = [0, 0, 0, 0, 0];
  for (const [x, y, z] of points) {
    const part = (max[2] - z) / (max[2] - min[2]);
    if (part < 0.17 || part > 0.3 || Math.abs(x) < 0.5) continue;
    const r = x * x + y * y;
    c++; y1 += y; y2 += y * y; r1 += r; r2 += r * y;
  }
  const double = (c * r2 - y1 * r1) / (c * y2 - y1 * y1);
  const rayon = Math.sqrt((r1 - double * y1) / c + (double * double) / 4);
  [min[1], max[1], max[0]] = [double / 2 - rayon, double / 2 + rayon, rayon];
  const [n, su, sz] = somme;
  const pente = (n * produit[1] - su * sz) / (n * produit[0] - su * su);
  const planche = racine.listMaterials().find((m) => m.getName() === 'fuselage');
  const { immatriculation } = planche.getExtras();
  // Couleur d'origine de la queue : un carré de la palette, en bas de la planche.
  const image = sharp(planche.getBaseColorTexture().getImage());
  const { width: L, height: H } = await image.metadata();
  const { data } = await image.extract({ left: Math.round(L * 0.779), top: Math.round(H * 0.955), width: 16, height: 16 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const rvb = [0, 1, 2].map((k) => {
    let t = 0;
    for (let i = k; i < data.length; i += 3) t += data[i];
    const c = t / 256 / 255;
    return a(c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4, 4);
  });
  if (Math.max(...rvb) - Math.min(...rvb) < 0.08) console.warn('Queue presque grise :', f, rvb);
  // Mètres : bas, haut et demi-largeur du fuselage, nez, arrière et sommet de la queue ; sa couleur ;
  // immatriculation : distance en mètres, angle au-dessus du côté (radians).
  sortie[f.slice(0, -4)] = [a(min[1], 2), a(max[1], 2), a(max[0], 2), a(max[2], 1), a(min[2], 1), a(sommet, 1), ...rvb,
    ...(immatriculation ? [a((sz - pente * su) / n + pente * immatriculation[0], 1), a((0.5 - immatriculation[1]) * Math.PI, 2)] : [])];
}
writeFileSync(new URL('../src/carte/peinture.json', import.meta.url), JSON.stringify(sortie));
console.log(Object.keys(sortie).length, 'modèles');
