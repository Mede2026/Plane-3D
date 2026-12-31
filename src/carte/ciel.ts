import { Cartesian2, Cartesian3, Cartesian4, Matrix3, Matrix4, PostProcessStage, PostProcessStageComposite, type PerspectiveFrustum, type Scene, Transforms } from 'cesium';
import { MOBILE } from '../appareil';
import type { Bulletin } from '../donnees/meteo';
import { RAD, adoucir, borner, melanger } from '../mouvement/angles';

/** Le motif des nuages se répète après cette distance, en mètres : 255 cases de 420 m. */
const CASE = 420;
const PERIODE = 255 * CASE;

/**
 * Nuages en volume : on avance pas à pas dans la couche et on additionne ce qu'on traverse.
 * La base et la part de ciel couverte viennent des vrais bulletins ; la forme et l'épaisseur sont inventées.
 */
const NUAGES = `
uniform sampler2D depthTexture;
uniform sampler2D bruit;
uniform mat3 versLocal;
uniform vec2 tanVue;
uniform vec3 oeil;
uniform vec4 couche1;
uniform vec4 couche2;
uniform vec3 soleil;
uniform vec3 clair;
uniform vec3 sombre;
in vec2 v_textureCoordinates;
const float RAYON2 = 12742000.0;
float lire(vec2 c) { return texture(bruit, (mod(c, 255.0) + 0.5) / 256.0).r; }
float grain(vec3 p) {
  float k = floor(p.z);
  float f = p.z - k;
  vec2 q = floor(p.xy) + smoothstep(0.0, 1.0, fract(p.xy));
  return mix(lire(q + vec2(37.0, 83.0) * k), lire(q + vec2(37.0, 83.0) * (k + 1.0)), f * f * (3.0 - 2.0 * f));
}
float densite(vec3 p, vec4 c, float fin) {
  float h = (p.z - c.x) / (c.y - c.x);
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 q = p / ${CASE.toFixed(1)};
  float n = grain(q * vec3(0.5, 0.5, 0.7)) * 0.5 + grain(q * vec3(1.0, 1.0, 1.2)) * 0.27;
  float seuil = mix(0.66, 0.2, c.z);
  float forme = smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.35, 1.0, h) * mix(0.62, 0.3, c.z));
  if ((n + 0.23) * forme < seuil) return 0.0;
  n += grain(q * vec3(3.0, 3.0, 3.4)) * 0.15;
  n += fin > 0.5 ? grain(q * vec3(8.0, 8.0, 8.5)) * 0.08 : 0.04;
  return clamp((n * forme - seuil) * 5.0, 0.0, 1.0);
}
// Distances où le rayon traverse les altitudes H, sur une Terre ronde.
float monte(float dz, float a, float dh) { float s = sqrt(max(0.0, dz * dz + 4.0 * a * dh)); return dz > 0.0 ? 2.0 * dh / (dz + s) : (s - dz) / (2.0 * a); }
bool bornes(vec4 c, vec3 d, out float t0, out float t1) {
  float a = (1.0 - d.z * d.z) / RAYON2 + 1e-10;
  float z = oeil.z;
  if (z <= c.x) { t0 = monte(d.z, a, c.x - z); t1 = monte(d.z, a, c.y - z); return true; }
  float sous = d.z * d.z - 4.0 * a * (z - c.x);
  float fond = d.z < 0.0 && sous > 0.0 ? 2.0 * (z - c.x) / (sqrt(sous) - d.z) : 1e9;
  if (z >= c.y) {
    float s = d.z * d.z - 4.0 * a * (z - c.y);
    if (d.z >= 0.0 || s <= 0.0) return false;
    t0 = 2.0 * (z - c.y) / (sqrt(s) - d.z);
    t1 = min(fond, (sqrt(s) - d.z) / (2.0 * a));
    return true;
  }
  t0 = 0.0;
  t1 = min(fond, monte(d.z, a, c.y - z));
  return true;
}
void traverser(vec4 c, vec3 d, float bout, float hasard, inout vec4 r) {
  float t0;
  float t1;
  if (c.z < 0.02 || r.a > 0.98 || !bornes(c, d, t0, t1)) return;
  t1 = min(min(t1, bout), t0 + 14000.0);
  if (t0 > 110000.0 || t1 <= t0) return;
  float a = (1.0 - d.z * d.z) / RAYON2;
  float long_ = t1 - t0;
  float fin = step(t0, 16000.0);
  // De plus en plus grands pas : la précision va près de l'oeil.
  float avant = 0.0;
  for (int i = 0; i < PAS; i++) {
    float k = (float(i) + hasard) / float(PAS);
    float t = long_ * k * mix(1.0, k, 0.55);
    float pas = max(1.0, t - avant);
    avant = t;
    t += t0;
    vec3 p = vec3(oeil.xy + d.xy * t, oeil.z + d.z * t + a * t * t);
    float n = densite(p, c, fin);
    if (n <= 0.0) continue;
    float ombre = densite(p + soleil * 170.0, c, 0.0) + densite(p + soleil * 420.0, c, 0.0) * 1.3;
    float h = clamp((p.z - c.x) / (c.y - c.x), 0.0, 1.0);
    float phase = 0.8 + 0.9 * pow(max(0.0, dot(d, soleil)), 7.0);
    vec3 teinte = sombre * (0.72 + 0.4 * h) + clair * exp(-ombre * 0.62) * phase * (0.55 + 0.45 * h);
    // De tout près, la brume reste légère : on ne perd pas l'avion suivi.
    float pres = smoothstep(0.0, 900.0, t);
    float opaque = 1.0 - exp(-n * pas * 0.0062 * mix(0.35, 1.0, pres) * c.w);
    opaque *= exp(-t / 70000.0) * (1.0 - smoothstep(50000.0, 108000.0, t));
    r.rgb += (1.0 - r.a) * opaque * teinte;
    r.a += (1.0 - r.a) * opaque;
    if (r.a > 0.98) break;
  }
}
void main() {
  vec3 e = vec3((v_textureCoordinates * 2.0 - 1.0) * tanVue, -1.0);
  float l = length(e);
  vec3 d = normalize(versLocal * e);
  float prof = texture(depthTexture, v_textureCoordinates).r;
  float bout = 1e9;
  // La carte 3D garde le logarithme de la distance, pas la distance.
  if (prof < 0.99999 && prof > 0.0) bout = (exp2(prof * czm_log2FarDepthFromNearPlusOne) - 1.0 + czm_currentFrustum.x) * l;
  float hasard = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec4 r = vec4(0.0);
  bool bas = oeil.z < couche2.x;
  traverser(bas ? couche1 : couche2, d, bout, hasard, r);
  traverser(bas ? couche2 : couche1, d, bout, hasard, r);
  out_FragColor = clamp(r, 0.0, 1.0);
}`;

