// Zoom, inclinaison et rotation. Le zoom de Cesium se mesure depuis le sol : près d'un avion suivi, il sautait de
// plusieurs kilomètres, et le pincement inclinait la carte en même temps. Ici, un geste fait une seule chose.
import {
  CameraEventType, Cartesian2, Cartesian3, type CesiumWidget, KeyboardEventModifier, Math as CMath, Matrix3, Matrix4, Quaternion,
} from 'cesium';
import { adoucir, borner } from '../mouvement/angles';
import type { Poursuite } from './poursuite';

const PRES_LIBRE = 60;
const PRES_AVION = 45;
const LOIN_AVION = 60_000;
const LOIN = 25_000_000;

/** Regard vers le bas exigé à cette hauteur, en degrés : de l'espace, la Terre reste au milieu de l'écran. */
export const regardMin = (hauteur: number) => 88 * adoucir((hauteur - 500_000) / 5_500_000);

type Doigt = { x: number; y: number; x0: number; y0: number };

export class Gestes {
  /** Zoom qui reste à faire, en logarithme : négatif = se rapprocher. */
  private reste = 0;
  private ancre: Cartesian3 | null = null;
  private ancreA = new Cartesian2(-1e4, 0);
  private ancreQuand = 0;
  private doigts = new Map<number, Doigt>();
  private mode: 'attente' | 'zoom' | 'incliner' = 'attente';
  private pince = { d: 0, angle: 0, x: 0, y: 0, tourne: 0 };
  /** Vue du hublot : aucun geste de carte. */
  bloque = false;

