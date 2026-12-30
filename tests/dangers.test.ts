import { describe, expect, it } from 'vitest';
import type { Alerte } from '../supabase/functions/avions/dangers';
import { lireCiel, lireCode } from '../src/donnees/ciel';
import { contient, decrireAlerte, decrireRapport, ilYA } from '../src/donnees/dangers';

const alerte = (plus: Partial<Alerte> = {}): Alerte => ({
  genre: 'turbulence', force: 'forte', bas: 27000, haut: 36000, de: Date.now() / 1000 - 60, a: Date.now() / 1000 + 3600, vers: null, vitesse: null, origine: 'X', brut: '',
  contours: [[-75, 40, -75, 50, -65, 50, -65, 40]], ...plus,
});

describe('signalements', () => {
  it('sait si un endroit est dans une zone, même sur la ligne de changement de date', () => {
    expect(contient(alerte(), 45, -70)).toBe(true);
    expect(contient(alerte(), 45, -80)).toBe(false);
    expect(contient(alerte(), 45, -60)).toBe(false);
    const pacifique = alerte({ contours: [[170, 10, 170, 20, -170, 20, -170, 10]] });
    expect(contient(pacifique, 15, 179)).toBe(true);
    expect(contient(pacifique, 15, -175)).toBe(true);
    expect(contient(pacifique, 15, 160)).toBe(false);
    expect(contient(pacifique, 15, 0)).toBe(false);
  });
  it('décrit une alerte en mots simples', () => {
    const t = decrireAlerte(alerte({ vers: 'E', vitesse: 10 }));
    expect(t.titre).toBe('Turbulence forte');
    expect(t.lignes[0].replace(/\s/g, ' ')).toBe('Entre 27 000 pi et 36 000 pi');
    expect(t.lignes[2]).toBe('Se déplace vers l’est à 19 km/h');
    expect(decrireAlerte(alerte({ bas: 0 })).lignes[0]).toMatch(/^Du sol à/);
    expect(decrireAlerte(alerte({ bas: null })).lignes[0]).toMatch(/^Jusqu’à/);
    expect(decrireAlerte(alerte({ bas: null, haut: null })).lignes[0]).toMatch(/^Valide jusqu’à/);
  });
  it('décrit le rapport d’un pilote', () => {
    const r = { lat: 45, lon: -73, quand: Date.now() / 1000 - 720, pieds: 37000, avion: 'B738', force: 'moderee' as const, sorte: 'CHOP', frequence: 'OCNL', bas: null, haut: null, brut: '' };
    const t = decrireRapport(r);
    expect(t.titre).toBe('Turbulence modérée');
    expect(t.lignes).toContain('Par le pilote d’un B738');
    expect(t.lignes).toContain('De temps en temps');
    expect(decrireRapport({ ...r, force: null }).titre).toBe('Aucune turbulence');
    expect(ilYA(0, 3_900_000)).toBe('il y a 1 h 05');
  });
});

describe('météo d’un endroit', () => {
  it('traduit les codes du temps', () => {
    expect(lireCode(0, true)).toEqual({ texte: 'Dégagé', symbole: '☀️' });
    expect(lireCode(0, false).symbole).toBe('🌙');
    expect(lireCode(75, true).texte).toBe('Forte neige');
    expect(lireCode(80, true).texte).toBe('Averses');
    expect(lireCode(96, true).texte).toBe('Orage avec grêle');
  });
  it('lit la réponse, même sans visibilité ni vent en altitude', () => {
    const heures = Array.from({ length: 7 }, (_, i) => i);
    const c = lireCiel({
      elevation: 20, utc_offset_seconds: -18000, current: { temperature_2m: -2, weather_code: 3, is_day: 1 },
      hourly: { time: heures.map((i) => 1000 + i * 3600), temperature_2m: heures, weather_code: heures },
    });
    expect(c.visibiliteKm).toBeNull();
    expect(c.hautKmh).toBeNull();
    expect(c.heures).toHaveLength(6);
    expect(c.heures[0].temperature).toBe(1);
  });
});
