import { ArcType, Cartesian3, Cartographic, Color, GeometryInstance, HeadingPitchRoll, Matrix4, Model, PolylineColorAppearance, PolylineGeometry, Primitive, type Scene, Transforms } from 'cesium';
import { RAD, borner } from '../mouvement/angles';
import { Phases } from '../mouvement/phases';
import { type Instant, Relecture } from '../mouvement/relecture';
import { heureExacte } from '../interface/photo';
import { metresVersPieds, msVersKmh } from '../mouvement/unites';
import { Animateur } from './animateur';
import type { Visuel } from './avions';
import type { PointVu } from './chemin';
import { couleur } from './couleurs';
import { CATALOGUE, adresseModele, type ChoixModele } from './modeles';
import type { Livree } from './livrees';
import { Peinture } from './peinture';

export const VITESSES = [1, 5, 20, 60, 200];
const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 });

export interface AvionRevu { nom: string; choix: ChoixModele | null; livree: Livree | null; immatriculation?: string | null }

/** Revoit un vol en 3D depuis son décollage, à la vitesse choisie. */
export class SceneRelecture {
  /** Se comporte comme un avion de la carte : la caméra de poursuite et l'éclairage le suivent sans le savoir. */
  readonly visuel: Visuel;
  private vol: Relecture;
  private t: number;
  private joue = true;
  private vitesse = 5;
  private pion: { modele: Model; animateur: Animateur; peinture: Peinture } | null = null;
  private ligne: Primitive;
  private tenir = false;
  private ferme = false;
  private solM = 0;
  private etat: Instant;
  private q: <T extends HTMLElement>(s: string) => T;
  private peindre: () => void;

  constructor(private scene: Scene, private el: HTMLElement, avion: AvionRevu, points: PointVu[], fermer: () => void) {
    this.vol = new Relecture(points);
    this.t = this.vol.depart;
    this.etat = this.vol.a(this.t);
    const choix = avion.choix ?? { fichier: 'a320neo', exact: false };
    const fiche = CATALOGUE[choix.fichier];
    this.visuel = {
      avion: { id: -1, hex: 'relecture', opacite: 1, sortant: false } as Visuel['avion'], position: new Cartesian3(), hauteur: 0, altitude: 0, cap: this.etat.cap, distance: 1e6,
      repere: new Matrix4(), matrice: new Matrix4(), tangage: 0, roulis: 0, solM: 0, choix, phases: new Phases(fiche.rayonRoue, fiche.demarrageS), livree: avion.livree, rare: null, en3d: true,
    };
    this.ligne = scene.primitives.add(new Primitive({
      geometryInstances: new GeometryInstance({
        geometry: new PolylineGeometry({
          positions: points.map((p) => Cartesian3.fromDegrees(p.lon, p.lat, p.h + (p.sol ? 2 : 0))), colors: points.map((p) => couleur(p.h).withAlpha(0.6)),
          colorsPerVertex: true, arcType: ArcType.NONE, width: 3, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
        }),
      }),
      appearance: new PolylineColorAppearance({ translucent: true }), allowPicking: false,
    })) as Primitive;
    this.peindre = () => this.pion?.modele.show && this.pion.peinture.avancer(scene.camera.viewMatrix, this.visuel.matrice);
    scene.preRender.addEventListener(this.peindre);
    void this.charger(choix.fichier, avion.immatriculation ?? null);

    el.innerHTML = `
      <header><div><h2></h2><p class="modele"></p></div><button type="button" class="fermer" aria-label="Quitter le vol revu"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="lecteur"><button type="button" class="bouton rond joue" aria-label="Pause"></button><input type="range" min="0" max="1000" step="1" aria-label="Moment du vol"><time></time></div>
      <div class="vitesses" role="group" aria-label="Vitesse">${VITESSES.map((v) => `<button type="button" data-v="${v}">×${v}</button>`).join('')}</div>`;
    this.q = (s) => el.querySelector(s)!;
    this.q('h2').textContent = `Vol revu · ${avion.nom}`;
    this.q('.fermer').onclick = fermer;
    this.q('.joue').onclick = () => {
      if (this.t >= this.vol.fin) this.t = this.vol.depart;
      this.jouer(!this.joue);
    };
    const barre = this.q<HTMLInputElement>('input');
    barre.oninput = () => (this.t = this.vol.debut + (Number(barre.value) / 1000) * (this.vol.fin - this.vol.debut));
    barre.onpointerdown = () => (this.tenir = true);
    barre.onpointerup = barre.onpointercancel = () => (this.tenir = false);
    this.q('.vitesses').onclick = (e) => {
      const v = Number((e.target as HTMLElement).closest<HTMLElement>('[data-v]')?.dataset.v);
      if (v) this.regler(v);
    };
    el.hidden = false;
    this.regler(this.vitesse);
    this.jouer(true);
    this.placer(0);
  }

