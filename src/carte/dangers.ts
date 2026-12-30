import {
  BillboardCollection, Cartesian2, Cartesian3, Color, ColorGeometryInstanceAttribute, GeometryInstance, GroundPolylineGeometry, GroundPolylinePrimitive, GroundPrimitive, HorizontalOrigin,
  LabelCollection, LabelStyle, NearFarScalar, PerInstanceColorAppearance, PointPrimitiveCollection, type PointPrimitive, PolygonGeometry, PolygonHierarchy, PolylineColorAppearance, type Scene, SceneTransforms,
} from 'cesium';
import type { Alerte, Rapport, SuiviDangers } from '../donnees/dangers';
import { SECOUE, teinte } from '../donnees/dangers';
import { MOBILE } from '../appareil';

/** Pastille ronde avec trois petites vagues. */
function pastille(couleur: string): string {
  const c = document.createElement('canvas');
  c.width = c.height = 56;
  const x = c.getContext('2d')!;
  x.beginPath();
  x.arc(28, 28, 23, 0, 7);
  x.fillStyle = couleur;
  x.fill();
  x.lineWidth = 5;
  x.strokeStyle = '#07121c';
  x.stroke();
  x.lineWidth = 4.5;
  x.lineCap = 'round';
  for (const y of [20, 28, 36]) {
    x.beginPath();
    x.moveTo(15, y);
    x.bezierCurveTo(21, y - 7, 24, y - 7, 28, y);
    x.bezierCurveTo(32, y + 7, 35, y + 7, 41, y);
    x.stroke();
  }
  // Un texte, et non le dessin lui-même : Cesium reconnaît alors l'image et la garde une seule fois.
  return c.toDataURL();
}

/** Zones de turbulence sur le sol, et rapports des pilotes à leur vraie altitude. */
export class CoucheDangers {
  actif = false;
  private zones: (GroundPrimitive | GroundPolylinePrimitive)[] = [];
  private pastilles: BillboardCollection;
  private noms: LabelCollection;
  private vus: { r: Rapport; position: Cartesian3 }[] = [];
  private repere: PointPrimitive;
  private version = -1;
  private images = new Map<string, string>();

  constructor(private scene: Scene) {
    this.pastilles = scene.primitives.add(new BillboardCollection({ scene }));
    this.noms = scene.primitives.add(new LabelCollection({ scene }));
    this.repere = scene.primitives.add(new PointPrimitiveCollection()).add({
      show: false, position: Cartesian3.ZERO, pixelSize: 13, color: Color.WHITE, outlineColor: Color.fromCssColorString('#2f7fc4'), outlineWidth: 4, disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
  }

  /** L'endroit dont on lit la météo. */
  marquer(position: Cartesian3 | null): void {
    this.repere.show = position !== null;
    if (position) this.repere.position = position;
  }

  avancer(suivi: SuiviDangers, cache: boolean): void {
    const montrer = this.actif && !cache;
    this.pastilles.show = this.noms.show = montrer;
    for (const z of this.zones) z.show = montrer;
    if (!this.actif || suivi.version === this.version) return;
    this.version = suivi.version;
    this.dessinerZones(suivi.alertes);
    this.dessinerRapports(suivi.rapports);
  }

  private dessinerZones(alertes: Alerte[]): void {
    for (const z of this.zones) this.scene.primitives.remove(z);
    this.zones = [];
    const fonds: GeometryInstance[] = [];
    const bords: GeometryInstance[] = [];
    for (const a of alertes) {
      if (!SECOUE.includes(a.genre)) continue;
      const couleur = Color.fromCssColorString(teinte(a.genre, a.force));
      for (const c of a.contours) {
        // Cesium refuse deux points identiques à la suite.
        const points = Cartesian3.fromDegreesArray(c).filter((p, i, l) => !i || !Cartesian3.equalsEpsilon(p, l[i - 1], 0, 50));
        if (points.length > 1 && Cartesian3.equalsEpsilon(points[0], points[points.length - 1], 0, 50)) points.pop();
        if (points.length < 3) continue;
        const attributs = (alpha: number) => ({ color: ColorGeometryInstanceAttribute.fromColor(couleur.withAlpha(alpha)) });
        fonds.push(new GeometryInstance({ geometry: new PolygonGeometry({ polygonHierarchy: new PolygonHierarchy(points), vertexFormat: PerInstanceColorAppearance.FLAT_VERTEX_FORMAT }), attributes: attributs(0.15) }));
        bords.push(new GeometryInstance({ geometry: new GroundPolylineGeometry({ positions: points, loop: true, width: 2.5 }), attributes: attributs(0.95) }));
      }
    }
    if (!fonds.length) return;
    this.zones = [
      this.scene.groundPrimitives.add(new GroundPrimitive({ geometryInstances: fonds, appearance: new PerInstanceColorAppearance({ flat: true, translucent: true }), allowPicking: false })),
      this.scene.groundPrimitives.add(new GroundPolylinePrimitive({ geometryInstances: bords, appearance: new PolylineColorAppearance(), allowPicking: false })),
    ];
  }

  private dessinerRapports(rapports: Rapport[]): void {
    this.pastilles.removeAll();
    this.noms.removeAll();
    this.vus = [];
    for (const r of rapports) {
      if (!r.force) continue;
      const couleur = teinte('turbulence', r.force);
      const image = this.images.get(couleur) ?? pastille(couleur);
      this.images.set(couleur, image);
      const position = Cartesian3.fromDegrees(r.lon, r.lat, (r.pieds ?? r.haut ?? 0) * 0.3048 + 100);
      this.pastilles.add({ position, image, scale: 0.5, scaleByDistance: new NearFarScalar(3e5, 1, 3e6, 0.55), disableDepthTestDistance: 1_500_000 });
      if (r.pieds) {
        this.noms.add({
          position, text: `${Math.round(r.pieds / 1000)} 000 pi`, font: '700 22px "B612 Mono"', scale: 0.5, fillColor: Color.fromCssColorString(couleur), outlineColor: Color.fromCssColorString('#07121c'), outlineWidth: 6,
          style: LabelStyle.FILL_AND_OUTLINE, pixelOffset: new Cartesian2(17, 4), horizontalOrigin: HorizontalOrigin.LEFT, disableDepthTestDistance: 1_500_000, translucencyByDistance: new NearFarScalar(5e5, 1, 9e5, 0),
        });
      }
      this.vus.push({ r, position });
    }
  }

  viser(x: number, y: number): Rapport | null {
    if (!this.actif || !this.pastilles.show) return null;
    let mieux: Rapport | null = null;
    let min = MOBILE ? 26 : 17;
    for (const { r, position } of this.vus) {
      const p = SceneTransforms.worldToWindowCoordinates(this.scene, position);
      const d = p ? Math.hypot(p.x - x, p.y - y) : Infinity;
      if (d < min) [min, mieux] = [d, r];
    }
    return mieux;
  }
}
