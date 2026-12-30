import {
  type Billboard, Cartesian2, Cartesian3, Cartographic, Color, HeadingPitchRoll, type Label,
  LabelCollection, LabelStyle, Material, Matrix4, Model, type Polyline, PolylineCollection, type Scene,
  SceneTransforms, Transforms, VerticalOrigin,
} from 'cesium';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import type { Avion, Flotte } from '../mouvement/flotte';
import { Phases } from '../mouvement/phases';
import { MOBILE } from './carte';
import { couleur } from './couleurs';
import { Icones } from './icones';
import { Animateur } from './animateur';
import { CATALOGUE, type ChoixModele, type FicheModele, choisirModele } from './modeles';
import { type Livree, choisirLivree } from './livrees';
import { Peinture } from './peinture';
import { type Rarete, rarete } from '../donnees/rares';
import { Trainees } from './trainees';

/** Chaque avion compte environ 120 pièces à dessiner : on limite le nombre. */
const MODELES_MAX = MOBILE ? 5 : 14;
const RESERVE = MOBILE ? 3 : 8;
/** Entre 3D et icône, deux distances différentes évitent les clignotements. */
const PRES = 3_000;
const LOIN = 4_000;
const TAILLE_MIN = 38;
const OR = Color.fromCssColorString('#ffc454');
const UN = new Cartesian3(1, 1, 1);
const TAILLE_ICONE = MOBILE ? 36 : 40;
/** De très loin, les icônes rapetissent pour ne pas s'empiler. */
const tailleIcone = (distance: number) => TAILLE_ICONE * borner((160_000 / Math.max(1, distance)) ** 0.45, 0.3, 1);
/** Nombre de traînées dessinées, pour les avions les plus proches. */
const TRAINEES_MAX = MOBILE ? 60 : 180;

interface Pion {
  url: string;
  modele: Model;
  animateur: Animateur;
  peinture: Peinture;
}

export interface Visuel {
  avion: Avion;
  position: Cartesian3;
  hauteur: number;
  altitude: number;
  cap: number;
  distance: number;
  repere: Matrix4;
  /** Position et attitude du modèle 3D. */
  matrice: Matrix4;
  tangage: number;
  roulis: number;
  solM: number;
  choix: ChoixModele | null;
  phases: Phases;
  livree: Livree | null;
  rare: Rarete | null;
  /** Vrai si le modèle 3D est affiché. */
  readonly en3d: boolean;
}

interface VisuelInterne extends Visuel {
  /** Silhouette couchée à l'horizontale, comme posée sur la carte. */
  icone: Billboard;
  /** Assez proche pour avoir une traînée. */
  trace: boolean;
  etiquette: Label;
  texte: string;
  solVu: number;
  en3d: boolean;
  /** 0 = icône, 1 = modèle 3D. */
  melange: number;
  pion: Pion | null;
  /** Modèle en préparation, qui remplacera `pion`. */
  attente: Pion | null;
  type: string | null;
  indicatif: string | null;
  neuf: boolean;
  /** Temps écoulé depuis son dernier calcul, en secondes. */
  attendu: number;
  /** Vrai s'il est calculé à cette image. */
  tour: boolean;
}

export class CoucheAvions {
  readonly visuels = new Map<number, VisuelInterne>();
  readonly trainees: Trainees;
  private icones: Icones;
  private etiquettes: LabelCollection;
  private lignes = new PolylineCollection();
  private aplomb: Polyline;
  private libres: Pion[] = [];
  private enRoute = new Set<string>();
  private echecs = new Map<string, number>();
  private prochainTri = 0;
  private image = 0;
  /** Pixels réels par pixel affiché. */
  private pixels = 1;
  choisi: string | null = null;
  /** Avion suivi par la caméra : le seul en modèle détaillé. */
  suivi: string | null = null;
  /** Avion déjà nommé par le panneau photo. */
  annonce: string | null = null;
  auHublot = false;
  /** Pendant un vol revu, le trafic en direct est caché. */
  cachee = false;
  /** Pendant l'approche de la caméra, on ne charge rien de lourd : l'image saccaderait. */
  approche = false;
  /** 0 = jour, 1 = nuit. */
  nuit = 0;

