// Renseignements qui ne viennent pas de l'avion lui-même : trajet, propriétaire, photo.
// Sources sans compte ni clé, consultées seulement quand on touche un avion.
import { ecart } from '../mouvement/angles';
import { distanceM } from '../mouvement/trajectoire';

export interface Aeroport {
  code: string;
  ville: string;
  lat: number;
  lon: number;
}
export interface Trajet {
  de: Aeroport;
  a: Aeroport;
  source: string;
}
export interface Infos {
  /** Trajets possibles selon les bases, à trier avec `combiner`. */
  trajets: Trajet[];
  compagnie: string | null;
  proprietaire: string | null;
  pays: string | null;
  modele: string | null;
  /** Page de la photo : airport-data.com ne permet pas de l'afficher ailleurs. */
  photo: string | null;
}

type Json = Record<string, any>;
const memoire = new Map<string, Promise<Json | null>>();

function lire(url: string): Promise<Json | null> {
  let p = memoire.get(url);
  if (!p) {
    p = fetch(url, { signal: AbortSignal.timeout(8000), referrerPolicy: 'no-referrer' })
      .then((r) => (r.ok ? r.json() : r.status === 404 ? null : Promise.reject(new Error(String(r.status)))))
      .catch(() => {
        memoire.delete(url);
        return null;
      });
    memoire.set(url, p);
    if (memoire.size > 600) memoire.delete(memoire.keys().next().value!);
  }
  return p;
}

const d = (a: Aeroport, b: { lat: number; lon: number }) => distanceSphere(a.lat, a.lon, b.lat, b.lon);
export function distanceSphere(la1: number, lo1: number, la2: number, lo2: number): number {
  if (Math.abs(la1 - la2) < 1 && Math.abs(lo1 - lo2) < 1) return distanceM(la1, lo1, la2, lo2);
  const r = Math.PI / 180;
  const c = Math.sin(la1 * r) * Math.sin(la2 * r) + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.cos((lo2 - lo1) * r);
  return 6_371_000 * Math.acos(Math.min(1, Math.max(-1, c)));
}

export interface Ici {
  lat: number;
  lon: number;
  monteeMs?: number | null;
  /** Direction du déplacement, en degrés. */
  route?: number | null;
  auSol?: boolean;
}
/** Distance d'un aéroport où une montée ou une descente révèle un départ ou une arrivée. */
const APPROCHE = 60_000;
/** Loin de ses deux aéroports, un avion ne leur tourne pas le dos. */
const CROISIERE = 80_000;

function cap(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const x = Math.sin((b.lon - a.lon) * r) * Math.cos(b.lat * r);
  const y = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lon - a.lon) * r);
  return Math.atan2(x, y) / r;
}

/** Vrai si l'avion vole dans le mauvais sens pour cette destination. */
export function tourneLeDos(t: Trajet, ici: Ici): boolean {
  if (ici.route == null || ici.auSol || d(t.a, ici) < CROISIERE || d(t.de, ici) < CROISIERE) return false;
  return Math.abs(ecart(cap(ici, t.a), ici.route)) > 90;
}

/**
 * Les bases de trajets se trompent souvent (un numéro de vol change de ville).
 * On garde un tronçon seulement si l'avion est à peu près sur le chemin.
 */
export function choisirTrajet(candidats: Trajet[], ici: Ici): Trajet | null {
  let meilleur: Trajet | null = null;
  let min = Infinity;
  for (const t of candidats) {
    const direct = d(t.de, t.a);
    if (direct < 20_000) continue;
    // Descendre près du départ, ou monter près de l'arrivée : ce n'est pas ce trajet.
    const v = ici.monteeMs ?? 0;
    if (direct > 2 * APPROCHE && ((v < -1.5 && d(t.de, ici) < APPROCHE) || (v > 1.5 && d(t.a, ici) < APPROCHE))) continue;
    if (tourneLeDos(t, ici)) continue;
    const detour = d(t.de, ici) + d(t.a, ici) - direct;
    if (detour < Math.max(120_000, direct * 0.12) && detour < min - 1000) {
      min = detour;
      meilleur = t;
    }
  }
  return meilleur;
}

