import {
  Cartesian2, Cartesian3, Cartographic, Color, EllipsoidGeodesic, type Label, LabelCollection, LabelStyle, Material,
  type PointPrimitive, PointPrimitiveCollection, type Polyline, PolylineCollection, type Scene,
} from 'cesium';
import type { Aeroport } from '../donnees/infos';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import type { Visuel } from './avions';

/** Points du tracé fixe, puis de la courbe qui part du nez de l'avion. */
const POINTS = 80;
const PROCHES = 28;
/** Au-delà de cet écart avec le tracé, l'avion a vraiment changé de route : on en trace un nouveau. */
const ECART_MAX = 8_000;
/** Distance de l'arrivée où la descente commence, en mètres. */
const DESCENTE = 200_000;
/** Sans destination connue : on prolonge le cap actuel. */
const MINUTES = 5;

interface Trace {
  cle: string;
  /** Du départ du tracé jusqu'à l'arrivée. Ne bouge jamais. */
  points: Cartesian3[];
  /** Distance qui reste jusqu'à l'arrivée, à chaque point. */
  restes: number[];
}

/**
 * Ligne de l'avion choisi vers son aéroport d'arrivée. Le tracé est fixe ; seul le début suit l'avion,
 * en courbe douce. Un pointillé sauterait à l'écran à chaque petit changement de cap.
 */
export class Route {
  private ligne: Polyline;
  private point: PointPrimitive;
  private nom: Label;
  private trace: Trace | null = null;
  private cap = 0;
  private cle = '';
  private g = new EllipsoidGeodesic();
  private avant = 0;

  constructor(private scene: Scene) {
    const ciel = Color.fromCssColorString('#9fdcff');
    this.ligne = scene.primitives.add(new PolylineCollection()).add({
      show: false, width: 2.5, positions: [Cartesian3.ZERO, Cartesian3.UNIT_X],
      material: Material.fromType('Color', { color: ciel.withAlpha(0.7) }),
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
    if (!v || !e || !this.ligne.show) {
      this.cle = '';
      return;
    }
    const dt = Math.min(1, (maintenant - this.avant) / 1000);
    this.avant = maintenant;
    const cle = `${v.avion.id}/${arrivee?.code}`;
    const route = e.sol > 0.5 ? v.cap : e.route;
    // Le cap reçu tremble un peu à chaque relevé : on suit sa moyenne.
    this.cap = cle === this.cle ? normaliser(this.cap + ecart(this.cap, route) * (1 - Math.exp(-dt / 2.5))) : route;
    this.cle = cle;
    if (!arrivee) {
      const d = e.vitesse * MINUTES * 60;
      this.ligne.positions = [Cartesian3.clone(v.position), this.devant(e.lat, e.lon, v.hauteur, d)];
      return;
    }
    const la = Cartographic.fromDegrees(arrivee.lon, arrivee.lat);
    this.g.setEndPoints(Cartographic.fromDegrees(e.lon, e.lat), la);
    const reste = this.g.surfaceDistance;
    if (this.trace?.cle !== cle || this.ecartAuTrace(v.position, reste) > ECART_MAX) this.tracer(cle, v, e.lat, e.lon, la, reste);
    const { points, restes } = this.trace!;
    const bout = points[POINTS - 1];
    this.point.position = bout;
    this.nom.position = bout;
    const texte = `${arrivee.code} ${arrivee.ville}`;
    if (this.nom.text !== texte) this.nom.text = texte;

    // Courbe de l'avion jusqu'au tracé, dans la direction où il vole. Son point d'arrivée avance avec lui, sans à-coup.
    const saut = Math.min(reste, borner(reste * 0.3, 4_000, 60_000));
    const but = this.surTrace(reste - saut);
    const apres = this.surTrace(Math.max(0, reste - saut * 1.1));
    const depart = Cartesian3.subtract(this.devant(e.lat, e.lon, v.hauteur, saut), v.position, new Cartesian3());
    const fin = Cartesian3.multiplyByScalar(Cartesian3.subtract(apres, but, new Cartesian3()), 10, new Cartesian3());
    const courbe = Array.from({ length: PROCHES }, (_, i) => {
      const k = i / (PROCHES - 1);
      const [k2, k3] = [k * k, k * k * k];
      const p = Cartesian3.multiplyByScalar(v.position, 2 * k3 - 3 * k2 + 1, new Cartesian3());
      for (const [q, f] of [[depart, k3 - 2 * k2 + k], [but, 3 * k2 - 2 * k3], [fin, k3 - k2]] as const) Cartesian3.add(p, Cartesian3.multiplyByScalar(q, f, this.s), p);
      return p;
    });
    this.ligne.positions = [...courbe, ...points.filter((_, i) => restes[i] < reste - saut)];
  }

  private s = new Cartesian3();

  private devant(lat: number, lon: number, hauteur: number, d: number): Cartesian3 {
    const m = 111_195;
    const c = this.cap * RAD;
    return Cartesian3.fromDegrees(lon + (d * Math.sin(c)) / (m * Math.cos(lat * RAD)), lat + (d * Math.cos(c)) / m, hauteur);
  }

  /** Point du tracé situé à cette distance de l'arrivée. */
  private surTrace(reste: number): Cartesian3 {
    const { points, restes } = this.trace!;
    let i = restes.findIndex((r) => r <= reste);
    if (i < 0) i = POINTS - 1;
    if (i === 0) return Cartesian3.clone(points[0]);
    return Cartesian3.lerp(points[i], points[i - 1], (reste - restes[i]) / (restes[i - 1] - restes[i]), new Cartesian3());
  }

  private ecartAuTrace(position: Cartesian3, reste: number): number {
    // À la même distance de l'arrivée ; la hauteur ne compte pas.
    const p = this.surTrace(reste);
    const d = Cartesian3.subtract(position, p, new Cartesian3());
    const haut = Cartesian3.normalize(p, new Cartesian3());
    return Math.sqrt(Math.max(0, Cartesian3.magnitudeSquared(d) - Cartesian3.dot(d, haut) ** 2));
  }

  private tracer(cle: string, v: Visuel, lat: number, lon: number, la: Cartographic, total: number): void {
    const sol = (this.scene.globe.getHeight(la) ?? 0) + 5;
    const debut = Math.min(DESCENTE, total);
    const g = new EllipsoidGeodesic(Cartographic.fromDegrees(lon, lat), la);
    const restes = Array.from({ length: POINTS }, (_, i) => total * (1 - i / (POINTS - 1)));
    const points = restes.map((r) => {
      const c = g.interpolateUsingSurfaceDistance(total - r);
      return Cartesian3.fromRadians(c.longitude, c.latitude, sol + (v.hauteur - sol) * Math.min(1, r / debut));
    });
    this.trace = { cle, points, restes };
  }
}
