import { Cartesian2, Cartesian3, Cartographic, Color, type Label, LabelCollection, LabelStyle, Material, type Polyline, PolylineCollection, type PointPrimitive, PointPrimitiveCollection, type Scene } from 'cesium';
import type { Lieu, Passage } from '../mouvement/passages';

/** Le point du photographe et la ligne jusqu'à l'endroit prévu du passage. */
export class Reperes {
  private points: PointPrimitiveCollection;
  private lignes: PolylineCollection;
  private moi: PointPrimitive;
  private regard: Polyline;
  /** Le prochain avion : un anneau, son nom et sa route prévue. */
  private anneau: PointPrimitive;
  private nom: Label;
  private route: Polyline;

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
    const or = Color.fromCssColorString('#ffc454');
    this.anneau = this.points.add({
      show: false, position: Cartesian3.ZERO, pixelSize: 40, color: or.withAlpha(0.12),
      outlineColor: or, outlineWidth: 3, disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    this.route = this.lignes.add({
      show: false, width: 13, positions: [Cartesian3.ZERO, Cartesian3.UNIT_X],
      material: Material.fromType('PolylineArrow', { color: or.withAlpha(0.9) }),
    });
    this.nom = scene.primitives.add(new LabelCollection()).add({
      show: false, position: Cartesian3.ZERO, font: '700 26px "B612 Mono"', scale: 0.5, fillColor: or,
      outlineColor: Color.fromCssColorString('#07121c'), outlineWidth: 6, style: LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cartesian2(28, 5), disableDepthTestDistance: Number.POSITIVE_INFINITY,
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

  /** À chaque image : l'anneau suit l'avion, la ligne va jusqu'à l'endroit du passage. */
  suivreAvion(position: Cartesian3 | null, passage: Passage | null): void {
    const oui = Boolean(position && passage);
    this.anneau.show = this.route.show = this.nom.show = oui;
    if (!position || !passage) return;
    this.anneau.position = position;
    this.nom.position = position;
    this.nom.text = passage.releve.indicatif ?? passage.releve.immatriculation ?? passage.releve.hex;
    // La flèche dépasse un peu le passage : on voit aussi vers où l'avion s'en va.
    const fin = Cartesian3.fromDegrees(passage.lon, passage.lat, passage.altM);
    const elan = Cartesian3.subtract(fin, position, new Cartesian3());
    const k = 1 + Math.max(0.35, 6000 / Math.max(1, Cartesian3.magnitude(elan)));
    this.route.positions = [Cartesian3.clone(position), Cartesian3.add(position, Cartesian3.multiplyByScalar(elan, Math.min(k, 6), elan), elan)];
  }
}
