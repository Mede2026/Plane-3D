// Tous les réglages importants du site sont ici.

/** Région affichée : Montréal, 100 milles nautiques. */
export const ZONE = { lat: 45.5, lon: -73.5, rayonNM: 100 };

/** Temps entre deux demandes à l'API (adsb.fi permet 1 requête/seconde au maximum). */
export const INTERVALLE_MS = 2000;

/** Retard volontaire de l'affichage : il laisse le temps de recevoir le point suivant. */
export const RETARD_MS = 5000;
