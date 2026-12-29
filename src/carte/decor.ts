import { Cartesian3, Matrix4, Model, type Scene } from 'cesium';
import { ESCALE } from '../donnees/demo';
import { RAD } from '../mouvement/angles';
import { Animateur } from './animateur';
import { hauteurSol, poserAuSol } from './effets';

interface Objet {
  fichier: string;
  /** Mètres à gauche et vers le nez, depuis l'avion en escale. */
  gauche: number;
  avant: number;
  /** Degrés par rapport au nez de l'avion. */
  tourne: number;
  /** Animations : nom, durée, « boucle » ou « fin » (jouée une fois puis gardée). */
  anims: [string, number, 'boucle' | 'fin'][];
}

const GYRO: [string, number, 'boucle'] = ['gyrophare', 1, 'boucle'];
/** Autour de l'A320neo stationné de la démo. Positions inventées. */
const OBJETS: Objet[] = [
  { fichier: 'tracteur-repoussage', gauche: 0, avant: 18.4, tourne: 180, anims: [GYRO] },
  { fichier: 'passerelle', gauche: 4.1, avant: 15.4, tourne: 135, anims: [['approche', 7.5, 'fin']] },
  { fichier: 'escalier-mobile', gauche: 5, avant: -12.4, tourne: 270, anims: [] },
  { fichier: 'camion-carburant', gauche: -11.5, avant: -8, tourne: 0, anims: [GYRO, ['flexible', 2.5, 'fin']] },
  { fichier: 'chariot-bagages', gauche: -5.2, avant: -14, tourne: 60, anims: [GYRO] },
  { fichier: 'camion-degivrage', gauche: 15, avant: -17, tourne: 60, anims: [GYRO, ['bras', 6, 'fin'], ['degivrage', 1, 'boucle']] },
  { fichier: 'tour-controle', gauche: 95, avant: -190, tourne: 0, anims: [['radar', 4, 'boucle'], ['feux', 2, 'boucle']] },
];

/** Véhicules et tour, en mode démo seulement : on ne connaît pas les vrais. */
export class Decor {
  private poses: { o: Objet; modele: Model; animateur: Animateur; durees: Map<string, number> }[] = [];
  private charge = false;
  private temps = 0;
  private centre = Cartesian3.fromDegrees(ESCALE.lon, ESCALE.lat);
  actif = false;

  constructor(private scene: Scene) {}

  avancer(dt: number): void {
    const d = Cartesian3.distance(this.scene.camera.positionWC, this.centre);
    const visible = this.actif && d < 6_000;
    if (visible && !this.charge) this.charger();
    if (visible) this.temps += dt;
    for (const { o, modele, animateur, durees } of this.poses) {
      modele.show = visible;
      if (!visible) continue;
      this.placer(o, modele.modelMatrix);
      if (!modele.ready) continue;
      for (const [nom, , mode] of o.anims) {
        const duree = durees.get(nom);
        if (duree) animateur.placer(nom, mode === 'boucle' ? this.temps % duree : this.temps - 3, duree);
      }
    }
  }

  private placer(o: Objet, sortie: Matrix4): void {
    const c = ESCALE.cap * RAD;
    const est = Math.sin(c) * o.avant - Math.cos(c) * o.gauche;
    const nord = Math.cos(c) * o.avant + Math.sin(c) * o.gauche;
    const lat = ESCALE.lat + nord / 111_195;
    const lon = ESCALE.lon + est / (111_195 * Math.cos(ESCALE.lat * RAD));
    poserAuSol(lon, lat, hauteurSol(this.scene, lon, lat) ?? 0, ESCALE.cap + o.tourne, sortie);
  }

  private charger(): void {
    this.charge = true;
    for (const o of OBJETS) {
      const url = `${import.meta.env.BASE_URL}models/sol/${o.fichier}.glb`;
      const durees = new Map<string, number>();
      // On lit dans le fichier les animations qui existent et leur vraie durée.
      const gltfCallback = (g: { animations?: { name: string; samplers: { input: number }[] }[]; accessors: { max: number[] }[] }) => {
        for (const a of g.animations ?? []) durees.set(a.name, Math.max(...a.samplers.map((s) => g.accessors[s.input].max[0])));
      };
      Model.fromGltfAsync({ url, show: false, allowPicking: false, environmentMapOptions: { enabled: false }, gltfCallback } as unknown as Parameters<typeof Model.fromGltfAsync>[0]).then(
        (modele) => {
          this.scene.primitives.add(modele);
          this.poses.push({ o, modele, animateur: new Animateur(modele, { animations: [...durees.keys()], demarrageS: 0, trainCache: [] }), durees });
        },
        (e) => console.warn(`Objet illisible : ${o.fichier}`, e),
      );
    }
  }
}
