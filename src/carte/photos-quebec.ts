import { ImageryLayer, Rectangle, UrlTemplateImageryProvider } from 'cesium';
import { MOBILE } from '../appareil';

const SERVICE =
  'https://servicesmatriciels.mern.gouv.qc.ca/erdas-iws/ogc/wmts/Imagerie_Aeroportee_Forestiere_Historique/' +
  'Inventaire_Ecoforestier_{annee}_{annee}_Inv_Ecofor_20cm_RVB/default/GoogleMapsCompatibleExt2:epsg:3857/{z}/{y}/{x}.{format}';

interface Photos {
  annee: number;
  /** Zone de couverture : ouest, sud, est, nord. */
  zone: [number, number, number, number];
  /** Cases du niveau 10 entièrement couvertes : ligne → colonnes (vérifiées une par une). */
  pleines: Record<number, [number, number][]>;
}

/** Montréal, Montérégie et une partie de l'Estrie (2018) ; Québec et Charlevoix (2025). */
export const PHOTOS: Photos[] = [
  {
    annee: 2018,
    zone: [-76.4, 44.95, -70.2, 47.9],
    pleines: { 362: [[301, 302]], 363: [[301, 302]], 364: [[301, 303]], 365: [[301, 303]], 366: [[301, 306]], 367: [[301, 306]] },
  },
  {
    annee: 2025,
    zone: [-72.6, 46.0, -69.6, 48.0],
    pleines: {
      355: [[311, 312]], 356: [[311, 312]], 357: [[310, 311]], 358: [[309, 310]], 359: [[309, 309]], 360: [[309, 309], [311, 312]],
      361: [[307, 311]], 362: [[309, 311]], 363: [[309, 311]], 364: [[309, 309]],
    },
  },
];

/**
 * Le JPG est 7 fois plus léger que le PNG, mais il n'a pas de transparence. On le prend seulement
 * dans les cases entièrement couvertes, dont le Grand Montréal et la ville de Québec.
 */
export function format(p: Photos, x: number, y: number, z: number): 'jpg' | 'png' {
  if (z < 10) return 'png';
  const cx = x >> (z - 10);
  return p.pleines[y >> (z - 10)]?.some(([a, b]) => cx >= a && cx <= b) ? 'jpg' : 'png';
}

/** Adresse de la photo qui couvre ce point, la même que celle demandée par la carte. */
export function adressePhoto(lat: number, lon: number, z: number, dx = 0, dy = 0): string | null {
  const p = PHOTOS.find(({ zone: [o, s, e, n] }) => lon > o && lon < e && lat > s && lat < n);
  if (!p) return null;
  const r = (lat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * 2 ** z) + dx;
  const y = Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z) + dy;
  const f = format(p, x, y, z);
  // Hors des cases vérifiées, la photo n'existe pas partout : on laisse la carte s'en occuper.
  if (f !== 'jpg') return null;
  return SERVICE.replaceAll('{annee}', String(p.annee)).replace('{z}', String(z)).replace('{y}', String(y)).replace('{x}', String(x)).replace('{format}', f);
}

/** Les photos tirent un peu vers le bleu : le béton redevient gris neutre. */
function rechauffer(image: ImageBitmap): ImageBitmap {
  const toile = new OffscreenCanvas(image.width, image.height);
  const ctx = toile.getContext('2d');
  if (!ctx) return image;
  ctx.drawImage(image, 0, 0);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgb(255 248 232)';
  ctx.fillRect(0, 0, image.width, image.height);
  // Remet la transparence d'origine.
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(image, 0, 0);
  image.close();
  return toile.transferToImageBitmap();
}

/** Photos aériennes du gouvernement du Québec, 20 cm par pixel. */
export function couchesQuebec(minimumTerrainLevel: number): ImageryLayer[] {
  return PHOTOS.map((p) => {
    const source = new UrlTemplateImageryProvider({
      url: SERVICE.replaceAll('{annee}', String(p.annee)),
      customTags: { format: (_: unknown, x: number, y: number, z: number) => format(p, x, y, z) },
      maximumLevel: MOBILE ? 18 : 19,
      rectangle: Rectangle.fromDegrees(...p.zone),
    });
    if (typeof OffscreenCanvas !== 'undefined') {
      const demander = source.requestImage.bind(source);
      source.requestImage = (x, y, z, requete) =>
        demander(x, y, z, requete)?.then((image) => (image instanceof ImageBitmap ? rechauffer(image) : image));
    }
    return new ImageryLayer(source, { minimumTerrainLevel, brightness: 1.12, contrast: 1.18, saturation: 1.35, gamma: 1.3 });
  });
}
