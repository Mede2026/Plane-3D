import {
  Cartesian3, Cartographic, Material, MaterialAppearance, Matrix4, PlaneGeometry, GeometryInstance, Primitive, type Scene,
  VertexFormat,
} from 'cesium';
import { MOBILE } from '../appareil';
import { RAD, borner } from '../mouvement/angles';
import type { CoucheAvions, Visuel } from './avions';
import SILHOUETTES from './ombres.json';

const N = 128;
const COLONNES = 8;
const MAX = MOBILE ? 3 : 10;
/** Au-dessus, l'ombre réelle est trop floue pour se voir. */
const HAUT_MAX = 1_500;
/** Direction de la lumière de la carte : est, nord, bas (voir carte.ts). */
const LUMIERE = [0.6 / 0.66, 0.45 / 0.66];

const SOURCE = `
uniform sampler2D silhouette;
uniform float force;
uniform float flou;
czm_material czm_getMaterial(czm_materialInput entree) {
  czm_material m = czm_getDefaultMaterial(entree);
  float a = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) a += texture(silhouette, entree.st + vec2(float(i), float(j)) * flou).r;
  m.diffuse = vec3(0.0, 0.01, 0.03);
  m.alpha = a / 9.0 * force;
  return m;
}`;

interface Ombre { primitive: Primitive; matiere: Material; fichier: string }

/** Ombre au sol des avions affichés en 3D, avec leur vraie silhouette. */
export class Ombres {
  private liste: Ombre[] = [];
  private planche: ImageBitmap | null = null;
  private images = new Map<string, HTMLCanvasElement>();
  /** 0 = nuit ou ciel couvert épais, 1 = plein soleil. */
  soleil = 1;

  constructor(
    private scene: Scene,
    private couche: CoucheAvions,
  ) {
    fetch(`${import.meta.env.BASE_URL}ombres.png`).then(async (r) => (this.planche = await createImageBitmap(await r.blob())), (e) => console.warn('Ombres illisibles', e));
  }

  private image(fichier: string): HTMLCanvasElement {
    let c = this.images.get(fichier);
    if (!c) {
      const [k] = (SILHOUETTES as unknown as Record<string, [number, number]>)[fichier];
      c = document.createElement('canvas');
      c.width = c.height = N;
      c.getContext('2d')!.drawImage(this.planche!, (k % COLONNES) * N, Math.floor(k / COLONNES) * N, N, N, 0, 0, N, N);
      this.images.set(fichier, c);
    }
    return c;
  }

  private creer(fichier: string): Ombre {
    const matiere = new Material({ translucent: true, fabric: { type: 'OmbreAvion', uniforms: { silhouette: Material.DefaultImageId, force: 0, flou: 0 }, source: SOURCE } });
    // Donnée après coup : à la création, Cesium copierait l'image et la perdrait.
    matiere.uniforms.silhouette = this.image(fichier);
    const primitive = new Primitive({
      geometryInstances: new GeometryInstance({ geometry: new PlaneGeometry({ vertexFormat: VertexFormat.POSITION_NORMAL_AND_ST }) as never }),
      appearance: new MaterialAppearance({
        material: matiere, flat: true, faceForward: false, materialSupport: MaterialAppearance.MaterialSupport.TEXTURED,
        translucent: true,
      }),
      asynchronous: false, allowPicking: false,
    });
    this.scene.primitives.add(primitive);
    return { primitive, matiere, fichier };
  }

  avancer(): void {
    const candidats: Visuel[] = [];
    if (this.planche && this.soleil > 0.03) {
      for (const v of this.couche.visuels.values()) if (v.en3d && v.choix && v.hauteur - v.solM < HAUT_MAX) candidats.push(v);
      candidats.sort((a, b) => a.distance - b.distance).splice(MAX);
    }
    for (let i = 0; i < Math.max(candidats.length, this.liste.length); i++) {
      const v = candidats[i];
      if (!v) {
        this.liste[i].primitive.show = false;
        continue;
      }
      const o = (this.liste[i] ??= this.creer(v.choix!.fichier));
      if (o.fichier !== v.choix!.fichier) {
        o.fichier = v.choix!.fichier;
        o.matiere.uniforms.silhouette = this.image(o.fichier);
      }
      o.primitive.show = this.poser(o, v);
    }
  }

  private poser(o: Ombre, v: Visuel): boolean {
    const h = Math.max(0, v.hauteur - v.solM);
    const centre = Matrix4.multiplyByPoint(v.repere, new Cartesian3(LUMIERE[0] * h, LUMIERE[1] * h, -h), new Cartesian3());
    const [s, c] = [Math.sin(v.cap * RAD), Math.cos(v.cap * RAD)];
    const [, demi] = (SILHOUETTES as unknown as Record<string, [number, number]>)[o.fichier];
    // Trois points du relief donnent la pente du sol sous l'avion.
    const sol = (x: number, y: number) => {
      const p = Matrix4.multiplyByPoint(v.repere, new Cartesian3(LUMIERE[0] * h + x, LUMIERE[1] * h + y, -h), new Cartesian3());
      const g = Cartographic.fromCartesian(p);
      const z = this.scene.globe.getHeight(g);
      return z === undefined ? null : Cartesian3.fromRadians(g.longitude, g.latitude, z);
    };
    const [q, avant, droite] = [sol(0, 0), sol(s * demi * 0.6, c * demi * 0.6), sol(c * demi * 0.6, -s * demi * 0.6)];
    if (!q || !avant || !droite) return false;
    const y = Cartesian3.normalize(Cartesian3.subtract(avant, q, avant), avant);
    const x = Cartesian3.normalize(Cartesian3.subtract(droite, q, droite), droite);
    const z = Cartesian3.normalize(Cartesian3.cross(x, y, centre), centre);
    // Un peu au-dessus du sol, davantage de loin, pour ne pas se mêler au relief.
    Cartesian3.add(q, Cartesian3.multiplyByScalar(z, 0.25 + Math.min(4, v.distance * 0.0012), new Cartesian3()), q);
    const t = 2 * demi;
    Matrix4.fromArray([x.x * t, x.y * t, x.z * t, 0, y.x * t, y.y * t, y.z * t, 0, z.x, z.y, z.z, 0, q.x, q.y, q.z, 1], 0, o.primitive.modelMatrix);
    const u = o.matiere.uniforms;
    u.force = 0.62 * this.soleil * v.avion.opacite * borner(1 - h / HAUT_MAX, 0, 1);
    u.flou = borner(0.004 + h / 25_000, 0, 0.05);
    return true;
  }
}
