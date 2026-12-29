import {
  Cartesian2, Cartesian3, Cartographic, Color, EllipsoidGeodesic, type Label, LabelCollection, LabelStyle, Material,
  type PointPrimitive, PointPrimitiveCollection, type Polyline, PolylineCollection, type Scene,
} from 'cesium';
import type { Aeroport } from '../donnees/infos';
import type { Visuel } from './avions';

const POINTS = 96;
/** Distance de l'arrivée où la descente commence, en mètres. */
const DESCENTE = 200_000;
/** Sans destination connue : on prolonge le cap actuel. */
const MINUTES = 5;

/** Ligne pointillée de l'avion choisi vers son aéroport d'arrivée. */
export class Route {
  private ligne: Polyline;
  private point: PointPrimitive;
  private nom: Label;
  private prochain = 0;
  private etat = '';

  constructor(private scene: Scene) {
    const ciel = Color.fromCssColorString('#9fdcff');
    this.ligne = scene.primitives.add(new PolylineCollection()).add({
      show: false, width: 3, positions: [Cartesian3.ZERO, Cartesian3.UNIT_X],
      material: Material.fromType('PolylineDash', { color: ciel, dashLength: 18 }),
    });
    this.point = scene.primitives.add(new PointPrimitiveCollection()).add({
      show: false, position: Cartesian3.ZERO, pixelSize: 11, color: ciel, outlineColor: Color.fromCssColorString('#07121c'), outlineWidth: 3,
      disableDepthTestDistance: 400_000,
    });
    this.nom = scene.primitives.add(new LabelCollection()).add({
      show: false, position: Cartesian3.ZERO, font: '700 26px "B612 Mono"', scale: 0.5, fillColor: ciel, outlineWidth: 6,
      outlineColor: Color.fromCssColorString('#07121c'), style: LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cartesian2(12, 5),
      disableDepthTestDistance: 400_000,
    });
  }

  avancer(v: Visuel | null, arrivee: Aeroport | null, maintenant: number): void {
    const e = v?.avion.etat;
    const connue = Boolean(e && arrivee);
    this.ligne.show = Boolean(e && (arrivee || e.sol === 0));
    this.point.show = this.nom.show = connue;
    const etat = `${v?.avion.id}/${arrivee?.code}`;
    if (!v || !e || !this.ligne.show || (maintenant < this.prochain && etat === this.etat)) return;
    this.prochain = maintenant + 250;
    this.etat = etat;
    const ici = Cartographic.fromDegrees(e.lon, e.lat);
    if (!arrivee) {
      const d = e.vitesse * MINUTES * 60;
      const m = 111_195;
      const cap = ((e.releve.route ?? v.cap) * Math.PI) / 180;
      const fin = Cartesian3.fromDegrees(e.lon + (d * Math.sin(cap)) / (m * Math.cos(ici.latitude)), e.lat + (d * Math.cos(cap)) / m, v.hauteur);
      this.ligne.positions = [Cartesian3.clone(v.position), fin];
      return;
    }
    const la = Cartographic.fromDegrees(arrivee.lon, arrivee.lat);
    const sol = (this.scene.globe.getHeight(la) ?? 0) + 5;
    const bout = Cartesian3.fromRadians(la.longitude, la.latitude, sol);
    this.point.position = bout;
    this.nom.position = bout;
    const texte = `${arrivee.code} ${arrivee.ville}`;
    if (this.nom.text !== texte) this.nom.text = texte;
    const g = new EllipsoidGeodesic(ici, la);
    const total = g.surfaceDistance;
    const debut = Math.min(DESCENTE, total);
    const c = new Cartographic();
    this.ligne.positions = [
      Cartesian3.clone(v.position),
      ...Array.from({ length: POINTS - 2 }, (_, i) => {
        const f = (i + 1) / (POINTS - 1);
        const reste = total * (1 - f);
        g.interpolateUsingFraction(f, c);
        return Cartesian3.fromRadians(c.longitude, c.latitude, sol + (v.hauteur - sol) * Math.min(1, reste / debut));
      }),
      bout,
    ];
  }
}
