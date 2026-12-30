// Logique du proxy, séparée de Supabase pour pouvoir la tester.
import { URLS_ALERTES, lireAlertes, lireRapports, urlRapports } from './dangers.ts';

/** Rayon de chaque demande, le maximum permis par adsb.fi. */
export const RAYON_NM = 250;
/** Les centres sont sur une grille : deux visiteurs au même endroit partagent la même réponse. */
const PAS = 2;

/** Centre de la grille le plus proche de ce point. */
export function centreZone(lat: number, lon: number): { lat: number; lon: number } {
  const la = Math.min(84, Math.max(-84, Math.round(lat / PAS) * PAS));
  const lo = Math.round(lon / PAS) * PAS;
  // La grille fait le tour de la Terre : 180° et -180° sont le même méridien. `+ 0` évite le zéro négatif.
  return { lat: la + 0, lon: (((lo + 180) % 360) + 360) % 360 - 180 + 0 };
}

const AGE_FRAIS_MS = 1800;
const AGE_SECOURS_MS = 15_000;

/** Bulletins météo (METAR) des aéroports autour d'un point, au plus une demande par 4 minutes et par zone. */
export const urlMeteo = (lat: number, lon: number) =>
  `https://aviationweather.gov/api/data/metar?bbox=${lat - 2.5},${Math.max(-180, lon - 3)},${lat + 2.5},${Math.min(180, lon + 3)}&format=json`;

/** Seuls les champs lus par le site sont renvoyés : la réponse est bien plus légère. */
const CHAMPS_AVION = (
  'hex flight r t desc lat lon seen_pos alt_baro alt_geom gs track true_heading baro_rate geom_rate roll type ownOp year category dbFlags squawk ' +
  'emergency nav_altitude_mcp nav_heading nav_qnh nav_modes ias tas mach mag_heading track_rate wd ws oat messages rssi'
).split(' ');
const CHAMPS_METEO = ['icaoId', 'obsTime', 'rawOb', 'lat', 'lon'];
type Objet = Record<string, unknown>;
const garder = (o: Objet, champs: string[]) => Object.fromEntries(champs.filter((c) => o[c] !== undefined).map((c) => [c, o[c]]));

interface Demande {
  cle: string;
  url: string;
  fraisMs: number;
  secoursMs: number;
  /** Deuxième source, facultative : ses avions complètent la première. */
  complement?: string;
  /** Plusieurs adresses lues ensemble : `alleger` reçoit la liste, avec `null` pour celles en panne. */
  urls?: string[];
  /** La réponse est du texte, pas du JSON. */
  texte?: boolean;
  /** Vérifie et allège la réponse. `null` = illisible. */
  alleger(corps: unknown): unknown;
}

export interface Retard {
  genre: 'depart' | 'arrivee' | 'sol' | 'arret' | 'ferme';
  cause: string;
  duree: string | null;
  max: string | null;
}

/** Lit le bulletin XML de la FAA : retards par aéroport américain (code à 3 lettres). */
export function lireRetards(xml: string): Record<string, Retard[]> | null {
  if (!xml.includes('<AIRPORT_STATUS_INFORMATION')) return null;
  const par: Record<string, Retard[]> = {};
  const lire = (bloc: string, nom: string) => bloc.match(new RegExp(`<${nom}>([^<]*)</${nom}>`))?.[1]?.trim() ?? null;
  const chaque = (balise: string, f: (bloc: string) => Omit<Retard, 'cause'> | null) => {
    for (const [, bloc] of xml.matchAll(new RegExp(`<${balise}>(.*?)</${balise}>`, 'gs'))) {
      const code = lire(bloc, 'ARPT');
      const r = code && /^[A-Z0-9]{3,4}$/.test(code) ? f(bloc) : null;
      if (r) (par[code!] ??= []).push({ ...r, cause: (lire(bloc, 'Reason') ?? '').slice(0, 80) });
    }
  };
  chaque('Ground_Delay', (b) => ({ genre: 'sol', duree: lire(b, 'Avg'), max: lire(b, 'Max') }));
  chaque('Program', () => ({ genre: 'arret', duree: null, max: null }));
  chaque('Delay', (b) => ({ genre: b.includes('Type="Arrival"') ? 'arrivee' : 'depart', duree: lire(b, 'Min'), max: lire(b, 'Max') }));
  // « CLSD TO » : fermé à certains avions seulement.
  chaque('Airport', (b) => (/CLSD TO /.test(b) ? null : { genre: 'ferme', duree: null, max: null }));
  return par;
}

