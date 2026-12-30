import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATALOGUE, choisirModele } from '../src/carte/modeles';
import { Phases, type Situation } from '../src/mouvement/phases';
import { hauteurSoleil, nuit } from '../src/mouvement/soleil';

const avion = (type: string | null, indicatif: string | null = null, categorie: string | null = null) => ({ type, indicatif, details: { categorie } });

describe('choix du modèle 3D', () => {
  it('trouve le bon fichier pour les avions vus à Montréal', () => {
    for (const [t, f] of [['A20N', 'a320neo'], ['B38M', 'b737-max8'], ['DH8D', 'dash8-q400'], ['BCS3', 'a220-300'], ['CRJ9', 'crj900'], ['B77L', 'b777-200lr'], ['E75L', 'e175']]) {
      expect(choisirModele(avion(t))).toEqual({ fichier: f, exact: true });
    }
  });
  it('distingue les cargos, et avoue quand le modèle est seulement semblable', () => {
    expect(choisirModele(avion('B763', 'CJT912'))?.fichier).toBe('b767-300f');
    expect(choisirModele(avion('B763', 'ACA912'))?.fichier).toBe('b767-300er');
    expect(choisirModele(avion('C68A'))).toEqual({ fichier: 'challenger350', exact: false });
    expect(choisirModele(avion('ZZZZ', null, 'A5'))?.exact).toBe(false);
  });
  it('n’invente pas de modèle pour un petit avion', () => {
    expect(choisirModele(avion('C172', null, 'A1'))).toBeNull();
    expect(choisirModele(avion(null))).toBeNull();
  });
  it('a les deux séries complètes et tous les fichiers cités', async () => {
    const source = (await import('node:fs')).readFileSync('src/carte/modeles.ts', 'utf8');
    for (const s of ['leger', 'detaille']) {
      expect(readdirSync(`public/models/${s}`).map((f) => f.replace('.glb', '')).sort()).toEqual(Object.keys(CATALOGUE).sort());
    }
    const cites = [...source.matchAll(/'((?:[abe]\d{3}|atr|crj|md|dash|beluga|challenger|global|c919)[\w-]*)'/g)].map((m) => m[1]);
    expect(cites.length).toBeGreaterThan(80);
    for (const f of cites) expect(existsSync(`public/models/leger/${f}.glb`), f).toBe(true);
  });
});

/** Rejoue un vol image par image. */
function jouer(p: Phases, duree: number, s: Situation | ((t: number) => Situation), voir?: (t: number) => void): void {
  for (let t = 0; t < duree; t += 0.1) {
    p.avancer(typeof s === 'function' ? s(t) : s, 0.1);
    voir?.(t);
  }
}
const base: Situation = { sol: 0, hauteur: 5000, vitesse: 200, montee: 0, nuit: 0 };
const auSol: Situation = { ...base, sol: 1, hauteur: 0, vitesse: 0 };

