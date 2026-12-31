// Compresse les modèles sans changer leur forme (EXT_meshopt_compression et WebP, lus par Cesium).
// Usage : node scripts/optimiser-modeles.mjs DOSSIER_ORIGINAL [filtre]   (avec avions-glb-leger, avions-glb ou sol-et-effets)
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, dequantizePrimitive, joinPrimitives, prune, quantize, reorder, transformPrimitive } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const [, , source, filtre = ''] = process.argv;
if (!source) throw new Error('Donne le dossier des modèles originaux.');
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

/** Matières gardées à part : le verre brille, les lampes et les faisceaux ne sont pas éclairés. */
const A_PART = new Set(['verre', 'lumieres', 'faisceau', 'cabine_allumee', 'cockpit_allume']);
/** Pièces immobiles, attachées au même endroit : une seule suffit. */
/** Matières qui partagent la planche d'images. Leur numéro (divisé par 10) suit chaque point, pour que le site sache où peindre (peinture.ts). */
const ZONES = { fuselage: 1, derive: 2, moteurs: 3, ailes: 4, metal: 5, verre_cockpit: 6, winglets: 7 };
/** Matières hors de la planche : les autres petites pièces ont le numéro 0. */
const AUTRES = { faisceau: 8, cabine_allumee: 8, cockpit_allume: 8, verre: 9 };
/** Coin tout blanc de la planche, et sa clarté : les petites pièces de couleur unie s'y accrochent. */
const BLANC = [0.892, 0.967];
const CLARTE = 0.83;
const FIXES = ['corps', 'vitres', 'hublots', 'stab_g', 'stab_d'];

/**
 * Les couleurs unies passent dans les points, puis chaque pièce est regroupée. Même forme et mêmes couleurs, avec beaucoup moins de pièces à dessiner.
 */
