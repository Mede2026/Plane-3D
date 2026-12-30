import {
  Cartesian2, Cartesian3, Cartographic, Color, EllipsoidGeodesic, type Label, LabelCollection, LabelStyle, Material,
  type PointPrimitive, PointPrimitiveCollection, type Polyline, PolylineCollection, type Scene,
} from 'cesium';
import { type Aeroport, distanceSphere } from '../donnees/infos';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import { type Pas, rayonReel, rayonVirage, rejoindre, relier } from '../mouvement/chemins';
import { type Approche, PENTE, TOUCHER, relatif, surAxe } from '../mouvement/pistes';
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
  lieux: { lat: number; lon: number }[];
  /** Altitude de la piste d'arrivée. */
  sol: number;
  /** Du départ du tracé jusqu'à l'arrivée. Seule leur hauteur change, pendant la montée. */
  points: Cartesian3[];
  /** Hauteur de l'avion et croisière prévue quand les points ont été placés. */
  profil: [number, number];
  /** Distance à voler jusqu'à l'arrivée, à chaque point. */
  restes: number[];
  /** Bout du tracé déjà passé. */
  ici: number;
}

/** Un avion de ligne atteint les deux tiers de la montée qui lui reste après cette distance, en mètres. */
const MONTEE = 90_000;
/** Altitude de croisière habituelle pour cette distance, en mètres. */
export const croisiere = (reste: number) => borner(reste * 0.03, 1_500, 11_000);

/** Hauteur prévue à `r` mètres de l'arrivée, pour un avion à `h` mètres qui en est à `reste` et vise la croisière `c`. */
export function profil(r: number, reste: number, h: number, c: number, sol: number): number {
  const monte = h + (c - h) * (1 - Math.exp(-Math.max(0, reste - r) / MONTEE));
  // Descente régulière, puis la vraie pente de 3° en finale.
  const debut = Math.min(DESCENTE, reste);
  const descente = sol + (Math.max(h, monte) - sol) * Math.min(1, r / Math.max(1, debut));
  // Un vol court redescend avant d'être arrivé en croisière.
  const arrivee = c > h ? sol + r * PENTE : Infinity;
  return Math.min(c > h ? monte : descente, arrivee, Math.max(descente, sol + Math.min(r, FINALE) * PENTE));
}

