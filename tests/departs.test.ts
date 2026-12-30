import { beforeEach, describe, expect, it, vi } from 'vitest';
import { combiner, nommer } from '../src/donnees/departs';
import type { Trajet } from '../src/donnees/infos';
import type { Endroit } from '../src/donnees/lieux';
import { type Outils, oublierPannes, repondre } from '../supabase/functions/avions/logique';
import { aRetenir, lireTrace, resumer } from '../supabase/functions/avions/traces';

type P = [number, number, number, number | 'ground', number, number, number, number, { flight: string } | null];
const pt = (min: number, lat: number, lon: number, alt: number | 'ground', vz = 0, vol = '', drapeau = 0): P => [min * 60, lat, lon, alt, 0, 0, drapeau, vz, vol ? { flight: `${vol}  ` } : null];
const YYC = { lat: 51.1247, lon: -114.0213 };
const YUL = { lat: 45.4594, lon: -73.7677 };
/** Hier YUL → YYC, puis ce matin YYC → l'est, comme WJA558. */
const TRACE = { timestamp: 1000, trace: [
  pt(0, 45.6, -75, 20_000, -1500, 'WJA558'), pt(20, YUL.lat, YUL.lon, 'ground'),
  pt(80, YUL.lat, YUL.lon, 500, 2000, 'WJA559'), pt(81, YUL.lat, YUL.lon, 'ground'), pt(82, 45.5, -73.9, 3000, 2000), pt(90, 46, -76, 30_000),
  pt(300, 51.1377, -113.9904, 'ground'),
  pt(400, 51.13, -114.05, 5000, 2000, 'WJA558'), pt(410, 51.1, -112, 30_000),
] };

describe('trace d’un avion', () => {
  it('trouve le vrai départ et le vol d’hier du même numéro', () => {
    const vols = lireTrace(TRACE)!;
    expect(vols.map((v) => v.vol)).toEqual(['WJA558', 'WJA559', 'WJA558']);
    const d = resumer(vols, 'WJA558');
    expect(d.de).toMatchObject({ lat: 51.1377, sol: true });
    expect(d.a).toBeNull();
    expect(d.avant).toMatchObject({ de: null, a: { lat: 45.4594, sol: true } });
    expect(Object.keys(aRetenir(vols))).toEqual(['vol:WJA559']);
  });
  it('un trou en vol ne crée pas de faux départ', () => {
    const vols = lireTrace({ timestamp: 0, trace: [pt(0, 52.3, 4.77, 'ground', 0, 'KLM147'), pt(3, 52.4, 4.5, 4000, 2000), pt(20, 53, 0, 36_000), pt(200, 60, -30, 38_000, 0, 'KLM147', 1)] })!;
    expect(vols).toHaveLength(1);
    expect(vols[0].de).toMatchObject({ lat: 52.3 });
  });
  it('posé sans être capté, puis reparti', () => {
    const vols = lireTrace({ timestamp: 0, trace: [pt(0, 44, -80, 30_000, 0, 'AAL1'), pt(20, 43.7, -79.7, 3000, -800), pt(90, 43.7, -79.6, 2500, 1800, 'AAL2', 3)] })!;
    expect(vols[0].a).toMatchObject({ lat: 43.7, sol: false });
    expect(vols[1].de).toMatchObject({ lon: -79.6, sol: false });
  });
  it('refuse une réponse illisible', () => {
    expect(lireTrace(null)).toBeNull();
    expect(lireTrace({ timestamp: 1, trace: ['x', []] })).toEqual([]);
  });
});

const lieu = (nom: string, code: string, lat: number, lon: number, grand = true): Endroit => ({ nom, code, pays: '', lat, lon, grand });
const LIEUX = [lieu('Montréal', 'YUL', 45.47, -73.74), lieu('Calgary', 'YYC', 51.12, -114.01), lieu('New York', 'JFK', 40.64, -73.78), lieu('New York', 'LGA', 40.78, -73.87), lieu('Doha', 'DOH', 25.27, 51.61)];
const aer = (code: string) => { const { nom, lat, lon } = LIEUX.find((x) => x.code === code)!; return { code, ville: nom, lat, lon }; };
const base = (de: string, a: string): Trajet => ({ de: aer(de), a: aer(a), source: 'adsbdb' });
const route = { lat: 48.5, lon: -93, route: 100, monteeMs: 0 };

