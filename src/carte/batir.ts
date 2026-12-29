// Transforme une case de carte vectorielle (OpenStreetMap) en volumes 3D et en feux de voies de circulation.
import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import earcut from 'earcut';
import { PbfReader } from 'pbf';

export interface Volumes {
  /** Longitude, latitude, altitude de chaque sommet. */
  points: number[];
  /** Est, nord, haut. */
  normales: number[];
  /** Façade : mètres le long du mur + 4096 × teinte, mètres depuis le sol. Toit : teinte, -1. */
  st: number[];
  indices: number[];
}
export interface Quartier {
  volumes: Volumes;
  /** Feux bleus au bord des voies de circulation : longitude, latitude. */
  bleus: [number, number][];
}

const M = 111_195;
/** Les murs descendent sous le sol : pas de vide dans une pente. */
const FONDATION = 4;
const PAS_BLEU = 45;
const DEMI_VOIE = 12;

export function batir(donnees: Uint8Array, z: number, x: number, y: number, altitude: (lat: number, lon: number) => number, aireMin: number): Quartier {
  const tuile = new VectorTile(new PbfReader(donnees));
  const v: Volumes = { points: [], normales: [], st: [], indices: [] };
  const n = 2 ** z;
  const etendue = 4096;
  const lonDe = (px: number) => ((x + px / etendue) / n) * 360 - 180;
  const latDe = (py: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / etendue)) / n))) * 180) / Math.PI;
  // Mètres par unité de la case, presque constant sur 2 km.
  const metre = ((360 / n / etendue) * M * Math.cos((latDe(etendue / 2) * Math.PI) / 180));

  const batiments = tuile.layers.building;
  for (let i = 0; batiments && i < batiments.length; i++) {
    const f = batiments.feature(i);
    const p = f.properties;
    const haut = Number(p.render_height) || 0;
    const bas = Number(p.render_min_height) || 0;
    if (f.type !== 3 || p.hide_3d || haut - bas < 2.5) continue;
    for (const anneaux of classifyRings(f.loadGeometry())) {
      // Contour fermé : le dernier point répète le premier.
      const nets = anneaux.map((a) => a.slice(0, -1)).filter((a) => a.length >= 3);
      if (!nets.length) continue;
      let [mx, my, aire] = [0, 0, 0];
      let touche = false;
      nets[0].forEach((a, k) => {
        const b = nets[0][(k + 1) % nets[0].length];
        aire += a.x * b.y - b.x * a.y;
        mx += a.x / nets[0].length;
        my += a.y / nets[0].length;
        if (a.x < 0 || a.y < 0 || a.x > etendue || a.y > etendue) touche = true;
      });
      // Les cases se chevauchent un peu : chaque bâtiment est dessiné par la case de son centre.
      if (mx < 0 || my < 0 || mx >= etendue || my >= etendue || (Math.abs(aire) / 2) * metre * metre < aireMin) continue;
      const sol = altitude(latDe(my), lonDe(mx));
      const teinte = touche ? Math.round(haut) % 8 : Math.floor(mx * 7 + my * 13) % 8;
      const [z0, z1] = [bas > 0 ? sol + bas : sol - FONDATION, sol + haut];

      for (const a of nets) {
        let long = 0;
        a.forEach((q, k) => {
          const r = a[(k + 1) % a.length];
          const [dx, dy] = [(r.x - q.x) * metre, -(r.y - q.y) * metre];
          const l = Math.hypot(dx, dy);
          if (l < 0.05) return;
          const [e, nord] = [-dy / l, dx / l];
          const base = v.points.length / 3;
          for (const [s, h, d] of [[q, z0, long], [r, z0, long + l], [r, z1, long + l], [q, z1, long]] as const) {
            v.points.push(lonDe(s.x), latDe(s.y), h);
            v.normales.push(e, nord, 0);
            v.st.push((d % 4000) + 4096 * teinte, h - sol);
          }
          v.indices.push(base + 1, base, base + 3, base + 1, base + 3, base + 2);
          long += l;
        });
      }
      const plat: number[] = [];
      const trous: number[] = [];
      nets.forEach((a, k) => {
        if (k) trous.push(plat.length / 2);
        for (const q of a) plat.push(q.x, q.y);
      });
      const base = v.points.length / 3;
      for (let k = 0; k < plat.length; k += 2) {
        v.points.push(lonDe(plat[k]), latDe(plat[k + 1]), z1);
        v.normales.push(0, 0, 1);
        v.st.push(4096 * teinte, -1);
      }
      const t = earcut(plat, trous);
      for (let k = 0; k < t.length; k += 3) {
        const [a, b, c] = [t[k], t[k + 1], t[k + 2]];
        const s = (plat[2 * b] - plat[2 * a]) * (plat[2 * c + 1] - plat[2 * a + 1]) - (plat[2 * b + 1] - plat[2 * a + 1]) * (plat[2 * c] - plat[2 * a]);
        // L'axe y de la case va vers le sud : le sens est inversé vu du ciel.
        v.indices.push(base + a, base + (s < 0 ? b : c), base + (s < 0 ? c : b));
      }
    }
  }

  // Voies de circulation : segments en mètres, puis un feu de chaque côté aux 45 m.
  const voies: [number, number, number, number][] = [];
  const aero = tuile.layers.aeroway;
  for (let i = 0; aero && i < aero.length; i++) {
    const f = aero.feature(i);
    if (f.type !== 2 || (f.properties.class !== 'taxiway' && f.properties.class !== 'runway')) continue;
    for (const l of f.loadGeometry()) for (let k = 1; k < l.length; k++) {
      voies.push([l[k - 1].x * metre, l[k - 1].y * metre, l[k].x * metre, l[k].y * metre]);
      if (f.properties.class === 'runway') voies[voies.length - 1].push(1 as never);
    }
  }
  const bleus: [number, number][] = [];
  const cote = etendue * metre;
  for (const [ax, ay, bx, by, piste] of voies as unknown as number[][]) {
    const l = Math.hypot(bx - ax, by - ay);
    if (piste || l < 8) continue;
    const [ux, uy] = [(bx - ax) / l, (by - ay) / l];
    for (let d = Math.min(l / 2, PAS_BLEU / 2); d < l; d += PAS_BLEU) for (const s of [-1, 1]) {
      const [px, py] = [ax + ux * d - uy * DEMI_VOIE * s, ay + uy * d + ux * DEMI_VOIE * s];
      if (px < 0 || py < 0 || px >= cote || py >= cote) continue;
      // Pas de feu au milieu d'une autre voie ou d'une piste.
      const gene = (voies as unknown as number[][]).some(([cx, cy, ex, ey, p]) => {
        const ll = (ex - cx) ** 2 + (ey - cy) ** 2;
        const t = ll ? Math.min(1, Math.max(0, ((px - cx) * (ex - cx) + (py - cy) * (ey - cy)) / ll)) : 0;
        return Math.hypot(px - cx - t * (ex - cx), py - cy - t * (ey - cy)) < (p ? 32 : DEMI_VOIE - 1);
      });
      if (!gene) bleus.push([lonDe(px / metre), latDe(py / metre)]);
    }
  }
  return { volumes: v, bleus };
}