  constructor(
    private scene: Scene,
    private flotte: Flotte,
  ) {
    this.trainees = new Trainees(scene);
    this.icones = new Icones(scene);
    this.etiquettes = scene.primitives.add(new LabelCollection({ scene }));
    scene.primitives.add(this.lignes);
    scene.preRender.addEventListener(() => {
      for (const v of this.visuels.values()) if (v.pion?.modele.show) v.pion.peinture.avancer(scene.camera.viewMatrix, v.matrice, this.nuit);
    });
    this.aplomb = this.lignes.add({
      show: false, width: 1.2, positions: [Cartesian3.ZERO, Cartesian3.UNIT_X],
      material: Material.fromType('Color', { color: Color.WHITE.withAlpha(0.45) }),
    });
  }

  private async creerModele(url: string): Promise<Model> {
    const m = await Model.fromGltfAsync({
      url: `${import.meta.env.BASE_URL}models/${url}.glb`,
      minimumPixelSize: TAILLE_MIN,
      show: false,
      allowPicking: false,
      environmentMapOptions: { enabled: false },
    } as Parameters<typeof Model.fromGltfAsync>[0]);
    this.scene.primitives.add(m);
    return m;
  }

  /** Un modèle libre de ce fichier, ou `null` le temps qu'il se télécharge. */
  private prendreModele(url: string, fiche: FicheModele): Pion | null {
    const i = this.libres.findIndex((p) => p.url === url);
    if (i >= 0) return this.libres.splice(i, 1)[0];
    if (this.enRoute.has(url) || this.enRoute.size >= 3 || (this.echecs.get(url) ?? 0) >= 3) return null;
    this.enRoute.add(url);
    this.creerModele(url)
      .then(
        (modele) => this.libres.push({ url, modele, animateur: new Animateur(modele, fiche), peinture: new Peinture(modele, url.split('/')[1], url.startsWith('detaille')) }),
        (e) => {
          this.echecs.set(url, (this.echecs.get(url) ?? 0) + 1);
          console.warn(`Modèle illisible : ${url}`, e);
        },
      )
      .finally(() => this.enRoute.delete(url));
    return null;
  }

  private rendrePion(p: Pion): void {
    p.modele.show = false;
    this.libres.push(p);
    // La mémoire vidéo est limitée : on n'en garde que quelques-uns en réserve.
    while (this.libres.length > RESERVE) this.scene.primitives.remove(this.libres.shift()!.modele);
  }

  private rendreModele(v: VisuelInterne): void {
    if (v.pion) this.rendrePion(v.pion);
    v.pion = null;
  }

  /** Modèle détaillé pour l'avion suivi, léger pour les autres. L'ancien reste jusqu'à l'arrivée du nouveau. */
  private choisirPion(v: VisuelInterne): void {
    const { choix } = v;
    if (!choix) return;
    if (this.approche && v.pion) return;
    const url = `${v.avion.hex === this.suivi && !this.approche ? 'detaille' : 'leger'}/${choix.fichier}`;
    if (v.pion?.url === url) return;
    // Le modèle léger n'a pas d'ailes souples : seuls ses becs bougeraient, détachés de l'aile.
    const fiche = CATALOGUE[choix.fichier];
    const nouveau = v.attente?.url === url ? v.attente : this.prendreModele(url, url.startsWith('leger') ? { ...fiche, animations: fiche.animations.filter((a) => a !== 'flexion_ailes') } : fiche);
    if (v.attente && v.attente !== nouveau) this.rendrePion(v.attente);
    v.attente = null;
    if (!nouveau) return;
    if (v.pion && !nouveau.modele.ready) {
      // Cesium prépare seulement les modèles visibles : il attend, transparent, à la bonne place.
      v.attente = nouveau;
      return;
    }
    this.rendreModele(v);
    v.pion = nouveau;
  }

