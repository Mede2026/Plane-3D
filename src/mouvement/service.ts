import { soleil } from './soleil';
import { RAD, ecart } from './angles';
import { type Approche, type Pistes, PENTE, TOUCHER, surAxe } from './pistes';

export interface Service { piste: Approche; vus: number }
export interface Place { lat: number; lon: number; hauteurM: number; distanceM: number; soleilDansLeDos: boolean }

/** Piste où les avions se posent maintenant : celle qu'on voit utilisée, sinon la mieux placée face au vent. */
export function enService(pistes: Pistes, a: { lat: number; lon: number }, maintenant: number, vent: { de: number | null; kt: number } | null): Service | null {
  const la = pistes.autour(a.lat, a.lon, 7_000);
  const max = Math.max(0, ...la.map((p) => p.longueur));
  const grandes = la.filter((p) => p.longueur > Math.min(1_700, max * 0.7));
  const vue = grandes.map((piste) => ({ piste, vus: pistes.utilisee(piste, maintenant) })).sort((x, y) => y.vus - x.vus)[0];
  if (vue?.vus) return vue;
  // Vent faible ou qui change de direction : impossible de savoir.
  if (!vent || vent.de === null || vent.kt < 5) return null;
  const de = vent.de;
  const piste = grandes.map((p) => ({ p, face: Math.cos(ecart(p.cap, de) * RAD) + p.longueur / 40_000 })).sort((x, y) => y.face - x.face)[0]?.p;
  return piste ? { piste, vus: 0 } : null;
}

/** Bon endroit pour photographier : 1,2 km avant la piste, décalé du côté du Soleil pour l'avoir dans le dos. */
export function placePhoto(p: Approche, maintenant: number): Place {
  const s = soleil(maintenant, p.lat, p.lon);
  const jour = s.hauteur > 2;
  // `cote` positif = à droite de l'axe d'atterrissage.
  const droite = Math.sin(ecart(p.cap, s.azimut) * RAD) >= 0;
  const avant = -1_200;
  const { lat, lon } = surAxe(p, avant, droite || !jour ? 300 : -300);
  return { lat, lon, hauteurM: Math.round((TOUCHER - avant) * PENTE), distanceM: 300, soleilDansLeDos: jour };
}
