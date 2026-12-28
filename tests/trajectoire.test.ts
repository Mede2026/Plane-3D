import { describe, expect, it } from 'vitest';
import { SANS_DETAILS } from '../src/donnees/source';
import type { Releve } from '../src/donnees/types';
import { Trajectoire, distanceM } from '../src/mouvement/trajectoire';
import { ecart } from '../src/mouvement/angles';

const M_LAT = 111_195;
function releve(p: Partial<Releve> & { s: number }): Releve {
  const { s, ...reste } = p;
  return {
    hex: 'abc123', indicatif: 'TST1', type: 'A320', description: null, immatriculation: null,
    instantMs: s * 1000, lat: 45.5, lon: -73.5, auSol: false, altGpsM: 3000, altPressionM: 3000,
    vitesseMs: 200, route: 0, capVrai: null, monteeMs: 0, roulis: null, details: SANS_DETAILS, ...reste,
  };
}
/** Avion plein nord à 200 m/s. */
const nord = (s: number, plus: Partial<Releve> = {}) => releve({ s, lat: 45.5 + (200 * s) / M_LAT, ...plus });

describe('interpolation', () => {
  it('avance à vitesse constante entre deux points', () => {
    const t = new Trajectoire();
    [0, 2, 4].forEach((s) => t.ajouter(nord(s), 3000, 0));
    for (let ms = 0; ms <= 4000; ms += 250) {
      const e = t.etat(ms)!;
      expect(Math.abs(distanceM(45.5, -73.5, e.lat, e.lon) - ms * 0.2)).toBeLessThan(2);
    }
  });

  it('ignore un point en double ou plus vieux', () => {
    const t = new Trajectoire();
    t.ajouter(nord(2), 3000, 0);
    expect(t.ajouter(nord(2), 3000, 0)).toBe('ignore');
    expect(t.ajouter(nord(1), 3000, 0)).toBe('ignore');
  });

  it('tourne par le nord sans faire un tour complet', () => {
    const t = new Trajectoire();
    t.ajouter(nord(0, { route: 356 }), 3000, 0);
    t.ajouter(nord(2, { route: 4 }), 3000, 0);
    for (let ms = 0; ms <= 2000; ms += 100) expect(Math.abs(ecart(0, t.etat(ms)!.route))).toBeLessThanOrEqual(4.01);
  });

  it('ne fait aucun saut, même après un trou de données', () => {
    const t = new Trajectoire();
    const arrivees = [0, 2, 4, 6, 15, 17, 19, 21].map((s) => ({ s, vu: s * 1000 + 1500 }));
    // Décalage latéral de 120 m après le trou : la prolongation s'est donc trompée.
    const points = arrivees.map((a) => ({ ...a, r: nord(a.s, { lon: a.s > 6 ? -73.5 + 120 / 77_900 : -73.5 }) }));
    let avant: { lat: number; lon: number } | null = null;
    let pire = 0;
    const dt = 1000 / 60;
    for (let horloge = 1500; horloge < 25_000; horloge += dt) {
      const rendu = horloge - 5000;
      while (points.length && points[0].vu <= horloge) t.ajouter(points.shift()!.r, 3000, rendu);
      const e = t.etat(rendu);
      if (e && avant) pire = Math.max(pire, distanceM(avant.lat, avant.lon, e.lat, e.lon));
      if (e) avant = { lat: e.lat, lon: e.lon };
    }
    // 200 m/s à 60 images/s = 3,3 m par image.
    expect(pire).toBeLessThan(6);
  });
});

describe('perte de données', () => {
  it('prolonge avec la vitesse et le cap, puis disparaît', () => {
    const t = new Trajectoire();
    t.ajouter(nord(0, { route: 90 }), 3000, 0);
    const e = t.etat(5000)!;
    expect(distanceM(45.5, -73.5, e.lat, e.lon)).toBeCloseTo(1000, -1);
    expect(e.lon).toBeGreaterThan(-73.5);
    expect(e.visible).toBe(true);
    expect(t.etat(30_000)!.visible).toBe(false);
  });

  it('écarte un point aberrant isolé, mais accepte un vrai déplacement confirmé', () => {
    const t = new Trajectoire();
    t.ajouter(nord(0), 3000, 0);
    t.ajouter(nord(2), 3000, 0);
    expect(t.ajouter(nord(4, { lat: 46.5 }), 3000, 0)).toBe('ignore');
    expect(t.ajouter(nord(6), 3000, 0)).toBe('ajoute');
    expect(t.ajouter(nord(8, { lat: 46.5 }), 3000, 0)).toBe('ignore');
    expect(t.ajouter(nord(10, { lat: 46.5 + 400 / M_LAT }), 3000, 0)).toBe('rupture');
  });

  it('demande une nouvelle trajectoire après un long silence', () => {
    const t = new Trajectoire();
    t.ajouter(nord(0), 3000, 0);
    expect(t.ajouter(nord(90), 3000, 0)).toBe('rupture');
  });
});

describe('attitude', () => {
  it('incline à droite dans un virage à droite et à gauche dans un virage à gauche', () => {
    for (const sens of [1, -1]) {
      const t = new Trajectoire();
      for (let s = 0; s <= 8; s += 2) t.ajouter(nord(s, { route: (360 + sens * s * 1.5) % 360 }), 3000, 0);
      const r = t.etat(4000)!.roulis * sens;
      expect(r).toBeGreaterThan(20); // atan(200 × 1,5°/s ÷ 9,81) ≈ 28°
      expect(r).toBeLessThan(32);
    }
  });
  it('préfère l’inclinaison transmise', () => {
    const t = new Trajectoire();
    t.ajouter(nord(0, { roulis: -12 }), 3000, 0);
    t.ajouter(nord(2, { roulis: -12 }), 3000, 0);
    expect(t.etat(1000)!.roulis).toBeCloseTo(-12);
  });
  it('lève le nez en montée plus qu’en descente', () => {
    const angle = (monteeMs: number) => {
      const t = new Trajectoire();
      t.ajouter(nord(0, { monteeMs }), 3000, 0);
      t.ajouter(nord(2, { monteeMs }), 3000 + 2 * monteeMs, 0);
      return t.etat(1000)!.tangage;
    };
    expect(angle(12)).toBeGreaterThan(angle(0) + 2);
    expect(angle(-12)).toBeLessThan(angle(0) - 2);
  });
  it('est à plat au sol et passe doucement de l’air au sol', () => {
    const t = new Trajectoire();
    t.ajouter(nord(0, { vitesseMs: 70 }), 40, 0);
    t.ajouter(nord(2, { lat: 45.5 + 140 / M_LAT, vitesseMs: 65, auSol: true }), null, 0);
    expect(t.etat(0)!.sol).toBe(0);
    expect(t.etat(1000)!.sol).toBeCloseTo(0.5);
    const e = t.etat(2000)!;
    expect(e.sol).toBe(1);
    expect(e.roulis).toBe(0);
    expect(e.tangage).toBe(0);
  });
});
