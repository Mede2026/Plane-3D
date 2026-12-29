import {
  ArcType, Cartesian3, Color, GeometryInstance, Material, type Polyline, PolylineCollection, PolylineColorAppearance,
  PolylineGeometry, Primitive, PrimitiveCollection, type Scene,
} from 'cesium';
import { couleur } from './couleurs';
import { MOBILE } from './carte';

interface Trace {
  pos: Cartesian3[];
  alt: number[];
  /** Nombre de points déjà dessinés dans le bloc fixe. */
  fixes: number;
  tete: Polyline;
  opacite: number;
}

const LONG_MAX = 300;
const LONG_AUTRES = MOBILE ? 40 : 75;
const LARGEUR = 2.2;

/**
 * Traînées colorées. Le passé est un bloc fixe reconstruit aux 2 s hors du fil principal ;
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
  choisi: number | null = null;

  constructor(scene: Scene) {
    scene.primitives.add(this.blocs);
    scene.primitives.add(this.tetes);
  }

  noter(id: number, pos: Cartesian3, alt: number, opacite: number): void {
    let t = this.traces.get(id);
    if (!t) {
      const tete = this.tetes.add({ positions: [pos, pos], width: LARGEUR, material: Material.fromType('Color') });
      t = { pos: [Cartesian3.clone(pos)], alt: [alt], fixes: 0, tete, opacite };
      this.traces.set(id, t);
    }
    t.opacite = opacite;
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

  /** Allonge chaque trace d'un point, puis lance la reconstruction. */
  avancer(maintenant: number, positions: Iterable<[number, Cartesian3, number]>): void {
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
    for (const [id, pos, alt] of positions) {
      const t = this.traces.get(id);
      if (!t || Cartesian3.distance(t.pos[t.pos.length - 1], pos) < 25) continue;
      t.pos.push(Cartesian3.clone(pos));
      t.alt.push(alt);
      if (t.pos.length > LONG_MAX) {
        t.pos.shift();
        t.alt.shift();
        t.fixes = Math.max(0, t.fixes - 1);
      }
    }
    this.construire();
  }

  private construire(): void {
    const instances: GeometryInstance[] = [];
    this.futurFixes.clear();
    for (const [id, t] of this.traces) {
      const n = t.pos.length;
      if (n < 2 || t.opacite < 0.05) continue;
      const debut = id === this.choisi ? 0 : Math.max(0, n - LONG_AUTRES);
      const positions = t.pos.slice(debut);
      const longueur = id === this.choisi ? LONG_MAX : LONG_AUTRES;
      if (positions.length < 2) continue;
      const colors = positions.map((_, k) => {
        // Selon l'âge du point, et non la longueur de la trace : sinon toute la ligne changerait de teinte aux 2 secondes.
        const age = 1 - (positions.length - 1 - k) / longueur;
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