function lireDemande(q: URLSearchParams): Demande | null {
  if (q.get('retards') === '1') {
    return { cle: 'retards', url: 'https://nasstatus.faa.gov/api/airport-status-information', texte: true, fraisMs: 300_000, secoursMs: 1_800_000, alleger: (c) => lireRetards(c as string) };
  }
  if (q.get('alertes') === '1') {
    return { cle: 'alertes', url: URLS_ALERTES[0], urls: URLS_ALERTES, fraisMs: 300_000, secoursMs: 1_800_000, alleger: (c) => lireAlertes(c as unknown[], Date.now() / 1000) };
  }
  const zone = validerZone(q);
  if (zone && q.get('rapports') === '1') {
    return { cle: `rapports:${zone.lat},${zone.lon}`, url: urlRapports(zone.lat, zone.lon), fraisMs: 300_000, secoursMs: 1_800_000, alleger: lireRapports };
  }
  if (zone && q.get('meteo') === '1') {
    return {
      cle: `meteo:${zone.lat},${zone.lon}`, url: urlMeteo(zone.lat, zone.lon), fraisMs: 240_000, secoursMs: 5_400_000,
      alleger: (c) => (Array.isArray(c) ? c.map((m) => garder(m, CHAMPS_METEO)) : null),
    };
  }
  return zone && {
    cle: `${zone.lat},${zone.lon},${zone.dist}`,
    url: `https://opendata.adsb.fi/api/v3/lat/${zone.lat}/lon/${zone.lon}/dist/${zone.dist}`,
    complement: `https://api.adsb.lol/v2/point/${zone.lat}/${zone.lon}/${zone.dist}`,
    fraisMs: AGE_FRAIS_MS,
    secoursMs: AGE_SECOURS_MS,
    alleger: (c) => {
      const { now, ac } = c as { now?: unknown; ac?: unknown };
      return Array.isArray(ac) ? { now, ac: ac.map((a) => garder(a, CHAMPS_AVION)) } : null;
    },
  };
}

interface Lot { now: number; ac: Objet[] }
const enMs = (t: number) => (t < 1e11 ? t * 1000 : t);

/**
 * Ajoute les avions de la deuxième source. Pour un avion vu par les deux, la position la plus récente gagne :
 * chaque réseau a ses propres antennes, et l'un capte souvent un atterrissage que l'autre perd.
 */
export function fusionner(a: Lot, b: Lot): Lot {
  const now = enMs(a.now);
  const retard = (now - enMs(b.now)) / 1000;
  const par = new Map(a.ac.map((x) => [x.hex, x]));
  for (const x of b.ac) {
    if (typeof x.seen_pos !== 'number' || typeof x.hex !== 'string') continue;
    // Âge de la position ramené à l'heure de la première source. Un âge négatif ferait reculer l'avion ensuite.
    const age = Math.round(Math.max(0, x.seen_pos + retard) * 1000) / 1000;
    const vu = par.get(x.hex);
    if (vu && typeof vu.seen_pos === 'number' && vu.seen_pos <= age + 0.3) continue;
    par.set(x.hex, { ...vu, ...x, seen_pos: age });
  }
  return { now, ac: [...par.values()] };
}

/** Après un refus ou une panne, la deuxième source est laissée tranquille une minute. */
let complementApres = 0;
export const oublierPannes = () => void (complementApres = 0);

async function completer(d: Demande, o: Outils): Promise<Lot | null> {
  if (!d.complement || Date.now() < complementApres) return null;
  try {
    const rep = await o.appeler(d.complement, 2500);
    if (!rep.ok) throw new Error(`${d.complement} : ${rep.status}`);
    const lot = d.alleger(await rep.json()) as Lot | null;
    return lot && typeof lot.now === 'number' ? lot : null;
  } catch (e) {
    console.warn(e);
    complementApres = Date.now() + 60_000;
    return null;
  }
}