describe('réunion des sources', () => {
  it('nomme un aéroport seulement sans hésitation', () => {
    expect(nommer({ lat: 45.46, lon: -73.76, sol: true }, LIEUX)?.code).toBe('YUL');
    expect(nommer({ lat: 25.377, lon: 51.55, sol: false }, LIEUX)?.code).toBe('DOH');
    // Carp, à 29 km d'Ottawa, n'est pas Ottawa.
    expect(nommer({ lat: 45.3179, lon: -76.0371, sol: false }, [lieu('Ottawa', 'YOW', 45.32, -75.67)])).toBeNull();
    expect(nommer({ lat: 40.71, lon: -73.95, sol: false }, LIEUX)).toBeNull();
    expect(nommer({ lat: 45.9, lon: -74.2, sol: true }, LIEUX)).toBeNull();
  });
  it('le vol d’hier donne la destination quand la base se trompe', () => {
    const d = resumer(lireTrace(TRACE)!, 'WJA558');
    expect(combiner([base('JFK', 'DOH')], d, route, LIEUX)).toMatchObject({ de: { code: 'YYC' }, a: { code: 'YUL' }, vu: true });
  });
  it('retourne un trajet enregistré à l’envers', () => {
    const d = { de: { ...YYC, sol: true }, a: null, avant: null };
    expect(combiner([base('YUL', 'YYC')], d, route, LIEUX)).toMatchObject({ de: { code: 'YYC' }, a: { code: 'YUL' } });
  });
  it('garde le départ seul plutôt que d’inventer une destination', () => {
    expect(combiner([base('JFK', 'DOH')], { de: { ...YYC, sol: true }, a: null, avant: null }, route, LIEUX)).toMatchObject({ de: { code: 'YYC' }, a: null, vu: true });
    expect(combiner([base('YYC', 'YUL')], { de: { lat: 50, lon: -100, sol: true }, a: null, avant: null }, route, LIEUX)).toBeNull();
  });
  it('sans trace, les bases suffisent', () => {
    expect(combiner([base('YYC', 'YUL')], null, route, LIEUX)).toMatchObject({ a: { code: 'YUL' }, vu: false });
  });
});

describe('départs par le relais', () => {
  beforeEach(oublierPannes);
  const banc = (entetes: Record<string, string> = {}, statut = 200) => {
    const memoire = new Map<string, string>();
    const appels: string[] = [];
    const o = {
      origines: ['https://s'], reserver: async () => ({ corps: null, age_ms: null, reserve: true }), enregistrer: async () => {}, bloquer: async () => {}, dormir: async () => {},
      lire: async (l: string[]) => l.filter((c) => memoire.has(c)).map((cle) => ({ cle, corps: memoire.get(cle)!, age_ms: 1000 })),
      retenir: async (l: Record<string, string>) => Object.entries(l).forEach(([c, v]) => memoire.set(c, v)),
      appeler: async (u: string) => {
        appels.push(u);
        return new Response(JSON.stringify(u.includes('/trace/') ? TRACE : { now: 1, ac: [] }), { status: statut, headers: entetes });
      },
    } satisfies Outils;
    return { appels, memoire, demander: (q: string) => repondre(new Request(`https://x/avions?${q}`, { headers: { Origin: 'https://s' } }), o) };
  };
  it('lit la trace une seule fois et retient les vols complets', async () => {
    const { appels, memoire, demander } = banc();
    for (let i = 0; i < 2; i++) expect((await (await demander('departs=c01234.WJA558')).json())['c01234.WJA558'].de.lat).toBe(51.1377);
    expect(appels).toHaveLength(1);
    expect([...memoire.keys()]).toEqual(['depart:c01234.WJA558', 'vol:WJA559']);
  });
  it('refuse les demandes étranges', async () => {
    const { appels, demander } = banc();
    for (const q of ['x.Y', 'c01234', 'c01234.A/B', Array(7).fill(0).map((_, i) => `c0123${i}.A`).join()]) expect((await demander(`departs=${q}`)).status).toBe(400);
    expect(appels).toHaveLength(0);
  });
  it('garde la moitié du quota pour les traces', async () => {
    const { appels, demander } = banc({ 'x-ratelimit-remaining': '200', 'x-ratelimit-reset': '9000' });
    for (let i = 0; i < 3; i++) await demander('lat=46&lon=-74');
    await demander('departs=c01234.WJA558');
    expect(appels.filter((u) => u.includes('/v2/point'))).toHaveLength(1);
    expect(appels.filter((u) => u.includes('/trace/'))).toHaveLength(1);
  });
  it('s’arrête quand le quota est épuisé, sans rien inventer', async () => {
    const muet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { appels, demander } = banc({ 'retry-after': '600' }, 429);
    for (let i = 0; i < 3; i++) expect(await (await demander('departs=c01234.WJA558')).json()).toEqual({});
    expect(appels).toHaveLength(1);
    muet.mockRestore();
  });
});

