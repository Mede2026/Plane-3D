import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PointVu } from '../src/carte/chemin';
import { JournalBugs, MesureVitesse, anonyme } from '../src/donnees/bugs';
import { Carnet, type Vu, reunir } from '../src/donnees/carnet';
import { rarete } from '../src/donnees/rares';
import { ecart } from '../src/mouvement/angles';
import { Pistes } from '../src/mouvement/pistes';
import { Relecture } from '../src/mouvement/relecture';
import { enService, placePhoto } from '../src/mouvement/service';
import { soleil } from '../src/mouvement/soleil';

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (c: string) => m.get(c) ?? null, setItem: (c: string, v: string) => void m.set(c, v), removeItem: (c: string) => void m.delete(c) });
  vi.stubGlobal('__VERSION_SITE__', 'essai');
  vi.stubGlobal('innerWidth', 100);
  vi.stubGlobal('innerHeight', 100);
  vi.stubGlobal('devicePixelRatio', 1);
});

describe('journal de bugs', () => {
  it('ne garde ni position, ni courriel, ni suite d’adresse', () => {
    expect(anonyme('Erreur https://a.b/c?lat=45.51&lon=-73.4 à 45.50123,-73.4567 pour moi@ici.ca')).toBe('Erreur https://a.b/c à #,# pour [courriel]');
  });
  it('une panne en boucle ne remplit pas la base', () => {
    const lots: string[] = [];
    const j = new JournalBugs((t) => Boolean(lots.push(t)));
    for (let i = 0; i < 500; i++) j.noter('erreur', 'toujours pareil');
    for (let i = 0; i < 500; i++) j.noter('erreur', `n° ${i}`);
    j.vider();
    expect(lots.flatMap((t) => JSON.parse(t).lignes)).toHaveLength(120);
    j.couper(true);
    j.noter('erreur', 'après');
    j.vider();
    expect(lots).toHaveLength(6);
  });
  it('mesure la vitesse sans compter le temps en arrière-plan', () => {
    const v = new MesureVitesse();
    const contexte = vi.fn(() => ({}));
    for (let t = 1000; t < 20_000; t += 20) v.image(t, contexte);
    v.image(500_000, contexte);
    for (let t = 500_020; t < 529_000; t += 20) v.image(t, contexte);
    expect(contexte).not.toHaveBeenCalled();
    for (let t = 529_000; t < 531_000; t += 20) v.image(t, contexte);
    expect(contexte).toHaveBeenCalledTimes(1);
  });
});

describe('vol revu', () => {
  // Stationné, roule vers l'est, décolle, puis vire à gauche vers le nord.
  const points: PointVu[] = [];
  let [lat, lon, t, h] = [45, -73, 1000, 30];
  const pas = (cap: number, v: number, vz: number, dt: number) => {
    lat += (v * dt * Math.cos((cap * Math.PI) / 180)) / 111_195;
    lon += (v * dt * Math.sin((cap * Math.PI) / 180)) / (111_195 * Math.cos((lat * Math.PI) / 180));
    h += vz * dt;
    t += dt;
    points.push({ t, lat, lon, h, sol: h <= 30 });
  };
  for (let i = 0; i < 6; i++) pas(90 + i * 60, 0.05, 0, 10);
  for (let i = 0; i < 6; i++) pas(90, 40, 0, 6);
  for (let i = 0; i < 12; i++) pas(90, 90, 10, 8);
  for (let i = 0; i < 12; i++) pas(90 - i * 8, 120, 8, 5);
  for (let i = 0; i < 10; i++) pas(0, 150, 0, 15);
  const r = new Relecture(points);

  it('passe par chaque point, sans saut ni recul', () => {
    for (const p of points) {
      const x = r.a(p.t);
      expect(Math.hypot(x.lat - p.lat, x.lon - p.lon) * 111_195).toBeLessThan(0.5);
      expect(x.h).toBeCloseTo(p.h, 3);
    }
    let a = r.a(r.debut);
    for (let s = r.debut + 0.25; s <= r.fin; s += 0.25) {
      const b = r.a(s);
      expect(Math.hypot(b.lat - a.lat, (b.lon - a.lon) * 0.7) * 111_195).toBeLessThan(60);
      if (b.vitesse > 20) expect(Math.abs(ecart(a.cap, b.cap))).toBeLessThan(4);
      expect(b.h).toBeGreaterThan(29.9);
      a = b;
    }
  });
  it('penche du bon bord, reste à plat au sol et commence avant le décollage', () => {
    const vol = points.findIndex((p) => !p.sol);
    expect(r.a(points[vol + 17].t).roulis).toBeLessThan(-5);
    expect(r.a(points[8].t).roulis).toBe(0);
    expect(r.depart).toBeLessThan(points[vol].t);
    // Arrêté, le GPS tremble : l'avion ne tourne pas sur lui-même.
    expect(Math.abs(ecart(r.a(1020).cap, 90))).toBeLessThan(5);
  });
  it('traverse la ligne de changement de date', () => {
    const d = new Relecture([179.8, 179.95, -179.9, -179.75].map((x, i) => ({ t: i * 60, lat: 50, lon: x, h: 10_000, sol: false })));
    for (let s = 0; s < 180; s += 5) expect(Math.abs(ecart(180, d.a(s).lon))).toBeLessThan(0.3);
  });
});

