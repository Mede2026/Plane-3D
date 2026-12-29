// Compresse les modèles sans changer leur forme (EXT_meshopt_compression, lu par Cesium).
// Usage : node scripts/optimiser-modeles.mjs DOSSIER_ORIGINAL   (avec avions-glb-leger, avions-glb et sol-et-effets)
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, dequantizePrimitive, joinPrimitives, prune, quantize, reorder, transformPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const source = process.argv[2];
if (!source) throw new Error('Donne le dossier des modèles originaux.');
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

/** Matières gardées à part : le verre brille, les lampes et les faisceaux ne sont pas éclairés. */
const A_PART = new Set(['verre', 'lumieres', 'faisceau', 'cabine_allumee', 'cockpit_allume']);
/** Pièces immobiles, attachées au même endroit : une seule suffit. */
const FIXES = ['corps', 'vitres', 'hublots', 'stab_g', 'stab_d'];

/**
 * Série légère : les couleurs unies passent dans les points, puis chaque pièce est regroupée.
 * Même forme et mêmes couleurs, avec beaucoup moins de pièces à dessiner.
 */
function regrouper(doc) {
  const racine = doc.getRoot();
  const tampon = racine.listBuffers()[0];
  const commune = racine.listMaterials().find((m) => m.getName() === 'divers');
  const anime = new Set(racine.listAnimations().flatMap((a) => a.listChannels().map((c) => c.getTargetNode())));
  const noeuds = new Map(racine.listNodes().map((n) => [n.getName(), n]));
  const corps = noeuds.get('corps');
  const dejaVus = new Map();

  const preparer = (origine, deplacement) => {
    const p = origine.clone();
    for (const s of p.listSemantics()) p.setAttribute(s, p.getAttribute(s).clone());
    p.setIndices(p.getIndices().clone());
    dequantizePrimitive(p);
    if (deplacement) transformPrimitive(p, deplacement);
    const m = p.getMaterial();
    const n = p.getAttribute('POSITION').getCount();
    const garde = A_PART.has(m.getName());
    if (!garde || p.getAttribute('COLOR_0')) {
      const couleurs = new Float32Array(n * 4).fill(1);
      const c0 = p.getAttribute('COLOR_0');
      const f = garde ? [1, 1, 1, 1] : m.getBaseColorFactor();
      const v = [];
      for (let i = 0; i < n; i++) {
        if (c0) c0.getElement(i, v);
        for (let k = 0; k < 3; k++) couleurs[i * 4 + k] = (c0 ? v[k] : 1) * f[k];
        couleurs[i * 4 + 3] = c0 && c0.getElementSize() === 4 ? v[3] : 1;
      }
      p.setAttribute('COLOR_0', doc.createAccessor().setType('VEC4').setArray(couleurs).setBuffer(tampon));
    }
    if (!garde) p.setMaterial(commune);
    return p;
  };
  const fusionner = (noeud, prims) => {
    const parMatiere = new Map();
    for (const p of prims) parMatiere.set(p.getMaterial(), [...(parMatiere.get(p.getMaterial()) ?? []), p]);
    const maille = doc.createMesh(noeud.getName());
    for (const liste of parMatiere.values()) maille.addPrimitive(liste.length > 1 ? joinPrimitives(liste) : liste[0]);
    noeud.setMesh(maille);
  };

  const inverse = corps.getTranslation();
  const fixes = FIXES.map((n) => noeuds.get(n)).filter((n) => n?.getMesh() && !anime.has(n) && n.getParentNode() === corps.getParentNode());
  for (const n of fixes) {
    const r = n.getRotation();
    const s = n.getScale();
    if (r[3] !== 1 || s.some((x) => x !== 1)) throw new Error(`${n.getName()} : pièce tournée, regroupement impossible`);
  }
  const ensemble = fixes.flatMap((n) => {
    const t = n.getTranslation().map((x, k) => x - inverse[k]);
    return n.getMesh().listPrimitives().map((p) => preparer(p, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...t, 1]));
  });
  for (const [, n] of noeuds) {
    const maille = n.getMesh();
    if (!maille || fixes.includes(n)) continue;
    if (dejaVus.has(maille)) n.setMesh(dejaVus.get(maille));
    else {
      fusionner(n, maille.listPrimitives().map((p) => preparer(p)));
      dejaVus.set(maille, n.getMesh());
    }
  }
  fusionner(corps, ensemble);
  for (const n of fixes) if (n !== corps) n.setMesh(null);
}

const pieces = (doc) => doc.getRoot().listNodes().reduce((s, n) => s + (n.getMesh()?.listPrimitives().length ?? 0), 0);
let piecesAvant = 0;
let piecesApres = 0;
let avant = 0;
let apres = 0;
for (const [de, vers] of [['avions-glb-leger', 'leger'], ['avions-glb', 'detaille'], ['sol-et-effets', 'sol']]) {
  const sortie = join(import.meta.dirname, '../public/models', vers);
  mkdirSync(sortie, { recursive: true });
  for (const f of readdirSync(join(source, de)).filter((n) => n.endsWith('.glb'))) {
    const doc = await io.read(join(source, de, f));
    if (vers === 'leger') {
      piecesAvant += pieces(doc);
      regrouper(doc);
      piecesApres += pieces(doc);
      await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeColor: 8 }));
    }
    await doc.transform(dedup(), reorder({ encoder: MeshoptEncoder, target: 'size' }));
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    const b = await io.writeBinary(doc);
    writeFileSync(join(sortie, f), b);
    avant += statSync(join(source, de, f)).size;
    apres += b.length;
  }
}
console.log(`Série légère : ${piecesAvant} pièces → ${piecesApres}`);
console.log(`${(avant / 1e6).toFixed(0)} Mo → ${(apres / 1e6).toFixed(0)} Mo`);
