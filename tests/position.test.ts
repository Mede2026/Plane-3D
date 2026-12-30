import { afterEach, expect, test, vi } from 'vitest';
import { confirmer, trouverPosition } from '../src/donnees/position';

type Reponse = { code: number } | { latitude: number; longitude: number; accuracy: number };
function simuler(...reponses: Reponse[]) {
  const appels: PositionOptions[] = [];
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (ok: (p: unknown) => void, non: (e: unknown) => void, o: PositionOptions) => {
    appels.push(o);
    const r = reponses.shift()!;
    if ('code' in r) non(r);
    else ok({ coords: r });
  } } });
  return appels;
}
afterEach(() => vi.unstubAllGlobals());

test('position trouvée du premier coup, toujours fraîche', async () => {
  const appels = simuler({ latitude: 45.6, longitude: -73.4, accuracy: 12.4 });
  expect(await trouverPosition()).toEqual({ lat: 45.6, lon: -73.4, precisionM: 12.4 });
  expect(appels).toHaveLength(1);
  expect(appels[0].maximumAge).toBe(0);
});

test('sans GPS, la position par Wi-Fi prend la relève', async () => {
  const appels = simuler({ code: 3 }, { latitude: 45, longitude: -73, accuracy: 80 });
  expect((await trouverPosition()).precisionM).toBe(80);
  expect(appels.map((o) => o.enableHighAccuracy)).toEqual([true, false]);
});

test('un refus est expliqué, sans deuxième essai', async () => {
  const appels = simuler({ code: 1 });
  await expect(trouverPosition()).rejects.toThrow('Position refusée');
  expect(appels).toHaveLength(1);
});

test('introuvable deux fois', async () => {
  simuler({ code: 2 }, { code: 3 });
  await expect(trouverPosition()).rejects.toThrow('Position introuvable');
});

test('la précision est lisible', () => {
  expect(confirmer(12.4)).toBe('Position mise à jour, précise à 12\u00a0m.');
  expect(confirmer(2400)).toBe('Position mise à jour, précise à 2\u00a0km.');
  expect(confirmer(NaN)).toBe('Position mise à jour.');
});
