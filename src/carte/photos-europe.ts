import { ImageryLayer, Rectangle, UrlTemplateImageryProvider } from 'cesium';
import { MOBILE } from '../appareil';

/** Photos aériennes officielles de quatre pays (8 à 25 cm par pixel), sans compte ni clé. */
export const PAYS: { nom: string; url: string; zone: [number, number, number, number] }[] = [
  {
    nom: 'France', zone: [-5.2, 41.3, 9.6, 51.1],
    url: 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
  },
  // Le service espagnol compte les lignes à partir du bas.
  { nom: 'Espagne', zone: [-9.35, 35.9, 4.4, 43.85], url: 'https://tms-pnoa-ma.idee.es/1.0.0/pnoa-ma/{z}/{x}/{reverseY}.jpeg' },
  { nom: 'Pays-Bas', zone: [3.3, 50.7, 7.25, 53.6], url: 'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg' },
  { nom: 'Suisse', zone: [5.9, 45.8, 10.5, 47.85], url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg' },
];

/** Hors du pays, ces services envoient du blanc : on le rend transparent pour garder l'image satellite. */
export function effacerBlanc(p: Uint8ClampedArray): boolean {
  let trouve = false;
  for (let i = 0; i < p.length; i += 4) {
    if (p[i] < 253 || p[i + 1] < 253 || p[i + 2] < 253) continue;
    p[i + 3] = 0;
    trouve = true;
  }
  return trouve;
}

const essai = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(8, 8).getContext('2d', { willReadFrequently: true });
function detourer(image: ImageBitmap): ImageBitmap {
  if (!essai) return image;
  // Un aperçu de 8 × 8 points suffit à savoir s'il y a une grande zone blanche.
  essai.drawImage(image, 0, 0, 8, 8);
  if (!effacerBlanc(essai.getImageData(0, 0, 8, 8).data)) return image;
  const toile = new OffscreenCanvas(image.width, image.height);
  const ctx = toile.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  const d = ctx.getImageData(0, 0, image.width, image.height);
  effacerBlanc(d.data);
  ctx.putImageData(d, 0, 0);
  image.close();
  return toile.transferToImageBitmap();
}

export function couchesEurope(minimumTerrainLevel: number): ImageryLayer[] {
  return PAYS.map(({ url, zone }) => {
    const source = new UrlTemplateImageryProvider({ url, maximumLevel: MOBILE ? 18 : 19, rectangle: Rectangle.fromDegrees(...zone) });
    const demander = source.requestImage.bind(source);
    source.requestImage = (x, y, z, requete) => demander(x, y, z, requete)?.then((i) => (i instanceof ImageBitmap ? detourer(i) : i));
    return new ImageryLayer(source, { minimumTerrainLevel, saturation: 0.95, gamma: 1.15 });
  });
}
