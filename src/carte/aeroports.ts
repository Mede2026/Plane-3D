import { Cartesian2, Cartesian3, Color, HorizontalOrigin, LabelCollection, LabelStyle, PointPrimitiveCollection, type Scene, SceneTransforms } from 'cesium';
import { type Endroit, chargerAeroports } from '../donnees/lieux';
import { distanceSphere } from '../donnees/infos';
import { MOBILE } from '../appareil';
import type { Pistes } from '../mouvement/pistes';

const MAX = MOBILE ? 14 : 30;

/** Repères des aéroports sur la carte. On en touche un pour ouvrir sa fiche. */
export class Aeroports {
  private points: PointPrimitiveCollection;
  private noms: LabelCollection;
  private tous: Endroit[] = [];
  private vus: { a: Endroit; position: Cartesian3 }[] = [];
  private prochain = 0;
  private cle = '';

  constructor(
    private scene: Scene,
    private pistes: Pistes,
  ) {
    this.points = scene.primitives.add(new PointPrimitiveCollection());
    this.noms = scene.primitives.add(new LabelCollection());
    void chargerAeroports().then((l) => (this.tous = l));
  }

  /** `cache` : de près, en suivi ou au hublot, les repères gêneraient. */
  avancer(ici: { lat: number; lon: number }, maintenant: number, cache: boolean): void {
    this.points.show = this.noms.show = !cache;
    if (cache || maintenant < this.prochain) return;
    this.prochain = maintenant + 500;
    const h = this.scene.camera.positionCartographic.height;
    const portee = Math.min(900_000, 60_000 + h * 2.2);
    const pres = this.tous
      .filter((a) => Math.abs(a.lat - ici.lat) < 9 && (a.grand || h < 160_000))
      .map((a) => [a, distanceSphere(a.lat, a.lon, ici.lat, ici.lon)] as const)
      .filter(([, d]) => d < portee)
      .sort((x, y) => Number(y[0].grand) - Number(x[0].grand) || x[1] - y[1])
      .slice(0, h > 3_000_000 ? 0 : MAX)
      .map(([a]) => a);
    const cle = pres.map((a) => a.code).join();
    if (cle === this.cle) return;
    this.cle = cle;
    this.points.removeAll();
    this.noms.removeAll();
    this.vus = pres.map((a) => {
      const position = Cartesian3.fromDegrees(a.lon, a.lat, (this.pistes.autour(a.lat, a.lon, 6_000)[0]?.alt ?? 0) + 40);
      this.points.add({ position, pixelSize: 8, color: Color.fromCssColorString('#eaf2f8'), outlineColor: Color.fromCssColorString('#2f7fc4'), outlineWidth: 3, disableDepthTestDistance: 600_000 });
      this.noms.add({
        position, text: a.code, font: '700 24px "B612 Mono"', scale: 0.5, fillColor: Color.fromCssColorString('#cfe8ff'), outlineColor: Color.fromCssColorString('#07121c'), outlineWidth: 6,
        style: LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cartesian2(-9, 5), horizontalOrigin: HorizontalOrigin.RIGHT, disableDepthTestDistance: 600_000,
      });
      return { a, position };
    });
  }

  /** Aéroport à cet endroit (moins de 6 km). */
  proche(lat: number, lon: number): Endroit | null {
    let mieux: Endroit | null = null;
    let min = 6_000;
    for (const a of this.tous) {
      if (Math.abs(a.lat - lat) > 0.1) continue;
      const d = distanceSphere(a.lat, a.lon, lat, lon);
      if (d < min) [min, mieux] = [d, a];
    }
    return mieux;
  }

  /** L'aéroport le plus proche, même loin : sert à nommer un endroit. */
  plusPres(lat: number, lon: number): { a: Endroit; d: number } | null {
    let mieux: { a: Endroit; d: number } | null = null;
    for (const a of this.tous) {
      const d = distanceSphere(a.lat, a.lon, lat, lon);
      if (!mieux || d < mieux.d) mieux = { a, d };
    }
    return mieux;
  }

  /** L'aéroport le plus utile autour d'un lieu : un grand à moins de 70 km, sinon le plus proche. */
  voisin(l: { lat: number; lon: number }): Endroit | null {
    const pres = this.tous
      .filter((a) => Math.abs(a.lat - l.lat) < 1.5)
      .map((a) => ({ a, d: distanceSphere(a.lat, a.lon, l.lat, l.lon) }))
      .filter((x) => x.d < 150_000)
      .sort((x, y) => x.d - y.d);
    return (pres.find((x) => x.a.grand && x.d < 70_000) ?? pres[0])?.a ?? null;
  }

  viser(x: number, y: number, rayon: number): Endroit | null {
    if (!this.points.show) return null;
    let mieux: Endroit | null = null;
    let min = rayon;
    for (const { a, position } of this.vus) {
      const p = SceneTransforms.worldToWindowCoordinates(this.scene, position);
      // Le nom est à gauche du point : il compte aussi.
      const d = p ? Math.hypot(Math.max(0, Math.abs(p.x - 14 - x) - 14), p.y - y) : Infinity;
      if (d < min) [min, mieux] = [d, a];
    }
    return mieux;
  }
}
