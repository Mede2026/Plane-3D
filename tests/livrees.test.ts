import { describe, expect, it } from 'vitest';
import { LIVREES, choisirLivree } from '../src/carte/livrees';
import MESURES from '../src/carte/peinture.json';
import { rarete } from '../src/donnees/rares';

describe('couleurs des compagnies', () => {
  it('reconnaît la compagnie et ses filiales', () => {
    expect(choisirLivree('ACA871')?.nom).toBe('Air Canada');
    expect(choisirLivree('JZA215')).toBe(LIVREES.ACA);
    expect(choisirLivree('N123AB')).toBeNull();
    expect(choisirLivree('CGMPQ')).toBeNull();
    expect(choisirLivree(null)).toBeNull();
  });
  it('n’a que des couleurs valides', () => {
    for (const l of Object.values(LIVREES)) for (const c of [l.corps, l.queue, l.queue2, l.ventre, l.arriere, l.moteurs, l.anneaux]) if (c) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('a des mesures plausibles pour chaque modèle', () => {
    for (const [bas, haut, rayon, nez, arriere, sommet] of Object.values(MESURES)) {
      expect(haut).toBeGreaterThan(bas + 1);
      expect(sommet).toBeGreaterThan(haut);
      expect(nez).toBeGreaterThan(0);
      expect(arriere).toBeLessThan(0);
      expect(rayon).toBeGreaterThan(1);
    }
  });
});
describe('avions rares', () => {
  it('signale un A380 mais pas un A320', () => {
    expect(rarete({ type: 'A388', indicatif: 'UAE201' })?.nom).toBe('Airbus A380');
    expect(rarete({ type: 'A320', indicatif: 'ACA1' })).toBeNull();
    expect(rarete({ type: null, indicatif: 'AF1' })).not.toBeNull();
  });
});
