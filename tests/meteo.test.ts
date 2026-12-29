import { describe, expect, it } from 'vitest';
import { lireMetar, resumer } from '../src/donnees/meteo';

describe('bulletins METAR', () => {
  it('lit un vrai bulletin de Montréal avec pluie et neige', () => {
    const b = lireMetar('CYUL 290318Z 04025G38KT 5SM -RASN FEW009 BKN012 OVC018 01/M00 A2995 RMK SF2SC5SC1 PRESFR SLP145');
    expect(b).toMatchObject({ temperature: 1, ventDe: 40, ventKt: 25, rafalesKt: 38, pluie: 0.35, neige: 0.35, couvert: 1, verglas: false });
    expect(b.visibiliteKm).toBeCloseTo(8.05, 1);
    expect(b.plafondM).toBeCloseTo(366, 0);
  });
  it('lit la pluie verglaçante et le grésil', () => {
    expect(lireMetar('CYHU 290439Z AUTO 03027G40KT 8SM -FZRA OVC011 00/M01 A2987 RMK ICE')).toMatchObject({ verglas: true, pluie: 0.35, neige: 0 });
    expect(lireMetar('CYQB 290400Z 06023G32KT 6SM -SNPL FEW010 M05/M08 A3006')).toMatchObject({ neige: 0.35, pluie: 0, temperature: -5 });
  });
  it('lit les fractions, le ciel clair, les environs et ignore les remarques', () => {
    expect(lireMetar('KBTV 290454Z VRB03KT 1 1/2SM +TSRA BR OVC005 20/19 A2990').visibiliteKm).toBeCloseTo(2.41, 2);
    expect(lireMetar('KBTV 290454Z VRB03KT 1 1/2SM +TSRA BR OVC005 20/19 A2990')).toMatchObject({ orage: true, pluie: 1, ventDe: null });
    expect(lireMetar('CYUL 011200Z 00000KT 15SM VCSH SKC 22/10 A3010 RMK RA PAST HR')).toMatchObject({ pluie: 0, couvert: 0, ventKt: 0 });
    expect(lireMetar('CYUL 011200Z 27010KT 1/4SM FG VV001 02/02 A3010')).toMatchObject({ brouillard: true, couvert: 1 });
  });
  it('fait un résumé clair', () => {
    const b = { ...lireMetar('CYUL 290318Z 04025G38KT 5SM -RASN OVC018 01/M00 A2995'), aeroport: 'CYUL', lat: 0, lon: 0, quandMs: 0 };
    expect(resumer(b)).toContain('CYUL · 1 °C · pluie faible et neige faible · vent 46, rafales 70 km/h');
  });
});
