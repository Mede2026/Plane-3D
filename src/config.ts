// Tous les réglages importants du site sont ici.

/** Point de départ de la carte : Montréal. `rayonNM` sert seulement à la démo. */
export const ZONE = { lat: 45.5, lon: -73.5, rayonNM: 100 };

/** Temps entre deux demandes à l'API (adsb.fi permet 1 requête/seconde au maximum). */
export const INTERVALLE_MS = 2000;

/** Quand tous les avions regardés volent droit et à hauteur constante : deux fois moins de données. */
export const INTERVALLE_CALME_MS = 4000;

/** Retard volontaire de l'affichage : il laisse le temps de recevoir le point suivant. */
export const RETARD_MS = 5000;
