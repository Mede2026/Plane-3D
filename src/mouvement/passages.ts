// Prédit quand chaque avion passera au plus près d'un photographe.
import type { Releve } from '../donnees/types';
import { RAD, ecart, normaliser } from './angles';
import { type Pas, rayonVirage, relier } from './chemins';
import { type Approche, PENTE, type Pistes, TOUCHER, altPiste, relatif } from './pistes';

const M_PAR_DEG = 111_195;

export interface Lieu {
  lat: number;
  lon: number;
}
/** Ce qui a servi à prédire : ligne droite, virage en cours, ou arrivée vers une piste. */
export type Maniere = 'droit' | 'virage' | 'arrivee' | 'finale';
export interface Passage {
  releve: Releve;
  /** Instant du point le plus proche (heure réelle, ms). */
  quandMs: number;
  /** Marge d'erreur estimée, en secondes. */
  margeS: number;
  /** Distance en ligne droite entre l'appareil photo et l'avion, en mètres. */
  distanceM: number;
  /** 0° = horizon, 90° = au-dessus de la tête. */
  hauteurDeg: number;
  /** Direction où regarder (0 = nord). */
  directionDeg: number;
  /** Endroit prévu du passage. */
  lat: number;
  lon: number;
  altM: number;
  maniere: Maniere;
  /** Piste prévue, s'il arrive. */
  piste: string | null;
}

/** Distance au sol (m) et direction (0 = nord) d'un avion vu du photographe. */
export function situer(lieu: Lieu, avion: Lieu): { distanceM: number; directionDeg: number } {
  const x = ecart(lieu.lon, avion.lon) * M_PAR_DEG * Math.cos(lieu.lat * RAD);
  const y = (avion.lat - lieu.lat) * M_PAR_DEG;
  return { distanceM: Math.hypot(x, y), directionDeg: normaliser(Math.atan2(x, y) / RAD) };
}

/** Au-delà, trop d'avions changent de cap pour que l'heure soit utile. */
export const HORIZON_S = 10 * 60;
const DISTANCE_MAX = 16_000;
const HAUTEUR_MIN = 18;
/** Un avion qui arrive passe bas : proche, il reste facile à photographier. */
const hauteurMin = (distanceM: number) => (distanceM < 2_500 ? 8 : distanceM < 9_000 ? 10 : HAUTEUR_MIN);

export interface Contexte {
  /** Altitude au-dessus de la mer, en mètres. */
  alt: number;
  /** Vitesse de virage, degrés par seconde. */
  virage: number;
  pistes?: Pistes | null;
  /** Nord vrai − nord magnétique, en degrés. `null` = inconnu. */
  declinaison?: number | null;
}

export interface Etape { t: number; lat: number; lon: number; alt: number }
export interface Chemin { maniere: Maniere; piste: Approche | null; etapes: Etape[] }

/** Vitesse d'approche et distance à la piste où l'avion commence à y ralentir. */
const V_FINALE = 71;
const RALENTIT = 11_000;
/** Où un avion rejoint normalement l'axe de la piste, en mètres avant le seuil. */
const AXE = { min: 5_000, max: 32_000 };

interface Etat { x: number; y: number; cap: number }

/**
 * Pistes où cet avion pourrait se poser : en service, assez longues, et pas trop loin sous lui.
 * Sans autre avion vu en finale, on ne devine pas.
 */
function candidates(r: Releve, c: Contexte): Approche[] {
  const vz = r.monteeMs ?? 0;
  if (!c.pistes || vz > 1.5 || r.vitesseMs! > 165) return [];
  const jet = r.vitesseMs! > 75;
  return c.pistes.autour(r.lat, r.lon, 45_000).filter((a) => {
    const h = c.alt - a.alt;
    return h > 150 && h < 3_400 && (vz < -1 || h < 1_900) && (!jet || a.longueur > 1_700) && c.pistes!.utilisee(a, r.instantMs) > 0;
  });
}

/** Distance à parcourir tout droit avant de croiser l'axe de cette piste, ou `null`. */
function croise(a: Approche, e: Etat, lat0: number, lon0: number): number | null {
  const angle = ecart(e.cap, a.cap);
  if (Math.abs(angle) < 4 || Math.abs(angle) > 105) return null;
  const p = relatif(a, lat0 + e.y / M_PAR_DEG, lon0 + e.x / (M_PAR_DEG * Math.cos(lat0 * RAD)));
  const [avance, travers] = [Math.cos(angle * RAD), -Math.sin(angle * RAD)];
  const d = -p.cote / travers;
  const ou = -(p.avant + avance * d);
  return d > 0 && d < 26_000 && ou > AXE.min && ou < AXE.max ? d : null;
}

