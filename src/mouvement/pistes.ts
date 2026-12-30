// Pistes d'atterrissage du monde (OurAirports, domaine public) et celles qui servent en ce moment.
import type { Releve } from '../donnees/types';
import { RAD, ecart, normaliser } from './angles';

const M = 111_195;
/** Extrémités (lat, lon, lat, lon) ; largeur, seuils décalés et altitudes des bouts en mètres ; noms des bouts. */
export type Piste = [number, number, number, number, number, number, number, number, number, string, string];

/** Une piste vue dans un sens d'atterrissage. */
export interface Approche {
  nom: string;
  /** Seuil : début de la partie où on a le droit d'atterrir. */
  lat: number;
  lon: number;
  cap: number;
  /** Longueur après le seuil, en mètres. */
  longueur: number;
  largeur: number;
  /** Altitude au seuil et à l'autre bout, au-dessus de la mer. */
  alt: number;
  altFin: number;
}

export interface Relatif {
  /** Mètres après le seuil, dans le sens de l'atterrissage. Négatif avant la piste. */
  avant: number;
  /** Mètres à droite de l'axe. */
  cote: number;
}

export function relatif(a: Approche, lat: number, lon: number): Relatif {
  const x = ecart(a.lon, lon) * M * Math.cos(a.lat * RAD);
  const y = (lat - a.lat) * M;
  const [s, c] = [Math.sin(a.cap * RAD), Math.cos(a.cap * RAD)];
  return { avant: x * s + y * c, cote: x * c - y * s };
}

/** Point situé à `avant` mètres après le seuil et `cote` mètres à droite de l'axe. */
export function surAxe(a: Approche, avant: number, cote = 0): { lat: number; lon: number } {
  const [s, c] = [Math.sin(a.cap * RAD), Math.cos(a.cap * RAD)];
  return { lat: a.lat + (avant * c - cote * s) / M, lon: a.lon + (avant * s + cote * c) / (M * Math.cos(a.lat * RAD)) };
}

export const altPiste = (a: Approche, avant: number) => a.alt + (a.altFin - a.alt) * Math.min(1, Math.max(0, avant / a.longueur));

function deuxSens(p: Piste): Approche[] {
  const [la1, lo1, la2, lo2, largeur, s1, s2, z1, z2, n1, n2] = p;
  const x = ecart(lo1, lo2) * M * Math.cos(((la1 + la2) / 2) * RAD);
  const y = (la2 - la1) * M;
  const l = Math.hypot(x, y);
  const cap = normaliser(Math.atan2(x, y) / RAD);
  const sens = (nom: string, lat: number, lon: number, c: number, seuil: number, alt: number, altFin: number): Approche => {
    const a = { nom, lat, lon, cap: c, longueur: l, largeur, alt, altFin };
    return { ...a, ...surAxe(a, seuil), longueur: l - seuil };
  };
  return [sens(n1, la1, lo1, cap, s1, z1, z2), sens(n2, la2, lo2, normaliser(cap + 180), s2, z2, z1)];
}

/** Hauteur au-dessus de la piste sur une pente normale de 3°, avec le seuil franchi à 15 m. */
export const PENTE = Math.tan(3 * RAD);
export const TOUCHER = 300;

/** Un avion compte pour une piste pendant ce temps après son passage. */
const MEMOIRE_MS = 25 * 60_000;

export class Pistes {
  private grille = new Map<string, Approche[]>();
  private usage = new Map<Approche, Map<string, number>>();
  brutes: Piste[] = [];

  poser(pistes: Piste[]): void {
    this.brutes = pistes;
    for (const p of pistes) {
      for (const a of deuxSens(p)) {
        const cle = `${Math.floor(p[0])},${Math.floor(p[1])}`;
        const l = this.grille.get(cle);
        if (l) l.push(a);
        else this.grille.set(cle, [a]);
      }
    }
  }

  async charger(): Promise<void> {
    const rep = await fetch(`${import.meta.env.BASE_URL}pistes.json`);
    if (!rep.ok) throw new Error(`Pistes : ${rep.status}`);
    this.poser((await rep.json()) as Piste[]);
  }

  /** Approches dont le seuil est à moins de `rayon` mètres. */
  autour(lat: number, lon: number, rayon: number): Approche[] {
    const r: Approche[] = [];
    const dLat = rayon / M;
    const dLon = Math.min(180, dLat / Math.max(0.1, Math.cos(lat * RAD)));
    for (let i = Math.floor(lat - dLat); i <= Math.floor(lat + dLat); i++) {
      for (let j = Math.floor(lon - dLon); j <= Math.floor(lon + dLon); j++) {
        for (const a of this.grille.get(`${i},${j < -180 ? j + 360 : j > 179 ? j - 360 : j}`) ?? []) {
          if (Math.hypot(ecart(lon, a.lon) * M * Math.cos(lat * RAD), (a.lat - lat) * M) <= rayon) r.push(a);
        }
      }
    }
    return r;
  }

