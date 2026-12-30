// SEUL fichier qui connaît adsb.fi (et adsb.lol, qui le complète dans le proxy). Pour changer de source, remplace-le
// par un fichier qui exporte aussi `chargerAvions`, `CREDIT` et `sourceDisponible`.
// Doc : https://github.com/adsbfi/opendata
import { noeudsVersMs, piedsMinVersMs, piedsVersMetres } from '../mouvement/unites';
import type { Details, Lot, Releve, Zone } from './types';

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
  trajet?: string;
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
  type?: string;
  ownOp?: string;
  year?: string;
  category?: string;
  dbFlags?: number;
  squawk?: string;
  emergency?: string;
  nav_altitude_mcp?: number;
  nav_heading?: number;
  nav_qnh?: number;
  nav_modes?: string[];
  ias?: number;
  tas?: number;
  mach?: number;
  mag_heading?: number;
  track_rate?: number;
  wd?: number;
  ws?: number;
  oat?: number;
  messages?: number;
  rssi?: number;
  dst?: number;
}
interface ReponseBrute {
  now?: number;
  ac?: AvionBrut[];
}

export const SANS_DETAILS: Details = {
  proprietaire: null, annee: null, categorie: null, militaire: false, transpondeur: null, urgence: null,
  altPressionPi: null, altGpsPi: null, altChoisiePi: null, capChoisi: null, calageHpa: null, modes: [],
  vitesseIndiqueeKt: null, vitesseAirKt: null, mach: null, capMagnetique: null, virage: null, ventDe: null,
  ventKt: null, tempExt: null, source: null, messages: null, signalDb: null,
};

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
      trajet: texte(a.trajet),
      details: {
        proprietaire: texte(a.ownOp),
        annee: texte(a.year),
        categorie: texte(a.category),
        militaire: ((nombre(a.dbFlags) ?? 0) & 1) === 1,
        transpondeur: texte(a.squawk),
        urgence: texte(a.emergency),
        altPressionPi: nombre(a.alt_baro),
        altGpsPi: nombre(a.alt_geom),
        altChoisiePi: nombre(a.nav_altitude_mcp),
        capChoisi: nombre(a.nav_heading),
        calageHpa: nombre(a.nav_qnh),
        modes: Array.isArray(a.nav_modes) ? a.nav_modes.filter((m) => typeof m === 'string') : [],
        vitesseIndiqueeKt: nombre(a.ias),
        vitesseAirKt: nombre(a.tas),
        mach: nombre(a.mach),
        capMagnetique: nombre(a.mag_heading),
        virage: nombre(a.track_rate),
        ventDe: nombre(a.wd),
        ventKt: nombre(a.ws),
        tempExt: nombre(a.oat),
        source: texte(a.type),
        messages: nombre(a.messages),
        signalDb: nombre(a.rssi),
      },
    });
  }
  return { maintenantMs, avions };
}

// En développement, le proxy de Vite relaie /api/adsb. En ligne, c'est la fonction Supabase.
const PROXY_EN_LIGNE: string | undefined = import.meta.env?.VITE_PROXY_AVIONS;
export const sourceDisponible = Boolean(import.meta.env?.DEV || PROXY_EN_LIGNE);

function adresse({ lat, lon, rayonNM }: Zone): string {
  if (PROXY_EN_LIGNE) return `${PROXY_EN_LIGNE}?lat=${lat}&lon=${lon}`;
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
