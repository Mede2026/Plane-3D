import {
  Cartesian2, Cartesian3, Cartographic, Color, EllipsoidGeodesic, type Label, LabelCollection, LabelStyle, Material,
  type PointPrimitive, PointPrimitiveCollection, type Polyline, PolylineCollection, type Scene,
} from 'cesium';
import { type Aeroport, distanceSphere } from '../donnees/infos';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import { type Pas, rayonVirage, rejoindre, relier } from '../mouvement/chemins';
import { type Approche, PENTE, TOUCHER, surAxe } from '../mouvement/pistes';
import type { Visuel } from './avions';

/** Au-delà de cet écart avec le tracé, l'avion a vraiment changé de route : on en trace un nouveau. */
const ECART_MAX = 8_000;
/** L'avion rejoint l'axe de la piste ici, en mètres avant le seuil. */
const FINALE = 13_000;
/** Longueur de la partie tracée comme un vrai circuit d'arrivée. */
const ARRIVEE = 45_000;
/** Distance de l'arrivée où la descente commence, en mètres. */
const DESCENTE = 200_000;
/** Sans destination connue : on prolonge le cap actuel. */
const MINUTES = 5;
const M = 111_195;

const PROCHES = 24;

interface Trace {
  cle: string;
  /** Du départ du tracé jusqu'à l'arrivée. Ne bouge jamais. */
  points: Cartesian3[];
  /** Distance à voler jusqu'à l'arrivée, à chaque point. */
  restes: number[];
  /** Bout du tracé déjà passé. */
  ici: number;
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
  /** Distance qui reste à voler jusqu'à la piste, en mètres. */
  reste: number | null = null;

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

  avancer(v: Visuel | null, arrivee: Aeroport | null, piste: Approche | null, maintenant: number, cache = false): void {
    const e = v?.avion.etat;
    // Au sol, il n'y a plus de route à montrer : seulement la destination, avant le départ.
    const arrive = Boolean(e && arrivee && e.sol > 0.5 && Math.hypot((e.lat - arrivee.lat) * M, ecart(e.lon, arrivee.lon) * M * Math.cos(e.lat * RAD)) < 8_000);
    const connue = Boolean(e && arrivee && !arrive);
    this.ligne.show = !cache && Boolean(e && (connue || (!arrivee && e.sol === 0)));
    this.point.show = this.nom.show = connue && !cache;
    this.reste = null;
    if (!v || !e || !this.ligne.show) {
      this.cle = '';
      return;
    }
    const dt = Math.min(1, (maintenant - this.avant) / 1000);
    this.avant = maintenant;
    const cle = `${v.avion.id}/${arrivee?.code}/${piste?.nom ?? ''}`;
    const route = e.sol > 0.5 ? v.cap : e.route;
    // Le cap reçu tremble un peu à chaque relevé : on suit sa moyenne.
    this.cap = cle === this.cle ? normaliser(this.cap + ecart(this.cap, route) * (1 - Math.exp(-dt / 2.5))) : route;
    this.cle = cle;
    if (!arrivee) {
      const d = e.vitesse * MINUTES * 60;
      this.ligne.positions = [Cartesian3.clone(v.position), this.devant(e.lat, e.lon, v.hauteur, d)];
      return;
    }
    if (this.trace?.cle !== cle) this.tracer(cle, v, e, arrivee, piste);
    let reste = this.progresser(v.position);
    // Près de la piste, un petit détour compte déjà ; de loin, on tolère plus.
    if (this.ecartAuTrace(v.position, reste) > borner(reste * 0.12, 700, ECART_MAX)) {
      this.tracer(cle, v, e, arrivee, piste);
      reste = this.progresser(v.position);
    }
    this.reste = reste;
    const { points, restes } = this.trace!;
    const bout = points[points.length - 1];
    this.point.position = bout;
    this.nom.position = bout;
    const texte = `${arrivee.code} ${arrivee.ville}${piste ? ` · piste ${piste.nom}` : ''}`;
    if (this.nom.text !== texte) this.nom.text = texte;

    // Petite courbe de l'avion jusqu'au tracé. Son point d'arrivée avance avec lui, sans à-coup.
    const saut = Math.min(reste, borner(reste * 0.15, 500, 25_000));
    const but = this.surTrace(reste - saut);
    const apres = this.surTrace(Math.max(0, reste - saut * 1.1));
    const avantBut = this.surTrace(reste - saut * 0.9);
    const depart = Cartesian3.subtract(this.devant(e.lat, e.lon, v.hauteur, saut), v.position, new Cartesian3());
    const fin = Cartesian3.multiplyByScalar(Cartesian3.subtract(apres, avantBut, new Cartesian3()), 5, new Cartesian3());
    const courbe = Array.from({ length: PROCHES }, (_, i) => {
      const k = i / (PROCHES - 1);
      const [k2, k3] = [k * k, k * k * k];
      const p = Cartesian3.multiplyByScalar(v.position, 2 * k3 - 3 * k2 + 1, new Cartesian3());
      for (const [q, f] of [[depart, k3 - 2 * k2 + k], [but, 3 * k2 - 2 * k3], [fin, k3 - k2]] as const) Cartesian3.add(p, Cartesian3.multiplyByScalar(q, f, this.s), p);
      return p;
    });
    this.ligne.positions = [...courbe, ...points.filter((_, i) => restes[i] < reste - saut - 1)];
  }

