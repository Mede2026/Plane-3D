import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SANS_DETAILS } from '../src/donnees/source';
import type { Releve } from '../src/donnees/types';
import { normaliser } from '../src/mouvement/angles';
import { Flotte } from '../src/mouvement/flotte';
import { Horloge } from '../src/mouvement/horloge';
import { type Approche, Pistes, surAxe } from '../src/mouvement/pistes';

const P = new Pistes();
P.poser(JSON.parse(readFileSync('public/pistes.json', 'utf8')));
const piste = (lat: number, lon: number, nom: string) => P.autour(lat, lon, 9000).find((a) => a.nom === nom)!;
const cdg = piste(49.01, 2.55, '26R');
const vol = (a: Approche, avant: number, h: number, plus: Partial<Releve> = {}): Releve => ({
  hex: 'abc123', indicatif: 'AFR46MX', type: 'BCS3', description: null, immatriculation: null, instantMs: 0, ...surAxe(a, avant),
  auSol: false, altGpsM: null, altPressionM: a.alt + h, vitesseMs: 80, route: a.cap, capVrai: null, monteeMs: 10, roulis: null, details: SANS_DETAILS, ...plus,
});

describe('piste de décollage', () => {
  it('reconnaît un décollage de Charles-de-Gaulle, même s’il commence à tourner', () => {
    expect(P.quittee(vol(cdg, cdg.longueur + 1500, 250), cdg.alt + 250)?.nom).toBe('26R');
    expect(P.quittee(vol(cdg, cdg.longueur + 3000, 500, { route: normaliser(cdg.cap + 25) }), cdg.alt + 500)?.cap).toBeCloseTo(cdg.cap, 0);
  });
  it('ne prend pas une arrivée, un survol ou un passage à plat pour un départ', () => {
    expect(P.quittee(vol(cdg, -5000, 260, { monteeMs: -3.6 }), cdg.alt + 260)).toBeNull();
    expect(P.quittee(vol(cdg, cdg.longueur + 1500, 3000), cdg.alt + 3000)).toBeNull();
    expect(P.quittee(vol(cdg, cdg.longueur + 1500, 250, { monteeMs: 0.5 }), cdg.alt + 250)).toBeNull();
    expect(P.quittee(vol(cdg, cdg.longueur + 1500, 250, { route: normaliser(cdg.cap + 180) }), cdg.alt + 250)).toBeNull();
  });
  it('ne devine pas entre deux aéroports voisins (Newark et Teterboro)', () => {
    const teb = piste(40.85, -74.06, '24');
    expect(P.quittee(vol(teb, teb.longueur + 4000, 1400), teb.alt + 1400)).toBeNull();
  });
  it('se souvient du départ en vol et l’oublie au sol', () => {
    const f = new Flotte(() => 0, new Horloge(() => 0));
    f.pistes = P;
    const lot = (t: number, r: Releve) => f.recevoir({ maintenantMs: t, avions: [{ ...r, instantMs: t }] } as Parameters<Flotte['recevoir']>[0]);
    lot(1000, vol(cdg, cdg.longueur + 1500, 250));
    expect(f.decolles.get('abc123')?.nom).toBe('26R');
    lot(20_000, vol(cdg, cdg.longueur + 9000, 2500));
    expect(f.decolles.has('abc123')).toBe(true);
    lot(60_000, vol(cdg, 800, 0, { auSol: true, vitesseMs: 8, monteeMs: 0 }));
    expect(f.decolles.has('abc123')).toBe(false);
  });
});
