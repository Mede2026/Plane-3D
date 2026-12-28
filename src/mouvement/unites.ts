export const PIED_M = 0.3048;
export const NOEUD_MS = 1852 / 3600;

export const piedsVersMetres = (pi: number) => pi * PIED_M;
export const metresVersPieds = (m: number) => m / PIED_M;
export const noeudsVersMs = (kt: number) => kt * NOEUD_MS;
export const msVersNoeuds = (ms: number) => ms / NOEUD_MS;
export const msVersKmh = (ms: number) => ms * 3.6;
export const piedsMinVersMs = (v: number) => (v * PIED_M) / 60;
export const msVersPiedsMin = (v: number) => (v * 60) / PIED_M;
