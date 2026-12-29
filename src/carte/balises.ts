import { type Camera, Cartesian3, Color, NearFarScalar, type PointPrimitive, PointPrimitiveCollection, type Scene } from 'cesium';
import { MOBILE } from '../appareil';
import type { Batiments } from './batiments';
import { altitudesAutour } from './relief';

/** Extrémités (lat, lon, lat, lon), largeur et seuils décalés, en mètres. */
type Piste = [number, number, number, number, number, number, number];
type Feu = { x: number; y: number; couleur: keyof typeof COULEURS };
const M = 111_195;
const PORTEE = 25_000;
const PISTES_MAX = MOBILE ? 5 : 12;
const COULEURS = {
  blanc: Color.fromCssColorString('#fff3d6'), ambre: Color.fromCssColorString('#ffb347'), vert: Color.fromCssColorString('#3dff8a'),
  rouge: Color.fromCssColorString('#ff3b30'), bleu: Color.fromCssColorString('#4a7dff'),
};

/** Feux d'une piste, en mètres : x à droite de l'axe, y le long de la piste depuis la première extrémité. */
export function feuxDePiste(longueur: number, largeur: number, seuil1: number, seuil2: number): Feu[] {
  const f: Feu[] = [];
  const bord = largeur / 2 + 1.5;
  const pas = longueur / Math.max(1, Math.round(longueur / 60));
  for (let y = 0; y <= longueur + 0.1; y += pas) for (const s of [-1, 1]) f.push({ x: s * bord, y, couleur: 'blanc' });
  for (const [seuil, sens] of [[seuil1, 1], [longueur - seuil2, -1]] as const) {
    const n = Math.max(6, Math.round(largeur / 4));
    // Vert vu à l'arrivée, rouge vu depuis la piste.
    for (let i = 0; i <= n; i++) f.push({ x: (i / n - 0.5) * largeur, y: seuil - sens * 1.5, couleur: 'vert' }, { x: (i / n - 0.5) * largeur, y: sens === 1 ? 0 - 4 : longueur + 4, couleur: 'rouge' });
    if (longueur < 1_800) continue;
    // Rampe d'approche type : une barre aux 30 m, une grande barre à 300 m.
    for (let d = 30; d <= (MOBILE ? 420 : 720); d += 30) {
      const demi = d === 300 ? 15 : 2;
      for (let x = -demi; x <= demi; x += d === 300 ? 3 : 2) f.push({ x, y: seuil - sens * d, couleur: 'blanc' });
    }
  }
  if (longueur >= 1_800 && largeur >= 44) for (let y = 30; y < longueur; y += MOBILE ? 60 : 30) f.push({ x: 0, y, couleur: 'blanc' });
  return f;
}

/** Couleur des 4 feux PAPI vus sous cet angle, en degrés : 2 blancs et 2 rouges = bonne pente (3°). */
export const papi = (angle: number): ('blanc' | 'rouge')[] => [3.5, 3.17, 2.83, 2.5].map((a) => (angle > a ? 'blanc' : 'rouge'));

interface Allumee { points: PointPrimitiveCollection; papis: { feux: PointPrimitive[]; pos: Cartesian3 }[] }

/** Feux de piste aux vraies positions (OurAirports) et feux bleus des voies de circulation (OpenStreetMap). */
export class Balises {
  private pistes: Piste[] = [];
  private allumees = new Map<Piste, Allumee | null>();
  private bleus: PointPrimitiveCollection;
  private version = -1;
  private prochain = 0;
  private charge = false;
  /** Vrai la nuit ou par mauvaise visibilité. */
  actif = false;
  /** Les feux bleus ne se voient que la nuit. */
  nuit = false;

  constructor(
    private scene: Scene,
    private batiments: Batiments,
  ) {
    this.bleus = scene.primitives.add(new PointPrimitiveCollection());
  }