  private s = new Cartesian3();

  private devant(lat: number, lon: number, hauteur: number, d: number): Cartesian3 {
    const c = this.cap * RAD;
    return Cartesian3.fromDegrees(lon + (d * Math.sin(c)) / (M * Math.cos(lat * RAD)), lat + (d * Math.cos(c)) / M, hauteur);
  }

  /** Avance le long du tracé jusqu'au point le plus près de l'avion. Donne la distance qui reste. */
  private progresser(position: Cartesian3): number {
    const t = this.trace!;
    const { points, restes } = t;
    let min = Infinity;
    let ici = restes[t.ici];
    let bout = t.ici;
    for (let i = t.ici; i < points.length - 1 && restes[t.ici] - restes[i] < 60_000; i++) {
      const [a, b] = [points[i], points[i + 1]];
      const ab = Cartesian3.subtract(b, a, new Cartesian3());
      const l2 = Cartesian3.magnitudeSquared(ab);
      const k = l2 ? borner(Cartesian3.dot(Cartesian3.subtract(position, a, this.s), ab) / l2, 0, 1) : 0;
      const d = Cartesian3.distance(position, Cartesian3.add(a, Cartesian3.multiplyByScalar(ab, k, ab), ab));
      if (d < min - 0.5) {
        min = d;
        ici = restes[i] + (restes[i + 1] - restes[i]) * k;
        bout = i;
      }
    }
    t.ici = bout;
    return ici;
  }

  /** Point du tracé situé à cette distance de l'arrivée. */
  private surTrace(reste: number): Cartesian3 {
    const { points, restes } = this.trace!;
    let i = restes.findIndex((r) => r <= reste);
    if (i < 0) i = points.length - 1;
    if (i === 0) return Cartesian3.clone(points[0]);
    return Cartesian3.lerp(points[i], points[i - 1], (reste - restes[i]) / Math.max(0.01, restes[i - 1] - restes[i]), new Cartesian3());
  }

  private ecartAuTrace(position: Cartesian3, reste: number): number {
    // À la même distance de l'arrivée ; la hauteur ne compte pas.
    const p = this.surTrace(reste);
    const d = Cartesian3.subtract(position, p, new Cartesian3());
    const haut = Cartesian3.normalize(p, new Cartesian3());
    return Math.sqrt(Math.max(0, Cartesian3.magnitudeSquared(d) - Cartesian3.dot(d, haut) ** 2));
  }