export interface Outils {
  reserver(cle: string, ageMaxMs: number): Promise<{ corps: string | null; age_ms: number | null; reserve: boolean }>;
  enregistrer(cle: string, corps: string): Promise<void>;
  bloquer(ms: number): Promise<void>;
  appeler(url: string, delaiMs?: number): Promise<Response>;
  dormir(ms: number): Promise<void>;
  origines: string[];
}

export function validerZone(q: URLSearchParams): { lat: number; lon: number; dist: number } | null {
  // Pages déjà ouvertes avec l'ancienne version du site : elles demandent toujours Montréal.
  const ancienne = q.get('lat') === '45.5' && q.get('lon') === '-73.5';
  if (ancienne || (q.get('meteo') === '1' && !q.has('lat'))) return { ...centreZone(45.5, -73.5), dist: RAYON_NM };
  const lire = (nom: string) => {
    const t = q.get(nom);
    return t && /^-?\d{1,3}(\.\d{1,4})?$/.test(t) ? Number(t) : NaN;
  };
  const [lat, lon] = [lire('lat'), lire('lon')];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  // Seuls les points de la grille sont permis : une adresse au hasard ne peut pas épuiser la limite d'adsb.fi.
  const c = centreZone(lat, lon);
  return c.lat === lat && c.lon === lon ? { lat, lon, dist: RAYON_NM } : null;
}

export async function repondre(req: Request, o: Outils): Promise<Response> {
  const origine = req.headers.get('origin') ?? '';
  const permise = o.origines.includes(origine);
  const entetes: Record<string, string> = { Vary: 'Origin', 'Cache-Control': 'no-store' };
  if (permise) {
    entetes['Access-Control-Allow-Origin'] = origine;
    entetes['Access-Control-Expose-Headers'] = 'Retry-After';
  }
  const erreur = (code: number, message: string, plus: Record<string, string> = {}) =>
    new Response(JSON.stringify({ erreur: message }), {
      status: code,
      headers: { ...entetes, ...plus, 'Content-Type': 'application/json' },
    });
  const succes = (corps: string) =>
    new Response(corps, { headers: { ...entetes, 'Content-Type': 'application/json' } });

  if (!permise) return erreur(403, 'Origine non permise');
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...entetes, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
  }
  if (req.method !== 'GET') return erreur(405, 'Méthode non permise');
  const d = lireDemande(new URL(req.url).searchParams);
  if (!d) return erreur(400, 'Zone non permise');

  for (let essai = 0; essai < 4; essai++) {
    const c = await o.reserver(d.cle, d.fraisMs);
    const age = c.age_ms ?? Infinity;
    if (c.corps && age < d.fraisMs) return succes(c.corps);
    const secours = c.corps && age < d.secoursMs ? c.corps : null;

    if (!c.reserve) {
      // Quelqu'un d'autre est déjà en train de demander la suite.
      if (secours) return succes(secours);
      await o.dormir(400);
      continue;
    }
    try {
      if (d.urls) {
        const lus = await Promise.all(d.urls.map((u) => o.appeler(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
        const utile = d.alleger(lus);
        if (!utile) throw new Error('Réponse inattendue');
        const corps = JSON.stringify(utile);
        await o.enregistrer(d.cle, corps);
        return succes(corps);
      }
      const [rep, plus] = await Promise.all([o.appeler(d.url), completer(d, o)]);
      if (rep.status === 429 && d.complement) {
        const s = Math.max(30, Number(rep.headers.get('retry-after')) || 0);
        await o.bloquer(s * 1000);
        return secours ? succes(secours) : erreur(429, 'Limite d’adsb.fi atteinte', { 'Retry-After': String(s) });
      }
      if (!rep.ok) throw new Error(`${d.url} : ${rep.status}`);
      const utile = d.alleger(await (d.texte ? rep.text() : rep.json()));
      if (!utile) throw new Error('Réponse inattendue');
      const corps = JSON.stringify(plus && typeof (utile as Lot).now === 'number' ? fusionner(utile as Lot, plus) : utile);
      await o.enregistrer(d.cle, corps);
      return succes(corps);
    } catch (e) {
      console.error(e);
      return secours ? succes(secours) : erreur(502, 'La source ne répond pas');
    }
  }
  return erreur(503, 'Réessaie dans un instant', { 'Retry-After': '3' });
}
