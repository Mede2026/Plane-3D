import { describe, expect, it, vi } from 'vitest';
vi.mock('cesium', () => ({ Color: { fromCssColorString: () => ({}) }, CustomHeightmapTerrainProvider: class {}, WebMercatorTilingScheme: class {} }));
import { feuxDePiste, papi } from '../src/carte/balises';

describe('feux de piste', () => {
  it('le PAPI montre deux blancs et deux rouges sur la bonne pente', () => {
    expect(papi(3)).toEqual(['rouge', 'rouge', 'blanc', 'blanc']);
    expect(papi(1)).toEqual(Array(4).fill('rouge'));
    expect(papi(5)).toEqual(Array(4).fill('blanc'));
  });
  it('place les feux au bord et le vert au seuil décalé', () => {
    const f = feuxDePiste(3000, 60, 300, 0);
    const verts = f.filter((x) => x.couleur === 'vert').map((x) => x.y);
    expect(Math.min(...verts)).toBeCloseTo(298.5);
    expect(f.filter((x) => Math.abs(x.x) === 31.5)).toHaveLength(102);
    expect(f.length).toBeLessThan(600);
  });
});