/** Le ciel lui-même : Soleil, lueur du couchant, puis les nuages par-dessus. */
const CIEL = `
uniform sampler2D colorTexture;
uniform sampler2D depthTexture;
uniform sampler2D nuages;
uniform mat3 versLocal;
uniform vec2 tanVue;
uniform vec3 soleil;
uniform float lueur;
uniform float disque;
uniform float force;
in vec2 v_textureCoordinates;
void main() {
  vec4 fond = texture(colorTexture, v_textureCoordinates);
  vec3 c = fond.rgb;
  float garde = 1.0;
  if (texture(depthTexture, v_textureCoordinates).r >= 0.99999) {
    // Les noms des avions sont presque blancs et n'ont pas de distance : le ciel ne les couvre pas.
    garde = 1.0 - smoothstep(0.72, 0.9, min(c.r, min(c.g, c.b)));
    vec3 d = normalize(versLocal * vec3((v_textureCoordinates * 2.0 - 1.0) * tanVue, -1.0));
    float face = dot(d, soleil);
    float cote = dot(normalize(d.xy + 1e-5), normalize(soleil.xy + 1e-5)) * 0.5 + 0.5;
    float haut = max(0.0, d.z);
    float bande = exp(-haut * mix(11.0, 4.2, cote * cote));
    vec3 chaud = mix(vec3(0.93, 0.33, 0.13), vec3(1.0, 0.71, 0.36), exp(-haut * 14.0));
    chaud = mix(vec3(0.62, 0.4, 0.55), chaud, smoothstep(0.25, 0.9, cote));
    c = mix(c, chaud, clamp(lueur * bande * (0.25 + 0.75 * cote * cote), 0.0, 0.92));
    float halo = pow(max(0.0, face), 900.0) * 0.5 + pow(max(0.0, face), 60.0) * 0.16;
    vec3 astre = mix(vec3(1.0, 0.97, 0.88), vec3(1.0, 0.62, 0.3), lueur);
    c += astre * (halo + smoothstep(0.999955, 0.999975, face) * 0.9) * disque;
  }
  vec4 n = texture(nuages, v_textureCoordinates) * force * garde;
  out_FragColor = vec4(mix(fond.rgb, c, force * garde) * (1.0 - n.a) + n.rgb, fond.a);
}`;

