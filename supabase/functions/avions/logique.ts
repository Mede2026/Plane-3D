// Logique du proxy, séparée de Supabase pour pouvoir la tester.

/** Rayon de chaque demande, le maximum permis par adsb.fi. */
export const RAYON_NM = 250;
/** Amérique du Nord et Antilles. Ailleurs, le proxy refuse. */
const LIMITES = { sud: 8, nord: 72, ouest: -170, est: -50 };
/** Les centres sont sur une grille : deux visiteurs au même endroit partagent la même réponse. */
const PAS = 2;

/** Centre de la grille le plus proche de ce point. */
export function centreZone(lat: number, lon: number): { lat: number; lon: number } {
  const ranger = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v / PAS) * PAS));
  return { lat: ranger(lat, LIMITES.sud, LIMITES.nord), lon: ranger(lon, LIMITES.ouest, LIMITES.est) };
}

const AGE_FRAIS_MS = 1800;
const AGE_SECOURS_MS = 15_000;

/** Bulletins météo (METAR) des aéroports autour d'un point, au plus une demande par 4 minutes et par zone. */
export const urlMeteo = (lat: number, lon: number) =>
  `https://aviationweather.gov/api/data/metar?bbox=${lat - 2.5},${lon - 3},${lat + 2.5},${lon + 3}&format=json`;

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
  /** Vérifie et allège la réponse. `null` = illisible. */
  alleger(corps: unknown): unknown;
}

function lireDemande(q: URLSearchParams): Demande | null {
  const zone = validerZone(q);
  if (zone && q.get('meteo') === '1') {
    return {
      cle: `meteo:${zone.lat},${zone.lon}`, url: urlMeteo(zone.lat, zone.lon), fraisMs: 240_000, secoursMs: 5_400_000,
      alleger: (c) => (Array.isArray(c) ? c.map((m) => garder(m, CHAMPS_METEO)) : null),
    };
  }
  return zone && {
    cle: `${zone.lat},${zone.lon},${zone.dist}`,
    url: `https://opendata.adsb.fi/api/v3/lat/${zone.lat}/lon/${zone.lon}/dist/${zone.dist}`,
    fraisMs: AGE_FRAIS_MS,
    secoursMs: AGE_SECOURS_MS,
    alleger: (c) => {
      const { now, ac } = c as { now?: unknown; ac?: unknown };
      return Array.isArray(ac) ? { now, ac: ac.map((a) => garder(a, CHAMPS_AVION)) } : null;
    },
  };
}

export interface Outils {
  reserver(cle: string, ageMaxMs: number): Promise<{ corps: string | null; age_ms: number | null; reserve: boolean }>;
  enregistrer(cle: string, corps: string): Promise<void>;
  bloquer(ms: number): Promise<void>;
  appeler(url: string): Promise<Response>;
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
      const rep = await o.appeler(d.url);
      if (rep.status === 429 && !d.cle.startsWith('meteo')) {
        const s = Math.max(30, Number(rep.headers.get('retry-after')) || 0);
        await o.bloquer(s * 1000);
        return secours ? succes(secours) : erreur(429, 'Limite d’adsb.fi atteinte', { 'Retry-After': String(s) });
      }
      if (!rep.ok) throw new Error(`${d.url} : ${rep.status}`);
      const utile = d.alleger(await rep.json());
      if (!utile) throw new Error('Réponse inattendue');
      const corps = JSON.stringify(utile);
      await o.enregistrer(d.cle, corps);
      return succes(corps);
    } catch (e) {
      console.error(e);
      return secours ? succes(secours) : erreur(502, 'La source ne répond pas');
    }
  }
  return erreur(503, 'Réessaie dans un instant', { 'Retry-After': '3' });
}
