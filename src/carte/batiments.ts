import {
  BoundingSphere, Cartesian3, Cartographic, type Camera, ComponentDatatype, Geometry, GeometryAttribute, GeometryInstance, Material, MaterialAppearance,
  Matrix4, PrimitiveType, Primitive, type Scene, Transforms,
} from 'cesium';
import { MOBILE } from '../appareil';
import { type Quartier, batir } from './batir';
import { altitudesAutour } from './relief';

const INDEX = 'https://tiles.openfreemap.org/planet';
const Z = 14;
/** Cases de 1,7 km autour de l'endroit regardé. */
const RAYON = MOBILE ? 1 : 2;
const GARDEES = (2 * RAYON + 1) ** 2 + (MOBILE ? 3 : 10);
/** Hauteur de la caméra au-dessus du sol, en mètres. */
const HAUT_MAX = MOBILE ? 3_500 : 5_500;
/** Les cabanes et garages coûtent cher et ne se voient pas. */
const AIRE_MIN = MOBILE ? 90 : 35;

const SOURCE = `
uniform float nuit;
float hasard(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
czm_material czm_getMaterial(czm_materialInput entree) {
  czm_material m = czm_getDefaultMaterial(entree);
  float teinte = floor(entree.st.x / 4096.0 + 0.002);
  float h = hasard(vec2(teinte, 3.7));
  vec3 mur = mix(vec3(0.60, 0.58, 0.55), mix(vec3(0.53, 0.46, 0.40), vec3(0.62, 0.65, 0.68), step(0.5, h)), fract(h * 7.0));
  float d = length(entree.positionToEyeEC);
  vec3 lueur = vec3(0.0);
  if (entree.st.y >= 0.0) {
    // Fenêtres : un étage aux 3,5 m, une baie aux 3 m. Elles se fondent au loin pour ne pas scintiller.
    vec2 g = vec2(mod(entree.st.x, 4096.0) / 3.0, entree.st.y / 3.5);
    vec2 c = fract(g);
    float net = smoothstep(3200.0, 900.0, d);
    float vitre = step(0.18, c.x) * step(c.x, 0.82) * step(0.30, c.y) * step(c.y, 0.80);
    vitre = mix(0.32, vitre, net);
    float allumee = mix(0.35, step(0.62, hasard(floor(g) + teinte * 17.0)), net);
    mur = mix(mur, vec3(0.20, 0.25, 0.31), vitre * 0.75);
    lueur = vec3(1.0, 0.78, 0.46) * vitre * allumee * nuit * 1.25;
  } else mur = mix(vec3(0.50, 0.50, 0.49), vec3(0.66, 0.65, 0.63), h);
  m.diffuse = mur * mix(1.0, 0.16, nuit);
  m.emission = lueur;
  m.specular = 0.0;
  return m;
}`;

interface Case { primitive: Primitive | null; bleus: Quartier['bleus']; sol: ((lat: number, lon: number) => number) | null; vue: number }

/** Bâtiments 3D d'OpenStreetMap, servis par OpenFreeMap (gratuit, sans compte). */
export class Batiments {
  readonly cases = new Map<string, Case>();
  /** Change quand une case arrive ou part. */
  version = 0;
  /** 0 = jour, 1 = nuit. */
  nuit = 0;
  private url: Promise<string> | null = null;
  private enRoute = 0;
  private prochain = 0;
  private matiere = new Material({ translucent: false, fabric: { type: 'Facades', uniforms: { nuit: 0 }, source: SOURCE } });
  private apparence = new MaterialAppearance({ material: this.matiere, translucent: false, closed: true, materialSupport: MaterialAppearance.MaterialSupport.TEXTURED });

  constructor(private scene: Scene) {}