  /** Avions rares affichés, du plus proche au plus loin. */
  rares(): Visuel[] {
    return [...this.visuels.values()].filter((v) => v.rare && !v.neuf && v.avion.opacite > 0.3).sort((a, b) => a.distance - b.distance);
  }

  trouver(hex: string | null): Visuel | null {
    const a = hex ? this.flotte.trouver(hex) : undefined;
    const v = a && this.visuels.get(a.id);
    return v && !v.neuf ? v : null;
  }

  private creer(avion: Avion): VisuelInterne {
    const r = avion.etat!.releve;
    const choix = choisirModele(r);
    const fiche = CATALOGUE[choix?.fichier ?? 'a320neo'];
    return {
      choix, type: r.type, indicatif: r.indicatif, livree: choisirLivree(r.indicatif), rare: rarete(r), phases: new Phases(fiche.rayonRoue, fiche.demarrageS), matrice: new Matrix4(), attente: null,
      avion, position: new Cartesian3(), hauteur: 0, altitude: 0, cap: 0, distance: Infinity, repere: new Matrix4(),
      icone: this.icones.creer(), trace: false,
      etiquette: this.etiquettes.add({
        position: Cartesian3.ZERO, show: false, text: '', font: '600 26px "B612 Mono", monospace', scale: 0.5, style: LabelStyle.FILL_AND_OUTLINE,
        outlineColor: Color.fromCssColorString('#07121c').withAlpha(0.9), outlineWidth: 6, fillColor: Color.WHITE,
        pixelOffset: new Cartesian2(0, 20), verticalOrigin: VerticalOrigin.TOP, disableDepthTestDistance: 400_000,
      }),
      texte: '', tangage: 0, roulis: 0, solM: 0, solVu: -1e9, en3d: false, melange: 0, pion: null, neuf: true, attendu: 0, tour: true,
    };
  }

  /** Une fois par image. `dt` en secondes. */
  avancer(dt: number, maintenant: number): void {
    const cam = this.scene.camera.positionWC;
    this.image++;
    this.pixels = this.scene.drawingBufferWidth / Math.max(1, this.scene.canvas.clientWidth);
    for (const [id, v] of this.visuels) {
      if (this.flotte.avions.has(id)) continue;
      this.icones.retirer(v.icone);
      this.etiquettes.remove(v.etiquette);
      this.rendreTout(v);
      this.trainees.retirer(id);
      this.visuels.delete(id);
    }
    for (const a of this.flotte.avions.values()) {
      if (!a.etat) continue;
      let v = this.visuels.get(a.id);
      if (!v) this.visuels.set(a.id, (v = this.creer(a)));
      v.attendu += dt;
      // De loin, un avion bouge de moins d'un pixel par image : on le calcule à tour de rôle.
      const rythme = v.neuf || a.hex === this.choisi || v.distance < 40_000 ? 1 : v.distance < 200_000 ? 3 : 6;
      v.tour = (a.id + this.image) % rythme === 0;
      if (v.tour) this.placer(v, v.attendu, maintenant, cam);
    }
    if (maintenant > this.prochainTri) {
      this.prochainTri = maintenant + 300;
      this.trier();
    }
    this.icones.montrer(!this.cachee && !this.auHublot);
    this.etiquettes.show = !this.cachee && !this.auHublot;
    this.trainees.montrer(!this.cachee && !this.auHublot);
    this.icones.preparer(this.scene.camera);
    for (const v of this.visuels.values()) {
      if (v.neuf || !v.tour) continue;
      this.dessiner(v, v.attendu, maintenant);
      v.attendu = 0;
    }
    this.trainees.choisi = this.trouver(this.choisi)?.avion.id ?? null;
    this.trainees.avancer(maintenant);
    this.dessinerAplomb();
  }

