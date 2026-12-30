import { expect, it } from 'vitest';
import { nettoyer } from '../src/carte/chemin';

it('chemin parcouru : hauteurs corrigées, points impossibles jetés', () => {
  const l = nettoyer([[0, 45, -73, null, null], [10, 45.01, -73, 900, 1000], [20, 48, -73, 950, 1050], [30, 45.03, -73, null, 2000], [30, 45.03, -73, 1900, 2000]], 0, () => null);
  expect(l.map((p) => [p.t, Math.round(p.h), p.sol])).toEqual([[0, 274, true], [10, 274, false], [30, 579, false]]);
});
