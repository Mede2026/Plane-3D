import { Cartesian2, Cartesian3, Cartesian4, Color, CustomShader, Matrix4, type Model, UniformType } from 'cesium';
import type { Livree } from './livrees';
import { CATALOGUE } from './modeles';
import MESURES from './peinture.json';

/** Bas, haut et demi-largeur du fuselage, nez, arrière, sommet de la queue (mètres), couleur d'origine de la queue. */
type Mesures = [number, number, number, number, number, number, number, number, number];
const MOTIFS = { diagonale: 1, bandes: 2, rayures: 3, rond: 4 };

/** Cesium calcule la lumière avec des couleurs linéaires. */
const lineaire = (css: string) => {
  const c = Color.fromCssColorString(css);
  const f = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return new Cartesian3(f(c.red), f(c.green), f(c.blue));
};

// Les pièces sont reconnues à leur couleur d'origine, puis à leur place dans l'avion.
const FRAGMENT = `
float trait(float v, float pas, float net) {
  return (1.0 - smoothstep(0.004, 0.006 + net, abs(fract(v / pas + 0.5) - 0.5) * pas)) * clamp(0.012 / net, 0.35, 1.0);
}
float hasard(vec2 v) { return fract(sin(dot(v, vec2(12.9898, 78.233))) * 43758.5453); }
// De près : joints entre les tôles, teinte un peu différente de chaque panneau, reflet du ciel.
void tole(inout czm_modelMaterial material, vec3 p, vec3 positionEC, vec3 fond, float force) {
  float envergure = abs(p.y);
  float corde = p.x + envergure * 0.44;
  float net = max(fwidth(corde), fwidth(envergure));
  float pres = force * (1.0 - smoothstep(0.03, 0.14, net));
  vec2 panneau = vec2(floor(corde / 1.15 + 0.5), floor(envergure / 1.9 + 0.5));
  float joint = max(trait(corde, 1.15, net), trait(envergure, 1.9, net) * 0.8);
  float vis = trait(corde + 0.05, 1.15, net) * step(0.55, fract(envergure / 0.11)) * 0.25 * (1.0 - smoothstep(0.004, 0.02, net));
  float usure = (hasard(panneau) - 0.5) * 0.07 + (hasard(floor(vec2(envergure * 9.0, corde * 0.6))) - 0.5) * 0.02;
  vec3 c = fond * (1.0 + usure * pres) * (1.0 - 0.42 * joint * pres) * (1.0 - vis * pres);
  vec3 vue = normalize(-positionEC);
  float rasant = pow(1.0 - clamp(dot(material.normalEC, vue), 0.0, 1.0), 3.0);
  material.baseColor.rgb = c;
  material.diffuse = c;
  material.specular = vec3(0.05);
  material.roughness = 0.38;
  material.emissive += vec3(0.42, 0.58, 0.78) * rasant * 0.34 * u_jour;
}
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  vec3 b = material.baseColor.rgb;
  if (u_detail > 0.5) {
    vec3 q = (u_versAvion * vec4(fsInput.attributes.positionEC, 1.0)).xyz;
    if (distance(b, vec3(0.399, 0.442, 0.488)) < 0.03) { tole(material, q, fsInput.attributes.positionEC, vec3(0.47, 0.5, 0.53), 1.0); return; }
    if (distance(b, vec3(0.619, 0.652, 0.687)) < 0.03) { tole(material, q, fsInput.attributes.positionEC, vec3(0.62, 0.65, 0.68), 0.3); return; }
    // Feux de bout d'aile : de jour, un simple verre coloré, pas un point éblouissant.
    if (u_jour > 0.5 && max(b.r, max(b.g, b.b)) > 0.5 && min(b.r, min(b.g, b.b)) < 0.25 && abs(q.y) > u_demi * 0.8) material.diffuse = material.baseColor.rgb = b * 0.22 + 0.05;
  }
  if (u_actif < 0.5) return;
  bool queue = distance(b, u_origine) < 0.03;
  bool moteur = distance(b, vec3(0.90, 0.92, 0.93)) < 0.013;
  bool blanc = !moteur && distance(b, vec3(0.92, 0.93, 0.95)) < 0.02;
  if (!queue && !blanc && !moteur) return;
  // Mètres : x vers le nez, y à gauche, z en haut.
  vec3 p = (u_versAvion * vec4(fsInput.attributes.positionEC, 1.0)).xyz;
  float bas = u_fuselage.x, haut = u_fuselage.y, rayon = u_fuselage.z;
  float arriere = u_queue.x, sommet = u_queue.y;
  float net = clamp(fwidth(p.x) + fwidth(p.z), 0.01, 0.12);
  float h = (p.z - bas) / (haut - bas);
  vec3 corps = mix(u_corps, u_anneaux.rgb, u_anneaux.a * smoothstep(-net, net, abs(mod(p.x, 4.0) - 2.0) - 1.0));
  corps = mix(u_ventre, corps, smoothstep(-net, net, p.z - mix(bas, haut, u_ligne)));
  vec3 c = corps;
  if (moteur) c = u_moteurs;
  else if (queue) {
    if (abs(p.y) > rayon * 1.25) c = u_couleurQueue;
    else {
      float d = (sommet - haut);
      float v = (p.z - haut) / d;
      float k = 0.0;
      if (u_motif == 1) k = smoothstep(-net, net, (p.z - haut) - d * 0.55 - (p.x - arriere * 0.82) * 0.75);
      else if (u_motif == 2) k = step(0.5, fract(v * 3.0 + 0.25));
      else if (u_motif == 3) k = step(0.5, fract((p.x + (p.z - haut) * 0.9) / d * 2.6));
      else if (u_motif == 4) k = smoothstep(net, -net, distance(p.xz, vec2(arriere * 0.835, haut + d * 0.52)) - d * 0.23);
      vec3 derive = mix(u_couleurQueue, u_queue2, k);
      c = mix(mix(corps, u_arriere.rgb, u_arriere.a), derive, smoothstep(-net, net, p.z - haut));
    }
  }
  float reflet = max(material.diffuse.r, max(material.diffuse.g, material.diffuse.b)) / max(0.001, max(b.r, max(b.g, b.b)));
  material.baseColor.rgb = c;
  material.diffuse = c * min(1.0, reflet);
}`;

