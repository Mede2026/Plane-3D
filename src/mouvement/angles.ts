export const RAD = Math.PI / 180;

/** Ramène un angle entre 0 (inclus) et 360 (exclu). */
export function normaliser(deg: number): number {
  const a = deg % 360;
  return a < 0 ? (a + 360) % 360 : a;
}

/** Plus court chemin de `a` vers `b`, entre -180 et 180. De 359 à 1 : +2, pas -358. */
export function ecart(a: number, b: number): number {
  const d = normaliser(b - a);
  return d > 180 ? d - 360 : d;
}

export const melangerAngles = (a: number, b: number, k: number) => normaliser(a + ecart(a, b) * k);
export const melanger = (a: number, b: number, k: number) => a + (b - a) * k;
export const borner = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Courbe douce de 0 à 1. */
export function adoucir(k: number): number {
  const x = borner(k, 0, 1);
  return x * x * (3 - 2 * x);
}