/** Chemin prévu, un point par seconde environ, à partir du dernier relevé. */
export function prolongerChemin(r: Releve, c: Contexte, dureeS = HORIZON_S): Chemin | null {
  const v0 = r.vitesseMs;
  if (r.auSol || v0 === null || r.route === null || v0 < 25) return null;
  const vz = r.monteeMs ?? 0;
  const cos = Math.cos(r.lat * RAD);
  const etapes: Etape[] = [];
  const noter = (t: number, e: Etat, alt: number) => etapes.push({ t, lat: r.lat + e.y / M_PAR_DEG, lon: r.lon + e.x / (M_PAR_DEG * cos), alt });
  const alignee = vz < -0.8 ? (c.pistes?.finale(r, c.alt) ?? null) : null;

  // Virage en cours : il continue jusqu'au cap choisi par le pilote, sinon encore quelques secondes.
  const enVirage = !alignee && Math.abs(c.virage) > 0.35;
  const sens = Math.sign(c.virage);
  const w = Math.min(Math.abs(c.virage), (v0 / rayonVirage(v0) / RAD) * 1.3);
  let tourne = 0;
  if (enVirage) {
    const choisi = r.details.capChoisi;
    const reste = choisi === null || c.declinaison == null ? null : ecart(r.route, choisi + c.declinaison + (r.capVrai === null ? 0 : ecart(r.capVrai, r.route)));
    if (reste === null || (reste * sens < 0 && Math.abs(reste) > 8)) tourne = Math.min(70, w * 12);
    else tourne = Math.abs(reste);
  }

  const possibles = alignee ? [] : candidates(r, c);
  let e: Etat = { x: 0, y: 0, cap: r.route };
  let t = 0;
  let piste = alignee;
  let attente = 0;
  const alt = (s: number) => Math.min(13_500, Math.max(60, c.alt + vz * Math.min(s, 180)));
  // Une montée ou une descente ne dure pas éternellement : on la limite à 3 minutes.
  while (!piste && t <= dureeS) {
    noter(t, e, alt(t));
    if (tourne <= 0.01) {
      for (const a of possibles) {
        const d = croise(a, e, r.lat, r.lon);
        if (d === null || (piste && d > attente)) continue;
        [piste, attente] = [a, d];
      }
      if (piste) break;
    }
    const d = Math.min(tourne, w) * sens;
    tourne -= Math.abs(d);
    e = { x: e.x + v0 * Math.sin((e.cap + d / 2) * RAD), y: e.y + v0 * Math.cos((e.cap + d / 2) * RAD), cap: normaliser(e.cap + d) };
    t++;
  }
  if (!piste) return { maniere: enVirage ? 'virage' : 'droit', piste: null, etapes };

  // Tout droit jusqu'à l'axe, un virage, puis la finale.
  const k = Math.cos(piste.lat * RAD);
  const la = r.lat + e.y / M_PAR_DEG;
  const lo = r.lon + e.x / (M_PAR_DEG * cos);
  const depart = { x: ecart(piste.lon, lo) * M_PAR_DEG * k, y: (la - piste.lat) * M_PAR_DEG, cap: e.cap };
  const [s1, c1] = [Math.sin(piste.cap * RAD), Math.cos(piste.cap * RAD)];
  const fin = { x: s1 * TOUCHER, y: c1 * TOUCHER, cap: piste.cap };
  let pas: Pas[];
  if (alignee) pas = rejoindreAxe(depart, fin, piste.cap);
  else {
    const rayon = rayonVirage(Math.min(v0, 110));
    const avance = Math.max(0, attente - rayon * Math.tan((Math.abs(ecart(e.cap, piste.cap)) / 2) * RAD));
    const coin = { x: depart.x + Math.sin(e.cap * RAD) * avance, y: depart.y + Math.cos(e.cap * RAD) * avance, cap: e.cap };
    const angle = Math.abs(ecart(e.cap, piste.cap));
    const bras = rayon * Math.tan((angle / 2) * RAD);
    const sortie = { x: coin.x + (Math.sin(e.cap * RAD) + s1) * bras, y: coin.y + (Math.cos(e.cap * RAD) + c1) * bras, cap: piste.cap };
    pas = [depart, ...relier(coin, sortie, rayon * 0.98, 250), ...rejoindreAxe(sortie, fin, piste.cap)];
  }
  const longs = [0];
  for (let i = 1; i < pas.length; i++) longs.push(longs[i - 1] + Math.hypot(pas[i].x - pas[i - 1].x, pas[i].y - pas[i - 1].y));
  const total = longs.at(-1)!;
  const vf = Math.min(v0, V_FINALE);
  for (let i = etapes.length ? 1 : 0; i < pas.length && t <= dureeS; i++) {
    const reste = total - longs[i];
    if (i) t += (longs[i] - longs[i - 1]) / Math.min(v0, vf + ((v0 - vf) * Math.max(0, reste - 4_000)) / (RALENTIT - 4_000));
    // Il descend à son rythme, sans passer sous la pente normale de 3°.
    const z = Math.min(c.alt, Math.max(altPiste(piste, 0) + reste * PENTE, c.alt + Math.min(vz, 0) * t));
    etapes.push({ t, lat: piste.lat + pas[i].y / M_PAR_DEG, lon: piste.lon + pas[i].x / (M_PAR_DEG * k), alt: z });
  }
  return { maniere: alignee ? 'finale' : 'arrivee', piste, etapes };
}