  private async charger(fichier: string, immatriculation: string | null): Promise<void> {
    try {
      const url = adresseModele(`detaille/${fichier}`);
      const modele = await Model.fromGltfAsync({ url, minimumPixelSize: 38, allowPicking: false, environmentMapOptions: { enabled: false } } as Parameters<typeof Model.fromGltfAsync>[0]);
      if (this.ferme) return void modele.destroy();
      this.scene.primitives.add(modele);
      this.pion = { modele, animateur: new Animateur(modele, CATALOGUE[fichier]), peinture: new Peinture(modele, fichier) };
      this.pion.peinture.choisir(this.visuel.livree, immatriculation);
    } catch (e) {
      console.warn('Modèle illisible', e);
    }
  }

  private regler(v: number): void {
    this.vitesse = v;
    for (const b of this.el.querySelectorAll<HTMLElement>('[data-v]')) b.setAttribute('aria-pressed', String(Number(b.dataset.v) === v));
  }

  private jouer(oui: boolean): void {
    this.joue = oui;
    const b = this.q('.joue');
    b.setAttribute('aria-label', oui ? 'Pause' : 'Lecture');
    b.innerHTML = oui ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
  }

  /** Instant montré, en ms : la lumière du jour est celle de ce moment-là. */
  get quandMs(): number {
    return this.t * 1000;
  }

  avancer(dt: number): void {
    const pas = this.joue && !this.tenir ? dt * this.vitesse : 0;
    this.t = Math.min(this.vol.fin, this.t + pas);
    if (this.joue && this.t >= this.vol.fin) this.jouer(false);
    this.placer(dt);
  }

  private placer(dt: number): void {
    const v = this.visuel;
    const e = (this.etat = this.vol.a(this.t));
    const h = this.scene.globe.getHeight(Cartographic.fromDegrees(e.lon, e.lat));
    if (h !== undefined) this.solM = h;
    const vol = Math.max(e.h, this.solM);
    v.solM = this.solM;
    v.hauteur = v.altitude = vol + (this.solM - vol) * e.sol;
    v.cap = e.cap;
    // À grande vitesse de lecture, les ailes ne battent pas d'un bord à l'autre.
    const k = dt ? 1 - Math.exp(-dt / 0.3) : 1;
    v.tangage += (e.tangage - v.tangage) * k;
    v.roulis += (e.roulis - v.roulis) * k;
    Cartesian3.fromDegrees(e.lon, e.lat, v.hauteur, undefined, v.position);
    v.distance = Cartesian3.distance(this.scene.camera.positionWC, v.position);
    v.phases.avancer({ sol: e.sol, hauteur: v.hauteur - v.solM, vitesse: e.vitesse, montee: e.vz, nuit: 0 }, borner(dt * this.vitesse, 0, 0.5));
    Transforms.eastNorthUpToFixedFrame(v.position, undefined, v.repere);
    const hpr = new HeadingPitchRoll((v.cap - 90) * RAD, v.tangage * RAD, v.roulis * RAD);
    Transforms.headingPitchRollToFixedFrame(v.position, hpr, undefined, undefined, v.matrice);
    if (this.pion) {
      const { modele, animateur } = this.pion;
      Matrix4.clone(v.matrice, modele.modelMatrix);
      modele.color = Color.WHITE;
      if (modele.ready) animateur.appliquer(v.phases.c);
    }
  }

  dessiner(): void {
    const { etat: e, vol } = this;
    this.q('.modele').textContent = `${nb.format(Math.round(metresVersPieds(this.visuel.hauteur) / 50) * 50)} pi · ${nb.format(msVersKmh(e.vitesse))} km/h`;
    this.q('time').textContent = heureExacte(this.t * 1000);
    if (!this.tenir) this.q<HTMLInputElement>('input').value = String(((this.t - vol.debut) / Math.max(1, vol.fin - vol.debut)) * 1000);
  }

  fermer(): void {
    this.ferme = true;
    this.scene.preRender.removeEventListener(this.peindre);
    this.scene.primitives.remove(this.ligne);
    if (this.pion) this.scene.primitives.remove(this.pion.modele);
    this.el.hidden = true;
  }
}