/** Motif au hasard, toujours le même. La dernière ligne répète la première : aucune couture. */
function motif(): HTMLCanvasElement {
  const toile = document.createElement('canvas');
  toile.width = toile.height = 256;
  const ctx = toile.getContext('2d')!;
  const image = ctx.createImageData(256, 256);
  let g = 20_261_231;
  const valeurs = Array.from({ length: 255 * 255 }, () => {
    g = (Math.imul(g, 1_664_525) + 1_013_904_223) >>> 0;
    return g >>> 24;
  });
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) image.data.set([valeurs[(y % 255) * 255 + (x % 255)], 0, 0, 255], (y * 256 + x) * 4);
  }
  ctx.putImageData(image, 0, 0);
  return toile;
}

export interface CoucheNuages { base: number; sommet: number; part: number; force: number }

/** Deux couches au plus, en mètres au-dessus de la mer : la plus basse, et la plus couverte des autres. */
export function choisirCouches(b: Pick<Bulletin, 'nuages'> | null, sol: number): [CoucheNuages | null, CoucheNuages | null] {
  const l = [...(b?.nuages ?? [])].sort((x, y) => x.baseM - y.baseM);
  if (!l.length) return [null, null];
  const faire = (n: Bulletin['nuages'][number]): CoucheNuages => {
    const base = sol + Math.max(110, n.baseM);
    if (n.orage) return { base, sommet: base + 4_500, part: Math.max(0.6, n.part), force: 1.2 };
    // Très haut, ce sont des voiles de glace, minces et pâles.
    if (n.baseM > 5_500) return { base, sommet: base + 450, part: n.part * 0.8, force: 0.3 };
    return { base, sommet: base + (n.baseM > 2_500 ? 500 : n.part > 0.6 ? 650 : 850), part: n.part, force: 1 };
  };
  const bas = faire(l[0]);
  const autres = l.slice(1).map(faire).filter((c) => c.base > bas.sommet + 100).sort((x, y) => y.part - x.part);
  return [bas, autres[0] ?? null];
}

const VIDE: CoucheNuages = { base: 2_000, sommet: 2_800, part: 0, force: 1 };

export class Ciel {
  /** Choix de la personne, gardé dans l'appareil. */
  actif = true;
  private etapes: PostProcessStageComposite;
  private couches = [{ ...VIDE }, { ...VIDE, base: 5_000, sommet: 5_500 }];
  private force = 0;
  private avant: { lat: number; lon: number } | null = null;
  private u = {
    versLocal: new Matrix3(), tanVue: new Cartesian2(1, 1), oeil: new Cartesian3(), couche1: new Cartesian4(), couche2: new Cartesian4(),
    soleil: new Cartesian3(0, 0, 1), clair: new Cartesian3(1, 1, 1), sombre: new Cartesian3(0.5, 0.5, 0.5), lueur: 0, disque: 1,
  };

  constructor(private scene: Scene) {
    const { u } = this;
    const commun = { versLocal: () => u.versLocal, tanVue: () => u.tanVue, soleil: () => u.soleil };
    const nuages = new PostProcessStage({
      name: 'plane3d_nuages', textureScale: MOBILE ? 0.4 : 0.5, fragmentShader: NUAGES.replaceAll('PAS', MOBILE ? '14' : '24'),
      uniforms: { ...commun, bruit: motif(), oeil: () => u.oeil, couche1: () => u.couche1, couche2: () => u.couche2, clair: () => u.clair, sombre: () => u.sombre },
    });
    const ciel = new PostProcessStage({
      name: 'plane3d_ciel', fragmentShader: CIEL, uniforms: { ...commun, nuages: nuages.name, lueur: () => u.lueur, disque: () => u.disque, force: () => this.force },
    });
    this.etapes = new PostProcessStageComposite({ name: 'plane3d_vrai_ciel', stages: [nuages, ciel], inputPreviousStageTexture: false });
    this.etapes.enabled = false;
    scene.postProcessStages.add(this.etapes);
  }

  get visible(): boolean {
    return this.etapes.enabled;
  }

