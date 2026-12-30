import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tourneLeDos } from '../src/donnees/infos';
import { SANS_DETAILS } from '../src/donnees/source';
import type { Releve } from '../src/donnees/types';
import { ecart } from '../src/mouvement/angles';
import { type Pas, rayonVirage, rejoindre, relier } from '../src/mouvement/chemins';
import { Flotte } from '../src/mouvement/flotte';
import { Horloge } from '../src/mouvement/horloge';
import { prevoir, prolongerChemin } from '../src/mouvement/passages';
import { type Approche, Pistes, altPiste, relatif, surAxe } from '../src/mouvement/pistes';

const pistes = () => {
  const p = new Pistes();
  p.poser(JSON.parse(readFileSync('public/pistes.json', 'utf8')));
  return p;
};
const P = pistes();
const yul = P.autour(45.47, -73.74, 6000).find((a) => a.nom === '24R')!;
const releve = (a: Approche, avant: number, cote: number, plus: Partial<Releve> = {}): Releve => ({
  hex: 'abc123', indicatif: 'TST1', type: 'A320', description: null, immatriculation: null, instantMs: 0, ...surAxe(a, avant, cote),
  auSol: false, altGpsM: a.alt + (300 - avant) * 0.0524, altPressionM: null, vitesseMs: 70, route: a.cap, capVrai: null, monteeMs: -3.7, roulis: null, details: SANS_DETAILS, ...plus,
});

/** Aucun demi-tour sur place : le cap change au rythme permis par le rayon. */
function volable(l: Pas[], r: number): void {
  for (let i = 1; i < l.length; i++) {
    const d = Math.hypot(l[i].x - l[i - 1].x, l[i].y - l[i - 1].y);
    expect(Math.abs(ecart(l[i - 1].cap, l[i].cap)) * (Math.PI / 180)).toBeLessThanOrEqual((d / r) * 1.01 + 0.002);
  }
}

describe('chemins volables', () => {
  it('relie deux points sans jamais tourner trop serré', () => {
    for (let n = 0; n < 200; n++) {
      const h = (k: number) => ((Math.sin(n * 12.9 + k * 78.2) * 43758.5) % 1 + 1) % 1;
      const a = { x: (h(1) - 0.5) * 60_000, y: (h(2) - 0.5) * 60_000, cap: h(3) * 360 };
      const b = { x: 0, y: 0, cap: h(4) * 360 };
      const l = relier(a, b, 2000, 300);
      expect(Math.hypot(l.at(-1)!.x, l.at(-1)!.y)).toBeLessThan(1);
      expect(Math.abs(ecart(l.at(-1)!.cap, b.cap))).toBeLessThan(0.1);
      volable(l, 2000);
      const m = rejoindre(a, { x: 0, y: 0 }, 2000, 300);
      expect(Math.hypot(m.at(-1)!.x, m.at(-1)!.y)).toBeLessThan(1);
      volable(m, 2000);
    }
  });
  it('un avion qui tourne à droite continue à droite, et l’inverse', () => {
    for (const sens of [1, -1]) for (const cap of [160, 180, 200]) {
      const a = { x: 0, y: 0, cap };
      for (const l of [rejoindre(a, { x: 0, y: 60_000 }, 2000, 300, sens), relier(a, { x: 0, y: 60_000, cap: 0 }, 2000, 300, sens)]) {
        expect(ecart(l[0].cap, l[2].cap) * sens).toBeGreaterThan(0);
        expect(l.at(-1)!.y).toBeCloseTo(60_000, -1);
        volable(l, 2000);
      }
    }
    // Un petit dépassement ne fait pas faire un tour complet.
    expect(rejoindre({ x: 0, y: 0, cap: 5 }, { x: 0, y: 60_000 }, 2000, 300, 1).at(-1)!.y).toBeCloseTo(60_000, -1);
    expect(rejoindre({ x: 0, y: 0, cap: 5 }, { x: 0, y: 60_000 }, 2000, 300, 1).length).toBeLessThan(220);
  });
  it('à 750 km/h, un demi-tour prend plus de 25 km', () => expect(Math.PI * rayonVirage(209)).toBeGreaterThan(25_000));
  it('refuse une destination derrière l’avion (cas réel de ASP642)', () => {
    const t = { de: { code: 'BOS', ville: '', lat: 42.36, lon: -71.01 }, a: { code: 'YOW', ville: '', lat: 45.32, lon: -75.67 }, source: 'x' };
    const ici = { lat: 45.5, lon: -73.52 };
    expect(tourneLeDos(t, { ...ici, route: 79 })).toBe(true);
    expect(tourneLeDos(t, { ...ici, route: 280 })).toBe(false);
  });
});

