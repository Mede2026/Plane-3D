import { Cartesian3, type Scene, Matrix4 } from 'cesium';
import { RAD, borner } from '../mouvement/angles';
import type { Visuel } from './avions';
import { CATALOGUE } from './modeles';
import dimensions from './peinture.json';

/** Regard de départ : un peu vers l'avant pour voir l'aile, un peu vers le bas pour voir le sol. */
const DEPART = { lacet: 18, site: -14 };
/** Place de l'œil : part de la longueur derrière le centre, et part de la hauteur du fuselage. Pour les essais. */
export const OEIL = { arriere: 0.12, haut: 0.85 };

/** Vue d'un passager : l'œil est au hublot, derrière l'aile, et bouge avec l'avion. */
export class Hublot {
  actif = false;
  /** 1 = côté gauche de l'avion, -1 = côté droit. */
  cote: 1 | -1 = 1;
  private regard = { ...DEPART };

  constructor(private scene: Scene) {
    let doigt: { id: number; x: number; y: number } | null = null;
    scene.canvas.addEventListener('pointerdown', (e) => this.actif && !doigt && (doigt = { id: e.pointerId, x: e.clientX, y: e.clientY }));
    addEventListener('pointermove', (e) => {
      if (!doigt || e.pointerId !== doigt.id || !this.actif) return;
      const k = 70 / innerHeight;
      this.regard.lacet = borner(this.regard.lacet + (e.clientX - doigt.x) * k * this.cote, -55, 62);
      this.regard.site = borner(this.regard.site + (e.clientY - doigt.y) * k, -60, 35);
      Object.assign(doigt, { x: e.clientX, y: e.clientY });
    });
    for (const nom of ['pointerup', 'pointercancel']) addEventListener(nom, () => (doigt = null));
  }

  possible(v: Visuel | null): boolean {
    return Boolean(v?.choix && v.choix.fichier in dimensions);
  }

  ouvrir(): void {
    this.actif = true;
    this.regard = { ...DEPART };
    this.scene.screenSpaceCameraController.enableInputs = false;
  }

  fermer(): void {
    this.actif = false;
  }

  changerCote(): void {
    this.cote = this.cote === 1 ? -1 : 1;
    this.regard = { ...DEPART };
  }

  avancer(v: Visuel): void {
    const fichier = v.choix!.fichier;
    const [bas, haut, demi] = (dimensions as unknown as Record<string, number[]>)[fichier];
    // Repère de l'avion : x vers le nez, y vers la gauche, z vers le haut.
    const oeil = new Cartesian3(-OEIL.arriere * CATALOGUE[fichier].longueur, this.cote * (demi + 0.35), bas + (haut - bas) * OEIL.haut);
    const [l, s] = [this.regard.lacet * RAD, this.regard.site * RAD];
    const devant = new Cartesian3(Math.sin(l) * Math.cos(s), this.cote * Math.cos(l) * Math.cos(s), Math.sin(s));
    const { camera } = this.scene;
    camera.lookAtTransform(Matrix4.IDENTITY);
    const direction = Cartesian3.normalize(Matrix4.multiplyByPointAsVector(v.matrice, devant, new Cartesian3()), new Cartesian3());
    const vertical = Matrix4.multiplyByPointAsVector(v.matrice, Cartesian3.UNIT_Z, new Cartesian3());
    const droite = Cartesian3.normalize(Cartesian3.cross(direction, vertical, new Cartesian3()), new Cartesian3());
    camera.setView({
      destination: Matrix4.multiplyByPoint(v.matrice, oeil, new Cartesian3()),
      orientation: { direction, up: Cartesian3.cross(droite, direction, new Cartesian3()) },
    });
  }
}
