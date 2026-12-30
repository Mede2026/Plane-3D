import { LIEUX, chercherLieux } from '../src/donnees/lieux';
import { describe, expect, it, vi } from 'vitest';
import { lireAlertes, lireRapports } from '../supabase/functions/avions/dangers';
import { type Outils, centreZone, fusionner, oublierPannes, repondre } from '../supabase/functions/avions/logique';

const SITE = 'https://exemple.github.io';
/** Imite la base : même cache et même verrou que la migration SQL. */
function banc(reponse: () => Response, autre: () => Response = bonne) {
  const b = { t: 100_000, corps: null as string | null, recu: 0, libre: 0, appels: [] as number[], secondes: [] as number[] };
  oublierPannes();
  const outils: Outils = {
    async reserver(_cle, max) {
      const age = b.corps ? b.t - b.recu : null;
      if (age !== null && age < max) return { corps: b.corps, age_ms: age, reserve: false };
      const reserve = b.libre <= b.t;
      if (reserve) b.libre = b.t + 1500;
      return { corps: b.corps, age_ms: age, reserve };
    },
    async enregistrer(_cle, corps) { b.corps = corps; b.recu = b.t; },
    async lire() { return []; },
    async retenir() {},
    async bloquer(ms) { b.libre = Math.max(b.libre, b.t + ms); },
    async appeler(url) {
      const seconde = url.includes('adsb.lol');
      (seconde ? b.secondes : b.appels).push(b.t);
      return seconde ? autre() : reponse();
    },
    async dormir(ms) { b.t += ms; },
    origines: [SITE],
  };
  const demander = (q = 'lat=46&lon=-74', init: RequestInit = { headers: { origin: SITE } }) =>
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
    // La deuxième source est appelée au même rythme, jamais plus.
    expect(b.secondes).toEqual(b.appels);
  });
  it('refuse les autres sites, les autres zones et les paramètres étranges', async () => {
    const { b, demander } = banc(bonne);
    expect((await demander(undefined, { headers: { origin: 'https://autre.com' } })).status).toBe(403);
    expect((await demander(undefined, { method: 'POST', headers: { origin: SITE } })).status).toBe(405);
    for (const q of ['', 'lat=45.7&lon=-73.5', 'lat=46&lon=181', 'lat=46/../&lon=-74', 'lat=NaN&lon=-74']) {
      expect((await demander(q)).status).toBe(400);
    }
    expect(b.appels).toHaveLength(0);
  });
  it('complète avec adsb.lol, et s’en passe s’il tombe en panne', async () => {
    const fi = () => new Response(JSON.stringify({ now: 1_800_000_000_000, ac: [{ hex: 'a', seen_pos: 40, alt_baro: 900 }, { hex: 'b', seen_pos: 0.2 }] }));
    const lol = () => new Response(JSON.stringify({ now: 1_800_000_001_000, ac: [{ hex: 'a', seen_pos: 1.5, alt_baro: 'ground', pas_utile: 1 }, { hex: 'b', seen_pos: 5 }, { hex: 'c', seen_pos: 1 }] }));
    const r = (await (await banc(fi, lol).demander()).json()) as { ac: { hex: string; seen_pos: number }[] };
    expect(r.ac).toEqual([{ hex: 'a', seen_pos: 0.5, alt_baro: 'ground' }, { hex: 'b', seen_pos: 0.2 }, { hex: 'c', seen_pos: 0 }]);
    const muet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { b, demander } = banc(fi, () => new Response('', { status: 429 }));
    for (let n = 0; n < 5; n++) {
      expect((await (await demander()).json()).ac).toHaveLength(2);
      b.t += 3000;
    }
    expect([b.appels.length, b.secondes.length]).toEqual([5, 1]);
    muet.mockRestore();
  });
  it('met les deux réseaux à la même heure : l’avion n’avance ni ne recule en changeant de source', () => {
    const T = 1_800_000_000_000;
    // Le deuxième réseau date ses positions 1 s trop tard ou trop tôt.
    for (const faux of [-1, 0, 1.2]) {
      const avion = (n: number, quand: number) => ({ hex: `a${n}`, lat: 45 + n / 10 + (quand * 200) / 111_195, lon: -73, gs: 200 / 0.5144, track: 0 });
      const a = Array.from({ length: 20 }, (_, n) => ({ ...avion(n, -5), seen_pos: 5 }));
      const b = Array.from({ length: 20 }, (_, n) => ({ ...avion(n, -1), seen_pos: 1 - faux }));
      const l = fusionner({ now: T, ac: a }, { now: T, ac: b });
      for (const x of l.ac) expect(x.seen_pos).toBeCloseTo(1, 1);
    }
  });
  it('comprend les deux unités d’heure', () => {
    const l = fusionner({ now: 1_800_000_000, ac: [] }, { now: 1_800_000_000_500, ac: [{ hex: 'a', seen_pos: 2 }] });
    expect(l).toEqual({ now: 1_800_000_000_000, ac: [{ hex: 'a', seen_pos: 1.5 }] });
  });
  it('donne la météo, sans la redemander avant 4 minutes', async () => {
    const { b, demander } = banc(() => new Response('[{"icaoId":"CYUL"}]'));
    for (let n = 0; n < 7; n++) {
      expect(await (await demander('meteo=1&lat=46&lon=-74')).json()).toEqual([{ icaoId: 'CYUL' }]);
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
  it('répond encore aux pages ouvertes avant la mise à jour', async () => {
    for (const q of ['lat=45.5&lon=-73.5&dist=100', 'meteo=1']) {
      const { demander } = banc(() => new Response(q === 'meteo=1' ? '[]' : '{"now":1,"ac":[]}'));
      expect((await demander(q)).status).toBe(200);
    }
  });
  it('envoie seulement les champs utiles', async () => {
    const { demander } = banc(() => new Response('{"now":1,"ac":[{"hex":"abc","lat":1,"nic":8,"sil":3}],"msg":"x"}'));
    expect(await (await demander()).json()).toEqual({ now: 1000, ac: [{ hex: 'abc', lat: 1 }] });
  });
  it('chaque ville proposée est dans une zone permise et proche de son centre', async () => {
    for (const l of LIEUX) {
      const c = centreZone(l.lat, l.lon);
      expect(Math.abs(c.lat - l.lat) <= 1 && Math.abs(c.lon - l.lon) <= 1, l.nom).toBe(true);
      const { b, demander } = banc(bonne);
      expect((await demander(`lat=${c.lat}&lon=${c.lon}`)).status).toBe(200);
      expect(b.appels).toHaveLength(1);
    }
    expect(chercherLieux('mont').map((l) => l.nom)).toEqual(['Montréal', 'Monterrey', 'Montego Bay'].filter((n) => n.startsWith('Mont')));
    expect(chercherLieux('saint domingue')[0].code).toBe('SDQ');
    expect(chercherLieux('mexique')).toHaveLength(7);
  });
});

describe('alertes et rapports de pilotes', () => {
  const T = 1_800_000_000;
  const carre = [{ lat: 40, lon: -75 }, { lat: 50, lon: -75 }, { lat: 50, lon: -65 }, { lat: 40, lon: -65 }];
  it('réunit les trois listes, sans les alertes finies ni les perspectives', () => {
    const l = lireAlertes([
      [{ airSigmetType: 'SIGMET', hazard: 'CONVECTIVE', altitudeHi1: 29000, altitudeLow1: null, movementDir: 210, movementSpd: 40, validTimeFrom: T - 60, validTimeTo: T + 60, rawAirSigmet: 'x', coords: carre },
        { airSigmetType: 'OUTLOOK', hazard: 'CONVECTIVE', validTimeFrom: T - 60, validTimeTo: T + 60, coords: carre }],
      [{ firName: 'CZUL MONTREAL', hazard: 'TURB', base: 27000, top: 36000, dir: '-', spd: '0', validTimeFrom: T - 60, validTimeTo: T + 60, rawSigmet: 'y', coords: [carre, carre] },
        { firName: 'CZUL MONTREAL', hazard: 'TURB', validTimeFrom: T - 90, validTimeTo: T - 60, coords: carre }],
      [0, 3].map((h) => ({ hazard: 'TURB-HI', geom: 'AREA', severity: 'MOD', base: '160', top: '330', validTime: new Date((T + h * 3600 - 600) * 1000).toISOString(), coords: carre })),
    ], T)!;
    expect(l.map((a) => [a.genre, a.force, a.bas, a.haut, a.vers, a.contours.length])).toEqual([
      ['orage', 'forte', null, 29000, '30', 1], ['turbulence', 'forte', 27000, 36000, null, 2], ['turbulence', 'moderee', 16000, 33000, null, 1],
    ]);
    expect(l[1].origine).toBe('MONTREAL');
    expect(lireAlertes([null, null, null], T)).toBeNull();
  });
  it('garde les rapports qui parlent de turbulence, avec la force la plus grande', () => {
    const l = lireRapports([
      { lat: 45, lon: -73, obsTime: T, fltLvl: 370, acType: 'B738', tbInt1: 'LGT-MOD', tbType1: 'CHOP', rawOb: 'a' },
      { lat: 45, lon: -73, obsTime: T, fltLvl: 0, tbInt1: 'LGT', tbInt2: 'SEV', tbBas2: 160, tbTop2: 260, rawOb: 'b' },
      { lat: 45, lon: -73, obsTime: T, tbInt1: 'NEG', rawOb: 'c' }, { lat: 45, lon: -73, obsTime: T, tbInt1: '', rawOb: 'd' },
    ])!;
    expect(l.map((r) => [r.force, r.pieds, r.bas, r.haut])).toEqual([['moderee', 37000, null, null], ['forte', null, 16000, 26000], [null, null, null, null]]);
  });
  it('passe par le relais, et une panne donne une erreur claire', async () => {
    expect((await banc(() => new Response('non', { status: 500 })).demander('alertes=1')).status).toBe(502);
    expect(await (await banc(() => new Response('[]')).demander('alertes=1')).json()).toEqual([]);
    expect(await (await banc(() => new Response('[]')).demander('rapports=1&lat=46&lon=-74')).json()).toEqual([]);
  });
});
