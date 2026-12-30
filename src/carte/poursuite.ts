import { type Camera, Cartesian3, Math as CMath, Matrix3, Matrix4, type PerspectiveFrustum, type Scene } from 'cesium';
import { RAD, adoucir, borner, ecart, normaliser } from '../mouvement/angles';
import type { Visuel } from './avions';

/** Si l'appareil prend du retard, l'approche ralentit au lieu de sauter. */
const PAS_MAX = 1 / 24;

/**
 * Part du chemin qui reste (de 1 à 0) à l'avancement `k`. La distance diminue toujours dans la même proportion :
 * l'avion grossit régulièrement, au lieu d'arriver d'un coup à la fin.
 */
export function approche(k: number, depart: number, arrivee: number): number {
  if (depart < arrivee * 1.5) return 1 - adoucir(k);
  const d = depart * Math.pow(arrivee / depart, adoucir(k));
  return (d - arrivee) / (depart - arrivee);
}

/**
 * Caméra de poursuite. Elle vit dans un repère accroché à l'avion et qui tourne avec lui,
 * donc l'avion ne tremble pas à l'écran. L'utilisateur peut tourner et zoomer dans ce repère.
 */
export class Poursuite {
  private cap = 0;
  private temps = 0;
  private duree = 2;
  private depart: { pos: Cartesian3; dir: Cartesian3; haut: Cartesian3 } | null = null;
  private camera: Camera;
  private zoomMin: number;
  hex: string | null = null;
  /** Place de l'avion au-dessus du centre de l'écran : 0 = centre, 1 = bord du haut. */
  monter = 0;
  private monte = 0;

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
    // Plus on part de loin, plus l'approche dure.
    this.duree = borner(1.1 + 0.3 * Math.log(Math.max(1, v.distance / 128)), 1.2, 3.2);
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

  /** Vrai quand la caméra est arrivée derrière l'avion : l'utilisateur peut alors zoomer. */
  get pret(): boolean {
    return this.hex !== null && this.depart === null;
  }

  /** Baisse le point visé pour que l'avion apparaisse plus haut à l'écran. */
  private decaler(repere: Matrix4, local: Cartesian3): Matrix4 {
    const versCamera = Cartesian3.normalize(local, new Cartesian3());
    const droite = Cartesian3.cross(Cartesian3.UNIT_Z, versCamera, new Cartesian3());
    if (Cartesian3.magnitude(droite) < 1e-4) return repere;
    const haut = Cartesian3.cross(versCamera, Cartesian3.normalize(droite, droite), new Cartesian3());
    const fovy = (this.camera.frustum as PerspectiveFrustum).fovy ?? 1;
    const baisse = -Cartesian3.magnitude(local) * Math.tan(fovy / 2) * this.monte;
    return Matrix4.multiplyByTranslation(repere, Cartesian3.multiplyByScalar(haut, baisse, haut), new Matrix4());
  }

  avancer(v: Visuel, dt: number): void {
    this.monte += (this.monter - this.monte) * (1 - Math.exp(-dt / 0.35));
    // La caméra tourne un peu après l'avion : le virage se voit.
    this.cap = normaliser(this.cap + ecart(this.cap, v.cap) * (1 - Math.exp(-dt / 1.1)));
    const repere = Matrix4.multiplyByMatrix3(v.repere, Matrix3.fromRotationZ(-this.cap * RAD), new Matrix4());

    if (!this.depart) {
      // La position locale (réglée par l'utilisateur) est gardée, seul le repère avance.
      const place = Cartesian3.clone(this.camera.position);
      this.camera.lookAtTransform(this.decaler(repere, place), place);
      return;
    }
    this.temps += Math.min(dt, PAS_MAX);
    const k = Math.min(1, this.temps / this.duree);
    // Position finale : derrière, un peu à droite et au-dessus.
    const local = new Cartesian3(48, -118, 34);
    const vise0 = this.decaler(repere, local);
    const but = Matrix4.multiplyByPoint(vise0, local, new Cartesian3());
    if (k >= 1) {
      this.depart = null;
      this.camera.lookAtTransform(vise0, local);
      this.scene.screenSpaceCameraController.enableInputs = true;
      return;
    }
    const { pos, dir, haut } = this.depart;
    const reste = approche(k, Cartesian3.distance(pos, but) + 128, 128);
    const destination = Cartesian3.lerp(but, pos, reste, new Cartesian3());
    const versAvion = Cartesian3.subtract(Matrix4.getTranslation(vise0, new Cartesian3()), destination, new Cartesian3());
    Cartesian3.normalize(versAvion, versAvion);
    const vise = adoucir(Math.min(1, k * 1.8));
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
