import {
  Cartesian3, CesiumWidget, Color, DirectionalLight, EasingFunction, ImageryLayer, Math as CMath, Matrix4,
  Transforms, UrlTemplateImageryProvider,
} from 'cesium';
import { ZONE } from '../config';
import { creerRelief } from './relief';

export const MOBILE = matchMedia('(pointer: coarse)').matches;

export function creerCarte(conteneur: HTMLElement): CesiumWidget {
  const images = new ImageryLayer(
    new UrlTemplateImageryProvider({
      url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g/{z}/{y}/{x}.jpg',
      maximumLevel: 14,
    }),
    { brightness: 1.12, contrast: 1.06, saturation: 0.82, gamma: 1.45 },
  );

  const carte = new CesiumWidget(conteneur, {
    baseLayer: images,
    terrainProvider: creerRelief(),
    // Les crédits obligatoires sont affichés par notre propre barre (voir index.html).
    creditContainer: document.createElement('div'),
    useBrowserRecommendedResolution: false,
    msaaSamples: MOBILE ? 2 : 4,
    contextOptions: { webgl: { powerPreference: 'high-performance', alpha: false } },
    showRenderLoopErrors: false,
  });

  const { scene } = carte;
  scene.globe.baseColor = Color.fromCssColorString('#0b1620');
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.maximumScreenSpaceError = MOBILE ? 2.6 : 1.8;
  scene.globe.tileCacheSize = MOBILE ? 80 : 200;
  scene.globe.preloadSiblings = !MOBILE;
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

  // Lumière fixe de fin d'après-midi : le vrai cycle jour/nuit est prévu pour la version 2.
  const repere = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(ZONE.lon, ZONE.lat));
  const direction = Matrix4.multiplyByPointAsVector(repere, new Cartesian3(0.6, 0.45, -0.66), new Cartesian3());
  scene.light = new DirectionalLight({ direction: Cartesian3.normalize(direction, direction), intensity: 2.6 });

  const c = scene.screenSpaceCameraController;
  c.minimumZoomDistance = 60;
  c.maximumZoomDistance = 2_500_000;
  c.inertiaSpin = 0.92;
  c.inertiaZoom = 0.85;

  surveillerQualite(carte);
  return carte;
}

const VUE = {
  destination: Cartesian3.fromDegrees(ZONE.lon + 0.1, ZONE.lat - 0.95, 46_000),
  orientation: { heading: CMath.toRadians(-4), pitch: CMath.toRadians(-22), roll: 0 },
};

/** Vue d'ensemble de Montréal. */
export function recentrer(carte: CesiumWidget, arrivee = false): void {
  const cam = carte.camera;
  if (arrivee) {
    cam.setView({
      destination: Cartesian3.fromDegrees(ZONE.lon, ZONE.lat - 3.2, 420_000),
      orientation: { heading: 0, pitch: CMath.toRadians(-48), roll: 0 },
    });
  }
  const calme = matchMedia('(prefers-reduced-motion: reduce)').matches;
  cam.flyTo({ ...VUE, duration: calme ? 0 : arrivee ? 4.2 : 1.8, easingFunction: EasingFunction.CUBIC_OUT });
}

/** Garde une image fluide : baisse la netteté si l'appareil n'arrive pas à suivre. */
function surveillerQualite(carte: CesiumWidget): void {
  const dprMax = MOBILE ? 1.75 : 2;
  const mini = Math.min(1, 1 / devicePixelRatio);
  let echelle = Math.min(1, dprMax / devicePixelRatio);
  carte.resolutionScale = echelle;
  const cible = MOBILE ? 32 : 50;
  let images = 0;
  let debut = performance.now();
  let lent = 0;
  document.addEventListener('visibilitychange', () => {
    images = 0;
    debut = performance.now();
  });
  carte.scene.postRender.addEventListener(() => {
    images++;
    const t = performance.now() - debut;
    if (t < 2000) return;
    const ips = (images * 1000) / t;
    images = 0;
    debut = performance.now();
    lent = ips < cible && carte.scene.globe.tilesLoaded ? lent + 1 : 0;
    if (lent >= 2 && echelle > mini) {
      echelle = Math.max(mini, echelle * 0.82);
      carte.resolutionScale = echelle;
      lent = 0;
    }
  });
}
