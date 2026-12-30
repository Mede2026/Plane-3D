import type { PointVu } from '../carte/chemin';
import { RAD, borner, ecart, normaliser } from './angles';

const M = 111_195;
export interface Instant {
  lat: number; lon: number; h: number; cap: number;
  /** m/s */ vitesse: number; vz: number;
  /** 0 = en vol, 1 = au sol. */ sol: number;
  tangage: number; roulis: number;
}

/** Refait un vol déjà passé : position, cap et inclinaison à n'importe quelle seconde. */
export class Relecture {
  readonly debut: number;
  readonly fin: number;
  /** Quelques secondes avant de quitter la piste : le meilleur moment pour commencer. */
  readonly depart: number;
  private p: (PointVu & { vx: number; vy: number; vh: number; cap: number })[];

  constructor(points: PointVu[]) {
    const lon = (i: number) => points[0].lon + ecart(points[0].lon, points[i].lon);
    const l = points.map((p, i) => ({ ...p, lon: lon(i), vx: 0, vy: 0, vh: 0, cap: NaN }));
    const n = l.length;
    const pente = (i: number) => {
      const [a, b] = [l[i], l[i + 1]];
      const dt = Math.max(0.5, b.t - a.t);
      return { x: ((b.lon - a.lon) * M * Math.cos(((a.lat + b.lat) / 2) * RAD)) / dt, y: ((b.lat - a.lat) * M) / dt, h: (b.h - a.h) / dt, dt };
    };
    // Vitesse à chaque point : moyenne des deux morceaux, le plus court compte davantage.
    for (let i = 0; i < n; i++) {
      const a = pente(Math.max(0, Math.min(n - 2, i - 1)));
      const b = pente(Math.min(n - 2, i));
      const k = a.dt / (a.dt + b.dt);
      const doux = (u: number, v: number) => u + (v - u) * k;
      l[i].vx = doux(a.x, b.x);
      l[i].vy = doux(a.y, b.y);
      // La hauteur ne dépasse jamais celle des points : pas de bosse ni de trou.
      l[i].vh = a.h * b.h <= 0 ? 0 : Math.sign(a.h) * Math.min(Math.abs(doux(a.h, b.h)), 3 * Math.min(Math.abs(a.h), Math.abs(b.h)));
      if (Math.hypot(b.x, b.y) < 0.5 || Math.hypot(a.x, a.y) < 0.5) l[i].vx = l[i].vy = 0;
    }
    // Un avion arrêté garde son cap, même si son GPS tremble.
    let cap = NaN;
    for (const x of l) {
      if (Math.hypot(x.vx, x.vy) > 1.5) cap = normaliser(Math.atan2(x.vx, x.vy) / RAD);
      x.cap = cap;
    }
    const premier = l.find((x) => !Number.isNaN(x.cap))?.cap ?? 0;
    for (const x of l) if (Number.isNaN(x.cap)) x.cap = premier;
    this.p = l;
    this.debut = l[0].t;
    this.fin = l[n - 1].t;
    const vol = l.findIndex((x) => !x.sol);
    this.depart = vol > 0 ? Math.max(this.debut, l[vol].t - 40) : this.debut;
  }

  a(t: number): Instant {
    const x = this.place(t);
    // Virage mesuré sur quelques secondes : il donne l'inclinaison des ailes.
    const [avant, apres] = [this.place(t - 3), this.place(t + 3)];
    const w = (ecart(avant.cap, apres.cap) / 6) * RAD;
    const roulis = x.sol > 0.5 || x.vitesse < 40 ? 0 : borner(Math.atan((x.vitesse * w) / 9.81) / RAD, -32, 32);
    const pente = x.vitesse > 30 ? Math.atan(x.vz / x.vitesse) / RAD : 0;
    return { ...x, roulis, tangage: x.sol > 0.5 ? 0 : borner(pente + (x.vz < -1.5 ? 3.5 : 2), -4, 16) };
  }

  private place(brut: number): Omit<Instant, 'tangage' | 'roulis'> {
    const { p } = this;
    const t = borner(brut, this.debut, this.fin);
    let [i, j] = [0, p.length - 1];
    while (j - i > 1) {
      const m = (i + j) >> 1;
      if (p[m].t <= t) i = m;
      else j = m;
    }
    const [a, b] = [p[i], p[i + 1]];
    const dt = Math.max(0.5, b.t - a.t);
    const u = borner((t - a.t) / dt, 0, 1);
    const [u2, u3] = [u * u, u * u * u];
    const [h00, h10, h01, h11] = [2 * u3 - 3 * u2 + 1, u3 - 2 * u2 + u, 3 * u2 - 2 * u3, u3 - u2];
    const [d00, d10, d11] = [(6 * u2 - 6 * u) / dt, 3 * u2 - 4 * u + 1, 3 * u2 - 2 * u];
    const mx = M * Math.cos(((a.lat + b.lat) / 2) * RAD);
    // Très longs silences (océan) : ligne simple, une courbe partirait trop loin.
    const k = dt > 240 ? 0 : 1;
    const courbe = (p0: number, v0: number, p1: number, v1: number) => (k ? h00 * p0 + h10 * dt * v0 + h01 * p1 + h11 * dt * v1 : p0 + (p1 - p0) * u);
    const vite = (p0: number, v0: number, p1: number, v1: number) => (k ? d00 * (p0 - p1) + d10 * v0 + d11 * v1 : (p1 - p0) / dt);
    const vx = vite(a.lon, a.vx / mx, b.lon, b.vx / mx) * mx;
    const vy = vite(a.lat, a.vy / M, b.lat, b.vy / M) * M;
    const vitesse = Math.hypot(vx, vy);
    return {
      lat: courbe(a.lat, a.vy / M, b.lat, b.vy / M), lon: ecart(0, courbe(a.lon, a.vx / mx, b.lon, b.vx / mx)),
      h: courbe(a.h, a.vh, b.h, b.vh), vz: vite(a.h, a.vh, b.h, b.vh), vitesse,
      cap: vitesse > 2 ? normaliser(Math.atan2(vx, vy) / RAD) : normaliser(a.cap + ecart(a.cap, b.cap) * u),
      sol: a.sol && b.sol ? 1 : a.sol ? 1 - u : b.sol ? u : 0,
    };
  }
}