function troncons(liste: Aeroport[], source: string): Trajet[] {
  return liste.slice(1).map((a, i) => ({ de: liste[i], a, source }));
}

const lireVrs = (vol: string) => lire(`https://vrs-standing-data.adsb.lol/routes/${vol.slice(0, 2)}/${vol}.json`);
const estVol = (indicatif: string | null) => (indicatif && /^[A-Z]{3}\d[A-Z\d]{0,4}$/.test(indicatif) ? indicatif : null);

function trajetsDe(vrs: Json | null, route: Json | undefined): Trajet[] {
  const candidats: Trajet[] = [];
  if (Array.isArray(vrs?._airports)) {
    candidats.push(...troncons(vrs._airports.map((a: Json) => ({ code: a.iata || a.icao, ville: a.location, lat: a.lat, lon: a.lon })), 'VRS'));
  }
  if (route?.origin && route.destination) {
    const lireA = (a: Json) => ({ code: a.iata_code || a.icao_code, ville: a.municipality, lat: a.latitude, lon: a.longitude });
    candidats.push(...troncons([route.origin, route.midpoint, route.destination].filter(Boolean).map(lireA), 'adsbdb'));
  }
  return candidats;
}

/** Trajets possibles d'un vol, pour le tableau d'un aéroport. */
export async function chargerTrajets(indicatif: string | null): Promise<Trajet[]> {
  const vol = estVol(indicatif);
  if (!vol) return [];
  // adsbdb connaît plus de vols (32 sur 36 lors d'un essai autour de Montréal, contre 20).
  // Les deux bases ensemble : quand l'une a un vieux trajet, l'autre a parfois le bon.
  const [base, vrs] = await Promise.all([lire(`https://api.adsbdb.com/v0/callsign/${vol}`), lireVrs(vol)]);
  return trajetsDe(vrs, base?.response?.flightroute);
}

/** Photo de cet avion précis. Affichée avec le nom du photographe et un lien vers sa page, comme l'exige planespotters.net. */
export async function chargerPhoto(hex: string): Promise<{ image: string; page: string; auteur: string } | null> {
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  const p = (await lire(`https://api.planespotters.net/pub/photos/hex/${hex}`))?.photos?.[0];
  const image = p?.thumbnail_large?.src;
  const sure = (u: unknown, hote: RegExp) => typeof u === 'string' && URL.canParse(u) && new URL(u).protocol === 'https:' && hote.test(new URL(u).hostname);
  if (!sure(image, /\.plnspttrs\.net$/) || !sure(p.link, /(^|\.)planespotters\.net$/) || typeof p.photographer !== 'string') return null;
  return { image, page: p.link, auteur: p.photographer };
}

export async function chargerInfos(hex: string, indicatif: string | null): Promise<Infos> {
  const vol = estVol(indicatif);
  const oaci = /^[0-9a-f]{6}$/i.test(hex) ? hex : null;
  const [vrs, base] = await Promise.all([
    vol ? lireVrs(vol) : null,
    oaci ? lire(`https://api.adsbdb.com/v0/aircraft/${oaci}${vol ? `?callsign=${vol}` : ''}`) : null,
  ]);
  const avion: Json | undefined = base?.response?.aircraft;
  const route: Json | undefined = base?.response?.flightroute;

  const vignette = avion?.url_photo_thumbnail;
  const no = typeof vignette === 'string' ? /^https:\/\/airport-data\.com\/images\/[\w/]*\/(\d+)\.jpg$/.exec(vignette) : null;
  return {
    trajets: trajetsDe(vrs, route),
    compagnie: route?.airline?.name ?? null,
    proprietaire: avion?.registered_owner || null,
    pays: avion?.registered_owner_country_name || null,
    modele: avion ? [avion.manufacturer, avion.type].filter(Boolean).join(' ') || null : null,
    photo: no ? `https://airport-data.com/aircraft/photo/${no[1]}` : null,
  };
}
