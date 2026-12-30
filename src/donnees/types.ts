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
  /** Trajet habituel de ce numéro de vol, vu par FlyItalyADSB (« YUL-YYZ »). */
  trajet?: string | null;
  /** Démo seulement : avion à la porte, portes ouvertes. */
  escale?: boolean;
  /** Tout le reste de ce que l'avion transmet, pour la fiche détaillée. */
  details: Details;
}

/** Unités de l'aviation (pieds, noeuds, degrés Celsius), telles que transmises. */
export interface Details {
  proprietaire: string | null;
  annee: string | null;
  categorie: string | null;
  militaire: boolean;
  transpondeur: string | null;
  urgence: string | null;
  altPressionPi: number | null;
  altGpsPi: number | null;
  altChoisiePi: number | null;
  capChoisi: number | null;
  calageHpa: number | null;
  modes: string[];
  vitesseIndiqueeKt: number | null;
  vitesseAirKt: number | null;
  mach: number | null;
  capMagnetique: number | null;
  virage: number | null;
  ventDe: number | null;
  ventKt: number | null;
  tempExt: number | null;
  source: string | null;
  messages: number | null;
  signalDb: number | null;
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
