import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Interrogation, type Statut, attenteApresErreur } from '../src/donnees/interrogation';
import { ErreurSource, lireReponse } from '../src/donnees/source';
import { Demo } from '../src/donnees/demo';
import { Flotte } from '../src/mouvement/flotte';
import { Horloge } from '../src/mouvement/horloge';
import { distanceM } from '../src/mouvement/trajectoire';

// Extraits de vraies réponses d'adsb.fi (28 décembre 2026).
const VRAI = {
  now: 1798483600000,
  ac: [
    { hex: 'c0193b', flight: 'ACA321  ', r: 'C-FJOK', t: 'A321', desc: 'AIRBUS A-321', alt_baro: 27175, alt_geom: 27025, gs: 407.1, track: 281.48, roll: -1.93, true_heading: 274.64, baro_rate: 1344, lat: 45.901763, lon: -75.81459, seen_pos: 0.297 },
    { hex: 'a1f39a', flight: 'CNS119  ', r: 'N225AF', t: 'PC24', alt_baro: 'ground' as const, alt_geom: 250, gs: 9.2, true_heading: 180, lat: 44.472233, lon: -73.153888, seen_pos: 27.948 },
    { hex: 'sans-position', flight: 'X' },
  ],
};

describe('lecture d’adsb.fi', () => {
  const lot = lireReponse(VRAI);
  it('convertit les unités et tient compte de l’âge', () => {
    const a = lot.avions[0];
    expect(a.indicatif).toBe('ACA321');
    expect(a.altPressionM).toBeCloseTo(8282.9, 1);
    expect(a.vitesseMs).toBeCloseTo(209.4, 1);
    expect(a.monteeMs).toBeCloseTo(6.83, 2);
    expect(a.instantMs).toBeCloseTo(1798483599703);
  });
  it('reconnaît un avion au sol et laisse vide ce qui manque', () => {
    const a = lot.avions[1];
    expect(a.auSol).toBe(true);
    expect(a.altPressionM).toBeNull();
    expect(a.route).toBeNull();
    expect(a.monteeMs).toBeNull();
  });
  it('ignore un avion sans position et refuse une réponse illisible', () => {
    expect(lot.avions).toHaveLength(2);
    expect(() => lireReponse({} as never)).toThrow(ErreurSource);
  });
});

describe('rythme des requêtes', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('demande aux 2 secondes, puis s’arrête et reprend sans dépasser la limite', async () => {
    const charger = vi.fn(async () => ({ maintenantMs: 0, avions: [] }));
    const i = new Interrogation(charger, () => {}, () => {});
    i.demarrer();
    await vi.advanceTimersByTimeAsync(4100);
    expect(charger).toHaveBeenCalledTimes(3);
    for (let n = 0; n < 5; n++) {
      i.arreter();
      i.demarrer();
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(charger).toHaveBeenCalledTimes(3);
    i.arreter();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(charger).toHaveBeenCalledTimes(3);
  });

  it('ralentit après une erreur et respecte le code 429', async () => {
    expect([1, 2, 3, 9].map((n) => attenteApresErreur(n, 500, null))).toEqual([4000, 8000, 16000, 60000]);
    expect(attenteApresErreur(1, 429, null)).toBe(15_000);
    expect(attenteApresErreur(1, 429, 40_000)).toBe(40_000);
    const statuts: Statut[] = [];
    const charger = vi.fn(async () => { throw new ErreurSource('x', 429); });
    const i = new Interrogation(charger, () => {}, (s) => statuts.push(s));
    i.demarrer();
    await vi.advanceTimersByTimeAsync(14_900);
    expect(charger).toHaveBeenCalledTimes(1);
    expect(statuts.at(-1)).toMatchObject({ etat: 'erreur', code: 429 });
    await vi.advanceTimersByTimeAsync(200);
    expect(charger).toHaveBeenCalledTimes(2);
  });

  it('abandonne une réponse qui n’arrive jamais', async () => {
    const statuts: Statut[] = [];
    const i = new Interrogation(
      (signal) => new Promise((_, non) => signal.addEventListener('abort', () => non(new Error('stop')))),
      () => {}, (s) => statuts.push(s),
    );
    i.demarrer();
    await vi.advanceTimersByTimeAsync(10_100);
    expect(statuts.at(-1)).toMatchObject({ etat: 'erreur' });
  });
});

describe('flotte', () => {
  it('corrige l’altitude GPS avec le géoïde', () => {
    const f = new Flotte(() => -32, new Horloge(() => VRAI.now + 1000));
    f.recevoir(lireReponse(VRAI));
    f.avancer(0.016);
    const alt = f.trouver('c0193b')!.traj.etat(VRAI.now - 297)!.alt;
    expect(alt).toBeCloseTo(27025 * 0.3048 + 32, 1);
    expect(f.trouver('a1f39a')!.traj.etat(VRAI.now)!.sol).toBe(1);
  });

  it('5 minutes de démo à 60 images/s : aucun saut visible', () => {
    let t = 1_800_000_000_000;
    const demo = new Demo(() => t);
    const f = new Flotte(() => -32, new Horloge(() => t));
    const dt = 1 / 60;
    const avant = new Map<number, { lat: number; lon: number; alt: number; sol: number }>();
    let pireH = 0;
    let pireV = 0;
    let vus = 0;
    for (let n = 0; n < 60 * 300; n++) {
      if (n % 120 === 0) f.recevoir(demo.lire());
      f.avancer(dt);
      for (const a of f.avions.values()) {
        if (!a.etat || a.opacite === 0) { avant.delete(a.id); continue; }
        const p = avant.get(a.id);
        if (p) {
          vus++;
          pireH = Math.max(pireH, distanceM(p.lat, p.lon, a.etat.lat, a.etat.lon));
          if (p.sol === 0 && a.etat.sol === 0) pireV = Math.max(pireV, Math.abs(a.etat.alt - p.alt));
        }
        avant.set(a.id, { lat: a.etat.lat, lon: a.etat.lon, alt: a.etat.alt, sol: a.etat.sol });
      }
      t += dt * 1000;
    }
    expect(vus).toBeGreaterThan(400_000);
    expect(pireH).toBeLessThan(6); // croisière à 490 noeuds : 4,2 m par image
    expect(pireV).toBeLessThan(0.5);
  }, 30_000);
});
