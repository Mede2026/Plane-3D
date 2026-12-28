// SEUL fichier qui connaît adsb.fi. Pour changer de source, remplace-le
// par un fichier qui exporte aussi `chargerAvions`, `CREDIT` et `sourceDisponible`.
// Doc : https://github.com/adsbfi/opendata
import { noeudsVersMs, piedsMinVersMs, piedsVersMetres } from '../mouvement/unites';
import type { Lot, Releve, Zone } from './types';

export const CREDIT = { nom: 'adsb.fi', url: 'https://adsb.fi' };

export class ErreurSource extends Error {
  constructor(
    message: string,
    readonly code: number,
    readonly attendreMs: number | null = null,
  ) {
    super(message);
  }
}

/** Champs utilisés, tels que vus dans de vraies réponses. Presque tous peuvent manquer. */
interface AvionBrut {
  hex?: string;
  flight?: string;
  r?: string;
  t?: string;
  desc?: string;
  lat?: number;
  lon?: number;
  seen_pos?: number;
  alt_baro?: number | 'ground';
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  baro_rate?: number;
  geom_rate?: number;
  roll?: number;
}
interface ReponseBrute {
  now?: number;
  ac?: AvionBrut[];
}

const nombre = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const texte = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const convertir = (v: unknown, f: (n: number) => number): number | null => {
  const n = nombre(v);
  return n === null ? null : f(n);
};

export function lireReponse(brut: ReponseBrute): Lot {
  const maintenant = nombre(brut?.now);
  if (maintenant === null || !Array.isArray(brut.ac)) throw new ErreurSource('Réponse illisible', 0);
  // La doc de readsb parle de secondes, mais adsb.fi envoie des millisecondes. On accepte les deux.
  const maintenantMs = maintenant < 1e11 ? maintenant * 1000 : maintenant;

  const avions: Releve[] = [];
  for (const a of brut.ac) {
    const lat = nombre(a.lat);
    const lon = nombre(a.lon);
    const age = nombre(a.seen_pos);
    if (!a.hex || lat === null || lon === null || age === null) continue;
    avions.push({
      hex: a.hex,
      indicatif: texte(a.flight),
      type: texte(a.t),
      description: texte(a.desc),
      immatriculation: texte(a.r),
      instantMs: maintenantMs - age * 1000,
      lat,
      lon,
      auSol: a.alt_baro === 'ground',
      altGpsM: convertir(a.alt_geom, piedsVersMetres),
      altPressionM: convertir(a.alt_baro, piedsVersMetres),
      vitesseMs: convertir(a.gs, noeudsVersMs),
      route: nombre(a.track),
      capVrai: nombre(a.true_heading),
      monteeMs: convertir(a.baro_rate ?? a.geom_rate, piedsMinVersMs),
      roulis: nombre(a.roll),
    });
  }
  return { maintenantMs, avions };
}

// En développement, le proxy de Vite relaie /api/adsb. En ligne, c'est la fonction Supabase.
const PROXY_EN_LIGNE: string | undefined = import.meta.env?.VITE_PROXY_AVIONS;
export const sourceDisponible = Boolean(import.meta.env?.DEV || PROXY_EN_LIGNE);

function adresse({ lat, lon, rayonNM }: Zone): string {
  if (PROXY_EN_LIGNE) return `${PROXY_EN_LIGNE}?lat=${lat}&lon=${lon}&dist=${rayonNM}`;
  return `/api/adsb/v3/lat/${lat}/lon/${lon}/dist/${rayonNM}`;
}

export async function chargerAvions(zone: Zone, signal: AbortSignal): Promise<Lot> {
  if (!sourceDisponible) throw new ErreurSource('Aucun proxy configuré', 0);
  const rep = await fetch(adresse(zone), { signal, cache: 'no-store' });
  if (!rep.ok) {
    const s = Number(rep.headers.get('retry-after'));
    throw new ErreurSource(`Erreur ${rep.status}`, rep.status, s > 0 ? s * 1000 : null);
  }
  return lireReponse((await rep.json()) as ReponseBrute);
}
