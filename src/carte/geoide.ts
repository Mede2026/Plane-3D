/** Hauteur du niveau de la mer par rapport à l'ellipsoïde WGS84 (modèle EGM96, grille de 1°). */
export async function chargerGeoide(): Promise<(lat: number, lon: number) => number> {
  try {
    const rep = await fetch(`${import.meta.env.BASE_URL}geoide.bin`);
    if (!rep.ok) throw new Error(String(rep.status));
    const g = new Int16Array(await rep.arrayBuffer());
    if (g.length !== 181 * 361) throw new Error('taille inattendue');
    return (lat, lon) => {
      const y = Math.min(179.999, Math.max(0, 90 - lat));
      const x = Math.min(359.999, Math.max(0, lon + 180));
      const [i, j] = [Math.floor(y), Math.floor(x)];
      const [fy, fx] = [y - i, x - j];
      const v = (a: number, b: number) => g[a * 361 + b];
      return ((v(i, j) * (1 - fx) + v(i, j + 1) * fx) * (1 - fy) + (v(i + 1, j) * (1 - fx) + v(i + 1, j + 1) * fx) * fy) / 100;
    };
  } catch (e) {
    console.warn('Géoïde introuvable, valeur de Montréal utilisée.', e);
    return () => -32;
  }
}