describe('phases de vol', () => {
  it('en croisière : tout est rentré, les ailes sont fléchies', () => {
    const p = new Phases(0.6, 9.5);
    const c = p.avancer(base, 0.1);
    expect([c.train, c.volets, c.suspension, c.flexion, c.aerofreins, c.inverseurs, c.portes]).toEqual([0, 0, 0, 1, 0, 0, 0]);
  });
  it('atterrit : train et volets avant le sol, un seul contact, freins puis roulage', () => {
    const p = new Phases(0.6, 9.5);
    jouer(p, 1, { ...base, hauteur: 1400, vitesse: 110, montee: -4 });
    expect(p.c.train).toBe(0);
    jouer(p, 100, (t) => ({ ...base, hauteur: 400 - t * 4, vitesse: 70, montee: -4 }));
    expect([p.c.train, p.c.volets, p.c.arrondi, p.c.phares]).toEqual([1, 1, 1, 1]);
    let contacts = 0;
    let pireInverseurs = 0;
    jouer(p, 60, (t) => ({ ...auSol, vitesse: Math.max(6, 68 - 2 * t) }), () => {
      contacts += Number(p.contact);
      pireInverseurs = Math.max(pireInverseurs, p.c.inverseurs);
    });
    expect(contacts).toBe(1);
    expect(pireInverseurs).toBe(1);
    expect([p.c.aerofreins, p.c.inverseurs, p.c.volets, p.c.suspension, p.c.arrondi]).toEqual([0, 0, 0, 1, 0]);
  });
  it('sort les volets par étapes, et tout est prêt à 1 000 pi', () => {
    const p = new Phases(0.6, 9.5);
    const volets: Record<number, number> = {};
    let train = 0;
    // Pente de 3° depuis 1 800 m, en ralentissant comme un vrai A320, avec un palier à 900 m.
    jouer(p, 30, { ...base, hauteur: 2600, vitesse: 120, montee: -5 });
    let h = 1800;
    jouer(p, 460, () => {
      const palier = h < 905 && h > 895 && train === 0 && !volets[-1];
      if (palier) volets[-1] = 1;
      const vitesse = Math.max(70, Math.min(118, 72 + (h - 400) * 0.036));
      h = Math.max(20, h - 0.4);
      return { ...base, hauteur: h, vitesse, montee: palier ? 0 : -4 };
    }, () => {
      volets[Math.round(h / 100) * 100] ??= p.c.volets;
      if (h > 640) expect(p.c.train).toBe(0);
      if (h < 305) expect([p.c.train, p.c.volets]).toEqual([1, 1]);
      train = p.c.train;
    });
    expect([volets[1400], volets[1000]].map((v) => v.toFixed(1))).toEqual(['0.2', '0.4']);
  });
  it('garde les volets rentrés en vol bas et rapide', () => {
    const p = new Phases(0.6, 9.5);
    jouer(p, 40, { ...base, hauteur: 500, vitesse: 140 });
    expect([p.c.train, p.c.volets]).toEqual([0, 0]);
  });
  it('après une escale rapide, ne freine pas au décollage suivant', () => {
    const p = new Phases(0.6, 9.5);
    jouer(p, 1, { ...base, hauteur: 50, vitesse: 70, montee: -4 });
    jouer(p, 40, (t) => ({ ...auSol, vitesse: Math.max(6, 68 - 2 * t) }));
    jouer(p, 30, (t) => ({ ...auSol, vitesse: 6 + 2 * t }), () => expect(p.c.inverseurs + p.c.aerofreins).toBe(0));
  });
  it('démarre une seule fois, puis passe aux moteurs en marche', () => {
    const p = new Phases(0.6, 9.5);
    jouer(p, 5, auSol);
    expect(p.c.moteurs).toBe('arret');
    const suite: string[] = [];
    jouer(p, 20, { ...auSol, vitesse: 3 }, () => suite.at(-1) !== p.c.moteurs && suite.push(p.c.moteurs));
    expect(suite).toEqual(['demarrage', 'marche']);
  });
  it('rentre le train après le décollage et garde les volets un moment', () => {
    const p = new Phases(0.6, 9.5);
    jouer(p, 10, { ...auSol, vitesse: 40 });
    jouer(p, 10, (t) => ({ ...base, hauteur: 60 + t * 12, vitesse: 80, montee: 12 }));
    expect(p.c.train).toBe(0);
    expect(p.c.volets).toBeCloseTo(0.4);
    jouer(p, 10, { ...base, hauteur: 800, vitesse: 110, montee: 12 });
    expect(p.c.volets).toBe(0);
  });
  it('allume les hublots la nuit seulement', () => {
    expect(new Phases(0.6, 9.5).avancer({ ...base, nuit: 1 }, 0.1).hublots).toBe(1);
    expect(new Phases(0.6, 9.5).avancer(base, 0.1).hublots).toBe(0);
  });
});

describe('Soleil', () => {
  it('est haut à midi en juin et couché à minuit, à Montréal', () => {
    expect(hauteurSoleil(Date.UTC(2026, 5, 21, 16, 56), 45.5, -73.5)).toBeCloseTo(67.9, 0);
    expect(hauteurSoleil(Date.UTC(2026, 11, 21, 16, 52), 45.5, -73.5)).toBeCloseTo(21.1, 0);
    expect(nuit(hauteurSoleil(Date.UTC(2026, 11, 21, 5, 0), 45.5, -73.5))).toBe(1);
    expect(nuit(hauteurSoleil(Date.UTC(2026, 11, 21, 17, 0), 45.5, -73.5))).toBe(0);
  });
});