  constructor(
    private carte: CesiumWidget,
    private poursuite: Poursuite,
  ) {
    const c = carte.scene.screenSpaceCameraController;
    c.zoomEventTypes = [];
    c.tiltEventTypes = [
      CameraEventType.MIDDLE_DRAG, CameraEventType.RIGHT_DRAG,
      { eventType: CameraEventType.LEFT_DRAG, modifier: KeyboardEventModifier.CTRL },
    ] as never;
    const toile = carte.scene.canvas;
    toile.addEventListener('wheel', (e) => this.molette(e), { passive: false });
    toile.addEventListener('pointerdown', (e) => this.poserDoigt(e));
    addEventListener('pointermove', (e) => this.bouger(e));
    for (const nom of ['pointerup', 'pointercancel'] as const) addEventListener(nom, (e) => this.leverDoigt(e));
    // Pavé tactile dans Safari : sans ceci, c'est toute la page qui grossit.
    let echelle = 1;
    toile.addEventListener('gesturestart', (e) => (e.preventDefault(), (echelle = 1)));
    toile.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const s = (e as unknown as { scale: number }).scale;
      if (!this.doigts.size && s > 0) this.demander(Math.log(echelle / s), new Cartesian2((e as MouseEvent).offsetX, (e as MouseEvent).offsetY));
      echelle = s;
    });
  }

  private get centre(): Cartesian2 {
    const { clientWidth, clientHeight } = this.carte.scene.canvas;
    return new Cartesian2(clientWidth / 2, clientHeight / 2);
  }

  /** Boutons + et −. `facteur` < 1 rapproche, > 1 éloigne. */
  zoomer(facteur: number): void {
    this.demander(Math.log(facteur), this.centre);
  }

  private demander(log: number, ou: Cartesian2): void {
    if (this.bloque) return;
    if (!this.poursuite.hex) this.arreterVol();
    // Changer de sens répond tout de suite, sans finir l'ancien mouvement.
    if (log * this.reste < 0) this.reste = 0;
    this.reste = borner(this.reste + log, -3, 3);
    if (!this.poursuite.hex) this.ancrer(ou);
  }

  private arreterVol(): void {
    if (!this.carte.scene.screenSpaceCameraController.enableInputs) this.carte.camera.cancelFlight();
  }

  private molette(e: WheelEvent): void {
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    this.demander(borner(px, -160, 160) * (e.ctrlKey ? 0.009 : 0.0024), new Cartesian2(e.offsetX, e.offsetY));
  }

  /** Point du sol qui reste sous la souris ou sous les doigts pendant le zoom. */
  private ancrer(ou: Cartesian2, force = false): void {
    const t = performance.now();
    const garder = !force && this.ancre && t - this.ancreQuand < 500 && Cartesian2.distance(ou, this.ancreA) < 14;
    this.ancreQuand = t;
    if (garder) return;
    Cartesian2.clone(ou, this.ancreA);
    const { camera, scene } = this.carte;
    const rayon = camera.getPickRay(ou);
    if (!rayon) return;
    const h = Math.max(100, camera.positionCartographic.height);
    const p = scene.globe.pick(rayon, scene) ?? camera.pickEllipsoid(ou) ?? (h > 500_000 ? camera.pickEllipsoid(this.centre) : undefined);
    // Vers l'horizon, le point est trop loin : un seul cran de zoom traverserait la région.
    const max = h * 5;
    // Souris à côté de la Terre : on vise son centre visible.
    if (p && h > 500_000) return void (this.ancre = Cartesian3.clone(p));
    const d = p ? Math.min(max, Cartesian3.distance(p, camera.positionWC)) : max;
    this.ancre = Cartesian3.add(rayon.origin, Cartesian3.multiplyByScalar(rayon.direction, d, new Cartesian3()), new Cartesian3());
  }

  private poserDoigt(e: PointerEvent): void {
    if (e.pointerType !== 'touch') return;
    this.doigts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    if (this.doigts.size !== 2) return;
    this.mode = 'attente';
    this.pince = this.mesurer();
    this.reste = 0;
    if (!this.poursuite.hex && !this.bloque) this.arreterVol();
  }

  private leverDoigt(e: PointerEvent): void {
    if (this.doigts.delete(e.pointerId)) this.mode = 'attente';
  }

  private mesurer() {
    const [a, b] = [...this.doigts.values()];
    return { d: Math.max(20, Math.hypot(b.x - a.x, b.y - a.y)), angle: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, tourne: 0 };
  }

  private bouger(e: PointerEvent): void {
    const f = this.doigts.get(e.pointerId);
    if (!f) return;
    f.x = e.clientX;
    f.y = e.clientY;
    if (this.doigts.size !== 2 || this.bloque) return;
    const m = this.mesurer();
    const p = this.pince;
    if (this.mode === 'attente') {
      const [a, b] = [...this.doigts.values()];
      const [ya, yb] = [a.y - a.y0, b.y - b.y0];
      const ecartement = Math.abs(m.d / p.d - 1);
      if (Math.max(Math.abs(ya), Math.abs(yb), Math.abs(m.d - p.d), Math.abs(m.x - p.x)) < 9) return;
      // Deux doigts qui glissent ensemble vers le haut ou le bas : on incline. Sinon : on zoome.
      const ensemble = ya * yb > 0 && Math.min(Math.abs(ya), Math.abs(yb)) > 5 && Math.abs(m.y - p.y) > 1.5 * Math.abs(m.x - p.x);
      this.mode = ensemble && ecartement < 0.1 && !this.poursuite.hex ? 'incliner' : 'zoom';
      this.ancre = null;
      if (!this.poursuite.hex) this.ancrer(this.mode === 'zoom' ? new Cartesian2(m.x, m.y) : this.centre, true);
      this.pince = m;
      return;
    }
    const tour = Math.atan2(Math.sin(m.angle - p.angle), Math.cos(m.angle - p.angle));
    m.tourne = p.tourne + tour;
    this.pince = m;
    if (this.mode === 'incliner') return this.incliner(((m.y - p.y) / this.carte.scene.canvas.clientHeight) * 110);
    this.echelle(Math.log(p.d / m.d));
    if (this.poursuite.hex) return;
    // Une petite rotation involontaire est ignorée.
    if (Math.abs(m.tourne) > 0.16) this.tourner(this.verticale(), tour, this.ancre!);
    this.glisser(new Cartesian2(m.x, m.y));
  }

  private verticale(): Cartesian3 {
    return Cartesian3.normalize(this.ancre ?? this.carte.camera.positionWC, new Cartesian3());
  }

  private libre(): boolean {
    return Matrix4.equals(this.carte.camera.transform, Matrix4.IDENTITY);
  }

  private tourner(axe: Cartesian3, angle: number, pivot: Cartesian3): void {
    if (!this.libre() || Math.abs(angle) < 1e-9) return;
    const { camera } = this.carte;
    const m = Matrix3.fromQuaternion(Quaternion.fromAxisAngle(axe, angle));
    const bras = Matrix3.multiplyByVector(m, Cartesian3.subtract(camera.position, pivot, new Cartesian3()), new Cartesian3());
    Cartesian3.add(pivot, bras, camera.position);
    for (const v of [camera.direction, camera.up, camera.right]) Matrix3.multiplyByVector(m, v, v);
  }

  private incliner(degres: number): void {
    if (!this.ancre || !this.libre()) return;
    const { camera } = this.carte;
    const pitch = CMath.toDegrees(camera.pitch);
    const but = borner(pitch - degres, -89.5, -3);
    this.tourner(Cartesian3.clone(camera.right), CMath.toRadians(but - pitch), this.ancre);
  }

  /** Ramène le point agrippé sous les doigts : la carte les suit pendant le pincement. */
  private glisser(ou: Cartesian2): void {
    if (!this.ancre) return;
    const { camera } = this.carte;
    const rayon = camera.getPickRay(ou);
    if (!rayon) return;
    const r = Cartesian3.magnitude(this.ancre);
    const b = Cartesian3.dot(rayon.origin, rayon.direction);
    const delta = b * b - Cartesian3.magnitudeSquared(rayon.origin) + r * r;
    if (delta < 0) return;
    const d = -b - Math.sqrt(delta);
    if (d < 0 || d > 6 * Cartesian3.distance(rayon.origin, this.ancre)) return;
    const q = Cartesian3.add(rayon.origin, Cartesian3.multiplyByScalar(rayon.direction, d, new Cartesian3()), new Cartesian3());
    const axe = Cartesian3.cross(q, this.ancre, new Cartesian3());
    const long = Cartesian3.magnitude(axe);
    if (long < 1) return;
    this.tourner(Cartesian3.divideByScalar(axe, long, axe), Math.asin(Math.min(1, long / (Cartesian3.magnitude(q) * r))), Cartesian3.ZERO);
  }

  /** Multiplie la distance au point visé. En suivi, le point visé est l'avion. */
  private echelle(log: number): void {
    const { camera } = this.carte;
    if (this.poursuite.hex) {
      if (!this.poursuite.pret) return;
      const d = Cartesian3.magnitude(camera.position);
      const but = borner(d * Math.exp(log), PRES_AVION, LOIN_AVION);
      Cartesian3.multiplyByScalar(camera.position, but / d, camera.position);
      return;
    }
    if (!this.ancre || !this.libre()) return;
    const bras = Cartesian3.subtract(camera.position, this.ancre, new Cartesian3());
    const d = Cartesian3.magnitude(bras);
    const but = Math.max(log < 0 ? Math.min(d, PRES_LIBRE) : 0, d * Math.exp(log));
    const pos = Cartesian3.add(this.ancre, Cartesian3.multiplyByScalar(bras, but / d, bras), bras);
    if (log > 0 && Cartesian3.magnitude(pos) - 6_371_000 > LOIN) return;
    Cartesian3.clone(pos, camera.position);
    this.redresser();
  }

  /** Garde l'horizon droit, et la Terre au milieu quand on est très haut. */
  private redresser(): void {
    const { camera } = this.carte;
    const haut = Cartesian3.normalize(camera.position, new Cartesian3());
    // L'aile droite de la caméra donne l'orientation même quand on regarde à la verticale, où le cap n'existe plus.
    const devant = Cartesian3.cross(haut, camera.right, new Cartesian3());
    if (Cartesian3.magnitude(devant) < 0.05) return;
    Cartesian3.normalize(devant, devant);
    const bas = -Cartesian3.dot(camera.direction, haut);
    const avant = Math.max(0.001, Cartesian3.dot(camera.direction, devant));
    const site = Math.max(Math.atan2(bas, avant), CMath.toRadians(regardMin(camera.positionCartographic.height)));
    const direction = Cartesian3.subtract(
      Cartesian3.multiplyByScalar(devant, Math.cos(site), new Cartesian3()), Cartesian3.multiplyByScalar(haut, Math.sin(site), new Cartesian3()), new Cartesian3(),
    );
    const droite = Cartesian3.cross(devant, haut, new Cartesian3());
    Cartesian3.clone(direction, camera.direction);
    Cartesian3.clone(droite, camera.right);
    Cartesian3.cross(droite, direction, camera.up);
  }

  avancer(dt: number): void {
    if (this.bloque || Math.abs(this.reste) < 1e-4) return void (this.reste = 0);
    if (!this.poursuite.hex && !this.carte.scene.screenSpaceCameraController.enableInputs) return;
    const pas = Math.abs(this.reste) < 0.004 ? this.reste : this.reste * (1 - Math.exp(-dt / 0.09));
    this.reste -= pas;
    this.echelle(pas);
  }
}
