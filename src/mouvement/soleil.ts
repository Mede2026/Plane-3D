import { RAD, adoucir } from './angles';

/** Hauteur du Soleil au-dessus de l'horizon, en degrés (précis à environ un demi-degré). */
export function hauteurSoleil(ms: number, lat: number, lon: number): number {
  const jours = ms / 86_400_000 - 10_957.5; // depuis le 1er janvier 2000 à midi
  const moyenne = (357.529 + 0.98560028 * jours) * RAD;
  const longitude = (280.459 + 0.98564736 * jours + 1.915 * Math.sin(moyenne) + 0.02 * Math.sin(2 * moyenne)) * RAD;
  const inclinaison = 23.439 * RAD;
  const declinaison = Math.asin(Math.sin(inclinaison) * Math.sin(longitude));
  const ascension = Math.atan2(Math.cos(inclinaison) * Math.sin(longitude), Math.cos(longitude));
  const heure = (280.46062 + 360.98564737 * jours + lon) * RAD - ascension;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(declinaison) + Math.cos(lat * RAD) * Math.cos(declinaison) * Math.cos(heure)) / RAD;
}

/** 0 = jour, 1 = nuit, avec le crépuscule entre les deux. */
export const nuit = (hauteur: number): number => adoucir((3 - hauteur) / 9);
