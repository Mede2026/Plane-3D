// Avions INVENTÉS pour essayer le site sans réseau. Rien ici ne vient d'adsb.fi.
import { ZONE } from '../config';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import { noeudsVersMs, piedsMinVersMs, piedsVersMetres } from '../mouvement/unites';
import { SANS_DETAILS } from './source';
import type { Lot, Releve } from './types';

interface Faux {
  n: number;
  type: [string, string];
  lat: number;
  lon: number;
  alt: number;
  v: number;
  route: number;
  vz: number;
  virage: number;
  plan: 'croisiere' | 'attente' | 'montee' | 'approche' | 'roulage' | 'escale' | 'depart';
  /** Secondes depuis l'arrivée de cet avion dans la démo. */
  age: number;
  dernier: Releve | null;
}

const A320NEO: [string, string] = ['A20N', 'AIRBUS A-320neo'];
const TYPES: [string, string][] = [
  ['A320', 'AIRBUS A-320'],
  ['A321', 'AIRBUS A-321'],
  ['BCS3', 'AIRBUS A-220-300'],
  ['B738', 'BOEING 737-800'],
  ['E75L', 'EMBRAER E-175'],
  ['DH8D', 'DE HAVILLAND DHC-8-400'],
  ['B77W', 'BOEING 777-300ER'],
  ['B789', 'BOEING 787-9'],
];
/** Avions rares de la démo, selon leur numéro. */
const RARES: Record<number, [string, string]> = { 4: ['A388', 'AIRBUS A-380-800'], 7: ['B744', 'BOEING 747-400'] };
const M = 111_195;
/** Seuil de la piste 24R de Montréal-Trudeau (approximatif). */
const PISTE = { lat: 45.4835, lon: -73.7365, route: 223 };
const ALT_PISTE = 34;
/** Place de stationnement libre sur la photo aérienne de Montréal-Trudeau. */
export const ESCALE = { lat: 45.460745, lon: -73.747778, cap: 181 };
/** Bout est de l'ancienne piste 28, pour montrer un départ complet. */
const DEPART = { lat: 45.463335, lon: -73.743793, route: 267.6 };
const ATTENTE_DEPART_S = 14;

