import { describe, expect, it, vi } from 'vitest';
import { type Outils, repondre } from '../supabase/functions/avions/logique';

const SITE = 'https://exemple.github.io';
/** Imite la base : même cache et même verrou que la migration SQL. */
function banc(reponse: () => Response) {
  const b = { t: 100_000, corps: null as string | null, recu: 0, libre: 0, appels: [] as number[] };
  const outils: Outils = {
    async reserver(_cle, max) {
      const age = b.corps ? b.t - b.recu : null;
      if (age !== null && age < max) return { corps: b.corps, age_ms: age, reserve: false };
      const reserve = b.libre <= b.t;
      if (reserve) b.libre = b.t + 1500;
      return { corps: b.corps, age_ms: age, reserve };
    },
    async enregistrer(_cle, corps) { b.corps = corps; b.recu = b.t; },
    async bloquer(ms) { b.libre = Math.max(b.libre, b.t + ms); },
    async appeler() { b.appels.push(b.t); return reponse(); },
    async dormir(ms) { b.t += ms; },
    origines: [SITE],
  };
  const demander = (q = 'lat=45.5&lon=-73.5&dist=100', init: RequestInit = { headers: { origin: SITE } }) =>
    repondre(new Request(`https://x.supabase.co/functions/v1/avions?${q}`, init), outils);
  return { b, demander };
}
const bonne = () => new Response('{"now":1,"ac":[]}');

describe('proxy Supabase', () => {
  it('50 visiteurs pendant une minute : jamais plus d’une requête par seconde', async () => {
    const { b, demander } = banc(bonne);
    for (let ms = 0; ms < 60_000; ms += 40) {
      b.t += 40;
      expect((await demander()).status).toBe(200);
    }
    const ecarts = b.appels.slice(1).map((t, i) => t - b.appels[i]);
    expect(Math.min(...ecarts)).toBeGreaterThanOrEqual(1500);
    expect(b.appels.length).toBeGreaterThan(25);
  });
  it('refuse les autres sites, les autres zones et les paramètres étranges', async () => {
    const { b, demander } = banc(bonne);
    expect((await demander(undefined, { headers: { origin: 'https://autre.com' } })).status).toBe(403);
    expect((await demander(undefined, { method: 'POST', headers: { origin: SITE } })).status).toBe(405);
    for (const q of ['', 'lat=45.5&lon=-73.5&dist=251', 'lat=10&lon=10&dist=100', 'lat=45.5/../&lon=-73.5&dist=1', 'lat=NaN&lon=-73.5&dist=1']) {
      expect((await demander(q)).status).toBe(400);
    }
    expect(b.appels).toHaveLength(0);
  });
  it('donne la météo, sans la redemander avant 4 minutes', async () => {
    const { b, demander } = banc(() => new Response('[{"icaoId":"CYUL"}]'));
    for (let n = 0; n < 7; n++) {
      expect(await (await demander('meteo=1')).json()).toEqual([{ icaoId: 'CYUL' }]);
      b.t += 60_000;
    }
    expect(b.appels).toHaveLength(2);
  });
  it('après un 429, se tait 30 secondes et sert la copie récente', async () => {
    let code = 200;
    const { b, demander } = banc(() => (code === 200 ? bonne() : new Response('', { status: 429 })));
    await demander();
    code = 429;
    b.t += 2000;
    expect((await demander()).status).toBe(200);
    b.t += 20_000;
    expect((await demander()).status).toBe(503);
    expect(b.appels).toHaveLength(2);
  });
  it('ne garde jamais une réponse illisible', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { b, demander } = banc(() => new Response('<html>'));
    expect((await demander()).status).toBe(502);
    expect(b.corps).toBeNull();
  });
});