  private rendreTout(v: VisuelInterne): void {
    this.rendreModele(v);
    if (v.attente) this.rendrePion(v.attente);
    v.attente = null;
  }

  private placer(v: VisuelInterne, dt: number, maintenant: number, cam: Cartesian3): void {
    const e = v.avion.etat!;
    const lisse = v.neuf ? 1 : 1 - Math.exp(-dt / 0.45);
    v.cap = normaliser(v.cap + ecart(v.cap, e.cap) * lisse);
    v.tangage += ((v.phases.auRas > 0.5 ? 0 : e.tangage) - v.tangage) * lisse;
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

    if (e.releve.type !== v.type || e.releve.indicatif !== v.indicatif) {
      v.type = e.releve.type;
      v.indicatif = e.releve.indicatif;
      v.livree = choisirLivree(v.indicatif);
      v.rare = rarete(e.releve);
      v.choix = choisirModele(e.releve);
    }
    // Loin du sol, l'altitude suffit ; près du sol, on mesure depuis le relief affiché.
    const hauteur = Math.max(0, v.hauteur - (v.solVu < 0 ? 0 : v.solM));
    v.phases.avancer({ sol: e.sol, hauteur, vitesse: e.vitesse, montee: e.releve.monteeMs ?? 0, nuit: this.nuit, escale: e.releve.escale }, dt);
  }

  /** Choisit les modèles 3D (les plus proches) et les étiquettes qui ne se chevauchent pas. */
  private trier(): void {
    const tous = [...this.visuels.values()].filter((v) => !v.neuf).sort((a, b) => a.distance - b.distance);
    tous.forEach((v, i) => (v.trace = v.avion.hex === this.choisi || (i < TRAINEES_MAX && v.distance < 500_000)));
    let n = 0;
    for (const v of tous) {
      const choisi = v.avion.hex === this.choisi;
      const limite = (v.pion ? LOIN : PRES) * (choisi ? 2 : 1);
      const veut = !this.cachee && v.distance < limite && n < MODELES_MAX && v.choix !== null && v.avion.opacite > 0;
      if (veut) {
        n++;
        this.choisirPion(v);
      } else if (v.melange === 0) this.rendreTout(v);
      v.en3d = veut && v.pion !== null && v.pion.modele.ready;
    }

    const boites: [number, number][] = [];
    const rang = (v: Visuel) => (v.avion.hex === this.choisi ? 2 : v.rare ? 1 : 0);
    const placees = tous.sort((a, b) => rang(b) - rang(a));
    for (const v of placees) {
      // Inutile d'écrire son nom sur l'avion qu'on regarde de près.
      const nomme = v.avion.hex !== this.annonce && v.distance < (MOBILE ? 170_000 : 210_000) * (v.rare ? 4 : 1) && !(v.avion.hex === this.suivi && v.distance < 900);
      const p = nomme ? this.ecran(v) : null;
      const nom = v.avion.etat?.releve.indicatif ?? '';
      const texte = v.rare ? `★ ${nom || v.rare.nom}` : nom;
      const libre = p && texte && !boites.some(([x, y]) => Math.abs(x - p.x) < 72 && Math.abs(y - p.y) < 34);
      v.etiquette.show = Boolean(libre);
      if (!libre) continue;
      boites.push([p.x, p.y]);
      if (texte !== v.texte) v.etiquette.text = v.texte = texte;
    }
  }

