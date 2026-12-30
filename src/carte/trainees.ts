import {
  ArcType, Cartesian3, Color, GeometryInstance, Material, type Polyline, PolylineCollection, PolylineColorAppearance,
  PolylineGeometry, Primitive, PrimitiveCollection, type Scene,
} from 'cesium';
import { couleur } from './couleurs';
import { MOBILE } from './carte';

interface Trace {
  pos: Cartesian3[];
  alt: number[];
  /** Instant de chaque point, en ms. */
  quand: number[];
  /** Nombre de points déjà dessinés dans le bloc fixe. */
  fixes: number;
  tete: Polyline;
  opacite: number;
}

/** Durée montrée, en ms. */
const LONG_MAX = 600_000;
const LONG_AUTRES = MOBILE ? 80_000 : 150_000;
const POINTS_MAX = 1500;
/** Un point de plus dès que la trajectoire tourne de cet angle : les virages restent ronds, même de près. */
const COS_ANGLE = Math.cos(0.9 * (Math.PI / 180));
const LARGEUR = 2.2;

/**
 * Traînées colorées. Le passé est un bloc fixe reconstruit aux 2 s, hors du fil principal ;
 * seul le petit bout qui touche l'avion est mis à jour à chaque image.
 */
export class Trainees {
  private traces = new Map<number, Trace>();
  private blocs = new PrimitiveCollection();
  private tetes = new PolylineCollection();
  private actuel: Primitive | null = null;
  private futur: Primitive | null = null;
  private futurFixes = new Map<number, number>();
  private prochain = 0;
  private a = new Cartesian3();
  private b = new Cartesian3();
  choisi: number | null = null;

  constructor(scene: Scene) {
    scene.primitives.add(this.blocs);
    scene.primitives.add(this.tetes);
  }

  montrer(oui: boolean): void {
    this.blocs.show = this.tetes.show = oui;
  }

  noter(id: number, pos: Cartesian3, alt: number, opacite: number, maintenant: number): void {
    let t = this.traces.get(id);
    if (!t) {
      const tete = this.tetes.add({ positions: [pos, pos], width: LARGEUR, material: Material.fromType('Color') });
      t = { pos: [Cartesian3.clone(pos)], alt: [alt], quand: [maintenant], fixes: 0, tete, opacite };
      this.traces.set(id, t);
    }
    t.opacite = opacite;
    this.allonger(t, pos, alt, maintenant);
    const reste = t.pos.slice(Math.max(0, t.fixes - 1));
    reste.push(Cartesian3.clone(pos));
    t.tete.show = opacite > 0.02 && Cartesian3.distance(reste[0], pos) > 5;
    t.tete.width = id === this.choisi ? LARGEUR * 2 : LARGEUR;
    if (t.tete.show) {
      t.tete.positions = reste;
      const c = t.tete.material.uniforms.color as Color;
      Color.clone(couleur(alt), c);
      c.alpha = 0.95 * opacite;
    }
  }

  private allonger(t: Trace, pos: Cartesian3, alt: number, maintenant: number): void {
    const n = t.pos.length;
    const d = Cartesian3.distance(t.pos[n - 1], pos);
    if (d < 6) return;
    const attendu = maintenant - t.quand[n - 1] > 2000 && d > 25;
    if (!attendu) {
      if (n < 2) return;
      Cartesian3.normalize(Cartesian3.subtract(t.pos[n - 1], t.pos[n - 2], this.a), this.a);
      Cartesian3.normalize(Cartesian3.subtract(pos, t.pos[n - 1], this.b), this.b);
      if (Cartesian3.dot(this.a, this.b) > COS_ANGLE) return;
    }
    t.pos.push(Cartesian3.clone(pos));
    t.alt.push(alt);
    t.quand.push(maintenant);
  }

  /** Relance la reconstruction du bloc fixe quand c'est le temps. */
  avancer(maintenant: number): void {
    if (this.futur?.ready) {
      if (this.actuel) this.blocs.remove(this.actuel);
      this.actuel = this.futur;
      this.actuel.show = true;
      this.futur = null;
      for (const [id, n] of this.futurFixes) {
        const t = this.traces.get(id);
        if (t) t.fixes = n;
      }
    }
    if (this.futur || maintenant < this.prochain) return;
    this.prochain = maintenant + 2000;
    for (const [id, t] of this.traces) {
      // Celle de l'avion choisi prolonge son chemin depuis le décollage : elle reste entière.
      const garde = id === this.choisi;
      let vieux = Math.max(0, t.pos.length - (garde ? 4 : 1) * POINTS_MAX);
      while (!garde && vieux < t.pos.length - 1 && maintenant - t.quand[vieux] > LONG_MAX) vieux++;
      if (!vieux) continue;
      for (const l of [t.pos, t.alt, t.quand]) l.splice(0, vieux);
      t.fixes = Math.max(0, t.fixes - vieux);
    }
    this.construire(maintenant);
  }

  private construire(maintenant: number): void {
    const instances: GeometryInstance[] = [];
    this.futurFixes.clear();
    for (const [id, t] of this.traces) {
      const n = t.pos.length;
      if (n < 2 || t.opacite < 0.05) continue;
      const entier = id === this.choisi;
      const longueur = entier ? Infinity : LONG_AUTRES;
      const debut = Math.max(0, t.quand.findIndex((q) => maintenant - q < longueur));
      const positions = t.pos.slice(debut);
      if (positions.length < 2) continue;
      const colors = positions.map((_, k) => {
        if (entier) return couleur(t.alt[debut + k]).withAlpha(0.95 * t.opacite);
        // Selon l'âge du point, et non la longueur de la trace : sinon toute la ligne changerait de teinte aux 2 secondes.
        const age = 1 - (maintenant - t.quand[debut + k]) / longueur;
        const bout = Math.min(1, k / 3);
        return couleur(t.alt[debut + k]).withAlpha(0.95 * t.opacite * Math.pow(Math.max(0, age), 0.8) * bout);
      });
      instances.push(
        new GeometryInstance({
          geometry: new PolylineGeometry({
            positions, colors, colorsPerVertex: true, arcType: ArcType.NONE,
            width: id === this.choisi ? LARGEUR * 2 : LARGEUR,
            vertexFormat: PolylineColorAppearance.VERTEX_FORMAT,
          }),
        }),
      );
      this.futurFixes.set(id, n);
    }
    if (!instances.length) return;
    this.futur = this.blocs.add(
      new Primitive({
        geometryInstances: instances,
        appearance: new PolylineColorAppearance({ translucent: true }),
        asynchronous: true,
        // Montré seulement au moment de l'échange : dessinés ensemble, les deux blocs feraient un éclat.
        show: false,
        allowPicking: false,
      }),
    ) as Primitive;
  }

  /** Début de la traînée en direct d'un avion. */
  debut(id: number): { quand: number; position: Cartesian3 } | null {
    const t = this.traces.get(id);
    return t ? { quand: t.quand[0], position: t.pos[0] } : null;
  }

  rafraichir(): void {
    this.prochain = 0;
  }

  retirer(id: number): void {
    const t = this.traces.get(id);
    if (!t) return;
    this.tetes.remove(t.tete);
    this.traces.delete(id);
  }

  vider(): void {
    for (const id of [...this.traces.keys()]) this.retirer(id);
    this.blocs.removeAll();
    this.actuel = this.futur = null;
    this.prochain = 0;
  }
}
