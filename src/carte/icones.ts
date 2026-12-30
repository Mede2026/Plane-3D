import {
  type Billboard, BillboardCollection, type Camera, Cartesian3, type Color, Ellipsoid, EllipsoidalOccluder, Matrix4, type Scene,
} from 'cesium';
import { RAD } from '../mouvement/angles';

/** Une image par 5° de rotation. */
const PAS = 72;
const COTE = 96;
const SILHOUETTE =
  'M32 5c2.3 0 3.7 4 3.7 9v9.5L57 37.5v4.3l-21.3-6V49l6.3 4.8v3.4L32 54.6l-10 2.6v-3.4L28.300 49V35.800L7 41.800v-4.300l21.300-14V14c0-5 1.400-9 3.700-9z';

function dessiner(n: number, rare: boolean): HTMLCanvasElement {
  const toile = document.createElement('canvas');
  toile.width = toile.height = COTE;
  const c = toile.getContext('2d')!;
  c.translate(COTE / 2, COTE / 2);
  c.rotate((-n / PAS) * 2 * Math.PI);
  c.scale(COTE / 72, COTE / 72);
  c.translate(-32, -32);
  const p = new Path2D(SILHOUETTE);
  c.lineJoin = 'round';
  if (rare) {
    c.lineWidth = 10;
    c.strokeStyle = '#ffc454';
    c.stroke(p);
  }
  c.lineWidth = 5;
  c.strokeStyle = '#07121c';
  c.stroke(p);
  c.fillStyle = '#fff';
  c.fill(p);
  return toile;
}

/** Transformation 2×2 = rotation(`tour`) × étirement(`l`, `h`) × rotation(`image`). */
export function decomposer(a: number, b: number, c: number, d: number): { tour: number; l: number; h: number; image: number } {
  const [e, f, g, i] = [(a + d) / 2, (a - d) / 2, (c + b) / 2, (c - b) / 2];
  const [q, r] = [Math.hypot(e, i), Math.hypot(f, g)];
  const [a1, a2] = [Math.atan2(g, f), Math.atan2(i, e)];
  return { tour: (a2 + a1) / 2, l: q + r, h: Math.abs(q - r), image: (a2 - a1) / 2 };
}

/**
 * Silhouettes couchées sur la carte, toutes dessinées en une seule fois, même s'il y en a 600.
 * Chaque image plate est tournée puis écrasée exactement comme la perspective le ferait.
 */
export class Icones {
  private liste: BillboardCollection;
  /** Deuxième série, entourée d'or, dessinée seulement si un avion rare passe. */
  private images = new Map<string, HTMLCanvasElement>();
  private horizon = new EllipsoidalOccluder(Ellipsoid.WGS84, Cartesian3.UNIT_X);
  private o = new Cartesian3();
  private e = new Cartesian3();
  private n = new Cartesian3();

  constructor(scene: Scene) {
    this.liste = scene.primitives.add(new BillboardCollection({ scene }));
  }

  montrer(oui: boolean): void {
    this.liste.show = oui;
  }

  creer(): Billboard {
    return this.liste.add({ position: Cartesian3.ZERO, show: false, disableDepthTestDistance: Number.POSITIVE_INFINITY });
  }
  retirer(b: Billboard): void {
    this.liste.remove(b);
  }

  /** Une fois par image, avant de placer les icônes. */
  preparer(camera: Camera): void {
    this.horizon.cameraPosition = camera.positionWC;
  }

  placer(b: Billboard, camera: Camera, repere: Matrix4, position: Cartesian3, cap: number, taille: number, teinte: Color, rare: boolean): void {
    // Derrière la courbure de la Terre : caché. Un avion au sol peut être sous l'ellipsoïde, d'où la marge.
    b.show = teinte.alpha > 0.01 && this.horizon.isPointVisible(Cartesian3.multiplyByScalar(position, 1.0008, this.o));
    if (!b.show) return;
    const vue = camera.viewMatrix;
    const o = Matrix4.multiplyByPoint(vue, position, this.o);
    const e = Matrix4.multiplyByPointAsVector(vue, Cartesian3.fromElements(repere[0], repere[1], repere[2], this.e), this.e);
    const n = Matrix4.multiplyByPointAsVector(vue, Cartesian3.fromElements(repere[4], repere[5], repere[6], this.n), this.n);
    const [s, c] = [Math.sin(cap * RAD), Math.cos(cap * RAD)];
    const [px, py] = [o.x / o.z, o.y / o.z];
    const [ex, ey, nx, ny] = [e.x - px * e.z, e.y - py * e.z, n.x - px * n.z, n.y - py * n.z];
    const m = decomposer(ex * c - nx * s, ex * s + nx * c, ey * c - ny * s, ey * s + ny * c);
    const k = (m.image / (2 * Math.PI)) * PAS;
    const no = Math.round(k);
    const i = ((no % PAS) + PAS) % PAS;
    const nom = `${rare ? 'rare' : 'avion'}${i}`;
    if (!this.images.has(nom)) this.images.set(nom, dessiner(i, rare));
    b.setImage(nom, this.images.get(nom)!);
    b.position = position;
    b.width = taille * Math.min(1.25, m.l);
    b.height = taille * Math.min(1.25, Math.max(0.3, m.h));
    // Le petit reste d'arrondi est rendu par la rotation, exact quand on regarde de haut.
    b.rotation = m.tour + ((k - no) / PAS) * 2 * Math.PI * (m.h / m.l);
    b.color = teinte;
  }
}