  private dessiner(v: VisuelInterne, dt: number, maintenant: number): void {
    const { avion, position } = v;
    const choisi = avion.hex === this.choisi;
    const but = v.pion && v.en3d ? 1 : 0;
    v.melange = borner(v.melange + (but ? dt : -dt) / 0.35, 0, 1);
    const op = avion.opacite;

    // Dans les derniers mètres, c'est l'animation « arrondi » qui lève le nez, autour des roues.
    const { c } = v.phases;
    const hpr = new HeadingPitchRoll((v.cap - 90) * RAD, v.tangage * (1 - c.arrondi) * RAD, v.roulis * RAD);
    Transforms.eastNorthUpToFixedFrame(position, undefined, v.repere);

    const opIcone = op * (1 - v.melange);
    // De loin, les avions stationnés s'empilent sur l'aéroport : plus petits, ils laissent voir ceux qui volent.
    const gare = avion.etat!.sol >= 1 && v.distance > 25_000;
    const teinte = (choisi ? Color.WHITE : couleur(v.altitude)).withAlpha(opIcone);
    this.icones.placer(v.icone, this.scene.camera, v.repere, position, v.cap, tailleIcone(v.distance) * (choisi ? 1.4 : v.rare ? 1.25 : gare ? 0.6 : 1), teinte, v.rare !== null);

    Matrix4.fromTranslationQuaternionRotationScale(position, Transforms.headingPitchRollQuaternion(position, hpr), UN, v.matrice);
    v.pion?.peinture.choisir(v.livree);
    if (v.pion) this.poserModele(v.pion, v, op * v.melange);
    if (v.attente) this.poserModele(v.attente, v, 0.004);
    if (v.etiquette.show) {
      v.etiquette.position = position;
      v.etiquette.fillColor = (v.rare ? OR : Color.WHITE).withAlpha(op * (choisi ? 1 : 0.86));
    }
    if (!v.trace) this.trainees.retirer(avion.id);
    else this.trainees.noter(avion.id, position, v.altitude, op, maintenant);
  }

  private poserModele({ modele, animateur }: Pion, v: VisuelInterne, opacite: number): void {
    // Un modèle pas encore prêt doit rester « visible » pour que Cesium termine son chargement.
    modele.show = opacite > 0.001 || !modele.ready;
    if (!modele.show) return;
    Matrix4.clone(v.matrice, modele.modelMatrix);
    modele.minimumPixelSize = TAILLE_MIN * this.pixels;
    modele.color = Color.WHITE.withAlpha(opacite);
    if (modele.ready) animateur.appliquer(v.phases.c);
  }

  private dessinerAplomb(): void {
    const v = this.trouver(this.choisi);
    const e = v?.avion.etat;
    this.aplomb.show = Boolean(!this.auHublot && !this.cachee && v && e && e.sol === 0 && v.avion.opacite > 0.5);
    if (!this.aplomb.show || !v || !e) return;
    const sol = this.scene.globe.getHeight(Cartographic.fromDegrees(e.lon, e.lat)) ?? 0;
    this.aplomb.positions = [v.position, Cartesian3.fromDegrees(e.lon, e.lat, sol)];
  }

  private ecran(v: Visuel): Cartesian2 | null {
    return SceneTransforms.worldToWindowCoordinates(this.scene, v.position) ?? null;
  }

  /** Vrai si l'icône ou le modèle de cet avion est à l'écran. */
  aLEcran(hex: string): boolean {
    const v = this.trouver(hex) as VisuelInterne | null;
    const p = v && (v.icone.show || v.melange > 0.5) ? this.ecran(v) : null;
    const { clientWidth: l, clientHeight: h } = this.scene.canvas;
    return Boolean(p && p.x > 0 && p.y > 0 && p.x < l && p.y < h);
  }

  /** Avion le plus proche du doigt ou de la souris. */
  viser(x: number, y: number, rayon: number): string | null {
    let meilleur: string | null = null;
    let min = Infinity;
    const vue = this.scene.canvas.clientHeight;
    for (const v of this.visuels.values()) {
      if (v.neuf || v.avion.opacite < 0.3 || !v.icone.show && v.melange < 0.5) continue;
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
      this.rendreTout(v);
      this.icones.retirer(v.icone);
    }
    this.visuels.clear();
    this.etiquettes.removeAll();
    this.trainees.vider();
    this.aplomb.show = false;
  }
}