  avancer(camera: Camera, maintenant: number): void {
    if (maintenant < this.prochain) return;
    this.prochain = maintenant + 250;
    const cam = camera.positionCartographic;
    const actif = this.actif && cam.height < 15_000;
    if (actif && !this.charge) {
      this.charge = true;
      fetch(`${import.meta.env.BASE_URL}pistes.json`).then((r) => r.json()).then((p: Piste[]) => (this.pistes = p), (e) => console.warn('Pistes illisibles', e));
    }
    this.bleus.show = actif && this.nuit;
    for (const a of this.allumees.values()) if (a) a.points.show = actif;
    if (!actif) return;

    if (this.version !== this.batiments.version) {
      this.version = this.batiments.version;
      this.bleus.removeAll();
      for (const c of this.batiments.cases.values()) for (const [lon, lat] of c.bleus) this.ajouter(this.bleus, Cartesian3.fromDegrees(lon, lat, c.sol!(lat, lon) + 1), 'bleu', 3.4);
    }

    const [la, lo] = [(cam.latitude * 180) / Math.PI, (cam.longitude * 180) / Math.PI];
    const c = Math.cos(cam.latitude);
    const pres = this.pistes
      .map((p) => [p, Math.hypot((p[0] + p[2]) / 2 - la, ((p[1] + p[3]) / 2 - lo) * c) * M] as const)
      .filter(([, d]) => d < PORTEE)
      .sort((a, b) => a[1] - b[1])
      .slice(0, PISTES_MAX)
      .map(([p]) => p);
    for (const [p, a] of this.allumees) {
      if (!a || pres.includes(p)) continue;
      this.scene.primitives.remove(a.points);
      this.allumees.delete(p);
    }
    for (const p of pres) if (!this.allumees.has(p)) void this.allumer(p);
    for (const a of this.allumees.values()) {
      for (const { feux, pos } of a?.papis ?? []) {
        const haut = Cartesian3.normalize(pos, new Cartesian3());
        const vers = Cartesian3.subtract(camera.positionWC, pos, new Cartesian3());
        const angle = (Math.asin(Cartesian3.dot(haut, vers) / Math.max(1, Cartesian3.magnitude(vers))) * 180) / Math.PI;
        papi(angle).forEach((k, i) => (feux[i].color = COULEURS[k]));
      }
    }
  }

  private ajouter(points: PointPrimitiveCollection, position: Cartesian3, couleur: keyof typeof COULEURS, taille = 4.6): PointPrimitive {
    return points.add({
      position, color: COULEURS[couleur], pixelSize: taille, outlineColor: COULEURS[couleur].withAlpha(0.28), outlineWidth: 2.5,
      scaleByDistance: new NearFarScalar(250, 1.4, 9_000, couleur === 'bleu' ? 0.2 : 0.34), translucencyByDistance: new NearFarScalar(6_000, 1, 25_000, 0.25),
    });
  }

  private async allumer(p: Piste): Promise<void> {
    this.allumees.set(p, null);
    const [la1, lo1, la2, lo2, largeur, s1, s2] = p;
    const c = Math.cos((la1 * Math.PI) / 180);
    const [dx, dy] = [(lo2 - lo1) * M * c, (la2 - la1) * M];
    const l = Math.hypot(dx, dy);
    const [ux, uy] = [dx / l, dy / l];
    // Une piste peut toucher deux cases de relief : on lit chaque bout avec la sienne.
    const [sol1, sol2] = await Promise.all([altitudesAutour(la1, lo1), altitudesAutour(la2, lo2)]);
    const placer = (x: number, y: number) => {
      const lat = la1 + (uy * y - ux * x) / M;
      const lon = lo1 + (ux * y + uy * x) / (M * c);
      const k = Math.min(1, Math.max(0, y / l));
      return Cartesian3.fromDegrees(lon, lat, (this.scene.globe.getHeight({ latitude: (lat * Math.PI) / 180, longitude: (lon * Math.PI) / 180, height: 0 } as never) ?? sol1(la1, lo1) * (1 - k) + sol2(la2, lo2) * k) + 1);
    };
    const points = new PointPrimitiveCollection();
    for (const f of feuxDePiste(l, largeur, s1, s2)) this.ajouter(points, placer(f.x, f.y), f.couleur);
    const papis = ([[s1 + 300, 1], [l - s2 - 300, -1]] as const).map(([y, sens]) => {
      // À gauche de la piste pour le pilote qui arrive ; le plus près du bord s'allume rouge en premier.
      const pos = [3, 2, 1, 0].map((i) => placer(-sens * (largeur / 2 + 15 + i * 9), y));
      return { feux: pos.reverse().map((q) => this.ajouter(points, q, 'rouge', 6)), pos: pos[0] };
    });
    if (!this.allumees.has(p)) return;
    this.scene.primitives.add(points);
    this.allumees.set(p, { points, papis });
  }
}
