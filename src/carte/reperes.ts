import { Cartesian3, Cartographic, Color, Material, type Polyline, PolylineCollection, type PointPrimitive, PointPrimitiveCollection, type Scene } from 'cesium';
import type { Lieu, Passage } from '../mouvement/passages';

/** Le point du photographe et la ligne jusqu'à l'endroit prévu du passage. */
export class Reperes {
  private points: PointPrimitiveCollection;
  private lignes: PolylineCollection;
  private moi: PointPrimitive;
  private regard: Polyline;

  constructor(private scene: Scene) {
    this.points = scene.primitives.add(new PointPrimitiveCollection());
    this.lignes = scene.primitives.add(new PolylineCollection());
    this.moi = this.points.add({
      show: false, position: Cartesian3.ZERO, pixelSize: 11, color: Color.fromCssColorString('#ffc454'),
      outlineColor: Color.fromCssColorString('#07121c'), outlineWidth: 3, disableDepthTestDistance: 400_000,
    });
    this.regard = this.lignes.add({
      show: false, width: 2, positions: [Cartesian3.ZERO, Cartesian3.UNIT_X],
      material: Material.fromType('PolylineDash', { color: Color.fromCssColorString('#ffc454').withAlpha(0.9), dashLength: 14 }),
    });
  }

  altitude(l: Lieu): number {
    return this.scene.globe.getHeight(Cartographic.fromDegrees(l.lon, l.lat)) ?? 30;
  }

  montrer(lieu: Lieu | null, passage: Passage | null): void {
    this.moi.show = lieu !== null;
    this.regard.show = Boolean(lieu && passage);
    if (!lieu) return;
    const ici = Cartesian3.fromDegrees(lieu.lon, lieu.lat, this.altitude(lieu) + 2);
    this.moi.position = ici;
    if (passage) this.regard.positions = [ici, Cartesian3.fromDegrees(passage.lon, passage.lat, passage.altM)];
  }
}