  /**
   * `soleil` en degrés. `nuit` de 0 à 1. `suivi` : on regarde un avion de près.
   * De loin ou d'en haut, le ciel s'efface : les nuages cacheraient la carte.
   */
  avancer(dt: number, b: Bulletin | null, sol: number, soleil: { hauteur: number; azimut: number }, nuit: number, suivi: boolean): void {
    const { camera } = this.scene;
    const { u } = this;
    const c = camera.positionCartographic;
    const but = !this.actif ? 0 : suivi ? 1 : adoucir((camera.pitch / RAD + 32) / 14) * (1 - adoucir((c.height - 12_000) / 8_000));
    this.force += (but - this.force) * (1 - Math.exp(-dt / 0.5));
    if (Math.abs(but - this.force) < 0.004) this.force = but;
    this.etapes.enabled = this.force > 0;
    const ici = { lat: c.latitude, lon: c.longitude };
    const { avant } = this;
    this.avant = ici;
    // Un changement de bulletin transforme le ciel doucement.
    const k = 1 - Math.exp(-dt / 3);
    choisirCouches(b, sol).forEach((x, i) => {
      const y = this.couches[i];
      if (!x) return void (y.part += -y.part * k);
      if (y.part < 0.03) Object.assign(y, x, { part: y.part });
      for (const n of ['base', 'sommet', 'part', 'force'] as const) y[n] += (x[n] - y[n]) * k;
    });
    if (!this.etapes.enabled) return;

    // Place dans le motif : on additionne les petits déplacements, pour rester précis partout sur Terre.
    if (avant) {
      const tour = (v: number) => ((v % (2 * PERIODE)) + 2 * PERIODE) % (2 * PERIODE);
      const vent = b?.ventDe == null ? 0 : b.ventKt * 0.514 * 1.6;
      let dLon = ici.lon - avant.lon;
      if (Math.abs(dLon) > Math.PI) dLon -= 2 * Math.PI * Math.sign(dLon);
      u.oeil.x = tour(u.oeil.x + dLon * 6_371_000 * Math.cos(ici.lat) + vent * dt * Math.sin((b?.ventDe ?? 0) * RAD));
      u.oeil.y = tour(u.oeil.y + (ici.lat - avant.lat) * 6_371_000 + vent * dt * Math.cos((b?.ventDe ?? 0) * RAD));
    }
    u.oeil.z = c.height;
    for (const [i, s] of [u.couche1, u.couche2].entries()) {
      const y = this.couches[i];
      Cartesian4.fromElements(y.base, y.sommet, y.part, y.force, s);
    }
    const repere = Transforms.eastNorthUpToFixedFrame(camera.positionWC, undefined, new Matrix4());
    const terre = Matrix4.getMatrix3(camera.inverseViewMatrix, new Matrix3());
    Matrix3.multiply(Matrix3.transpose(Matrix4.getMatrix3(repere, new Matrix3()), new Matrix3()), terre, u.versLocal);
    const { fovy, aspectRatio } = camera.frustum as PerspectiveFrustum;
    const t = Math.tan(fovy! / 2);
    Cartesian2.fromElements(t * aspectRatio!, t, u.tanVue);

    const [h, a] = [soleil.hauteur * RAD, soleil.azimut * RAD];
    Cartesian3.fromElements(Math.sin(a) * Math.cos(h), Math.cos(a) * Math.cos(h), Math.sin(h), u.soleil);
    const { lueur, clair, sombre } = teintes(soleil.hauteur, nuit);
    const couvert = Math.max(...this.couches.map((x) => x.part * Math.min(1, x.force)));
    u.lueur = lueur * (1 - 0.55 * couvert);
    u.disque = borner((soleil.hauteur + 1.2) / 1.2, 0, 1) * (1 - nuit * 0.5);
    const gris = 1 - 0.22 * borner((couvert - 0.6) / 0.4, 0, 1);
    Cartesian3.fromElements(clair[0] * gris, clair[1] * gris, clair[2] * gris, u.clair);
    Cartesian3.fromElements(sombre[0] * gris, sombre[1] * gris, sombre[2] * gris, u.sombre);
  }
}

/** Couleurs des nuages et force du couchant selon la hauteur du Soleil : or, orange, puis bleu nuit. */
export function teintes(hauteur: number, nuit: number): { lueur: number; clair: number[]; sombre: number[] } {
  const lueur = adoucir((11 - hauteur) / 10) * adoucir((hauteur + 9) / 8);
  const m = (x: number[], y: number[], k: number) => x.map((v, i) => melanger(v, y[i], k));
  const clair = m(m([0.98, 0.95, 0.88], [1.05, 0.52, 0.25], lueur), [0.035, 0.045, 0.07], nuit * (1 - lueur * 0.6));
  const sombre = m(m([0.4, 0.46, 0.55], [0.36, 0.3, 0.37], lueur), [0.03, 0.04, 0.065], nuit * (1 - lueur * 0.35));
  return { lueur, clair, sombre };
}
