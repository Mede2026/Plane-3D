import { Color } from 'cesium';
import { borner } from '../mouvement/angles';

/** Couleur selon l'altitude : cuivre au sol, or, vert, bleu, puis lilas en croisière. */
const ETAPES: [number, [number, number, number]][] = [
  [0, [255, 138, 76]],
  [1500, [255, 196, 84]],
  [3500, [178, 226, 108]],
  [6000, [79, 214, 168]],
  [8500, [84, 184, 255]],
  [10500, [148, 150, 255]],
  [12500, [222, 142, 255]],
];
export const ALT_MAX = 12_500;

export function rvb(altM: number): [number, number, number] {
  const a = borner(altM, 0, ALT_MAX);
  let i = 1;
  while (i < ETAPES.length - 1 && ETAPES[i][0] < a) i++;
  const [a0, c0] = ETAPES[i - 1];
  const [a1, c1] = ETAPES[i];
  const k = (a - a0) / (a1 - a0);
  return [0, 1, 2].map((d) => Math.round(c0[d] + (c1[d] - c0[d]) * k)) as [number, number, number];
}

const PAS = 250;
const palette = Array.from({ length: ALT_MAX / PAS + 1 }, (_, i) => Color.fromBytes(...rvb(i * PAS)));
export const couleur = (altM: number): Color => palette[Math.round(borner(altM, 0, ALT_MAX) / PAS)];
