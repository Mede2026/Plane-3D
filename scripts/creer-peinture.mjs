// Écrit src/carte/peinture.json : où se trouvent le fuselage et la queue de chaque modèle, et la couleur de sa queue.
// Usage : node scripts/creer-peinture.mjs
import { readdirSync, writeFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const dossier = new URL('../public/models/detaille/', import.meta.url);
const a = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const sortie = {};
for (const f of readdirSync(dossier).filter((f) => f.endsWith('.glb')).sort()) {
  const racine = (await io.read(new URL(f, dossier).pathname)).getRoot();
  const boite = (materiau) => {
    const [min, max] = [[1e9, 1e9, 1e9], [-1e9, -1e9, -1e9]];
    for (const n of racine.listNodes().filter((n) => n.getName() === 'corps' && n.getMesh())) {
      const m = n.getWorldMatrix();
      for (const p of n.getMesh().listPrimitives().filter((p) => p.getMaterial().getName() === materiau)) {
        const pos = p.getAttribute('POSITION');
        for (let i = 0; i < pos.getCount(); i++) {
          const [x, y, z] = pos.getElement(i, []);
          for (let k = 0; k < 3; k++) {
            const v = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
            min[k] = Math.min(min[k], v);
            max[k] = Math.max(max[k], v);
          }
        }
      }
    }
    return [min, max];
  };
  const [fMin, fMax] = boite('fuselage');
  const [qMin, qMax] = boite('derive');
  const rvb = racine.listMaterials().find((m) => m.getName() === 'derive')?.getBaseColorFactor().slice(0, 3).map((v) => a(v, 4));
  if (!rvb || fMax[0] < 0) {
    console.warn('Pièces inconnues, avion non repeint :', f, racine.listMaterials().map((m) => m.getName()).join(' '));
    continue;
  }
  // Mètres : bas, haut et demi-largeur du fuselage, nez, arrière et sommet de la queue, puis sa couleur.
  sortie[f.slice(0, -4)] = [a(fMin[1], 2), a(fMax[1], 2), a(fMax[0], 2), a(fMax[2], 1), a(qMin[2], 1), a(qMax[1], 1), ...rvb];
}
writeFileSync(new URL('../src/carte/peinture.json', import.meta.url), JSON.stringify(sortie));
console.log(Object.keys(sortie).length, 'modèles');
