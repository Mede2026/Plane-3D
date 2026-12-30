import {
  Cartesian2, Cartesian3, Cartographic, CesiumWidget, Color, DirectionalLight, EasingFunction, ImageryLayer, Math as CMath, Matrix4,
  Transforms, UrlTemplateImageryProvider,
} from 'cesium';
import { ZONE } from '../config';
import { adoucir } from '../mouvement/angles';
import { MOBILE } from '../appareil';
import { couchesQuebec } from './photos-quebec';
import { couchesEurope } from './photos-europe';
import { couchesUsa } from './photos-usa';
import { creerRelief } from './relief';

export { MOBILE };

export function creerCarte(conteneur: HTMLElement): CesiumWidget {
  // Trois couches, de la plus générale à la plus précise.
  const images = new ImageryLayer(
    new UrlTemplateImageryProvider({
      url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg',
      maximumLevel: 14,
    }),
    { brightness: 1.12, contrast: 1.06, saturation: 0.8, gamma: 1.5 },
  );

  const carte = new CesiumWidget(conteneur, {
    baseLayer: images,
    // La vue 2D n'existe pas ici : moins de mémoire et de calcul.
    scene3DOnly: true,
    // Rien d'assez transparent ici pour justifier ce tri : trois images de travail en moins.
    orderIndependentTranslucency: false,
    terrainProvider: creerRelief(),
    // Les crédits obligatoires sont affichés par notre propre barre (voir index.html).
    creditContainer: document.createElement('div'),
    useBrowserRecommendedResolution: false,
    msaaSamples: MOBILE ? 2 : 4,
    contextOptions: { webgl: { powerPreference: 'high-performance', alpha: false } },
    showRenderLoopErrors: false,
  });

  const { scene } = carte;
  ajouterImagesPrecises(carte);
  scene.globe.baseColor = Color.fromCssColorString('#0b1620');
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.tileCacheSize = MOBILE ? 110 : 200;
  scene.globe.preloadSiblings = false;
  if (scene.sun) scene.sun.show = false;
  if (scene.moon) scene.moon.show = false;
  if (scene.skyAtmosphere) {
    scene.skyAtmosphere.brightnessShift = -0.16;
    scene.skyAtmosphere.saturationShift = 0.05;
    scene.skyAtmosphere.hueShift = 0;
    // Air un peu plus mince que nature : l'horizon reste bleu au lieu de jaunir.
    const air = scene.skyAtmosphere.atmosphereRayleighCoefficient;
    scene.skyAtmosphere.atmosphereRayleighCoefficient = Cartesian3.multiplyByScalar(air, 0.45, new Cartesian3());
  }
  scene.globe.atmosphereBrightnessShift = 0;
  scene.globe.atmosphereHueShift = 0.06;
  scene.fog.density = 2.2e-4;
  scene.fog.visualDensityScalar = 0.42;
  scene.fog.minimumBrightness = 0.08;

  // Lumière de fin d'après-midi, la même partout : elle suit la région regardée.
  const lumiere = new DirectionalLight({ direction: Cartesian3.UNIT_X, intensity: 2.6 });
  scene.light = lumiere;
  const repere = new Matrix4();
  scene.preRender.addEventListener(() => {
    Transforms.eastNorthUpToFixedFrame(scene.camera.positionWC, undefined, repere);
    const d = Matrix4.multiplyByPointAsVector(repere, new Cartesian3(0.6, 0.45, -0.66), new Cartesian3());
    lumiere.direction = Cartesian3.normalize(d, d);
  });

  const c = scene.screenSpaceCameraController;
  c.minimumZoomDistance = 30;
  c.maximumZoomDistance = 25_000_000;
  c.inertiaSpin = 0.92;

  return carte;
}

/** Niveau de détail du relief à partir duquel les photos précises s'affichent. */
const TERRAIN_PROCHE = 10;
/** Hauteur de la caméra, en mètres, où les photos commencent à apparaître puis sont entières. */
const FONDU = { debut: 48_000, plein: 28_000 };

/** Photos aériennes (20 cm à 1 m par pixel), chargées seulement quand on s'approche. */
function ajouterImagesPrecises(carte: CesiumWidget): void {
  for (const c of couchesEurope(TERRAIN_PROCHE)) carte.imageryLayers.add(c);
  for (const c of couchesUsa(TERRAIN_PROCHE)) carte.imageryLayers.add(c);
  for (const c of couchesQuebec(TERRAIN_PROCHE)) carte.imageryLayers.add(c);

  // Fondu selon la hauteur de la caméra : de loin, on ne voit que l'image satellite, sans couture.
  // Une photo absente ou en erreur laisse voir l'image satellite dessous.
  const photos: ImageryLayer[] = [];
  for (let i = 1; i < carte.imageryLayers.length; i++) photos.push(carte.imageryLayers.get(i));
  const reglerFondu = () => {
    const h = carte.camera.positionCartographic.height;
    const alpha = 1 - adoucir((h - FONDU.plein) / (FONDU.debut - FONDU.plein));
    for (const c of photos) {
      c.alpha = alpha;
      c.show = alpha > 0;
    }
  };
  carte.scene.preRender.addEventListener(reglerFondu);
}

/** Regard droit vers le sol, sans inclinaison, nord en haut. Tout juste moins de 90° : la boussole reste définie. */
export const DROIT = CMath.toRadians(-89.9);