  /** Trace un chemin volable : virage de départ, grand cercle, puis circuit d'arrivée dans l'axe de la piste. */
  private tracer(cle: string, v: Visuel, e: { lat: number; lon: number; vitesse: number; sol: number }, arrivee: Aeroport, piste: Approche | null): void {
    const but = piste ? surAxe(piste, TOUCHER) : arrivee;
    const lieux: { lat: number; lon: number }[] = [];
    const ajouter = (centre: { lat: number; lon: number }, pas: Pas[]) => {
      for (const p of pas) lieux.push({ lat: centre.lat + p.y / M, lon: centre.lon + p.x / (M * Math.cos(centre.lat * RAD)) });
    };
    const plan = (centre: { lat: number; lon: number }, l: { lat: number; lon: number }) => ({ x: ecart(centre.lon, l.lon) * M * Math.cos(centre.lat * RAD), y: (l.lat - centre.lat) * M });
    const rayon = rayonVirage(Math.max(70, e.vitesse));
    const cap = e.sol > 0.5 ? null : this.cap;
    const total = this.distance(e, but);
    const entree = piste ? surAxe(piste, -FINALE) : but;
    const arriver = (de: Pas) => {
      // Repère centré sur le but, en mètres.
      if (!piste) return ajouter(but, rejoindre(de, { x: 0, y: 0 }, rayonVirage(110), 400));
      const f = { ...plan(but, entree), cap: piste.cap };
      const avant = -(de.x * Math.sin(piste.cap * RAD) + de.y * Math.cos(piste.cap * RAD));
      const cote = Math.abs(de.x * Math.cos(piste.cap * RAD) - de.y * Math.sin(piste.cap * RAD));
      const aligne = Math.abs(ecart(de.cap, piste.cap)) < 20 && avant > 0 && cote < 150 + avant * 0.06;
      if (aligne) return ajouter(but, rejoindre(de, { x: 0, y: 0 }, rayonVirage(80), 400));
      // Déjà plus près que l'entrée normale : il rejoint l'axe plus court.
      const pres = avant > 5_000 && avant < FINALE + 6_000 ? Math.max(4_500, avant - 6_000) : FINALE;
      const g = pres === FINALE ? f : { ...plan(but, surAxe(piste, -pres)), cap: piste.cap };
      const circuit = relier(de, g, rayonVirage(Math.min(110, Math.max(75, e.vitesse))), 400);
      ajouter(but, [...circuit, ...rejoindre(circuit[circuit.length - 1], { x: 0, y: 0 }, rayonVirage(75), 400).slice(1)]);
    };

    if (total < ARRIVEE + 25_000 && cap !== null) arriver({ ...plan(but, e), cap });
    else {
      // Loin : virage vers la destination, puis le plus court chemin sur la Terre.
      this.g.setEndPoints(Cartographic.fromDegrees(e.lon, e.lat), Cartographic.fromDegrees(entree.lon, entree.lat));
      const d = this.g.surfaceDistance;
      const point = (s: number) => {
        const c = this.g.interpolateUsingSurfaceDistance(s);
        return { lat: c.latitude / RAD, lon: c.longitude / RAD };
      };
      const debut = Math.min(d * 0.3, 60_000);
      if (cap !== null) ajouter(e, rejoindre({ x: 0, y: 0, cap }, plan(e, point(debut)), rayon, 1_500));
      else lieux.push({ lat: e.lat, lon: e.lon });
      const stop = Math.max(debut, d - ARRIVEE);
      const n = Math.max(2, Math.ceil((stop - debut) / 25_000));
      for (let i = 1; i <= n; i++) lieux.push(point(debut + ((stop - debut) * i) / n));
      const p = plan(but, point(stop));
      const q = plan(but, point(stop - 2_000));
      arriver({ ...p, cap: normaliser(Math.atan2(p.x - q.x, p.y - q.y) / RAD) });
    }
    const restes = [0];
    for (let i = lieux.length - 2; i >= 0; i--) restes.unshift(restes[0] + this.distance(lieux[i], lieux[i + 1]));
    const sol = (this.scene.globe.getHeight(Cartographic.fromDegrees(but.lon, but.lat)) ?? piste?.alt ?? 0) + 5;
    const long = restes[0];
    const debut = Math.min(DESCENTE, long);
    const points = lieux.map((l, i) => {
      const r = restes[i];
      // Descente régulière, puis la vraie pente de 3° en finale.
      const h = Math.min(v.hauteur, Math.max(sol + (v.hauteur - sol) * Math.min(1, r / debut), sol + Math.min(r, FINALE) * PENTE));
      return Cartesian3.fromDegrees(l.lon, l.lat, h);
    });
    this.trace = { cle, points, restes, ici: 0 };
  }

  private distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
    const d = Math.hypot((b.lat - a.lat) * M, ecart(a.lon, b.lon) * M * Math.cos(((a.lat + b.lat) / 2) * RAD));
    return d < 100_000 ? d : distanceSphere(a.lat, a.lon, b.lat, b.lon);
  }
}