describe('pistes', () => {
  it('connaît les pistes de Montréal, dans les deux sens', () => {
    expect(P.autour(45.47, -73.74, 6000).map((a) => a.nom).sort()).toEqual(['06L', '06R', '24L', '24R']);
    expect(yul.longueur).toBeGreaterThan(3200);
    const p = relatif(yul, ...(Object.values(surAxe(yul, -5000, 40)) as [number, number]));
    expect([Math.round(p.avant), Math.round(p.cote)]).toEqual([-5000, 40]);
  });
  it('reconnaît la finale, et choisit entre deux pistes parallèles', () => {
    expect(P.finale(releve(yul, -8000, 0), yul.alt + 435)?.nom).toBe('24R');
    expect(P.finale(releve(yul, -8000, 0, { route: yul.cap + 40 }), yul.alt + 435)).toBeNull();
    expect(P.finale(releve(yul, -8000, 0), 3000)).toBeNull();
  });
});

describe('atterrissage', () => {
  /** Rejoue une approche ; le signal se perd à `coupe` mètres du seuil. */
  function rejouer(coupe: number, erreurAlt: number) {
    let t = 0;
    const f = new Flotte(() => 0, new Horloge(() => t));
    f.pistes = P;
    const vus: { t: number; avant: number; h: number; cote: number; sol: number; v: number; visible: boolean; estime: boolean }[] = [];
    let recu = -1e9;
    for (t = 0; t < 260_000; t += 50) {
      const avant = -6000 + 70 * (t / 1000);
      if (t - recu >= 2000 && avant < coupe) {
        recu = t;
        const h = Math.max(0, (300 - avant) * 0.0524);
        f.recevoir({ maintenantMs: t, avions: [releve(yul, avant, 25, { instantMs: t, altGpsM: yul.alt + h + erreurAlt, monteeMs: h ? -3.7 : 0 })] });
      }
      f.avancer(0.05);
      const e = f.trouver('abc123')?.etat;
      if (!e) continue;
      const p = relatif(yul, e.lat, e.lon);
      vus.push({ t, avant: p.avant, cote: p.cote, h: e.alt - altPiste(yul, p.avant), sol: e.sol, v: e.vitesse, visible: e.visible, estime: e.estime });
    }
    return vus;
  }
  it('se pose et freine sur la piste même si le signal se perd en finale', () => {
    const l = rejouer(-2500, 0);
    const touche = l.find((e) => e.sol === 1)!;
    expect(touche.avant).toBeGreaterThan(50);
    expect(touche.avant).toBeLessThan(900);
    expect(touche.visible).toBe(true);
    const fin = l.filter((e) => e.visible).at(-1)!;
    expect(fin.v).toBeLessThan(9);
    expect(fin.avant).toBeLessThan(yul.longueur);
    expect(Math.abs(fin.cote)).toBeLessThan(5);
    expect(l.some((e) => e.estime)).toBe(true);
    // Jamais de saut ni de palier : la hauteur baisse toujours.
    for (let i = 1; i < l.length; i++) {
      expect(l[i].h).toBeLessThan(l[i - 1].h + 0.3);
      expect(Math.abs(l[i].avant - l[i - 1].avant)).toBeLessThan(6);
    }
  });
  it('ne flotte pas au-dessus de la piste quand l’altitude GPS se trompe de 12 m', () => {
    const l = rejouer(0, 12);
    const seuil = l.find((e) => e.avant > 0)!;
    expect(seuil.h).toBeLessThan(20);
    expect(l.find((e) => e.sol === 1)!.avant).toBeLessThan(900);
  });
});

describe('prochaine photo : virages et arrivées', () => {
  it('suit le virage jusqu’au cap choisi par le pilote', () => {
    const r = releve(yul, -30_000, 20_000, { route: 0, vitesseMs: 120, monteeMs: 0, details: { ...SANS_DETAILS, capChoisi: 104 } });
    const c = prolongerChemin(r, { alt: 3000, virage: 2, declinaison: -14 }, 120)!;
    const [a, b] = c.etapes.slice(-2);
    expect(c.maniere).toBe('virage');
    expect(Math.atan2((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * (180 / Math.PI)).toBeCloseTo(90, 0);
  });
  it('sur la rive sud : prévoit le virage vers la piste utilisée par les autres', () => {
    const p = pistes();
    const a = p.autour(45.47, -73.74, 6000).find((x) => x.nom === '24R')!;
    // Vent arrière, puis base : il vole vers l'axe de la piste, à 14 km du seuil.
    const base = releve(a, -14_000, -9_000, { route: a.cap + 90, vitesseMs: 90, monteeMs: -4, hex: 'def456' });
    const lieu = surAxe(a, -8_000, 0);
    const contexte = { alt: a.alt + 900, virage: 0, pistes: p };
    expect(prevoir(base, contexte, lieu, 20, 0)?.maniere).not.toBe('arrivee');
    p.observer(releve(a, -6000, 0), a.alt + 330);
    const vu = prevoir(base, contexte, lieu, 20, 0)!;
    expect([vu.maniere, vu.piste]).toEqual(['arrivee', '24R']);
    expect(vu.distanceM).toBeLessThan(700);
    expect(vu.quandMs / 1000).toBeGreaterThan(140);
    expect(vu.quandMs / 1000).toBeLessThan(200);
  });
});