/** Vrai si l'avion est au sol à destination, ou sur le point de toucher : plus aucune route à montrer. */
export function pose(e: { lat: number; lon: number; alt: number; sol: number; vz: number }, arrivee: { lat: number; lon: number }, piste: Approche | null): boolean {
  if (Math.hypot((e.lat - arrivee.lat) * M, ecart(e.lon, arrivee.lon) * M * Math.cos(e.lat * RAD)) > 8_000) return false;
  if (e.sol > 0.5) return true;
  if (!piste || e.vz > 2) return false;
  const { avant, cote } = relatif(piste, e.lat, e.lon);
  return e.alt - piste.alt < 40 || (avant > 0 && Math.abs(cote) < 200 && e.alt - piste.alt < 150);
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
  /** Virage en cours, en degrés par seconde. */
  private w = 0;
  /** Dernier nouveau tracé, et depuis quand l'avion contredit celui-ci. */
  private traceA = 0;
  private desaccord = 0;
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
    const arrive = Boolean(e && arrivee && pose(e, arrivee, piste));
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
    // Virage : l'inclinaison de l'avion le montre en premier, avant même que sa route change.
    const penche = e.sol > 0.5 || e.vitesse < 40 ? 0 : (9.81 * Math.tan(borner(e.roulis, -40, 40) * RAD)) / e.vitesse / RAD;
    this.w = cle === this.cle ? this.w + (penche - this.w) * (1 - Math.exp(-dt / 1.2)) : penche;
    // Le cap reçu tremble un peu à chaque relevé : on suit sa moyenne, mais de près pendant un virage.
    this.cap = cle === this.cle ? normaliser(this.cap + ecart(this.cap, route) * (1 - Math.exp(-dt / (Math.abs(this.w) > 0.4 ? 0.5 : 2.5)))) : route;
    this.cle = cle;
    // Tout près sans connaître la piste : tout droit, plutôt que vers le milieu de l'aéroport.
    if (!arrivee || (!piste && this.distance(e, arrivee) < 40_000)) {
      this.trace = null;
      // Il garde sa pente, qui diminue peu à peu. Plusieurs points : une seule longue corde passerait sous la courbure de la Terre.
      const t = MINUTES * 60;
      const bas = this.scene.globe.getHeight(Cartographic.fromDegrees(e.lon, e.lat)) ?? 0;
      // Un virage en cours continue une douzaine de secondes, puis l'avion se redresse.
      const tourne = Math.abs(this.w) > 0.4 ? borner(this.w * 12, -80, 80) : 0;
      const instants = [...(tourne ? [0, 3, 6, 9, 12, 15, 18, 21] : [0]), ...Array.from({ length: 12 }, (_, i) => ((i + 1) / 12) * t)];
      const cos = Math.cos(e.lat * RAD);
      let [x, y, avant] = [0, 0, 0];
      this.ligne.positions = instants.map((s) => {
        const milieu = (s + avant) / 2;
        const c = (this.cap + tourne * (tourne ? 1 - Math.max(0, 1 - milieu / 24) ** 2 : 0)) * RAD;
        x += e.vitesse * (s - avant) * Math.sin(c);
        y += e.vitesse * (s - avant) * Math.cos(c);
        avant = s;
        const h = v.hauteur + this.vz * 150 * (1 - Math.exp(-s / 150));
        return s ? Cartesian3.fromDegrees(e.lon + x / (M * cos), e.lat + y / M, borner(h, Math.min(v.hauteur, bas + 60), 13_500)) : Cartesian3.clone(v.position);
      });
      return;
    }
    if (this.trace?.cle !== cle) this.tracer(cle, v, e, arrivee, piste);
    let reste = this.progresser(v.position);
    // Près de la piste, un petit détour compte déjà ; de loin, on tolère plus.
    if (this.ecartAuTrace(v.position, reste) > borner(reste * 0.12, 700, ECART_MAX)) {
      this.tracer(cle, v, e, arrivee, piste);
      reste = this.progresser(v.position);
    }
    // L'avion tourne d'un autre bord que le tracé, ou ne tourne pas quand il le devrait : c'est l'avion qui a raison.
    if (e.sol < 0.5) {
      const faux = ecart(this.cap, this.capTrace(reste - e.vitesse * 4));
      const contraire = Math.abs(this.w) > 0.4 && Math.abs(faux) > 4 && faux * this.w < 0;
      this.desaccord = contraire || Math.abs(faux) > 20 ? this.desaccord + dt : 0;
      if (this.desaccord > 0.7 && maintenant - this.traceA > 1_000) {
        this.tracer(cle, v, e, arrivee, piste);
        reste = this.progresser(v.position);
      }
    }
    this.reste = reste;
    this.placerHauteurs(v.hauteur, reste, dt);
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
    // Au départ de la courbe, la vraie pente de l'avion.
    const pente = e.vitesse > 30 ? borner(this.vz / e.vitesse, -0.15, 0.25) : 0;
    const depart = Cartesian3.subtract(this.devant(e.lat, e.lon, v.hauteur + pente * saut, saut), v.position, new Cartesian3());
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
  /** Montée de l'avion, lissée sur 3 secondes. */
  private vz = 0;
  /** 1 = en montée vers la croisière, 0 = déjà en croisière ou en descente. */
  private monte = 0;

  /** Replace les points à leur hauteur quand l'avion a assez monté ou descendu. */
  private placerHauteurs(h: number, reste: number, dt: number): void {
    const t = this.trace!;
    // Bas et encore loin de l'arrivée, il va monter : au sol avant le départ, ou en palier après le décollage.
    const but = this.vz > 1.5 || (this.vz > -1 && h < croisiere(reste) * 0.5) ? 1 : this.vz < 0.5 ? 0 : Math.round(this.monte);
    this.monte = Number.isNaN(t.profil[0]) ? but : this.monte + (but - this.monte) * (1 - Math.exp(-dt / 2));
    const c = h + Math.max(0, croisiere(reste) - h) * this.monte;
    if (Math.abs(h - t.profil[0]) < 4 && Math.abs(c - t.profil[1]) < 10) return;
    t.profil = [h, c];
    for (let i = t.ici; i < t.points.length; i++) {
      const { lat, lon } = t.lieux[i];
      Cartesian3.fromDegrees(lon, lat, profil(t.restes[i], reste, h, c, t.sol), undefined, t.points[i]);
    }
  }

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

  /** Direction du tracé à cette distance de l'arrivée, en degrés. */
  private capTrace(reste: number): number {
    const { lieux, restes } = this.trace!;
    let i = restes.findIndex((r) => r < reste);
    if (i < 1) i = i < 0 ? lieux.length - 1 : 1;
    const [a, b] = [lieux[i - 1], lieux[i]];
    return normaliser(Math.atan2(ecart(a.lon, b.lon) * Math.cos(a.lat * RAD), b.lat - a.lat) / RAD);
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
    const w = e.sol > 0.5 ? 0 : this.w;
    const sens = Math.abs(w) > 0.4 ? Math.sign(w) : 0;
    const rayon = rayonReel(Math.max(70, e.vitesse), w);
    const cap = e.sol > 0.5 ? null : this.cap;
    const total = this.distance(e, but);
    const entree = piste ? surAxe(piste, -FINALE) : but;
    const arriver = (de: Pas, bord = 0) => {
      // Repère centré sur le but, en mètres.
      if (!piste) return ajouter(but, rejoindre(de, { x: 0, y: 0 }, rayonVirage(110), 400, bord));
      const f = { ...plan(but, entree), cap: piste.cap };
      const avant = -(de.x * Math.sin(piste.cap * RAD) + de.y * Math.cos(piste.cap * RAD));
      const cote = Math.abs(de.x * Math.cos(piste.cap * RAD) - de.y * Math.sin(piste.cap * RAD));
      const aligne = Math.abs(ecart(de.cap, piste.cap)) < 20 && avant > 0 && cote < 150 + avant * 0.06;
      if (aligne) return ajouter(but, rejoindre(de, { x: 0, y: 0 }, rayonVirage(80), 400));
      // Déjà plus près que l'entrée normale : il rejoint l'axe plus court.
      const pres = avant > 5_000 && avant < FINALE + 6_000 ? Math.max(4_500, avant - 6_000) : FINALE;
      const g = pres === FINALE ? f : { ...plan(but, surAxe(piste, -pres)), cap: piste.cap };
      const circuit = relier(de, g, rayonVirage(Math.min(110, Math.max(75, e.vitesse))), 400, bord);
      ajouter(but, [...circuit, ...rejoindre(circuit[circuit.length - 1], { x: 0, y: 0 }, rayonVirage(75), 400).slice(1)]);
    };

    if (total < ARRIVEE + 25_000 && cap !== null) arriver({ ...plan(but, e), cap }, sens);
    else {
      // Loin : virage vers la destination, puis le plus court chemin sur la Terre.
      this.g.setEndPoints(Cartographic.fromDegrees(e.lon, e.lat), Cartographic.fromDegrees(entree.lon, entree.lat));
      const d = this.g.surfaceDistance;
      const point = (s: number) => {
        const c = this.g.interpolateUsingSurfaceDistance(s);
        return { lat: c.latitude / RAD, lon: c.longitude / RAD };
      };
      const debut = Math.min(d * 0.3, 60_000);
      if (cap !== null) ajouter(e, rejoindre({ x: 0, y: 0, cap }, plan(e, point(debut)), rayon, 1_500, sens));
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
    const points = lieux.map((l) => Cartesian3.fromDegrees(l.lon, l.lat, v.hauteur));
    this.traceA = this.avant;
    this.desaccord = 0;
    this.trace = { cle, lieux, sol, points, restes, ici: 0, profil: [NaN, NaN] };
  }

  private distance(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
    const d = Math.hypot((b.lat - a.lat) * M, ecart(a.lon, b.lon) * M * Math.cos(((a.lat + b.lat) / 2) * RAD));
    return d < 100_000 ? d : distanceSphere(a.lat, a.lon, b.lat, b.lon);
  }
}
