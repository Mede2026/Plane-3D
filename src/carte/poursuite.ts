import { type Camera, Cartesian3, Math as CMath, Matrix3, Matrix4, type Scene } from 'cesium';
import { RAD, adoucir, ecart, normaliser } from '../mouvement/angles';
import type { Visuel } from './avions';

const DUREE = 2.2;

/**
 * Caméra de poursuite. Elle vit dans un repère accroché à l'avion et qui tourne avec lui,
 * donc l'avion ne tremble pas à l'écran. L'utilisateur peut tourner et zoomer dans ce repère.
 */
export class Poursuite {
  private cap = 0;
  private temps = 0;
  private depart: { pos: Cartesian3; dir: Cartesian3; haut: Cartesian3 } | null = null;
  private camera: Camera;
  private zoomMin: number;
  hex: string | null = null;

  constructor(private scene: Scene) {
    this.camera = scene.camera;
    this.zoomMin = scene.screenSpaceCameraController.minimumZoomDistance;
  }

  suivre(v: Visuel): void {
    this.arreter();
    this.camera.cancelFlight();
    this.hex = v.avion.hex;
    this.cap = v.cap;
    this.temps = 0;
    const c = this.camera;
    this.depart = { pos: Cartesian3.clone(c.positionWC), dir: Cartesian3.clone(c.directionWC), haut: Cartesian3.clone(c.upWC) };
    this.scene.screenSpaceCameraController.enableInputs = false;
    this.scene.screenSpaceCameraController.minimumZoomDistance = 45;
  }

  arreter(): void {
    if (!this.hex) return;
    this.hex = null;
    this.depart = null;
    this.camera.lookAtTransform(Matrix4.IDENTITY);
    this.scene.screenSpaceCameraController.enableInputs = true;
    this.scene.screenSpaceCameraController.minimumZoomDistance = this.zoomMin;
  }

  avancer(v: Visuel, dt: number): void {
    // La caméra tourne un peu après l'avion : le virage se voit.
    this.cap = normaliser(this.cap + ecart(this.cap, v.cap) * (1 - Math.exp(-dt / 1.1)));
    const repere = Matrix4.multiplyByMatrix3(v.repere, Matrix3.fromRotationZ(-this.cap * RAD), new Matrix4());

    if (!this.depart) {
      // La position locale (réglée par l'utilisateur) est gardée, seul le repère avance.
      this.camera.lookAtTransform(repere, Cartesian3.clone(this.camera.position));
      return;
    }
    this.temps += dt;
    const k = adoucir(this.temps / DUREE);
    // Position finale : derrière, un peu à droite et au-dessus.
    const local = new Cartesian3(48, -118, 34);
    const but = Matrix4.multiplyByPoint(repere, local, new Cartesian3());
    if (k >= 1) {
      this.depart = null;
      this.camera.lookAtTransform(repere, local);
      this.scene.screenSpaceCameraController.enableInputs = true;
      return;
    }
    const { pos, dir, haut } = this.depart;
    // On s'approche vite au début et doucement à la fin, pour arriver sans choc.
    const reste = Math.pow(1 - k, 2.2);
    const destination = Cartesian3.lerp(but, pos, reste, new Cartesian3());
    const versAvion = Cartesian3.subtract(v.position, destination, new Cartesian3());
    Cartesian3.normalize(versAvion, versAvion);
    const vise = adoucir(Math.min(1, k * 2.5));
    const direction = Cartesian3.lerp(dir, versAvion, vise, new Cartesian3());
    Cartesian3.normalize(direction, direction);
    const zenith = Cartesian3.normalize(destination, new Cartesian3());
    const h = Cartesian3.lerp(haut, zenith, vise, new Cartesian3());
    const droite = Cartesian3.cross(direction, h, new Cartesian3());
    if (Cartesian3.magnitude(droite) < CMath.EPSILON6) return;
    Cartesian3.normalize(droite, droite);
    this.camera.setView({ destination, orientation: { direction, up: Cartesian3.cross(droite, direction, new Cartesian3()) } });
  }
}
