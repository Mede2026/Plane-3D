// Prédit quand chaque avion passera au plus près d'un photographe.
import type { Releve } from '../donnees/types';
import { RAD, ecart, normaliser } from './angles';

const M_PAR_DEG = 111_195;

export interface Lieu {
  lat: number;
  lon: number;
}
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
  enVirage: boolean;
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

/**
 * Suppose que l'avion garde son cap, sa vitesse et son taux de montée.
 * `altMer` : altitude au-dessus de la mer, `virage` : degrés par seconde.
 */
export function prevoir(r: Releve, altMer: number, virage: number, lieu: Lieu, altLieu: number, maintenantMs: number): Passage | null {
  if (r.auSol || r.vitesseMs === null || r.route === null || r.vitesseMs < 25) return null;
  const mLon = M_PAR_DEG * Math.cos(lieu.lat * RAD);
  const x = ecart(lieu.lon, r.lon) * mLon;
  const y = (r.lat - lieu.lat) * M_PAR_DEG;
  const vx = r.vitesseMs * Math.sin(r.route * RAD);
  const vy = r.vitesseMs * Math.cos(r.route * RAD);
  const t = -(x * vx + y * vy) / (r.vitesseMs * r.vitesseMs);
  const quandMs = r.instantMs + t * 1000;
  const reste = (quandMs - maintenantMs) / 1000;
  if (reste < -5 || reste > HORIZON_S) return null;

  const px = x + vx * t;
  const py = y + vy * t;
  // Une montée ou une descente ne dure pas éternellement : on la limite à 3 minutes.
  const altM = Math.min(13_500, Math.max(altLieu + 60, altMer + (r.monteeMs ?? 0) * Math.min(t, 180)));
  const h = altM - altLieu;
  const sol = Math.hypot(px, py);
  const distanceM = Math.hypot(sol, h);
  const hauteurDeg = Math.atan2(h, sol) / RAD;
  if (distanceM > DISTANCE_MAX || hauteurDeg < HAUTEUR_MIN) return null;

  const enVirage = Math.abs(virage) > 0.25;
  return {
    releve: r,
    quandMs,
    margeS: marge(Math.max(0, t), enVirage),
    distanceM,
    hauteurDeg,
    directionDeg: normaliser(Math.atan2(px, py) / RAD),
    lat: lieu.lat + py / M_PAR_DEG,
    lon: lieu.lon + px / mLon,
    altM,
    enVirage,
  };
}

/**
 * Marge respectée 9 fois sur 10, mesurée sur 24 vrais avions autour de Montréal (décembre 2026) :
 * en ligne droite ±1 s à 30 s d'avance, ±4 s à 60 s, ±15 s à 120 s ; bien plus dans un virage.
 * Au-delà de 2 minutes, la même courbe est prolongée : c'est un ordre de grandeur.
 */
export function marge(t: number, enVirage: boolean): number {
  return Math.max(1, Math.round(t * t * (enVirage ? 0.007 : 0.001)));
}
