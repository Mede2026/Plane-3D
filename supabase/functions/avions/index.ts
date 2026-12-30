import { FLYITALY, type Outils, repondre } from './logique.ts';

const URL_BASE = Deno.env.get('SUPABASE_URL')!;
/** Clé gratuite de FlyItalyADSB. Sans elle, adsb.lol complète la carte comme avant. */
const CLE_FLYITALY = Deno.env.get('FLYITALYADSB_API_KEY')?.trim() ?? '';
const ENTETES_FLYITALY = { 'X-Api-Key': CLE_FLYITALY, 'User-Agent': 'Plane-3D/1.0 (+https://plane-3d.pages.dev)' };
const CLE: string = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? '';

async function rpc(nom: string, params: Record<string, unknown>): Promise<Response> {
  const rep = await fetch(`${URL_BASE}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: CLE, 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(5000),
  });
  if (!rep.ok) throw new Error(`${nom} : ${rep.status}`);
  return rep;
}

const outils: Outils = {
  noter: async (j) => void (await rpc('noter_journal', { p_session: j.session, p_version: j.version, p_appareil: j.appareil, p_lignes: j.lignes })),
  reserver: async (p_cle, p_age_max_ms) => (await (await rpc('reserver_avions', { p_cle, p_age_max_ms })).json())[0],
  enregistrer: async (p_cle, p_corps) => void (await rpc('enregistrer_avions', { p_cle, p_corps })),
  lire: async (p_cles) => (await rpc('lire_avions', { p_cles })).json(),
  retenir: async (p_lot) => void (await rpc('retenir_avions', { p_lot })),
  bloquer: async (p_ms) => void (await rpc('bloquer_avions', { p_ms })),
  // La clé part seulement vers FlyItalyADSB.
  appeler: (url, delai = 6000) => fetch(url, { signal: AbortSignal.timeout(delai), ...(url.startsWith(`${FLYITALY}/`) && { headers: ENTETES_FLYITALY }) }),
  flyitaly: CLE_FLYITALY !== '',
  dormir: (ms) => new Promise((r) => setTimeout(r, ms)),
  origines: (Deno.env.get('ORIGINES_PERMISES') ?? 'https://mede2026.github.io,https://plane-3d.pages.dev,http://localhost:5173').split(',').map((s) => s.trim()),
};

Deno.serve(async (req) => {
  try {
    return await repondre(req, outils);
  } catch (e) {
    console.error(e);
    return new Response('{"erreur":"Erreur interne"}', { status: 500 });
  }
});
