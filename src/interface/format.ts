import { metresVersPieds, msVersKmh, msVersNoeuds, msVersPiedsMin } from '../mouvement/unites';
import type { Releve } from '../donnees/types';

export const ABSENT = 'Non disponible';
const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 });
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

/** Valeur principale et précision. `null` si la donnée manque. */
export type Mesure = [string, string] | null;

export function altitude(r: Releve): Mesure {
  if (r.auSol) return ['Au sol', ''];
  // L'altitude-pression est celle que les pilotes et les contrôleurs utilisent.
  const m = r.altPressionM ?? r.altGpsM;
  return m === null ? null : [`${nb.format(metresVersPieds(m))} pi`, `${nb.format(m)} m`];
}
export function vitesse(r: Releve): Mesure {
  return r.vitesseMs === null ? null : [`${nb.format(msVersNoeuds(r.vitesseMs))} kt`, `${nb.format(msVersKmh(r.vitesseMs))} km/h`];
}
/** Cap du nez si transmis ; sinon la route au sol, et on le dit. */
export function cap(r: Releve): Mesure {
  const d = r.capVrai ?? r.route;
  if (d === null) return null;
  const n = Math.round(d) % 360;
  return [`${String(n).padStart(3, '0')}° ${POINTS[Math.round(n / 45) % 8]}`, r.capVrai === null ? 'route au sol' : ''];
}
export function montee(r: Releve): Mesure {
  if (r.monteeMs === null) return null;
  const v = Math.round(msVersPiedsMin(r.monteeMs) / 10) * 10;
  if (Math.abs(v) < 100) return ['Stable', ''];
  return [`${v > 0 ? '▲' : '▼'} ${nb.format(Math.abs(v))} pi/min`, ''];
}