describe('piste en service', () => {
  const pistes = new Pistes();
  // Deux sens : 09 (vers l'est) et 27 (vers l'ouest).
  pistes.poser([[45, -73.02, 45, -73, 45, 0, 0, 30, 30, '09', '27']]);
  const a = { lat: 45, lon: -73.01 };
  it('suit les avions vus, sinon le vent, sinon ne dit rien', () => {
    expect(enService(pistes, a, 0, { de: 280, kt: 12 })?.piste.nom).toBe('27');
    expect(enService(pistes, a, 0, { de: 80, kt: 12 })?.piste.nom).toBe('09');
    expect(enService(pistes, a, 0, { de: 80, kt: 2 })).toBeNull();
    expect(enService(pistes, a, 0, null)).toBeNull();
  });
  it('place la personne avant la piste, le Soleil dans le dos', () => {
    // Midi à Montréal : Soleil au sud.
    const midi = Date.UTC(2026, 5, 21, 17);
    expect(soleil(midi, 45, -73).azimut).toBeGreaterThan(160);
    expect(soleil(midi, 45, -73).azimut).toBeLessThan(210);
    expect(soleil(Date.UTC(2026, 5, 21, 12), 45, -73).azimut).toBeLessThan(100);
    const p = placePhoto(enService(pistes, a, 0, { de: 280, kt: 12 })!.piste, midi);
    expect(p.lat).toBeLessThan(45);
    expect(p.lon).toBeGreaterThan(-73);
    expect(p.soleilDansLeDos).toBe(true);
  });
});

describe('carnet et avions rares', () => {
  const vu = (hex: string, plus: Partial<Vu> = {}): Vu => ({ hex, immatriculation: null, type: null, modele: null, compagnie: null, indicatif: null, photographie: false, vu_le: '2026-01-02T00:00:00Z', ...plus });
  it('réunir garde la première date et la photo', () => {
    const [x] = reunir([vu('aaaaaa')], [vu('aaaaaa', { photographie: true, vu_le: '2025-01-01T00:00:00Z' })]);
    expect(x).toMatchObject({ photographie: true, vu_le: '2025-01-01T00:00:00Z' });
  });
  it('marche sans compte et sans doublon', () => {
    const c = new Carnet();
    c.ajouter(vu('c0635c', { immatriculation: 'C-GLQH' }));
    c.ajouter(vu('c0635c'));
    c.photographier('c0635c', true);
    const suite = new Carnet();
    expect(suite.vus).toHaveLength(1);
    expect(suite.trouver('c0635c')).toMatchObject({ immatriculation: 'C-GLQH', photographie: true });
    suite.effacer('c0635c');
    expect(new Carnet().vus).toHaveLength(0);
  });
  it('un avion militaire est rare', () => {
    expect(rarete({ type: 'C30J', indicatif: 'CFC1', details: { militaire: true } })?.nom).toContain('militaire');
  });
});
