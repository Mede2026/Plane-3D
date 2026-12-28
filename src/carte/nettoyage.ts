/**
 * La source du relief contient quelques pixels aberrants (jusqu'à 32 767 m près de Montréal),
 * qui dessinaient des pics. Un pixel beaucoup trop différent de ses voisins prend leur valeur médiane.
 * `ecartMax` : écart accepté en mètres.
 */
export function enleverPics(h: Float32Array, cote: number, ecartMax: number): number {
  const voisins = new Float32Array(8);
  const corrections: [number, number][] = [];
  for (let y = 0; y < cote; y++) {
    for (let x = 0; x < cote; x++) {
      const i = y * cote + x;
      const v = h[i];
      // Test rapide : la plupart des pixels ressemblent à un voisin direct.
      if (Math.abs(v - h[x ? i - 1 : i + 1]) <= ecartMax && Math.abs(v - h[y ? i - cote : i + cote]) <= ecartMax) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && x + dx >= 0 && x + dx < cote && y + dy >= 0 && y + dy < cote) voisins[n++] = h[i + dy * cote + dx];
        }
      }
      const mediane = voisins.subarray(0, n).sort()[n >> 1];
      if (Math.abs(v - mediane) > ecartMax) corrections.push([i, mediane]);
    }
  }
  for (const [i, m] of corrections) h[i] = m;
  return corrections.length;
}
