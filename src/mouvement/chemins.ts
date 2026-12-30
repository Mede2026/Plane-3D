// Chemins qu'un avion peut vraiment voler : des arcs et des lignes droites, jamais un demi-tour sur place.
import { RAD, normaliser } from './angles';

/** Point en mètres : x vers l'est, y vers le nord. `cap` en degrés, 0 = nord. */
export interface Pas { x: number; y: number; cap: number }

const TOUR = 2 * Math.PI;
const mod = (a: number) => ((a % TOUR) + TOUR) % TOUR;

/** Rayon d'un virage normal, incliné de 25° au plus et pas plus vite que 3° par seconde. */
export const rayonVirage = (v: number) => Math.max((v * v) / (9.81 * Math.tan(25 * RAD)), v / (3 * RAD));

/** Rayon du virage que l'avion fait vraiment, `w` en degrés par seconde. Un virage large le reste, sans devenir absurde. */
export const rayonReel = (v: number, w: number) => (Math.abs(w) < 0.4 ? rayonVirage(v) : Math.min(rayonVirage(v) * 3, Math.max(rayonVirage(v) * 0.7, v / (Math.abs(w) * RAD))));

/** Un avion qui tourne finit son virage du même bord, sauf s'il lui faudrait presque un tour complet. */
const TOUR_MAX = (270 * Math.PI) / 180;

/**
 * Chemin le plus court entre deux points avec un cap imposé à chaque bout (courbe de Dubins).
 * `sens` : bord où l'avion tourne déjà (1 = à droite, -1 = à gauche, 0 = tout droit).
 */
export function relier(a: Pas, b: Pas, r: number, pas: number, sens = 0): Pas[] {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const d = Math.hypot(dx, dy) / r;
  const th = Math.atan2(dy, dx);
  const al = mod((90 - a.cap) * RAD - th);
  const be = mod((90 - b.cap) * RAD - th);
  const [sa, sb, ca, cb, cab] = [Math.sin(al), Math.sin(be), Math.cos(al), Math.cos(be), Math.cos(al - be)];
  let mieux: [number, number, number, number, number] | null = null;
  let min = Infinity;
  const essayer = (s1: number, p2: number, s2: number, angles: (p: number) => [number, number]) => {
    if (p2 < 0) return;
    const p = Math.sqrt(p2);
    const [t, q] = angles(p);
    const long = t + p + q + (sens && (s1 === sens || t > TOUR_MAX) ? 1e6 : 0);
    if (long < min) [min, mieux] = [long, [s1, t, p, q, s2]];
  };
  // 1 = virage à gauche, -1 = à droite.
  essayer(1, 2 + d * d - 2 * cab + 2 * d * (sa - sb), 1, () => { const k = Math.atan2(cb - ca, d + sa - sb); return [mod(k - al), mod(be - k)]; });
  essayer(-1, 2 + d * d - 2 * cab + 2 * d * (sb - sa), -1, () => { const k = Math.atan2(ca - cb, d - sa + sb); return [mod(al - k), mod(k - be)]; });
  essayer(1, -2 + d * d + 2 * cab + 2 * d * (sa + sb), -1, (p) => { const k = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p); return [mod(k - al), mod(k - be)]; });
  essayer(-1, -2 + d * d + 2 * cab - 2 * d * (sa + sb), 1, (p) => { const k = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p); return [mod(al - k), mod(be - k)]; });
  const [s1, t, p, q, s2] = mieux!;
  return suivre(a, [[s1, t * r], [0, p * r], [s2, q * r]], r, pas);
}

/** Tourne vers un point, puis va tout droit jusqu'à lui. `sens` : voir `relier`. */
export function rejoindre(a: Pas, but: { x: number; y: number }, r: number, pas: number, sens = 0): Pas[] {
  let mieux: { s: number; arc: number; droit: number } | null = null;
  let min = Infinity;
  for (const s of [1, -1]) {
    const th = (90 - a.cap) * RAD;
    const [cx, cy] = [a.x - s * r * Math.sin(th), a.y + s * r * Math.cos(th)];
    const d = Math.hypot(but.x - cx, but.y - cy);
    if (d < r) continue;
    const droit = Math.sqrt(d * d - r * r);
    const fin = Math.atan2(but.y - cy, but.x - cx) - s * Math.acos(r / d) + (s * Math.PI) / 2;
    let arc = mod(s * (fin - th)) * r;
    if (arc > TOUR * r - 1) arc = 0;
    const long = arc + droit + (sens && (s === sens || arc > TOUR_MAX * r) ? 1e9 : 0);
    if (long < min) [min, mieux] = [long, { s, arc, droit }];
  }
  // But trop près, dans le cercle de virage : on continue tout droit.
  if (!mieux) return suivre(a, [[0, Math.hypot(but.x - a.x, but.y - a.y)]], r, pas);
  return suivre(a, [[mieux.s, mieux.arc], [0, mieux.droit]], r, pas);
}

function suivre(a: Pas, bouts: [number, number][], r: number, pas: number): Pas[] {
  const r0: Pas[] = [{ ...a }];
  let [x, y, th] = [a.x, a.y, (90 - a.cap) * RAD];
  for (const [s, long] of bouts) {
    if (long < 0.5) continue;
    const n = Math.ceil(long / (s ? Math.min(pas, r * 0.12) : pas));
    const l = long / n;
    for (let i = 0; i < n; i++) {
      if (s) {
        const t2 = th + (s * l) / r;
        x += s * r * (Math.sin(t2) - Math.sin(th));
        y -= s * r * (Math.cos(t2) - Math.cos(th));
        th = t2;
      } else {
        x += l * Math.cos(th);
        y += l * Math.sin(th);
      }
      r0.push({ x, y, cap: normaliser(90 - th / RAD) });
    }
  }
  return r0;
}
