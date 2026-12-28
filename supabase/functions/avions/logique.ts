// Logique du proxy, séparée de Supabase pour pouvoir la tester.

/** Régions permises. Sans cette liste, n'importe qui pourrait épuiser la limite d'adsb.fi. */
export const ZONES = [{ lat: 45.5, lon: -73.5, distMax: 100 }];

const AGE_FRAIS_MS = 1800;
const AGE_SECOURS_MS = 15_000;

export interface Outils {
  reserver(cle: string, ageMaxMs: number): Promise<{ corps: string | null; age_ms: number | null; reserve: boolean }>;
  enregistrer(cle: string, corps: string): Promise<void>;
  bloquer(ms: number): Promise<void>;
  appeler(url: string): Promise<Response>;
  dormir(ms: number): Promise<void>;
  origines: string[];
}

export function validerZone(q: URLSearchParams): { lat: number; lon: number; dist: number } | null {
  const lire = (nom: string) => {
    const t = q.get(nom);
    return t && /^-?\d{1,3}(\.\d{1,4})?$/.test(t) ? Number(t) : NaN;
  };
  const [lat, lon, dist] = [lire('lat'), lire('lon'), lire('dist')];
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && dist >= 1 && dist <= 250)) return null;
  const permise = ZONES.find((z) => z.lat === lat && z.lon === lon && dist <= z.distMax);
  // Toujours la même distance : une seule entrée en cache par zone.
  return permise ? { lat, lon, dist: permise.distMax } : null;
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
  const zone = validerZone(new URL(req.url).searchParams);
  if (!zone) return erreur(400, 'Zone non permise');
  const cle = `${zone.lat},${zone.lon},${zone.dist}`;

  for (let essai = 0; essai < 4; essai++) {
    const c = await o.reserver(cle, AGE_FRAIS_MS);
    const age = c.age_ms ?? Infinity;
    if (c.corps && age < AGE_FRAIS_MS) return succes(c.corps);
    const secours = c.corps && age < AGE_SECOURS_MS ? c.corps : null;

    if (!c.reserve) {
      // Quelqu'un d'autre est déjà en train de demander la suite.
      if (secours) return succes(secours);
      await o.dormir(400);
      continue;
    }
    try {
      const rep = await o.appeler(`https://opendata.adsb.fi/api/v3/lat/${zone.lat}/lon/${zone.lon}/dist/${zone.dist}`);
      if (rep.status === 429) {
        const s = Math.max(30, Number(rep.headers.get('retry-after')) || 0);
        await o.bloquer(s * 1000);
        return secours ? succes(secours) : erreur(429, 'Limite d’adsb.fi atteinte', { 'Retry-After': String(s) });
      }
      if (!rep.ok) throw new Error(`adsb.fi : ${rep.status}`);
      const corps = await rep.text();
      if (!Array.isArray(JSON.parse(corps).ac)) throw new Error('Réponse inattendue');
      await o.enregistrer(cle, corps);
      return succes(corps);
    } catch (e) {
      console.error(e);
      return secours ? succes(secours) : erreur(502, 'adsb.fi ne répond pas');
    }
  }
  return erreur(503, 'Réessaie dans un instant', { 'Retry-After': '3' });
}