/** Peint un modèle 3D aux couleurs de sa compagnie, sans changer le fichier. */
export class Peinture {
  private shader: CustomShader;
  private inverse = new Matrix4();
  private livree: Livree | null = null;

  constructor(
    modele: Model,
    private fichier: string,
    /** Modèle vu de près : les ailes montrent leurs panneaux de métal. */
    private detail = false,
  ) {
    const v3 = () => ({ type: UniformType.VEC3, value: new Cartesian3() });
    const v4 = () => ({ type: UniformType.VEC4, value: new Cartesian4() });
    this.shader = new CustomShader({
      uniforms: {
        u_actif: { type: UniformType.FLOAT, value: 0 }, u_detail: { type: UniformType.FLOAT, value: detail ? 1 : 0 }, u_jour: { type: UniformType.FLOAT, value: 1 }, u_demi: { type: UniformType.FLOAT, value: CATALOGUE[fichier].envergure / 2 }, u_versAvion: { type: UniformType.MAT4, value: this.inverse },
        u_origine: v3(), u_fuselage: v3(), u_queue: { type: UniformType.VEC2, value: new Cartesian2() },
        u_corps: v3(), u_ventre: v3(), u_ligne: { type: UniformType.FLOAT, value: -1 }, u_anneaux: v4(),
        u_couleurQueue: v3(), u_queue2: v3(), u_motif: { type: UniformType.INT, value: 0 }, u_arriere: v4(), u_moteurs: v3(),
      },
      fragmentShaderText: FRAGMENT,
    });
    modele.customShader = this.shader;
  }

  choisir(l: Livree | null): void {
    if (l === this.livree) return;
    this.livree = l;
    const m = (MESURES as unknown as Record<string, Mesures>)[this.fichier];
    const mettre = (nom: string, v: unknown) => this.shader.setUniform(nom, v as never);
    mettre('u_actif', l && m ? 1 : 0);
    if (!l || !m) return;
    const option = (c?: string) => {
      const { x, y, z } = lineaire(c ?? '#000');
      return new Cartesian4(x, y, z, c ? 1 : 0);
    };
    mettre('u_origine', new Cartesian3(m[6], m[7], m[8]));
    mettre('u_fuselage', new Cartesian3(m[0], m[1], m[2]));
    mettre('u_queue', new Cartesian2(m[4], m[5]));
    mettre('u_corps', lineaire(l.corps));
    mettre('u_ventre', lineaire(l.ventre ?? l.corps));
    mettre('u_ligne', l.ventre ? (l.ligne ?? 0.3) : -1);
    mettre('u_anneaux', option(l.anneaux));
    mettre('u_couleurQueue', lineaire(l.queue));
    mettre('u_queue2', lineaire(l.queue2 ?? l.queue));
    mettre('u_motif', l.motif ? MOTIFS[l.motif] : 0);
    mettre('u_arriere', option(l.arriere));
    mettre('u_moteurs', lineaire(l.moteurs ?? '#f2f4f5'));
  }

  /** Juste avant l'image, une fois la caméra à sa place. */
  avancer(vue: Matrix4, avion: Matrix4, nuit = 0): void {
    if (!this.livree && !this.detail) return;
    if (this.detail) this.shader.setUniform('u_jour', 1 - nuit);
    Matrix4.inverseTransformation(Matrix4.multiplyTransformation(vue, avion, this.inverse), this.inverse);
    this.shader.setUniform('u_versAvion', this.inverse as never);
  }
}
