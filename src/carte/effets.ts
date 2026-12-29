import { Cartesian3, Cartographic, Color, HeadingPitchRoll, Matrix4, Model, type Scene, Transforms } from 'cesium';
import { RAD } from '../mouvement/angles';
import { Animateur } from './animateur';
import type { CoucheAvions, Visuel } from './avions';
import { CATALOGUE } from './modeles';

/** Un point du fichier glTF (x gauche, y haut, z nez) dans le repère de Cesium (x nez, y gauche, z haut). */
export const versCesium = ([x, y, z]: number[]) => new Cartesian3(z, x, y);

/** Rotation de 180° autour de la verticale : l'effet part vers l'arrière. */
const DEMI_TOUR = Matrix4.fromArray([-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

interface Bouffee {
  modele: Model;
  animateur: Animateur;
  age: number;
}

/** Fumée des pneus au toucher, et traînées blanches derrière les moteurs de l'avion suivi. */
export class Effets {
  private fumees: Bouffee[] = [];
  private blanches: Bouffee[] = [];
  private eaux: Bouffee[] = [];
  private enRoute = false;
  /** Force de la pluie à l'aéroport, de 0 à 1. */
  pluie = 0;
  private idSuivi = -1;

  constructor(
    private scene: Scene,
    private couche: CoucheAvions,
  ) {}

  private charger(nom: string, liste: Bouffee[], n: number, anim: string): void {
    if (this.enRoute || liste.length >= n) return;
    this.enRoute = true;
    const url = `${import.meta.env.BASE_URL}models/sol/${nom}.glb`;
    Model.fromGltfAsync({ url, show: false, allowPicking: false, environmentMapOptions: { enabled: false } } as Parameters<typeof Model.fromGltfAsync>[0])
      .then((modele) => {
        this.scene.primitives.add(modele);
        liste.push({ modele, animateur: new Animateur(modele, { animations: [anim], demarrageS: 0, trainCache: [] }), age: Infinity });
      }, (e) => console.warn(`Effet illisible : ${nom}`, e))
      .finally(() => (this.enRoute = false));
  }

  avancer(dt: number): void {
    let proche = false;
    for (const v of this.couche.visuels.values()) {
      if (!v.en3d) continue;
      if (v.phases.c.train > 0) proche = true;
      if (v.phases.contact) this.toucher(v);
    }
    if (proche) this.charger('effet-fumee-pneu', this.fumees, 4, 'fumee');
    for (const f of this.fumees) {
      f.age += dt;
      // Modèle préparé d'avance (invisible), sinon la fumée arriverait en retard.
      f.modele.show = f.age < 2 || !f.modele.ready;
      f.modele.color = Color.WHITE.withAlpha(f.age < 2 ? 1 : 0.004);
      if (f.modele.ready) f.animateur.placer('fumee', f.age, 2);
    }
    this.eclabousser(dt);
    this.trainees(dt);
  }

  /** Eau soulevée par les roues de l'avion suivi, quand il pleut vraiment. */
  private eclabousser(dt: number): void {
    const v = this.couche.trouver(this.couche.suivi);
    const e = v?.avion.etat;
    const mouille = this.pluie > 0 && v?.en3d && e && e.sol >= 0.9 && e.vitesse > 18;
    const points = mouille ? CATALOGUE[v.choix!.fichier].contacts : [];
    if (this.pluie > 0 && v?.en3d && v.hauteur - v.solM < 400) this.charger('effet-eau', this.eaux, 2, 'eau');
    this.eaux.forEach((b, i) => {
      b.modele.show = i < points.length;
      if (!b.modele.show) return;
      b.age = b.age === Infinity ? 0 : (b.age + dt) % 1;
      Matrix4.multiplyByTranslation(v!.matrice, versCesium(points[i]), b.modele.modelMatrix);
      b.modele.color = Color.WHITE.withAlpha(Math.min(1, (e!.vitesse - 18) / 25) * 0.8);
      if (b.modele.ready) b.animateur.placer('eau', b.age, 1);
    });
  }

  private toucher(v: Visuel): void {
    const fiche = CATALOGUE[v.choix!.fichier];
    const libres = this.fumees.filter((f) => f.age >= 2);
    for (const point of fiche.contacts) {
      const f = libres.pop();
      if (!f) return;
      f.age = 0;
      Matrix4.multiplyByTranslation(v.matrice, versCesium(point), f.modele.modelMatrix);
    }
  }

  /** Les traînées blanches se forment dans l'air très froid (environ -40 °C et moins). */
  private trainees(dt: number): void {
    const v = this.couche.trouver(this.couche.suivi);
    const r = v?.avion.etat?.releve;
    const froid = v && r ? (r.details.tempExt === null ? v.altitude > 8_500 : r.details.tempExt < -40 && v.altitude > 7_000) : false;
    const points = v?.en3d && froid ? CATALOGUE[v.choix!.fichier].contrails : [];
    if (points.length) this.charger('effet-trainee', this.blanches, points.length, 'trainee');
    if (v && v.avion.id !== this.idSuivi) {
      this.idSuivi = v.avion.id;
      for (const b of this.blanches) b.age = 0;
    }
    this.blanches.forEach((b, i) => {
      b.modele.show = i < points.length;
      if (!b.modele.show) return;
      if (b.age === Infinity) b.age = 0;
      b.age += dt;
      const m = Matrix4.multiplyByTranslation(v!.matrice, versCesium(points[i]), new Matrix4());
      Matrix4.multiply(m, DEMI_TOUR, m);
      // 120 m dans le fichier, étirés à 480 m.
      Matrix4.multiplyByScale(m, new Cartesian3(4, 1, 1), b.modele.modelMatrix);
      b.modele.color = Color.WHITE.withAlpha(v!.avion.opacite * 0.6);
      if (b.modele.ready) b.animateur.placer('trainee', Math.min(4, b.age), 4);
    });
  }
}

/** Matrice d'un objet posé au sol. `cap` en degrés (0 = nord). */
export function poserAuSol(lon: number, lat: number, h: number, cap: number, sortie: Matrix4): Matrix4 {
  return Transforms.headingPitchRollToFixedFrame(Cartesian3.fromDegrees(lon, lat, h), new HeadingPitchRoll((cap - 90) * RAD, 0, 0), undefined, undefined, sortie);
}
export const hauteurSol = (scene: Scene, lon: number, lat: number) => scene.globe.getHeight(Cartographic.fromDegrees(lon, lat));
