// Tous les réglages importants du site sont ici.

/** Région affichée : Montréal, 100 milles nautiques. */
export const ZONE = { lat: 45.5, lon: -73.5, rayonNM: 100 };

/** Temps entre deux demandes à l'API (adsb.fi permet 1 requête/seconde au maximum). */
export const INTERVALLE_MS = 2000;

/** Retard volontaire de l'affichage : il laisse le temps de recevoir le point suivant. */
export const RETARD_MS = 5000;

/** Modèles 3D : premier fichier trouvé = fichier utilisé. */
export interface ReglageModele {
  url: string;
  /** Multiplie la taille du modèle. Un A320 mesure 37,6 m de long. */
  echelle: number;
  /** Degrés à ajouter si le nez du modèle ne pointe pas vers l'avant. */
  correctionCap: number;
  /** Hauteur, en mètres, entre le bas des roues et l'origine du modèle. */
  hauteurOrigine: number;
}
export const MODELES: ReglageModele[] = [
  { url: 'models/a320.glb', echelle: 1, correctionCap: 0, hauteurOrigine: 0 },
  { url: 'models/avion-temporaire.glb', echelle: 1, correctionCap: 0, hauteurOrigine: 0 },
];