describe('FlyItalyADSB', () => {
  beforeEach(oublierPannes);
  const banc = (rep: (u: string) => Response) => {
    const appels: string[] = [];
    const o = {
      origines: ['https://s'], flyitaly: true, reserver: async () => ({ corps: null, age_ms: null, reserve: true }), enregistrer: async () => {}, bloquer: async () => {}, dormir: async () => {},
      lire: async () => [], retenir: async () => {}, appeler: async (u: string) => (appels.push(u), rep(u)),
    } satisfies Outils;
    return { appels, demander: async (q: string) => repondre(new Request(`https://x/avions?${q}`, { headers: { Origin: 'https://s' } }), o) };
  };
  const vol = { hex: 'c01234', lat: 46, lon: -74, seen_pos: 5 };
  const fi = () => Response.json({ now: Date.now(), ac: [{ ...vol, seen_pos: 0.1 }] });
  const italie = () => Response.json({ now: Date.now() / 1000, ac: [{ ...vol, route: { from_iata: 'YYC', to_iata: 'YUL' } }, { ...vol, hex: 'c09999', alt_baro: 'ground' }] });

  it('ajoute les avions manquants et le trajet, sans rappeler à chaque fois', async () => {
    const { appels, demander } = banc((u) => (u.includes('flyitaly') ? italie() : fi()));
    for (let i = 0; i < 3; i++) {
      const { ac } = await (await demander('lat=46&lon=-74')).json();
      expect(ac).toHaveLength(2);
      expect(ac[0]).toMatchObject({ seen_pos: 0.1, trajet: 'YYC-YUL' });
    }
    expect(appels.filter((u) => u.includes('flyitaly'))).toEqual(['https://api.flyitalyadsb.com/v2/lat/46/lon/-74/dist/463?with=route']);
    expect(appels.some((u) => u.includes('adsb.lol'))).toBe(false);
  });
  it('garde la carte vivante quand adsb.fi est en panne', async () => {
    const { demander } = banc((u) => (u.includes('flyitaly') ? italie() : new Response('', { status: 500 })));
    const rep = await demander('lat=46&lon=-74');
    expect(rep.status).toBe(200);
    expect((await rep.json()).ac).toHaveLength(2);
  });
  it('se met en pause à la limite, et adsb.lol prend la relève', async () => {
    const muet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { appels, demander } = banc((u) => (u.includes('flyitaly') ? new Response('', { status: 429, headers: { 'retry-after': '40' } }) : fi()));
    for (let i = 0; i < 3; i++) await demander('lat=46&lon=-74');
    expect(appels.filter((u) => u.includes('flyitaly'))).toHaveLength(1);
    expect(appels.filter((u) => u.includes('adsb.lol'))).toHaveLength(3);
    muet.mockRestore();
  });
  it('lit la veille quand l’avion volait déjà à minuit', async () => {
    const auj = new Date().toISOString().slice(0, 10);
    const { appels, demander } = banc((u) => Response.json(u.endsWith(auj)
      ? { timestamp: 86_400, trace: [pt(0, 47, -90, 35_000), pt(60, 46, -80, 35_000)] }
      : { timestamp: 0, trace: [pt(1380, 51.1377, -113.9904, 'ground', 0, 'WJA558'), pt(1385, 51.1, -113, 9000, 2000), pt(1439, 47.1, -90.1, 35_000)] }));
    const d = await (await demander('departs=c01234.WJA558')).json();
    expect(d['c01234.WJA558'].de).toMatchObject({ lat: 51.1377, sol: true });
    expect(appels).toHaveLength(2);
  });
  it('le trajet observé passe avant les bases, s’il est plausible', () => {
    expect(combiner([base('YUL', 'YYC')], null, { ...route, trajet: 'YYC-YUL' }, LIEUX)).toMatchObject({ de: { code: 'YYC' }, a: { code: 'YUL' } });
    expect(combiner([base('YYC', 'YUL')], null, { ...route, trajet: 'JFK-DOH' }, LIEUX)).toMatchObject({ a: { code: 'YUL' } });
  });
});
