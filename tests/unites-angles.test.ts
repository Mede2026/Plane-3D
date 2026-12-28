import { describe, expect, it } from 'vitest';
import { ecart, melangerAngles, normaliser } from '../src/mouvement/angles';
import * as u from '../src/mouvement/unites';

describe('unités', () => {
  it('convertit les pieds, les noeuds et les pieds/minute', () => {
    expect(u.piedsVersMetres(35000)).toBeCloseTo(10668);
    expect(u.noeudsVersMs(450)).toBeCloseTo(231.5);
    expect(u.msVersKmh(u.noeudsVersMs(100))).toBeCloseTo(185.2);
    expect(u.piedsMinVersMs(1000)).toBeCloseTo(5.08);
  });
  it('fait l’aller-retour sans perte', () => {
    expect(u.metresVersPieds(u.piedsVersMetres(1234))).toBeCloseTo(1234);
    expect(u.msVersNoeuds(u.noeudsVersMs(87))).toBeCloseTo(87);
    expect(u.msVersPiedsMin(u.piedsMinVersMs(-640))).toBeCloseTo(-640);
  });
});

describe('passage de 359° à 0°', () => {
  it('prend le plus court chemin', () => {
    expect(ecart(359, 1)).toBe(2);
    expect(ecart(1, 359)).toBe(-2);
    expect(ecart(10, 200)).toBe(-170);
  });
  it('interpole en traversant le nord', () => {
    expect(melangerAngles(359, 1, 0.5)).toBeCloseTo(0);
    expect(melangerAngles(1, 359, 0.75)).toBeCloseTo(359.5);
    expect(melangerAngles(350, 20, 0.5)).toBeCloseTo(5);
  });
  it('reste entre 0 et 360', () => {
    expect(normaliser(360)).toBe(0);
    expect(normaliser(-1)).toBe(359);
    expect(normaliser(-1e-15)).toBeLessThan(360);
  });
});
