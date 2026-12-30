import { describe, expect, it } from 'vitest';
import { choisirTrajet } from '../src/donnees/infos';
import { SANS_DETAILS } from '../src/donnees/source';
import type { Releve } from '../src/donnees/types';
import { prevoir, situer } from '../src/mouvement/passages';

const ICI = { lat: 45.5, lon: -73.5 };
const M_LAT = 111_195;
const avion = (p: Partial<Releve>): Releve => ({
  hex: 'abc123', indicatif: 'TST1', type: null, description: null, immatriculation: null, instantMs: 1_000_000,
  lat: 45.5 - 20_000 / M_LAT, lon: -73.5, auSol: false, altGpsM: null, altPressionM: null, vitesseMs: 200, route: 0,
  capVrai: null, monteeMs: 0, roulis: null, details: SANS_DETAILS, ...p,
});

describe('passage à photographier', () => {
  it('donne l’heure exacte d’un passage à la verticale', () => {
    // 20 km à 200 m/s = 100 s, comptées à partir de l'âge réel de la position.
    const p = prevoir(avion({}), { alt: 3000, virage: 0 }, ICI, 0, 1_003_000)!;
    expect(p.quandMs).toBeCloseTo(1_100_000, -1);
    expect(p.hauteurDeg).toBeCloseTo(90, 0);
    expect(p.distanceM).toBeCloseTo(3000, 0);
  });
  it('indique de quel côté regarder', () => {
    const lon = -73.5 + 3000 / (M_LAT * Math.cos((45.5 * Math.PI) / 180));
    const p = prevoir(avion({ lon }), { alt: 3000, virage: 0 }, ICI, 0, 1_000_000)!;
    expect(p.directionDeg).toBeCloseTo(90, 0);
    expect(p.hauteurDeg).toBeCloseTo(45, 0);
  });
  it('ignore un avion qui s’éloigne, au sol, trop bas ou trop loin', () => {
    expect(prevoir(avion({ route: 180 }), { alt: 3000, virage: 0 }, ICI, 0, 1_000_000)).toBeNull();
    expect(prevoir(avion({ auSol: true }), { alt: 0, virage: 0 }, ICI, 0, 1_000_000)).toBeNull();
    expect(prevoir(avion({ lon: -73.3 }), { alt: 1000, virage: 0 }, ICI, 0, 1_000_000)).toBeNull();
    expect(prevoir(avion({ lat: 40 }), { alt: 3000, virage: 0 }, ICI, 0, 1_000_000)).toBeNull();
  });
  it('est moins sûr de lui quand l’avion tourne ou est loin', () => {
    const droit = prevoir(avion({}), { alt: 3000, virage: 0 }, ICI, 0, 1_000_000)!;
    const tourne = prevoir(avion({}), { alt: 3000, virage: 1.2 }, ICI, 0, 1_000_000)!;
    expect(tourne.margeS).toBeGreaterThan(droit.margeS);
  });
});

describe('choix du trajet', () => {
  const ap = (code: string, lat: number, lon: number) => ({ code, ville: code, lat, lon });
  const [BUF, EWR, ORD, YQB] = [ap('BUF', 42.94, -78.73), ap('EWR', 40.69, -74.17), ap('ORD', 41.98, -87.9), ap('YQB', 46.79, -71.39)];
  it('écarte un trajet qui ne passe pas par ici (cas réel de RPA3434)', () => {
    const t = choisirTrajet([{ de: BUF, a: EWR, source: 'x' }, { de: ORD, a: YQB, source: 'y' }], { lat: 45.7, lon: -74 });
    expect(t?.a.code).toBe('YQB');
    expect(choisirTrajet([{ de: BUF, a: EWR, source: 'x' }], { lat: 45.7, lon: -74 })).toBeNull();
  });
  it('refuse un départ de YUL quand l’avion y atterrit (cas réel de JZA636)', () => {
    const t = [{ de: ap('YUL', 45.47, -73.74), a: ap('LGA', 40.78, -73.87), source: 'x' }];
    const ici = { lat: 45.4, lon: -73.84 };
    expect(choisirTrajet(t, { ...ici, monteeMs: -4 })).toBeNull();
    expect(choisirTrajet(t, { ...ici, monteeMs: 8 })?.a.code).toBe('LGA');
  });
});

describe('situer', () => {
  it('donne la distance et le côté où se trouve l’avion maintenant', () => {
    const moi = { lat: 45.5, lon: -73.5 };
    const nord = situer(moi, { lat: 45.6, lon: -73.5 });
    expect(nord.distanceM / 1000).toBeCloseTo(11.1, 1);
    expect(nord.directionDeg).toBeCloseTo(0);
    expect(situer(moi, { lat: 45.5, lon: -73.6 }).directionDeg).toBeCloseTo(270);
  });
});
