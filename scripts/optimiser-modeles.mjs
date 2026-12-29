// Compresse les modèles sans changer leur forme (EXT_meshopt_compression, lu par Cesium).
// Usage : node scripts/optimiser-modeles.mjs DOSSIER_ORIGINAL   (avec avions-glb-leger, avions-glb et sol-et-effets)
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const source = process.argv[2];
if (!source) throw new Error('Donne le dossier des modèles originaux.');
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
let avant = 0;
let apres = 0;
for (const [de, vers] of [['avions-glb-leger', 'leger'], ['avions-glb', 'detaille'], ['sol-et-effets', 'sol']]) {
  const sortie = join(import.meta.dirname, '../public/models', vers);
  mkdirSync(sortie, { recursive: true });
  for (const f of readdirSync(join(source, de)).filter((n) => n.endsWith('.glb'))) {
    const doc = await io.read(join(source, de, f));
    await doc.transform(dedup(), reorder({ encoder: MeshoptEncoder, target: 'size' }));
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    const b = await io.writeBinary(doc);
    writeFileSync(join(sortie, f), b);
    avant += statSync(join(source, de, f)).size;
    apres += b.length;
  }
}
console.log(`${(avant / 1e6).toFixed(0)} Mo → ${(apres / 1e6).toFixed(0)} Mo`);