function regrouper(doc) {
  const racine = doc.getRoot();
  const tampon = racine.listBuffers()[0];
  const planche = racine.listMaterials().find((m) => m.getName() === 'fuselage');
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
    const nom = m.getName();
    const garde = A_PART.has(nom);
    const poser = (attribut, type, valeurs) => p.setAttribute(attribut, doc.createAccessor().setType(type).setArray(valeurs).setBuffer(tampon));
    poser('_ZONE', 'SCALAR', new Float32Array(n).fill((ZONES[nom] ?? AUTRES[nom] ?? 0) / 10));
    if (garde || !ZONES[nom]) p.setAttribute('TEXCOORD_0', null);
    if (!garde || p.getAttribute('COLOR_0')) {
      const couleurs = new Float32Array(n * 4).fill(1);
      const c0 = p.getAttribute('COLOR_0');
      const f = garde || ZONES[nom] ? [1, 1, 1] : m.getBaseColorFactor().map((x) => x / CLARTE);
      const v = [];
      for (let i = 0; i < n; i++) {
        if (c0) c0.getElement(i, v);
        for (let k = 0; k < 3; k++) couleurs[i * 4 + k] = Math.min(1, (c0 ? v[k] : 1) * f[k]);
        couleurs[i * 4 + 3] = c0 && c0.getElementSize() === 4 ? v[3] : 1;
      }
      poser('COLOR_0', 'VEC4', couleurs);
    }
    if (garde) return p;
    if (!ZONES[nom]) poser('TEXCOORD_0', 'VEC2', Float32Array.from({ length: n * 2 }, (_, i) => BLANC[i % 2]));
    p.setMaterial(planche);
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

/** Remplit de haut en bas la planche là où l'immatriculation inventée est écrite. Rend sa place : [avancée, hauteur], de 0 à 1. */
function effacerImmatriculation(px, L, H) {
  const flanc = Math.round(H * 0.2353);
  // Le plus clair des trois : une queue bleu foncé n'est pas prise pour de l'encre noire.
  const lum = (i) => Math.max(px[i], px[i + 1], px[i + 2]);
  const trouves = [];
  for (const haut of [0, flanc]) {
    const [x0, x1, y0, y1] = [Math.round(L * 0.5), Math.round(L * 0.85), haut + Math.round(flanc * 0.12), haut + Math.round(flanc * 0.52)];
    // Colonnes sombres, réunies quand elles sont proches : les lettres forment un seul bloc.
    const noirs = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (lum((y * L + x) * 3) < 85) noirs.push([x, y]);
    const saut = L / 170;
    let blocs = noirs.map(([x, y]) => [x, x, y, y]);
    // Réunit les blocs voisins jusqu'à ce que rien ne change.
    for (let avant = -1; avant !== blocs.length; ) {
      avant = blocs.length;
      const gardes = [];
      for (const q of blocs) {
        const g = gardes.find((b) => q[1] > b[0] - saut && q[0] < b[1] + saut && q[3] > b[2] - 3 && q[2] < b[3] + 3);
        if (!g) gardes.push(q);
        else [g[0], g[1], g[2], g[3]] = [Math.min(g[0], q[0]), Math.max(g[1], q[1]), Math.min(g[2], q[2]), Math.max(g[3], q[3])];
      }
      blocs = gardes;
    }
    const texte = blocs.filter((b) => b[1] - b[0] > L * 0.018 && b[1] - b[0] < L * 0.07 && b[3] - b[2] > flanc * 0.025 && b[3] - b[2] < flanc * 0.12 && (b[1] - b[0]) / (b[3] - b[2]) > 2.5)
      .sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
    if (!texte) continue;
    const [a, b, c, d] = [texte[0] - 6, texte[1] + 6, texte[2] - 7, texte[3] + 7];
    trouves.push([(a + b) / 2 / L, ((c + d) / 2 - haut) / flanc]);
    const surQueue = lum((c * L + b + 4) * 3) < 200;
    for (let y = c; y <= d; y++) {
      const seuil = surQueue ? 115 : lum((y * L + a - 8) * 3) * 0.94;
      const sombre = Uint8Array.from({ length: b - a + 1 }, (_, k) => {
        for (let e = -4; e <= 4; e++) if (lum((y * L + a + k + e) * 3) < seuil) return 1;
        return 0;
      });
      for (let k = 0; k < sombre.length; k++) {
        if (!sombre[k]) continue;
        let fin = k;
        while (fin < sombre.length && sombre[fin]) fin++;
        for (let q = k; q < fin; q++) for (let v = 0; v < 3; v++) {
          const [g, dr] = [px[(y * L + a + k - 1) * 3 + v], px[(y * L + a + fin) * 3 + v]];
          px[(y * L + a + q) * 3 + v] = g + ((dr - g) * (q - k + 1)) / (fin - k + 1);
        }
        k = fin;
      }
    }
  }
  return trouves;
}

/** Images de la planche : couleur entière, brillance plus petite (peu de détails, beaucoup de mémoire). */
async function alleger(doc, leger, nom) {
  doc.createExtension(EXTTextureWebP).setRequired(true);
  const planche = doc.getRoot().listMaterials().find((m) => m.getName() === 'fuselage');
  const couleur = planche.getBaseColorTexture();
  // La grande image sert aussi à la série légère : le petit texte y est net, donc facile à trouver.
  const grande = (await io.read(join(source, 'avions-glb', nom))).getRoot().listMaterials().find((m) => m.getName() === 'fuselage').getBaseColorTexture().getImage();
  const { data, info } = await sharp(grande).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const places = effacerImmatriculation(data, info.width, info.height);
  if (places.length < 2) console.warn(`${nom} : immatriculation trouvée ${places.length} fois sur 2`);
  else planche.setExtras({ immatriculation: places[0].map((v) => Math.round(v * 1e4) / 1e4) });
  const ecrire = async (texture, image, quality) => texture.setImage(new Uint8Array(await image.webp({ quality, smartSubsample: true, effort: 5 }).toBuffer())).setMimeType('image/webp');
  await ecrire(couleur, sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } }).resize(leger ? 2048 : info.width), leger ? 76 : 84);
  await ecrire(planche.getMetallicRoughnessTexture(), sharp(planche.getMetallicRoughnessTexture().getImage()).resize(leger ? 512 : 1024), 80);
  // Le relief est presque plat (les joints sont déjà dans l'image de couleur), et il fait grésiller les bords au loin.
  planche.getNormalTexture().dispose();
}

const pieces = (doc) => doc.getRoot().listNodes().reduce((s, n) => s + (n.getMesh()?.listPrimitives().length ?? 0), 0);
let piecesAvant = 0;
let piecesApres = 0;
let avant = 0;
let apres = 0;
for (const [de, vers] of [['avions-glb-leger', 'leger'], ['avions-glb', 'detaille'], ['sol-et-effets', 'sol']]) {
  const sortie = join(import.meta.dirname, '../public/models', vers);
  mkdirSync(sortie, { recursive: true });
  if (!existsSync(join(source, de))) continue;
  for (const f of readdirSync(join(source, de)).filter((n) => n.endsWith('.glb') && new RegExp(filtre).test(n))) {
    const doc = await io.read(join(source, de, f));
    if (vers !== 'sol') {
      piecesAvant += pieces(doc);
      regrouper(doc);
      piecesApres += pieces(doc);
      await doc.transform(prune({ keepLeaves: true, keepAttributes: true }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 13, quantizeColor: 8, quantizeGeneric: 8 }));
      await alleger(doc, vers === 'leger', f);
    }
    await doc.transform(dedup(), reorder({ encoder: MeshoptEncoder, target: 'size' }));
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    const b = await io.writeBinary(doc);
    writeFileSync(join(sortie, f), b);
    avant += statSync(join(source, de, f)).size;
    apres += b.length;
  }
}
console.log(`Avions : ${piecesAvant} pièces → ${piecesApres}`);
console.log(`${(avant / 1e6).toFixed(0)} Mo → ${(apres / 1e6).toFixed(0)} Mo`);
