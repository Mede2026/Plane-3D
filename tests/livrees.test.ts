import { describe, expect, it } from 'vitest';
import { LIVREES, choisirLivree } from '../src/carte/livrees';
import { encre } from '../src/carte/peinture';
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
describe('modèles peints', () => {
  it('chaque avion a sa planche d’images, ses zones et la place de son immatriculation', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    for (const serie of ['leger', 'detaille']) for (const f of readdirSync(`public/models/${serie}`)) {
      const b = readFileSync(`public/models/${serie}/${f}`);
      const g = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
      expect(g.images.length, f).toBe(2);
      // Une pièce sans zone perdrait sa peinture.
      for (const m of g.meshes) for (const p of m.primitives) expect(p.attributes, f).toHaveProperty('_ZONE');
      expect(b.length, f).toBeLessThan(2_500_000);
    }
    for (const [nom, m] of Object.entries(MESURES)) {
      expect(m, nom).toHaveLength(11);
      expect(m[9], nom).toBeLessThan(0);
      expect(m[9], nom).toBeGreaterThan(m[4]);
    }
  });
  it('écrit le nom dans une couleur lisible', () => {
    expect(encre('#f4f5f6', ['#101113'])).toBe('#101113');
    expect(encre('#f4f5f6', ['#f4f5f6', '#0a2360'])).toBe('#0a2360');
    expect(encre('#00a1e4', ['#00a1e4'])).toBe('#f4f5f6');
    expect(encre('#4d148c', [])).toBe('#f4f5f6');
  });
});
describe('avions rares', () => {
  it('signale un A380 mais pas un A320', () => {
    expect(rarete({ type: 'A388', indicatif: 'UAE201' })?.nom).toBe('Airbus A380');
    expect(rarete({ type: 'A320', indicatif: 'ACA1' })).toBeNull();
    expect(rarete({ type: null, indicatif: 'AF1' })).not.toBeNull();
  });
});
