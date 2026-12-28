import {
  Cartesian2, Cartesian3, Cartographic, Color, HeadingPitchRoll, type Label,
  LabelCollection, LabelStyle, Material, Matrix4, Model, type Polyline, PolylineCollection, Quaternion, type Scene,
  SceneTransforms, Transforms, VerticalOrigin,
} from 'cesium';
import { MODELES, type ReglageModele } from '../config';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import type { Avion, Flotte } from '../mouvement/flotte';
import { MOBILE } from './carte';
import { couleur } from './couleurs';
import { Trainees } from './trainees';

const MODELES_MAX = MOBILE ? 10 : 28;
/** Entre 3D et icône, deux distances différentes évitent les clignotements. */
const PRES = MOBILE ? 14_000 : 24_000;
const LOIN = PRES * 1.25;
const TAILLE_MIN = 38;
const TAILLE_ICONE = MOBILE ? 36 : 40;
const URL_ICONE = 'models/icone.glb';

export interface Visuel {
  avion: Avion;
  position: Cartesian3;
  hauteur: number;
  altitude: number;
  cap: number;
  distance: number;
  repere: Matrix4;
}

interface VisuelInterne extends Visuel {
  /** Silhouette couchée à l'horizontale, comme posée sur la carte. */
  icone: Model | null;
  etiquette: Label;
  texte: string;
  tangage: number;
  roulis: number;
  solM: number;
  solVu: number;
  en3d: boolean;
  /** 0 = icône, 1 = modèle 3D. */
  melange: number;
  modele: Model | null;
  neuf: boolean;
}

export class CoucheAvions {
  readonly visuels = new Map<number, VisuelInterne>();
  readonly trainees: Trainees;
  private iconesLibres: Model[] = [];
  private etiquettes: LabelCollection;
  private lignes = new PolylineCollection();
  private aplomb: Polyline;
  private libres: Model[] = [];
  private iconesEnRoute = 0;
  private nbModeles = 0;
  private reglage: ReglageModele | null = null;
  private prochainTri = 0;
  /** Pixels réels par pixel affiché. */
  private pixels = 1;
  choisi: string | null = null;

  constructor(
    private scene: Scene,
    private flotte: Flotte,
  ) {
    this.trainees = new Trainees(scene);
    this.etiquettes = scene.primitives.add(new LabelCollection({ scene }));
    scene.primitives.add(this.lignes);
    this.aplomb = this.lignes.add({
      show: false, width: 1.2, positions: [Cartesian3.ZERO, Cartesian3.UNIT_X],
      material: Material.fromType('Color', { color: Color.WHITE.withAlpha(0.45) }),
    });
    void this.preparerModeles();
  }

  /** Prend a320.glb s'il est là, sinon l'avion temporaire. */
  private async preparerModeles(): Promise<void> {
    for (const r of MODELES) {
      try {
        // Un serveur peut répondre « page d'accueil » pour un fichier absent : on vérifie la signature.
        const rep = await fetch(import.meta.env.BASE_URL + r.url, { headers: { Range: 'bytes=0-3' } });
        if (!rep.ok) continue;
        const lecteur = rep.body!.getReader();
        const { value } = await lecteur.read();
        void lecteur.cancel();
        if (!value || String.fromCharCode(...value.slice(0, 4)) !== 'glTF') continue;
        const essai = await this.creerModele(r);
        this.libres.push(essai);
        this.nbModeles = 1;
        this.reglage = r;
        return;
      } catch (e) {
        console.warn(`Modèle illisible : ${r.url}`, e);
      }
    }
    console.warn('Aucun modèle 3D : les avions restent en icônes.');
  }

  private async creerModele(r: ReglageModele): Promise<Model> {
    const m = await Model.fromGltfAsync({
      url: import.meta.env.BASE_URL + r.url,
      scale: r.echelle,
      minimumPixelSize: TAILLE_MIN,
      show: false,
      allowPicking: false,
      environmentMapOptions: { enabled: false },
    } as Parameters<typeof Model.fromGltfAsync>[0]);
    this.scene.primitives.add(m);
    return m;
  }

  private prendreModele(): Model | null {
    const m = this.libres.pop();
    if (m) return m;
    if (this.reglage && this.nbModeles < MODELES_MAX) {
      this.nbModeles++;
      this.creerModele(this.reglage).then(
        (n) => this.libres.push(n),
        () => this.nbModeles--,
      );
    }
    return null;
  }

  private rendreModele(v: VisuelInterne): void {
    if (!v.modele) return;
    v.modele.show = false;
    this.libres.push(v.modele);
    v.modele = null;
  }

  private demanderIcone(v: VisuelInterne): void {
    v.icone = this.iconesLibres.pop() ?? null;
    if (v.icone || this.iconesEnRoute >= this.visuels.size) return;
    this.iconesEnRoute++;
    this.creerModele({ url: URL_ICONE, echelle: 1, correctionCap: 0, hauteurOrigine: 0 })
      .then((m) => this.iconesLibres.push(m), (e) => console.warn('Icône illisible', e))
      .finally(() => this.iconesEnRoute--);
  }