  /** Piste vers laquelle l'avion est déjà aligné en finale, ou sur laquelle il roule. `alt` au-dessus de la mer. */
  finale(r: Releve, alt: number | null): Approche | null {
    const cap = r.route ?? r.capVrai;
    if (cap === null) return null;
    let mieux: Approche | null = null;
    let min = Infinity;
    for (const a of this.autour(r.lat, r.lon, 22_000)) {
      const de = Math.abs(ecart(a.cap, cap));
      if (de > 12) continue;
      const p = relatif(a, r.lat, r.lon);
      const loin = Math.max(0, -p.avant);
      if (p.avant > a.longueur + 100 || loin > 18_000 || Math.abs(p.cote) > 70 + loin * 0.035) continue;
      if (!r.auSol && alt !== null) {
        const h = alt - altPiste(a, p.avant);
        const normale = Math.max(0, TOUCHER + loin) * PENTE;
        if (h > normale * 1.7 + 90 || h < normale * 0.35 - 60) continue;
      }
      const note = Math.abs(p.cote) + de * 15 + (a.longueur < 1200 ? 200 : 0);
      if (note < min) [min, mieux] = [note, a];
    }
    return mieux;
  }

  /** Piste que cet avion vient de quitter : il monte, bas, et s'en éloigne dans l'axe. */
  quittee(r: Releve, alt: number | null): Approche | null {
    const cap = r.route ?? r.capVrai;
    if (r.auSol || cap === null || alt === null || (r.monteeMs ?? 0) < 2.5 || (r.vitesseMs ?? 0) < 35) return null;
    let mieux: Approche | null = null;
    let min = Infinity;
    for (const a of this.autour(r.lat, r.lon, 19_000)) {
      const h = alt - a.alt;
      const p = relatif(a, r.lat, r.lon);
      const loin = Math.max(0, p.avant - a.longueur);
      const de = Math.abs(ecart(a.cap, cap));
      // Il monte d'au moins 4 % depuis le bout de la piste, et n'a pas encore fini son premier virage.
      if (h < 5 || h > 1_600 || p.avant < 200 || loin > 14_000 || h < loin * 0.06 || de > 60 || Math.abs(p.cote) > 150 + loin * 0.35) continue;
      const note = Math.abs(p.cote) + de * 15 + loin * 0.2 + (a.longueur < 1200 ? 300 : 0);
      if (note < min) [min, mieux] = [note, a];
    }
    // Plus haut, il a pu tourner : avec un autre aéroport tout près (Newark et Teterboro), on ne devine pas.
    const m = mieux as Approche | null;
    if (m && alt - m.alt > 600 && this.autour(r.lat, r.lon, 25_000).some((a) => a.longueur > 1_500 && Math.hypot(a.lat - m.lat, ecart(a.lon, m.lon) * Math.cos(m.lat * RAD)) * M > 5_500)) return null;
    return mieux;
  }

  /** Retient les pistes utilisées, pour deviner celle des prochains avions. */
  observer(r: Releve, alt: number | null): void {
    if (r.auSol || alt === null || (r.monteeMs ?? 0) > -1 || (r.vitesseMs ?? 0) < 45) return;
    const a = this.finale(r, alt);
    if (!a) return;
    let u = this.usage.get(a);
    if (!u) this.usage.set(a, (u = new Map()));
    u.set(r.hex, r.instantMs);
  }

  /** Nombre d'avions vus récemment en finale sur cette piste. */
  utilisee(a: Approche, maintenant: number): number {
    const u = this.usage.get(a);
    if (!u) return 0;
    for (const [hex, t] of u) if (maintenant - t > MEMOIRE_MS) u.delete(hex);
    return u.size;
  }

  /** Piste probable à cet aéroport : celle où il est aligné, sinon la plus utilisée, puis le vent de face et la longueur. */
  probable(aeroport: { lat: number; lon: number }, r: Releve, alt: number | null, maintenant: number, vent: { de: number | null; kt: number } | null): Approche | null {
    const la = this.autour(aeroport.lat, aeroport.lon, 7_000);
    const alignee = r.auSol ? null : this.finale(r, alt);
    if (alignee && la.includes(alignee)) return alignee;
    const max = Math.max(0, ...la.map((a) => a.longueur));
    const note = (a: Approche) => {
      const face = vent && vent.de !== null ? vent.kt * Math.cos(ecart(a.cap, vent.de) * RAD) : 0;
      return Math.min(4, this.utilisee(a, maintenant)) * 12 + face + (a.longueur / 400);
    };
    return la.filter((a) => a.longueur > Math.min(1_700, max * 0.7)).sort((a, b) => note(b) - note(a))[0] ?? null;
  }
}
