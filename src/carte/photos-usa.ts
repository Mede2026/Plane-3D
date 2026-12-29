import { ImageryLayer, Rectangle, UrlTemplateImageryProvider } from 'cesium';

const SERVICE = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';

/**
 * Rectangles (ouest, sud, est, nord) qui restent du côté américain des frontières.
 * De l'autre côté, le service envoie des cases blanches qui cacheraient l'image satellite.
 */
export const ETATS_UNIS: [number, number, number, number][] = [
  [-124.8, 32.75, -122.8, 48.1], [-122.8, 32.75, -114.8, 48.95], [-114.8, 32.55, -111.07, 48.95], [-111.07, 31.36, -108.2, 48.95], [-108.2, 31.82, -106.5, 48.95],
  [-106.5, 31.85, -95.2, 48.95], [-104.4, 30.7, -95.2, 31.85], [-101.3, 29.85, -95.2, 30.7], [-99.4, 27.7, -95.2, 29.85], [-98.2, 26.3, -96.9, 27.7],
  [-95.2, 28.4, -89.7, 47.9], [-91.8, 28.9, -84.9, 46.4], [-84.9, 29.4, -83.4, 45.8], [-83.4, 24.4, -82.7, 41.6], [-82.7, 24.4, -79.9, 41.6],
  [-79.9, 32.3, -78.9, 42.4], [-78.9, 33.6, -76.3, 43.3], [-76.3, 34.5, -74.7, 44.2], [-74.7, 38.8, -71.51, 45.005], [-71.51, 41.2, -70.85, 45.2],
  [-70.85, 41.2, -69.9, 45.5], [-69.9, 43.6, -67.6, 45.5],
  [-160.3, 18.85, -154.75, 22.3], [-67.3, 17.9, -65.2, 18.55], [-152, 59.5, -146, 65.5],
];

export function auxEtatsUnis(lon: number, lat: number): boolean {
  return ETATS_UNIS.some(([o, s, e, n]) => lon >= o && lon <= e && lat >= s && lat <= n);
}

const lonDe = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const latDe = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

/** Vrai si la case entière est du côté américain : on vérifie neuf points. */
export function caseAmericaine(x: number, y: number, z: number): boolean {
  return [0, 0.5, 1].every((i) => [0, 0.5, 1].every((j) => auxEtatsUnis(lonDe(x + i, z), latDe(y + j, z))));
}

/** Photos aériennes des États-Unis (environ 1 m par pixel). */
export function couchesUsa(minimumTerrainLevel: number): ImageryLayer[] {
  const vide = document.createElement('canvas');
  vide.width = vide.height = 1;
  // Continent, Alaska, Hawaï et Porto Rico.
  return [[-124.8, 24.4, -67.6, 48.95], [-152, 59.5, -146, 65.5], [-160.3, 18.85, -154.75, 22.3], [-67.3, 17.9, -65.2, 18.55]].map((zone) => {
    const source = new UrlTemplateImageryProvider({ url: SERVICE, maximumLevel: 16, rectangle: Rectangle.fromDegrees(...zone) });
    const demander = source.requestImage.bind(source);
    source.requestImage = (x, y, z, requete) => (caseAmericaine(x, y, z) ? demander(x, y, z, requete) : Promise.resolve(vide));
    return new ImageryLayer(source, { minimumTerrainLevel, saturation: 0.75, gamma: 1.3 });
  });
}
