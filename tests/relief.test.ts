import { describe, expect, it } from 'vitest';
import { enleverPics } from '../src/carte/nettoyage';
import { PHOTOS, format } from '../src/carte/photos-quebec';

describe('nettoyage du relief', () => {
  const N = 16;
  const pente = () => Float32Array.from({ length: N * N }, (_, i) => (i % N) * 20);
  it('enlève un pic isolé, même dans un coin, et une paire de pixels', () => {
    const h = pente();
    h[0] = 32767;
    h[5 * N + 5] = 32767;
    h[5 * N + 6] = 32767;
    expect(enleverPics(h, N, 100)).toBe(3);
    expect(Math.max(...h)).toBeLessThanOrEqual(300);
  });
  it('ne touche pas à une vraie montagne', () => {
    const h = pente();
    const avant = h.slice();
    expect(enleverPics(h, N, 100)).toBe(0);
    expect(h).toEqual(avant);
  });
});

describe('format des photos du Québec', () => {
  it('prend le JPG léger à Montréal et garde le PNG transparent en bordure', () => {
    const [p2018, p2025] = PHOTOS;
    expect(format(p2018, 302, 366, 10)).toBe('jpg');
    expect(format(p2018, 302 * 512 + 17, 366 * 512 + 3, 19)).toBe('jpg');
    expect(format(p2018, 304, 364, 10)).toBe('png');
    expect(format(p2018, 151, 183, 9)).toBe('png');
    expect(format(p2025, 308, 361, 10)).toBe('jpg');
    expect(format(p2025, 310, 360, 10)).toBe('png');
  });
});
