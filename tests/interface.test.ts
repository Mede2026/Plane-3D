import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Nettete } from '../src/carte/carte';
import { approche } from '../src/carte/poursuite';
import { regardMin } from '../src/carte/gestes';
import { lireMetar } from '../src/donnees/meteo';
import { SANS_DETAILS } from '../src/donnees/source';
import { opposee } from '../src/interface/aeroport';
import { placer } from '../src/interface/echelle';
import { dureeVol, enDirect } from '../src/interface/fiche';
import { FIABLE_S, marge } from '../src/mouvement/passages';
import type { Etat } from '../src/mouvement/trajectoire';
import { centreZone } from '../supabase/functions/avions/logique';

describe('échelle agrandie', () => {
  it('écarte les noms sans sortir du cadre et garde l’ordre', () => {
    const r = placer([10, 12, 13, 200, 390, 395, 399], 30, 15, 385);
    for (let i = 1; i < r.length; i++) expect(r[i] - r[i - 1]).toBeGreaterThanOrEqual(30);
    expect(r[0]).toBeGreaterThanOrEqual(15);
    expect(r.at(-1)).toBeLessThanOrEqual(385);
  });
});

describe('valeurs en direct', () => {
  const releve = { altPressionM: 900, vitesseMs: 100, route: 10, capVrai: null, monteeMs: -3, details: SANS_DETAILS } as Etat['releve'];
  const etat = { pression: 850, vz: -2.5, vitesse: 95, route: 12, cap: 12, sol: 0, releve } as Etat;
  it('corrige l’altitude avec la pression du jour, sous 18 000 pi seulement', () => {
    expect(enDirect({ etat, pressionHpa: 1003.25 }).altPressionM).toBeCloseTo(850 - 82.3, 0);
    expect(enDirect({ etat: { ...etat, pression: 9000 }, pressionHpa: 1003.25 }).altPressionM).toBe(9000);
    expect(enDirect({ etat, pressionHpa: null })).toMatchObject({ altPressionM: 850, vitesseMs: 95, route: 12, capVrai: null, monteeMs: -2.5 });
  });
  it('lit la pression des bulletins américains et européens', () => {
    expect(lireMetar('CYUL 301700Z 24010KT 15SM OVC030 M03/M08 A2992 RMK SLP135').pressionHpa).toBeCloseTo(1013.2, 0);
    expect(lireMetar('LFPG 301700Z 24010KT 9999 OVC030 03/01 Q0998').pressionHpa).toBe(998);
  });
  it('compte le ralentissement avant l’arrivée', () => {
    expect(dureeVol(22_000, 109)).toBeGreaterThan(22_000 / 109);
    expect(dureeVol(1_000_000, 230) / 60).toBeCloseTo(75, -1);
  });
});

describe('monde entier', () => {
  it('fait le tour de la Terre sans trou', () => {
    expect(centreZone(48.9, 2.4)).toEqual({ lat: 48, lon: 2 });
    expect(centreZone(-33.9, 179.6)).toEqual({ lat: -34, lon: -180 });
    expect(centreZone(-33.9, -179.6)).toEqual({ lat: -34, lon: -180 });
    expect(Object.is(centreZone(0.1, -0.1).lon, 0)).toBe(true);
  });
  it('connaît les aéroports du monde et leurs pistes', () => {
    const l = JSON.parse(readFileSync('public/aeroports.json', 'utf8')) as unknown[][];
    for (const c of ['YUL', 'CDG', 'HND', 'SYD', 'GRU']) expect(l.some((a) => a[1] === c && a[5] === 1), c).toBe(true);
    expect([opposee('24R'), opposee('06'), opposee('18C'), opposee('36')]).toEqual(['06L', '24', '36C', '18']);
  });
});

describe('mobile', () => {
  it('l’approche vers un avion est régulière, sans saut à la fin', () => {
    const d = (k: number) => 128 + (50_000 - 128) * approche(k, 50_000, 128);
    expect([d(0), d(1)].map(Math.round)).toEqual([50_000, 128]);
    // D'une image à l'autre, l'avion ne grossit jamais de plus de 10 %.
    for (let i = 1; i <= 180; i++) expect(d((i - 1) / 180) / d(i / 180)).toBeLessThan(1.1);
  });
  it('l’image redevient nette après un ralentissement, sans clignoter', () => {
    const n = new Nettete(1, 4, 32);
    for (let i = 0; i < 2; i++) n.mesurer(20);
    expect(n.niveau).toBe(2);
    for (let i = 0; i < 4; i++) n.mesurer(60);
    expect(n.niveau).toBe(1);
    // Il peine encore au même niveau : après deux échecs, on n'insiste plus.
    for (let i = 0; i < 2; i++) n.mesurer(20);
    for (let i = 0; i < 40; i++) n.mesurer(60);
    expect(n.niveau).toBe(2);
  });
});

describe('zoom', () => {
  it('ne touche pas à l’inclinaison près du sol, et regarde la Terre depuis l’espace', () => {
    expect(regardMin(100_000)).toBe(0);
    expect(regardMin(20_000_000)).toBe(88);
  });
});

describe('marges de la prochaine photo', () => {
  it('correspondent aux mesures : ±3 s à 30 s, ±15 s à 2 minutes', () => {
    expect([marge(30, 'droit'), marge(120, 'droit')]).toEqual([2, 15]);
    expect(marge(60, 'virage')).toBeGreaterThan(marge(60, 'arrivee'));
    expect(FIABLE_S.virage).toBeLessThan(FIABLE_S.droit);
  });
});