  private rendreIcone(v: VisuelInterne): void {
    if (!v.icone) return;
    v.icone.show = false;
    this.iconesLibres.push(v.icone);
    v.icone = null;
  }

  trouver(hex: string | null): Visuel | null {
    const a = hex ? this.flotte.trouver(hex) : undefined;
    const v = a && this.visuels.get(a.id);
    return v && !v.neuf ? v : null;
  }

  private creer(avion: Avion): VisuelInterne {
    return {
      avion, position: new Cartesian3(), hauteur: 0, altitude: 0, cap: 0, distance: Infinity, repere: new Matrix4(),
      icone: null,
      etiquette: this.etiquettes.add({
        position: Cartesian3.ZERO, show: false, text: '', font: '600 26px "B612 Mono", monospace', scale: 0.5, style: LabelStyle.FILL_AND_OUTLINE,
        outlineColor: Color.fromCssColorString('#07121c').withAlpha(0.9), outlineWidth: 6, fillColor: Color.WHITE,
        pixelOffset: new Cartesian2(0, 20), verticalOrigin: VerticalOrigin.TOP, disableDepthTestDistance: 400_000,
      }),
      texte: '', tangage: 0, roulis: 0, solM: 0, solVu: -1e9, en3d: false, melange: 0, modele: null, neuf: true,
    };
  }

  /** Une fois par image. `dt` en secondes. */
  avancer(dt: number, maintenant: number): void {
    const cam = this.scene.camera.positionWC;
    this.pixels = this.scene.drawingBufferWidth / Math.max(1, this.scene.canvas.clientWidth);
    for (const [id, v] of this.visuels) {
      if (this.flotte.avions.has(id)) continue;
      this.rendreIcone(v);
      this.etiquettes.remove(v.etiquette);
      this.rendreModele(v);
      this.trainees.retirer(id);
      this.visuels.delete(id);
    }
    for (const a of this.flotte.avions.values()) {
      if (!a.etat) continue;
      let v = this.visuels.get(a.id);
      if (!v) this.visuels.set(a.id, (v = this.creer(a)));
      this.placer(v, dt, maintenant, cam);
    }
    if (maintenant > this.prochainTri) {
      this.prochainTri = maintenant + 300;
      this.trier();
    }
    for (const v of this.visuels.values()) if (!v.neuf) this.dessiner(v, dt);
    this.trainees.choisi = this.trouver(this.choisi)?.avion.id ?? null;
    this.trainees.avancer(maintenant, this.positionsTraces());
    this.dessinerAplomb();
  }

  private *positionsTraces(): Generator<[number, Cartesian3, number]> {
    for (const v of this.visuels.values()) if (v.avion.opacite > 0.3) yield [v.avion.id, v.position, v.altitude];
  }

  private placer(v: VisuelInterne, dt: number, maintenant: number, cam: Cartesian3): void {
    const e = v.avion.etat!;
    const lisse = v.neuf ? 1 : 1 - Math.exp(-dt / 0.45);
    v.cap = normaliser(v.cap + ecart(v.cap, e.cap) * lisse);
    v.tangage += (e.tangage - v.tangage) * lisse;
    v.roulis += (e.roulis - v.roulis) * lisse;

    // Près du sol, on se cale sur le relief réellement affiché.
    if (e.sol > 0 || e.alt < 1800) {
      const proche = v.distance < 30_000;
      if (maintenant - v.solVu > (proche ? 0 : 700)) {
        const h = this.scene.globe.getHeight(Cartographic.fromDegrees(e.lon, e.lat));
        if (h !== undefined) {
          v.solM = v.solVu < 0 ? h : v.solM + (h - v.solM) * (proche ? 1 - Math.exp(-dt / 0.3) : 1);
          v.solVu = maintenant;
        }
      }
    }
    const vol = Math.max(e.alt, v.solVu < 0 ? 0 : v.solM);
    v.hauteur = e.sol >= 1 ? v.solM : vol + (v.solM - vol) * e.sol;
    v.altitude = v.hauteur;
    Cartesian3.fromDegrees(e.lon, e.lat, v.hauteur, undefined, v.position);
    v.distance = Cartesian3.distance(cam, v.position);
    v.neuf = false;
  }

  /** Choisit les modèles 3D (les plus proches) et les étiquettes qui ne se chevauchent pas. */
  private trier(): void {
    const tous = [...this.visuels.values()].filter((v) => !v.neuf).sort((a, b) => a.distance - b.distance);
    let n = 0;
    for (const v of tous) {
      const choisi = v.avion.hex === this.choisi;
      const limite = (v.modele ? LOIN : PRES) * (choisi ? 2 : 1);
      const veut = v.distance < limite && n < MODELES_MAX && v.avion.opacite > 0;
      if (veut) {
        n++;
        v.modele ??= this.prendreModele();
      } else if (v.modele && v.melange === 0) this.rendreModele(v);
      v.en3d = veut && v.modele !== null;
    }

    const boites: [number, number][] = [];
    const placees = tous.sort((a, b) => Number(b.avion.hex === this.choisi) - Number(a.avion.hex === this.choisi));
    for (const v of placees) {
      const p = v.distance < (MOBILE ? 170_000 : 210_000) ? this.ecran(v) : null;
      const texte = v.avion.etat?.releve.indicatif ?? '';
      const libre = p && texte && !boites.some(([x, y]) => Math.abs(x - p.x) < 72 && Math.abs(y - p.y) < 34);
      v.etiquette.show = Boolean(libre);
      if (!libre) continue;
      boites.push([p.x, p.y]);
      if (texte !== v.texte) v.etiquette.text = v.texte = texte;
    }
  }