/** Hasard reproductible : la démo est toujours la même. */
function hasard(graine: number): () => number {
  let s = graine;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

export class Demo {
  private r = hasard(7);
  private avions: Faux[] = [];
  private t: number;

  constructor(private maintenant: () => number = Date.now) {
    this.t = maintenant();
    const plans: Faux['plan'][] = ['approche', 'approche', 'approche', 'roulage', 'attente', 'attente', 'montee', 'montee', 'montee', 'escale', 'depart'];
    for (let n = 0; n < 34; n++) this.avions.push(this.creer(n, plans[n] ?? 'croisiere', true));
  }

  private creer(n: number, plan: Faux['plan'], debut: boolean): Faux {
    const base = { n, type: n === 0 || plan === 'escale' || plan === 'depart' ? A320NEO : (RARES[n] ?? TYPES[n % TYPES.length]), plan, virage: 0, vz: 0, age: 0, dernier: null };
    if (plan === 'escale') return { ...base, lat: ESCALE.lat, lon: ESCALE.lon, alt: ALT_PISTE, v: 0, route: ESCALE.cap };
    if (plan === 'depart') return { ...base, ...DEPART, alt: ALT_PISTE, v: 0 };
    if (plan === 'approche') {
      const d = debut ? 6_000 + (n % 3) * 9_000 : 30_000;
      const inv = (PISTE.route + 180) * RAD;
      return {
        ...base,
        lat: PISTE.lat + (Math.cos(inv) * d) / M,
        lon: PISTE.lon + (Math.sin(inv) * d) / (M * Math.cos(PISTE.lat * RAD)),
        alt: ALT_PISTE + d * 0.0524,
        v: noeudsVersMs(140),
        route: PISTE.route,
        vz: -noeudsVersMs(140) * 0.0524,
      };
    }
    if (plan === 'roulage') {
      return { ...base, lat: 45.4662, lon: -73.7413, alt: ALT_PISTE, v: noeudsVersMs(12), route: 43 };
    }
    const angle = this.r() * 360;
    const d = (debut ? Math.sqrt(this.r()) * 0.9 : 0.97) * ZONE.rayonNM * 1852;
    const lat = ZONE.lat + (Math.cos(angle * RAD) * d) / M;
    const lon = ZONE.lon + (Math.sin(angle * RAD) * d) / (M * Math.cos(lat * RAD));
    if (plan === 'attente') {
      return { ...base, lat: 45.75 - n * 0.03, lon: -73.9 + (n - 4) * 0.7, alt: piedsVersMetres(9000 + n * 1000), v: noeudsVersMs(250), route: angle, virage: n % 2 ? 1.5 : -1.2 };
    }
    if (plan === 'montee') {
      return { ...base, lat: 45.5 + this.r() * 0.3, lon: -73.5 - this.r() * 0.4, alt: piedsVersMetres(4000 + this.r() * 9000), v: noeudsVersMs(290), route: this.r() * 360, vz: piedsMinVersMs(1900) };
    }
    return {
      ...base, lat, lon,
      alt: piedsVersMetres(Math.round(18 + this.r() * 22) * 1000),
      v: noeudsVersMs(400 + this.r() * 90),
      route: normaliser(debut ? this.r() * 360 : angle + 180 + (this.r() - 0.5) * 60),
    };
  }

  private avancer(a: Faux, dt: number): Faux {
    a.age += dt;
    if (a.plan === 'escale') return a;
    if (a.plan === 'depart') {
      // Démarrage, roulement, décollage, puis montée comme les autres.
      if (a.age > ATTENTE_DEPART_S) a.v = Math.min(noeudsVersMs(250), a.v + (a.alt > ALT_PISTE + 1 ? 0.8 : a.age < ATTENTE_DEPART_S + 28 ? 0.12 : 2.1) * dt);
      if (a.v > noeudsVersMs(142)) a.vz = Math.min(piedsMinVersMs(2300), a.vz + 1.8 * dt);
      if (a.alt > piedsVersMetres(9_000)) return this.creer(a.n, 'depart', false);
    } else if (a.plan === 'croisiere') {
      if (this.r() < 0.012 * dt) a.virage = a.virage ? 0 : (this.r() - 0.5) * 1.6;
    } else if (a.plan === 'montee') {
      if (a.alt > piedsVersMetres(33_000)) a.vz = Math.max(0, a.vz - 0.4 * dt);
      a.v = borner(a.v + 0.25 * dt, 0, noeudsVersMs(450));
      a.virage = a.alt < 4000 ? 0.7 : 0;
    } else if (a.plan === 'approche') {
      if (a.alt <= ALT_PISTE + 1) {
        a.alt = ALT_PISTE;
        a.vz = 0;
        a.v = Math.max(noeudsVersMs(15), a.v - 2.2 * dt);
        if (a.v <= noeudsVersMs(15.1)) return this.creer(a.n, 'approche', false);
      }
    } else if (a.plan === 'roulage') {
      a.virage = Math.abs(ecart(a.route, 43)) < 1 && this.r() < 0.02 ? 6 : a.virage;
      if (a.virage && Math.abs(ecart(a.route, 223)) < 7) a.virage = 0;
    }
    a.route = normaliser(a.route + a.virage * dt);
    a.alt = Math.max(ALT_PISTE, a.alt + a.vz * dt);
    a.lat += (Math.cos(a.route * RAD) * a.v * dt) / M;
    a.lon += (Math.sin(a.route * RAD) * a.v * dt) / (M * Math.cos(a.lat * RAD));
    const loin = Math.hypot((a.lat - ZONE.lat) * M, (a.lon - ZONE.lon) * M * 0.7) > ZONE.rayonNM * 1852;
    return loin ? this.creer(a.n, 'croisiere', false) : a;
  }

  /** Photo du trafic, avec des positions d'âges différents comme dans la vraie vie. */
  lire(): Lot {
    const fin = this.maintenant();
    // Après une longue pause, inutile de rejouer toute l'absence.
    if (fin - this.t > 60_000) this.t = fin - 1000;
    while (this.t + 250 <= fin) {
      this.t += 250;
      this.avions = this.avions.map((a) => {
        const suivant = this.avancer(a, 0.25);
        // Chaque avion émet à son propre rythme. Le no 12 coupe 25 s par 90 s : on voit la prolongation.
        const muet = a.n === 12 && this.t % 90_000 < 25_000;
        if (!suivant.dernier || (!muet && Math.floor(this.t / 250) % 5 === a.n % 5)) suivant.dernier = this.releve(suivant);
        return suivant;
      });
    }
    return { maintenantMs: fin, avions: this.avions.flatMap((a) => (a.dernier ? [a.dernier] : [])) };
  }

  private releve(a: Faux): Releve {
    const auSol = a.alt <= ALT_PISTE + 0.5;
    // Le vrai GPS mesure depuis l'ellipsoïde : on imite l'écart de Montréal (-32 m).
    const gps = a.alt - 32;
    return {
      hex: `demo${a.n}${a.plan === 'approche' ? 'a' : ''}`,
      escale: a.plan === 'escale',
      indicatif: `DEMO${String(a.n + 1).padStart(2, '0')}`,
      type: a.type[0],
      description: a.type[1],
      immatriculation: a.n % 6 === 5 ? null : `C-D${String.fromCharCode(65 + (a.n % 26))}MO`,
      instantMs: this.t,
      lat: a.lat,
      lon: a.lon,
      auSol,
      altGpsM: gps,
      altPressionM: auSol ? null : a.alt,
      vitesseMs: a.v,
      route: a.route,
      capVrai: null,
      monteeMs: auSol ? null : a.vz,
      roulis: null,
      details: SANS_DETAILS,
    };
  }
}
