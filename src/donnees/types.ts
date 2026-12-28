/** Un relevé d'avion, déjà converti en unités métriques. `null` = donnée absente. */
export interface Releve {
  hex: string;
  indicatif: string | null;
  type: string | null;
  description: string | null;
  immatriculation: string | null;
  /** Moment exact où la position a été mesurée (horloge du serveur, ms). */
  instantMs: number;
  lat: number;
  lon: number;
  auSol: boolean;
  /** Altitude GPS au-dessus de l'ellipsoïde WGS84. */
  altGpsM: number | null;
  /** Altitude-pression (celle du transpondeur). */
  altPressionM: number | null;
  vitesseMs: number | null;
  /** Direction du déplacement au sol (0 = nord, 90 = est). */
  route: number | null;
  /** Direction du nez. */
  capVrai: number | null;
  monteeMs: number | null;
  /** Négatif = penché à gauche. */
  roulis: number | null;
}

export interface Lot {
  /** Heure du serveur au moment de la photo (ms). */
  maintenantMs: number;
  avions: Releve[];
}

export interface Zone {
  lat: number;
  lon: number;
  rayonNM: number;
}
