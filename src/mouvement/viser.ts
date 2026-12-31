// Viser le ciel avec l'appareil : où pointe la caméra, et où chaque avion apparaît à l'écran.
import { RAD, ecart, normaliser } from './angles';

const M_PAR_DEG = 111_195;
const TERRE = 6_371_000;
/** Vecteur dans le repère de la personne : est, nord, haut. */
export type Vec = [number, number, number];
export interface Axes { droite: Vec; haut: Vec; avant: Vec }

const scalaire = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const somme = (a: Vec, ka: number, b: Vec, kb: number): Vec => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];

/** Axes de l'appareil (sa droite, son haut, vers la personne) d'après les angles des capteurs (norme W3C). */
function appareil(alpha: number, beta: number, gamma: number): [Vec, Vec, Vec] {
  const [ca, sa, cb, sb, cg, sg] = [alpha, beta, gamma].flatMap((d) => [Math.cos(d * RAD), Math.sin(d * RAD)]);
  return [
    [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg],
    [-cb * sa, ca * cb, sb],
    [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg, cb * cg],
  ];
}

/** Regard de la caméra arrière. `ecran` : angle de rotation de l'écran (0, 90, 180, 270). `tour` : correction du nord, en degrés. */
export function regard(alpha: number, beta: number, gamma: number, ecran: number, tour = 0): Axes {
  const [x, y, z] = appareil(alpha - tour, beta, gamma);
  const [c, s] = [Math.cos(ecran * RAD), Math.sin(ecran * RAD)];
  return { droite: somme(x, c, y, -s), haut: somme(x, s, y, c), avant: somme(z, -1, z, 0) };
}

/** Regard choisi au doigt, sans capteur. */
export function regardLibre(direction: number, hauteur: number): Axes {
  const [cd, sd, ch, sh] = [Math.cos(direction * RAD), Math.sin(direction * RAD), Math.cos(hauteur * RAD), Math.sin(hauteur * RAD)];
  return { droite: [cd, -sd, 0], haut: [-sd * sh, -cd * sh, ch], avant: [sd * ch, cd * ch, sh] };
}

const direction = (v: Vec) => normaliser(Math.atan2(v[0], v[1]) / RAD);

/**
 * Correction à ajouter pour que le regard suive la boussole. La boussole donne la direction du haut de l'appareil
 * s'il est couché ou de côté, et celle de la caméra s'il est debout. Entre les deux, elle peut être à l'envers : `null`.
 */
export function ecartBoussole(alpha: number, beta: number, gamma: number, boussole: number): number | null {
  const [, y, z] = appareil(alpha, beta, gamma);
  const debout = Math.abs(y[2]);
  if (debout > 0.5 && debout < 0.87) return null;
  return ecart(direction(debout > 0.5 ? [-z[0], -z[1], -z[2]] : y), boussole);
}

export interface Vu { vers: Vec; distanceM: number; directionDeg: number; hauteurDeg: number }

/** Direction d'un point vu d'un autre, avec la rondeur de la Terre. Altitudes en mètres au-dessus de la mer. */
export function vers(de: { lat: number; lon: number; alt: number }, a: { lat: number; lon: number; alt: number }): Vu {
  const est = ecart(de.lon, a.lon) * M_PAR_DEG * Math.cos(((de.lat + a.lat) / 2) * RAD);
  const nord = (a.lat - de.lat) * M_PAR_DEG;
  const sol = Math.hypot(est, nord);
  const haut = a.alt - de.alt - (sol * sol) / (2 * TERRE);
  const d = Math.max(1, Math.hypot(sol, haut));
  return { vers: [est / d, nord / d, haut / d], distanceM: d, directionDeg: direction([est, nord, 0]), hauteurDeg: Math.atan2(haut, sol) / RAD };
}

/** Vecteur d'une direction et d'une hauteur en degrés. */
export const versAngles = (directionDeg: number, hauteurDeg: number): Vec =>
  [Math.sin(directionDeg * RAD) * Math.cos(hauteurDeg * RAD), Math.cos(directionDeg * RAD) * Math.cos(hauteurDeg * RAD), Math.sin(hauteurDeg * RAD)];

/** Place à l'écran, en pixels depuis le centre (y vers le bas), ou `null` s'il est derrière. `focale` en pixels. */
export function projeter(v: Vec, axes: Axes, focale: number): { x: number; y: number } | null {
  const z = scalaire(v, axes.avant);
  return z < 0.05 ? null : { x: (scalaire(v, axes.droite) / z) * focale, y: (-scalaire(v, axes.haut) / z) * focale };
}

/** Vers où tourner pour voir ce point : angle à l'écran en degrés (0 = droite, 90 = bas). */
export const cote = (v: Vec, axes: Axes): number => Math.atan2(-scalaire(v, axes.haut), scalaire(v, axes.droite)) / RAD;

/** Avance un avion de `s` secondes : l'affichage a quelques secondes de retard, pas le vrai ciel. */
export function avancer(e: { lat: number; lon: number; alt: number; vitesse: number; route: number; vz: number }, s: number, virage = 0): { lat: number; lon: number; alt: number } {
  const cap = (e.route + (virage * s) / 2) * RAD;
  return {
    lat: e.lat + (e.vitesse * s * Math.cos(cap)) / M_PAR_DEG,
    lon: e.lon + (e.vitesse * s * Math.sin(cap)) / (M_PAR_DEG * Math.cos(e.lat * RAD)),
    alt: e.alt + e.vz * s,
  };
}