/** Finale : l'écart avec l'axe se referme doucement. */
function rejoindreAxe(a: Pas, fin: Pas, cap: number): Pas[] {
  const [s, c] = [Math.sin(cap * RAD), Math.cos(cap * RAD)];
  const long = Math.max(1, (fin.x - a.x) * s + (fin.y - a.y) * c);
  const cote = (a.x - fin.x) * c - (a.y - fin.y) * s;
  const n = Math.max(1, Math.ceil(long / 250));
  return Array.from({ length: n + 1 }, (_, i) => {
    const d = (long * i) / n;
    const q = cote * Math.exp(-d / 2_500) * (1 - d / long);
    return { x: fin.x - s * (long - d) + c * q, y: fin.y - c * (long - d) - s * q, cap };
  });
}

/** Passage au plus près du photographe, ou `null` si l'avion ne s'approche pas assez. */
export function prevoir(r: Releve, c: Contexte, lieu: Lieu, altLieu: number, maintenantMs: number): Passage | null {
  const v = r.vitesseMs ?? 0;
  const loin = situer(lieu, r).distanceM;
  if (loin > v * (HORIZON_S + 30) + DISTANCE_MAX) return null;
  const chemin = prolongerChemin(r, c);
  if (!chemin) return null;
  const mLon = M_PAR_DEG * Math.cos(lieu.lat * RAD);
  const ici = chemin.etapes.map((e) => ({ x: ecart(lieu.lon, e.lon) * mLon, y: (e.lat - lieu.lat) * M_PAR_DEG, z: e.alt, t: e.t }));
  let mieux: { x: number; y: number; z: number; t: number } | null = null;
  let min = Infinity;
  for (let i = 1; i < ici.length; i++) {
    const [a, b] = [ici[i - 1], ici[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const l2 = dx * dx + dy * dy;
    let k = l2 ? -(a.x * dx + a.y * dy) / l2 : 0;
    // Le premier bout peut remonter un peu avant le relevé : le passage vient d'avoir lieu.
    k = Math.min(1, Math.max(i === 1 ? -8 : 0, k));
    const p = { x: a.x + dx * k, y: a.y + dy * k, z: a.z + (b.z - a.z) * Math.max(0, k), t: a.t + (b.t - a.t) * k };
    const d = Math.hypot(p.x, p.y);
    if (d < min) [min, mieux] = [d, p];
  }
  if (!mieux) return null;
  const quandMs = r.instantMs + mieux.t * 1000;
  const reste = (quandMs - maintenantMs) / 1000;
  if (reste < -5 || reste > HORIZON_S) return null;
  const h = Math.max(chemin.piste ? 10 : 60, mieux.z - altLieu);
  const distanceM = Math.hypot(min, h);
  const hauteurDeg = Math.atan2(h, min) / RAD;
  if (distanceM > DISTANCE_MAX || hauteurDeg < hauteurMin(distanceM)) return null;
  return {
    releve: r, quandMs, margeS: marge(Math.max(0, mieux.t), chemin.maniere), distanceM, hauteurDeg,
    directionDeg: normaliser(Math.atan2(mieux.x, mieux.y) / RAD),
    lat: lieu.lat + mieux.y / M_PAR_DEG, lon: lieu.lon + mieux.x / mLon, altM: altLieu + h,
    maniere: chemin.maniere, piste: chemin.piste?.nom ?? null,
  };
}

/**
 * Marge respectée 9 fois sur 10, mesurée sur 3 000 vrais moments de vol autour de Montréal, Toronto et New York
 * (décembre 2026). En ligne droite : ±3 s à 30 s d'avance, ±6 s à 1 minute, ±15 s à 2 minutes.
 */
const MARGES: Record<Maniere, (t: number) => number> = {
  droit: (t) => 0.02 * t ** 1.38,
  virage: (t) => 0.9 * t ** 0.73,
  arrivee: (t) => 0.14 * t,
  finale: (t) => 1.5 + 0.075 * t,
};
export const marge = (t: number, maniere: Maniere) => Math.max(1, Math.round(MARGES[maniere](t)));

/** Au-delà de ces durées (secondes), trop d'avions changent encore de chemin : on le dit au lieu de promettre une heure. */
export const FIABLE_S: Record<Maniere, number> = { droit: 240, virage: 90, arrivee: 240, finale: 400 };
