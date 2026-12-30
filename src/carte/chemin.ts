import { ArcType, Cartesian3, Cartographic, GeometryInstance, PolylineColorAppearance, PolylineGeometry, Primitive, type Scene } from 'cesium';
import { couleur } from './couleurs';

/** Un point reçu du relais : secondes, lat, lon, altitude GPS et altitude de pression en pieds (`null` au sol). */
export type PasVu = [number, number, number, number | null, number | null];
export interface PointVu { t: number; lat: number; lon: number; h: number; sol: boolean }

const PROXY: string | undefined = import.meta.env.VITE_PROXY_AVIONS;
const PIED = 0.3048;

/** Chemin de cet avion depuis son décollage, ou `null` si aucun réseau ne l'a. */
export async function chargerChemin(hex: string): Promise<PasVu[] | null> {
  if (!PROXY || !/^[0-9a-f]{6}$/.test(hex)) return null;
  for (let essai = 0; essai < 3; essai++) {
    try {
      const rep = await fetch(`${PROXY}?trace=${hex}`, { signal: AbortSignal.timeout(20_000) });
      if (rep.ok) return (await rep.json()) as PasVu[];
      if (rep.status !== 503) return null;
    } catch (e) {
      console.warn('Chemin non disponible', e);
    }
    await new Promise((ok) => setTimeout(ok, 8_000));
  }
  return null;
}

/**
 * Hauteurs au-dessus de l'ellipsoïde. Sans altitude GPS, on corrige l'altitude de pression avec `ecart`,
 * la différence mesurée sur le même vol. Un point aberrant est jeté.
 */
export function nettoyer(l: PasVu[], ecart: number, auSol: (lat: number, lon: number) => number | null): PointVu[] {
  const ecarts = l.filter((p) => p[3] !== null && p[4] !== null).map((p) => (p[3]! - p[4]!) * PIED).sort((a, b) => a - b);
  const corr = ecarts.length ? ecarts[ecarts.length >> 1] : ecart;
  const r: PointVu[] = [];
  for (const [t, lat, lon, gps, baro] of l) {
    const sol = gps === null && baro === null;
    const h = sol ? auSol(lat, lon) : gps !== null ? gps * PIED : baro! * PIED + corr;
    const a = r.at(-1);
    if (a) {
      const m = Math.hypot((lat - a.lat) * 111_195, (lon - a.lon) * 111_195 * Math.cos((lat * Math.PI) / 180));
      if (t <= a.t || (Math.abs(lon - a.lon) < 180 && m > Math.max(1, t - a.t) * 420)) continue;
    }
    r.push({ t, lat, lon, h: h ?? NaN, sol });
  }
  // Sol encore inconnu : la hauteur du point en vol le plus proche, jamais zéro.
  const bas = Math.min(...r.filter((p) => !Number.isNaN(p.h)).map((p) => p.h));
  for (const p of r) if (Number.isNaN(p.h)) p.h = Number.isFinite(bas) ? bas : 0;
  return r;
}

/** Ligne de tout le chemin déjà volé par l'avion choisi. La traînée en direct prend la suite. */
export class CheminVu {
  private bloc: Primitive | null = null;
  private hex: string | null = null;
  private memoire = new Map<string, { l: PasVu[]; quand: number }>();
  /** Points du vol affiché, pour le revoir. */
  points: PointVu[] = [];

  constructor(private scene: Scene) {}

  /** `jusqua` : instant (ms) et place du premier point de la traînée en direct. */
  async choisir(hex: string | null, ecart: number, jusqua: () => { t: number; position: Cartesian3 } | null): Promise<void> {
    if (hex === this.hex) return;
    this.effacer();
    this.hex = hex;
    if (!hex) return;
    const garde = this.memoire.get(hex);
    const l = garde && Date.now() - garde.quand < 60_000 ? garde.l : await chargerChemin(hex);
    if (this.hex !== hex || !l?.length) return;
    if (this.memoire.size > 20) this.memoire.clear();
    this.memoire.set(hex, { l, quand: Date.now() });
    this.points = nettoyer(l, ecart, (lat, lon) => this.scene.globe.getHeight(Cartographic.fromDegrees(lon, lat)) ?? null);
    this.dessiner(jusqua());
  }

  private dessiner(fin: { t: number; position: Cartesian3 } | null): void {
    const l = this.points.filter((p) => p.t * 1000 < (fin?.t ?? Infinity) - 500);
    if (l.length < 2) return;
    const positions = l.map((p) => Cartesian3.fromDegrees(p.lon, p.lat, p.h + (p.sol ? 2 : 0)));
    const colors = l.map((p) => couleur(p.h).withAlpha(0.95));
    if (fin && l.at(-1)!.t * 1000 > fin.t - 180_000) {
      positions.push(Cartesian3.clone(fin.position));
      colors.push(colors.at(-1)!);
    }
    this.bloc = this.scene.primitives.add(new Primitive({
      geometryInstances: new GeometryInstance({
        geometry: new PolylineGeometry({ positions, colors, colorsPerVertex: true, arcType: ArcType.NONE, width: 4.4, vertexFormat: PolylineColorAppearance.VERTEX_FORMAT }),
      }),
      appearance: new PolylineColorAppearance({ translucent: true }), asynchronous: true, allowPicking: false,
    })) as Primitive;
  }

  montrer(oui: boolean): void {
    if (this.bloc) this.bloc.show = oui;
  }

  effacer(): void {
    if (this.bloc) this.scene.primitives.remove(this.bloc);
    this.bloc = null;
    this.points = [];
    this.hex = null;
  }
}
