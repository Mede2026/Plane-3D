export interface Position {
  lat: number;
  lon: number;
  /** Rayon d'erreur en mètres. */
  precisionM: number;
}

const lire = (options: PositionOptions) =>
  new Promise<GeolocationPosition>((ok, non) => navigator.geolocation.getCurrentPosition(ok, non, options));

/** Position de l'appareil. L'erreur contient un texte prêt à montrer. Rien n'est envoyé. */
export async function trouverPosition(): Promise<Position> {
  if (!navigator.geolocation) throw new Error('Ton navigateur ne donne pas ta position. Choisis-la sur la carte.');
  const refusee = (e: unknown) => (e as GeolocationPositionError)?.code === 1;
  try {
    // Un iPad sans GPS échoue souvent à l'intérieur en mode précis : la position par Wi-Fi suffit alors.
    const { coords } = await lire({ enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }).catch((e) => {
      if (refusee(e)) throw e;
      return lire({ enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 });
    });
    return { lat: coords.latitude, lon: coords.longitude, precisionM: coords.accuracy };
  } catch (e) {
    throw new Error(refusee(e)
      ? 'Position refusée. Permets-la dans les réglages de Safari pour ce site, et dans Réglages > Confidentialité > Service de localisation.'
      : 'Position introuvable. Active le Wi-Fi ou approche-toi d’une fenêtre, puis réessaie.');
  }
}

/** « Position mise à jour, précise à 12 m. » */
export function confirmer(precisionM: number): string {
  if (!Number.isFinite(precisionM)) return 'Position mise à jour.';
  const p = precisionM < 1000 ? `${Math.max(1, Math.round(precisionM))}\u00a0m` : `${Math.round(precisionM / 1000)}\u00a0km`;
  return `Position mise à jour, précise à ${p}.`;
}
