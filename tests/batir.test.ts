import { PbfWriter } from 'pbf';
import { describe, expect, it } from 'vitest';
import { batir } from '../src/carte/batir';

/** Fabrique une case avec un bâtiment carré de 20 m de haut, au format des cartes vectorielles. */
function caseCarree(): Uint8Array {
  const zz = (v: number) => (v << 1) ^ (v >> 31);
  const geo = [9, zz(1000), zz(1000), 26, zz(100), zz(0), zz(0), zz(100), zz(-100), zz(0), 15];
  const w = new PbfWriter();
  w.writeMessage(3, (_: unknown, l: PbfWriter) => {
    l.writeVarintField(15, 2);
    l.writeStringField(1, 'building');
    l.writeMessage(2, (_f: unknown, f: PbfWriter) => {
      f.writePackedVarint(2, [0, 0]);
      f.writeVarintField(3, 3);
      f.writePackedVarint(4, geo);
    }, null);
    l.writeStringField(3, 'render_height');
    l.writeMessage(4, (_v: unknown, v: PbfWriter) => v.writeVarintField(4, 20), null);
    l.writeVarintField(5, 4096);
  }, null);
  return w.finish();
}

describe('bâtiments 3D', () => {
  it('fait quatre murs et un toit, tous tournés vers l’extérieur', () => {
    const { volumes: v } = batir(caseCarree(), 14, 4835, 5858, () => 50, 10);
    expect(v.points.length / 3).toBe(20);
    expect(v.indices.length).toBe(30);
    const lat0 = v.points[1];
    const en = (i: number) => [v.points[i * 3] * 111195 * Math.cos((lat0 * Math.PI) / 180), v.points[i * 3 + 1] * 111195, v.points[i * 3 + 2]];
    const centre = [0, 1, 2].map((k) => Array.from({ length: 20 }, (_, i) => en(i)[k]).reduce((a, b) => a + b) / 20);
    for (let t = 0; t < v.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => en(v.indices[t + k]));
      const [p, q] = [b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])];
      const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
      const milieu = a.map((x, k) => (x + b[k] + c[k]) / 3 - centre[k]);
      expect(n[0] * milieu[0] + n[1] * milieu[1] + n[2] * milieu[2]).toBeGreaterThan(0);
      const m = v.indices[t] * 3;
      expect(n[0] * v.normales[m] + n[1] * v.normales[m + 1] + n[2] * v.normales[m + 2]).toBeGreaterThan(0);
    }
  });
});