  private dessiner(v: VisuelInterne, dt: number): void {
    const { avion, position } = v;
    const choisi = avion.hex === this.choisi;
    const but = v.modele && v.en3d ? 1 : 0;
    v.melange = borner(v.melange + (but ? dt : -dt) / 0.35, 0, 1);
    const op = avion.opacite;

    const hpr = new HeadingPitchRoll((v.cap - 90) * RAD, v.tangage * RAD, v.roulis * RAD);
    Transforms.eastNorthUpToFixedFrame(position, undefined, v.repere);

    const opIcone = op * (1 - v.melange);
    if (!v.icone && opIcone > 0.01) this.demanderIcone(v);
    if (v.icone) {
      v.icone.show = opIcone > 0.01;
      if (v.icone.show) {
        const q = Transforms.headingPitchRollQuaternion(position, new HeadingPitchRoll((v.cap - 90) * RAD, 0, 0));
        // Un peu au-dessus du sol, sinon le relief lointain couperait les ailes des avions au sol.
        const leve = v.hauteur - v.solM < 300 ? v.distance * 0.004 : 0;
        const pos = leve ? Matrix4.multiplyByPoint(v.repere, new Cartesian3(0, 0, leve), new Cartesian3()) : position;
        Matrix4.fromTranslationQuaternionRotationScale(pos, q, new Cartesian3(1, 1, 1), v.icone.modelMatrix);
        v.icone.minimumPixelSize = TAILLE_ICONE * (choisi ? 1.4 : 1) * this.pixels;
        v.icone.color = (choisi ? Color.WHITE : couleur(v.altitude)).withAlpha(opIcone);
      }
    }

    const m = v.modele;
    if (m) {
      m.show = op * v.melange > 0.01;
      if (m.show) {
        const r = this.reglage!;
        const q = Transforms.headingPitchRollQuaternion(position, hpr);
        if (r.correctionCap) {
          Quaternion.multiply(q, Quaternion.fromAxisAngle(Cartesian3.UNIT_Z, -r.correctionCap * RAD), q);
        }
        Matrix4.fromTranslationQuaternionRotationScale(position, q, new Cartesian3(1, 1, 1), m.modelMatrix);
        if (r.hauteurOrigine) {
          Matrix4.multiplyByTranslation(m.modelMatrix, new Cartesian3(0, 0, r.hauteurOrigine), m.modelMatrix);
        }
        m.minimumPixelSize = TAILLE_MIN * this.pixels;
        m.color = Color.WHITE.withAlpha(op * v.melange);
      }
    }
    if (v.etiquette.show) {
      v.etiquette.position = position;
      v.etiquette.fillColor = Color.WHITE.withAlpha(op * (choisi ? 1 : 0.86));
    }
    this.trainees.noter(avion.id, position, v.altitude, op);
  }

  private dessinerAplomb(): void {
    const v = this.trouver(this.choisi);
    const e = v?.avion.etat;
    this.aplomb.show = Boolean(v && e && e.sol === 0 && v.avion.opacite > 0.5);
    if (!this.aplomb.show || !v || !e) return;
    const sol = this.scene.globe.getHeight(Cartographic.fromDegrees(e.lon, e.lat)) ?? 0;
    this.aplomb.positions = [v.position, Cartesian3.fromDegrees(e.lon, e.lat, sol)];
  }

  private ecran(v: Visuel): Cartesian2 | null {
    return SceneTransforms.worldToWindowCoordinates(this.scene, v.position) ?? null;
  }

  /** Avion le plus proche du doigt ou de la souris. */
  viser(x: number, y: number, rayon: number): string | null {
    let meilleur: string | null = null;
    let min = Infinity;
    const vue = this.scene.canvas.clientHeight;
    for (const v of this.visuels.values()) {
      if (v.neuf || v.avion.opacite < 0.3 || v.distance > 900_000) continue;
      const p = this.ecran(v);
      if (!p) continue;
      const demiTaille = ((18 / v.distance) * vue) / 1.15;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < Math.max(rayon, demiTaille) && d < min) {
        min = d;
        meilleur = v.avion.hex;
      }
    }
    return meilleur;
  }

  vider(): void {
    for (const v of this.visuels.values()) {
      this.rendreModele(v);
      this.rendreIcone(v);
    }
    this.visuels.clear();
    this.etiquettes.removeAll();
    this.trainees.vider();
    this.aplomb.show = false;
  }
}
