// Chemins qu'un avion peut vraiment voler : des arcs et des lignes droites, jamais un demi-tour sur place.
import { RAD, normaliser } from './angles';

/** Point en mètres : x vers l'est, y vers le nord. `cap` en degrés, 0 = nord. */
export interface Pas { x: number; y: number; cap: number }

const TOUR = 2 * Math.PI;
const mod = (a: number) => ((a % TOUR) + TOUR) % TOUR;

/** Rayon d'un virage normal, incliné de 25° au plus et pas plus vite que 3° par seconde. */
export const rayonVirage = (v: number) => Math.max((v * v) / (9.81 * Math.tan(25 * RAD)), v / (3 * RAD));

/** Chemin le plus court entre deux points avec un cap imposé à chaque bout (courbe de Dubins). */
export function relier(a: Pas, b: Pas, r: number, pas: number): Pas[] {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const d = Math.hypot(dx, dy) / r;
  const th = Math.atan2(dy, dx);
  const al = mod((90 - a.cap) * RAD - th);
  const be = mod((90 - b.cap) * RAD - th);
  const [sa, sb, ca, cb, cab] = [Math.sin(al), Math.sin(be), Math.cos(al), Math.cos(be), Math.cos(al - be)];
  let mieux: [number, number, number, number, number] | null = null;
  const essayer = (s1: number, p2: number, s2: number, angles: (p: number) => [number, number]) => {
    if (p2 < 0) return;
    const p = Math.sqrt(p2);
    const [t, q] = angles(p);
    if (!mieux || t + p + q < mieux[1] + mieux[2] + mieux[3]) mieux = [s1, t, p, q, s2];
  };
  // 1 = virage à gauche, -1 = à droite.
  essayer(1, 2 + d * d - 2 * cab + 2 * d * (sa - sb), 1, () => { const k = Math.atan2(cb - ca, d + sa - sb); return [mod(k - al), mod(be - k)]; });
  essayer(-1, 2 + d * d - 2 * cab + 2 * d * (sb - sa), -1, () => { const k = Math.atan2(ca - cb, d - sa + sb); return [mod(al - k), mod(k - be)]; });
  essayer(1, -2 + d * d + 2 * cab + 2 * d * (sa + sb), -1, (p) => { const k = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p); return [mod(k - al), mod(k - be)]; });
  essayer(-1, -2 + d * d + 2 * cab - 2 * d * (sa + sb), 1, (p) => { const k = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p); return [mod(al - k), mod(be - k)]; });
  const [s1, t, p, q, s2] = mieux!;
  return suivre(a, [[s1, t * r], [0, p * r], [s2, q * r]], r, pas);
}

/** Tourne vers un point, puis va tout droit jusqu'à lui. */
export function rejoindre(a: Pas, but: { x: number; y: number }, r: number, pas: number): Pas[] {
  let mieux: { s: number; arc: number; droit: number } | null = null;
  for (const s of [1, -1]) {
    const th = (90 - a.cap) * RAD;
    const [cx, cy] = [a.x - s * r * Math.sin(th), a.y + s * r * Math.cos(th)];
    const d = Math.hypot(but.x - cx, but.y - cy);
    if (d < r) continue;
    const droit = Math.sqrt(d * d - r * r);
    const fin = Math.atan2(but.y - cy, but.x - cx) - s * Math.acos(r / d) + (s * Math.PI) / 2;
    let arc = mod(s * (fin - th)) * r;
    if (arc > TOUR * r - 1) arc = 0;
    if (!mieux || arc + droit < mieux.arc + mieux.droit) mieux = { s, arc, droit };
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