/** Vole vers une ville et la montre d'en haut, à plat. */
export function allerA(carte: CesiumWidget, lat: number, lon: number, duration = 2.6): void {
  const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;
  carte.camera.flyTo({
    destination: Cartesian3.fromDegrees(lon, lat, 90_000),
    orientation: { heading: 0, pitch: DROIT, roll: 0 },
    duration: calme ? 0 : duration,
    easingFunction: EasingFunction.CUBIC_OUT,
  });
}

/** Le point regardé, en degrés. Vers l'horizon, c'est l'endroit sous la caméra. */
export function regarde(carte: CesiumWidget): { lat: number; lon: number } {
  const { camera, scene } = carte;
  const cam = camera.positionCartographic;
  const p = camera.pickEllipsoid(new Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2));
  const loin = p && Cartesian3.distance(p, camera.positionWC) > Math.max(300_000, cam.height * 2.5);
  const c = p && !loin ? Cartographic.fromCartesian(p) : cam;
  return { lat: CMath.toDegrees(c.latitude), lon: CMath.toDegrees(c.longitude) };
}

/** Vue d'ensemble de Montréal. */
export function recentrer(carte: CesiumWidget, arrivee = false): void {
  const cam = carte.camera;
  if (arrivee) {
    cam.setView({
      destination: Cartesian3.fromDegrees(ZONE.lon, ZONE.lat, 420_000),
      orientation: { heading: 0, pitch: DROIT, roll: 0 },
    });
  }
  allerA(carte, ZONE.lat, ZONE.lon, arrivee ? 4.2 : 1.8);
}

/** Netteté : points par pixel d'écran et finesse du sol, de la plus belle à la plus légère. */
const NIVEAUX = MOBILE
  ? [{ dpr: 2.25, sol: 1.7 }, { dpr: 2, sol: 2 }, { dpr: 1.6, sol: 2.3 }, { dpr: 1.3, sol: 2.6 }, { dpr: 1, sol: 3 }]
  : [{ dpr: 2, sol: 1.8 }, { dpr: 1.6, sol: 1.8 }, { dpr: 1.3, sol: 2 }, { dpr: 1, sol: 2.2 }];
/** Au-delà, un grand écran de tablette demande trop de mémoire à Safari. */
const PIXELS_MAX = MOBILE ? 3_600_000 : 9_000_000;

/**
 * Choisit le niveau de netteté d'après les images par seconde. Descend si l'appareil peine, remonte s'il est à l'aise,
 * mais ne retente pas sans fin un niveau où il a déjà peiné.
 */
export class Nettete {
  private lent = 0;
  private vite = 0;
  private echecs: number[] = [];
  constructor(public niveau: number, private dernier: number, private cible: number) {}

  /** Une mesure toutes les 2 secondes. Renvoie vrai si le niveau change. */
  mesurer(ips: number): boolean {
    this.lent = ips < this.cible ? this.lent + 1 : 0;
    this.vite = ips > 52 ? this.vite + 1 : 0;
    if (this.lent >= 2 && this.niveau < this.dernier) {
      this.echecs[this.niveau] = (this.echecs[this.niveau] ?? 0) + 1;
      this.niveau++;
    } else if (this.vite >= 4 && this.niveau > 0 && (this.echecs[this.niveau - 1] ?? 0) < 2) this.niveau--;
    else return false;
    this.lent = this.vite = 0;
    return true;
  }
}

/** Garde une image fluide et aussi nette que l'appareil le permet. `fige` : ne rien changer pendant une animation. */
export function surveillerQualite(carte: CesiumWidget, occupe: () => boolean, fige: () => boolean): void {
  const { scene } = carte;
  const nettete = new Nettete(MOBILE ? 1 : 0, NIVEAUX.length - 1, MOBILE ? 32 : 50);
  const appliquer = () => {
    const { dpr, sol } = NIVEAUX[nettete.niveau];
    const pixels = innerWidth * innerHeight * devicePixelRatio ** 2;
    carte.resolutionScale = Math.min(1, dpr / devicePixelRatio, Math.sqrt(PIXELS_MAX / pixels));
    scene.globe.maximumScreenSpaceError = sol;
  };
  appliquer();
  addEventListener('resize', appliquer);
  let images = 0;
  let debut = performance.now();
  let touche = performance.now();
  const recommencer = () => {
    images = 0;
    debut = performance.now();
  };
  for (const nom of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(nom, () => (touche = performance.now()), { passive: true });
  document.addEventListener('visibilitychange', recommencer);
  scene.postRender.addEventListener(() => {
    // Sur téléphone, 30 images par seconde suffisent quand on regarde sans toucher : la batterie dure plus longtemps.
    const repos = MOBILE && !occupe() && performance.now() - touche > 3000;
    if (repos !== (carte.targetFrameRate === 30)) {
      carte.targetFrameRate = (repos ? 30 : undefined) as number;
      recommencer();
    }
    // Un chargement ralentit l'appareil un moment : ce n'est pas une raison de rendre l'image floue.
    if (repos || fige() || !scene.globe.tilesLoaded) return recommencer();
    images++;
    const t = performance.now() - debut;
    if (t < 2000) return;
    const ips = (images * 1000) / t;
    recommencer();
    if (nettete.mesurer(ips)) appliquer();
  });
}