  avancer(camera: Camera, regarde: { lat: number; lon: number }, maintenant: number): void {
    this.matiere.uniforms.nuit = this.nuit;
    if (maintenant < this.prochain) return;
    this.prochain = maintenant + 300;
    const cam = camera.positionCartographic;
    const pres = cam.height - (this.scene.globe.getHeight(cam) ?? 0) < HAUT_MAX;
    for (const c of this.cases.values()) if (c.primitive) c.primitive.show = pres;
    if (!pres) return;
    // Entre la caméra et l'endroit regardé, sans partir vers l'horizon.
    const [la, lo] = [(cam.latitude * 180) / Math.PI, (cam.longitude * 180) / Math.PI];
    const loin = Math.hypot(regarde.lat - la, (regarde.lon - lo) * Math.cos(cam.latitude));
    const k = Math.min(1, 0.025 / Math.max(loin, 1e-9));
    const [lat, lon] = [la + (regarde.lat - la) * k, lo + (regarde.lon - lo) * k];
    const x = Math.floor(((lon + 180) / 360) * 2 ** Z);
    const y = Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * 2 ** Z);
    const voulues: [number, number, number][] = [];
    for (let i = -RAYON; i <= RAYON; i++) for (let j = -RAYON; j <= RAYON; j++) voulues.push([x + i, y + j, i * i + j * j]);
    for (const [cx, cy] of voulues.sort((a, b) => a[2] - b[2])) {
      const cle = `${cx}/${cy}`;
      const c = this.cases.get(cle);
      if (c) c.vue = maintenant;
      else if (this.enRoute < 2) void this.charger(cle, cx, cy, maintenant);
    }
    if (this.cases.size <= GARDEES) return;
    const vieilles = [...this.cases].sort((a, b) => a[1].vue - b[1].vue).slice(0, this.cases.size - GARDEES);
    for (const [cle, c] of vieilles) {
      if (c.vue === maintenant) continue;
      if (c.primitive) this.scene.primitives.remove(c.primitive);
      this.cases.delete(cle);
      this.version++;
    }
  }

  private async charger(cle: string, x: number, y: number, maintenant: number): Promise<void> {
    this.enRoute++;
    const c: Case = { primitive: null, bleus: [], sol: null, vue: maintenant };
    this.cases.set(cle, c);
    try {
      this.url ??= fetch(INDEX, { signal: AbortSignal.timeout(10_000) }).then(async (r) => ((await r.json()) as { tiles: string[] }).tiles[0]);
      const url = (await this.url).replace('{z}', String(Z)).replace('{x}', String(x)).replace('{y}', String(y));
      const n = 2 ** Z;
      const [lon, lat] = [((x + 0.5) / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI];
      const [rep, sol] = await Promise.all([fetch(url, { signal: AbortSignal.timeout(15_000) }), altitudesAutour(lat, lon)]);
      if (rep.status === 404 || rep.status === 204) return;
      if (!rep.ok) throw new Error(String(rep.status));
      const q = batir(new Uint8Array(await rep.arrayBuffer()), Z, x, y, sol, AIRE_MIN);
      if (this.cases.get(cle) !== c) return;
      c.bleus = q.bleus;
      c.sol = sol;
      if (q.volumes.indices.length) c.primitive = this.scene.primitives.add(this.creer(q, lat, lon));
      this.version++;
    } catch (e) {
      console.warn('Bâtiments non disponibles', e);
      this.url = null;
      // Nouvel essai dans 20 secondes.
      setTimeout(() => this.cases.get(cle) === c && this.cases.delete(cle), 20_000);
    } finally {
      this.enRoute--;
    }
  }

  private creer({ volumes: v }: Quartier, lat: number, lon: number): Primitive {
    const nb = v.points.length / 3;
    const positions = new Float64Array(v.points.length);
    const normales = new Float32Array(v.points.length);
    const repere = Transforms.eastNorthUpToFixedFrame(Cartesian3.fromDegrees(lon, lat));
    const p = new Cartesian3();
    const c = new Cartographic();
    for (let i = 0; i < nb; i++) {
      Cartographic.fromDegrees(v.points[i * 3], v.points[i * 3 + 1], v.points[i * 3 + 2], c);
      Cartesian3.fromRadians(c.longitude, c.latitude, c.height, undefined, p);
      Cartesian3.pack(p, positions as unknown as number[], i * 3);
      Matrix4.multiplyByPointAsVector(repere, Cartesian3.unpack(v.normales, i * 3, p), p);
      Cartesian3.pack(p, normales as unknown as number[], i * 3);
    }
    const attribut = (componentDatatype: ComponentDatatype, componentsPerAttribute: number, values: Float64Array | Float32Array) =>
      new GeometryAttribute({ componentDatatype, componentsPerAttribute, values });
    const geometry = new Geometry({
      attributes: {
        position: attribut(ComponentDatatype.DOUBLE, 3, positions),
        normal: attribut(ComponentDatatype.FLOAT, 3, normales),
        st: attribut(ComponentDatatype.FLOAT, 2, new Float32Array(v.st)),
      } as unknown as Geometry['attributes'],
      indices: nb > 65_535 ? new Uint32Array(v.indices) : new Uint16Array(v.indices),
      primitiveType: PrimitiveType.TRIANGLES,
      boundingSphere: BoundingSphere.fromVertices(positions as unknown as number[]),
    });
    return new Primitive({ geometryInstances: new GeometryInstance({ geometry }), appearance: this.apparence, asynchronous: false, compressVertices: false, allowPicking: false });
  }
}
