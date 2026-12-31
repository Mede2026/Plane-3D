import { Cartesian2, Cartesian3, Cartesian4, Color, CustomShader, Matrix4, type Model, TextureMinificationFilter, TextureUniform, UniformType } from 'cesium';
import { BLANC, type Livree } from './livrees';
import { CATALOGUE } from './modeles';
import MESURES from './peinture.json';

/** Bas, haut et demi-largeur du fuselage, nez, arrière, sommet de la queue (mètres), couleur d'origine de la queue, place de l'immatriculation (mètres, radians). */
type Mesures = [number, number, number, number, number, number, number, number, number, number?, number?];
const MOTIFS = { diagonale: 1, bandes: 2, rayures: 3, rond: 4 };

/** Cesium calcule la lumière avec des couleurs linéaires. */
const lineaire = (css: string) => {
  const c = Color.fromCssColorString(css);
  const f = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return new Cartesian3(f(c.red), f(c.green), f(c.blue));
};

// Chaque point porte le numéro de sa zone (scripts/optimiser-modeles.mjs) : 1 fuselage, 2 dérive, 3 moteurs, 5 métal, 6 vitres, 7 bouts d'ailes, 8 lumières, 9 verre.
// La planche d'images garde ses détails (portes, joints, ombres) : on change seulement la couleur de la peinture dessous.
const FRAGMENT = `
const vec3 LUM = vec3(0.3, 0.59, 0.11);
const float BLANC = 0.8;
void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  int zone = int(fsInput.attributes.zone * 10.0 + 0.5);
  // Le cône arrière est dessiné avec les flancs, en haut de la planche : c'est du fuselage.
  if (zone == 2 && fsInput.attributes.texCoord_0.y < 0.47) zone = 1;
  vec3 b = material.baseColor.rgb;
  vec3 posEC = fsInput.attributes.positionEC;
  // Mètres : x vers le nez, y à gauche, z en haut.
  vec3 p = (u_versAvion * vec4(posEC, 1.0)).xyz;
  if (zone == 0) {
    // Feux de bout d'aile : de jour, un simple verre coloré, pas un point éblouissant.
    if (u_jour > 0.5 && max(b.r, max(b.g, b.b)) > 0.5 && min(b.r, min(b.g, b.b)) < 0.25 && abs(p.y) > u_demi * 0.8) material.diffuse = material.baseColor.rgb = b * 0.22 + 0.05;
  }
  bool peint = zone == 1 || zone == 2 || zone == 3 || zone == 7;
  if (peint) {
    vec3 c = b;
    float bas = u_fuselage.x, haut = u_fuselage.y, rayon = (haut - bas) * 0.5;
    if (u_actif > 0.5) {
      float arriere = u_queue.x, sommet = u_queue.y;
      float net = clamp(fwidth(p.x) + fwidth(p.z), 0.01, 0.12);
      // Part de la couleur de queue d'origine dans ce point, puis ce qui reste : le détail.
      float vif = max(b.r, max(b.g, b.b));
      float sature = (vif - min(b.r, min(b.g, b.b))) / max(vif, 0.001);
      float k = smoothstep(0.3, 0.75, sature / u_origine.a);
      float detail = min(1.15, dot(b, LUM) / mix(BLANC, dot(u_origine.rgb, LUM), k));
      // Les nuances d'une queue foncée ressortiraient trop sur une couleur claire.
      detail = mix(detail, mix(1.0, detail, 0.4), k);
      if (zone == 1) {
        vec3 corps = mix(u_corps, u_anneaux.rgb, u_anneaux.a * smoothstep(-net, net, abs(mod(p.x, 4.0) - 2.0) - 1.0));
        corps = mix(corps, u_arriere.rgb, u_arriere.a * k);
        float ventre = 1.0 - smoothstep(-net, net, p.z - mix(bas, haut, u_ligne));
        // Le gris du ventre d'origine ne doit pas assombrir deux fois la couleur du ventre.
        c = mix(corps * detail, u_ventre * mix(min(1.0, detail * 1.6), 1.0, 0.3), ventre);
      } else if (zone == 2) {
        float d = sommet - haut;
        float m = 0.0;
        if (u_motif == 1) m = smoothstep(-net, net, (p.z - haut) - d * 0.55 - (p.x - arriere * 0.82) * 0.75);
        else if (u_motif == 2) m = step(0.5, fract((p.z - haut) / d * 3.0 + 0.25));
        else if (u_motif == 3) m = step(0.5, fract((p.x + (p.z - haut) * 0.9) / d * 2.6));
        else if (u_motif == 4) m = 1.0 - smoothstep(-net, net, distance(p.xz, vec2(arriere * 0.835, haut + d * 0.52)) - d * 0.23);
        c = mix(b, mix(u_couleurQueue, u_queue2, m) * detail, k);
      } else if (zone == 3) c = u_moteurs * detail;
      else c = mix(b, u_couleurQueue * detail, k);
    }
    // Nom de la compagnie et immatriculation, écrits sur l'arrondi du fuselage.
    if (zone == 1) {
      float milieu = (haut + bas) * 0.5;
      float arc = atan(p.z - milieu, abs(p.y)) * rayon;
      float sens = p.y > 0.0 ? -1.0 : 1.0;
      for (int i = 0; i < 2; i++) {
        vec4 boite = i == 0 ? u_nom : u_immat;
        if (boite.z <= 0.0) continue;
        vec2 uv = vec2((p.x - boite.x) * sens / boite.z, (boite.y - arc) / boite.w) + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
        vec4 t = texture(u_textes, vec2(uv.x, (uv.y + float(i)) * 0.5));
        vec3 encre = i == 0 ? u_encre : u_encreImmat;
        c = mix(c, encre, t.a);
      }
    }
    vec3 rapport = material.diffuse / max(b, vec3(0.001));
    material.baseColor.rgb = c;
    material.diffuse = c * min(vec3(1.0), rapport);
  }
  if (zone == 8) return;
  // Projecteur sur la dérive, la nuit : elle ressort comme sur un vrai avion.
  if (zone == 2) material.emissive += material.baseColor.rgb * (1.0 - u_jour) * 0.35 * (1.0 - smoothstep(u_fuselage.y, u_queue.y, p.z));
  // Reflet du ciel et du sol, sans image d'environnement (trop lourde sur téléphone).
  vec3 vue = normalize(-posEC);
  vec3 n = normalize(material.normalEC);
  vec3 hautEC = normalize((czm_view * vec4(normalize(fsInput.attributes.positionWC), 0.0)).xyz);
  float y = dot(reflect(-vue, n), hautEC);
  vec3 ciel = mix(vec3(0.74, 0.82, 0.9), vec3(0.2, 0.38, 0.68), sqrt(max(0.0, y)));
  vec3 decor = mix(vec3(0.2, 0.22, 0.19), ciel, smoothstep(-0.12, 0.06, y));
  float metal = zone == 5 ? 1.0 : 0.0;
  float vernis = zone == 5 ? 0.55 : zone == 6 || zone == 9 ? 0.8 : peint ? 0.6 : 0.12;
  float rasant = pow(1.0 - clamp(dot(n, vue), 0.0, 1.0), 5.0);
  vec3 part = mix(vec3(0.04), material.baseColor.rgb, metal);
  material.emissive += decor * (part + (1.0 - part) * rasant) * vernis * material.occlusion * mix(0.12, 1.0, u_jour) * (zone == 0 ? 0.0 : 1.0);
}`;

/** Texture commune aux deux textes : le nom en haut, l'immatriculation en bas. */
const TEXTE = { largeur: 1024, hauteur: 256 };
/** Avions à deux ponts : le nom se place ailleurs que juste au-dessus des hublots. Angle (radians) et taille des lettres (part du rayon), début (part de la longueur). */
const PLACES: [RegExp, { angle: number; taille: number; debut: number }][] = [
  [/^a380/, { angle: 0.27, taille: 0.26, debut: 0.16 }],
  [/^b747/, { angle: 0.62, taille: 0.42, debut: 0.31 }],
];
const PLACE = { angle: 0.72, taille: 0.46, debut: 0.15 };

const clarte = (c: Cartesian3) => 0.3 * c.x + 0.59 * c.y + 0.11 * c.z;
/** Première couleur qui se lit bien sur ce fond. */
export function encre(fond: string, choix: (string | undefined)[]): string {
  const f = clarte(lineaire(fond));
  const contraste = (c: string) => {
    const e = clarte(lineaire(c));
    return (Math.max(e, f) + 0.05) / (Math.min(e, f) + 0.05);
  };
  return choix.find((c) => c && contraste(c) > 3.2) ?? (f > 0.3 ? '#14161a' : '#f4f5f6');
}

let toile: CanvasRenderingContext2D | null = null;
/** Écrit les deux textes en blanc sur fond transparent. Rend l'image et la largeur de chacun, en hauteurs de majuscule. */
function ecrire(textes: [string, string]): { image: TextureUniform; largeurs: number[][] } {
  const { largeur: L, hauteur: H } = TEXTE;
  toile ??= Object.assign(document.createElement('canvas'), { width: L, height: H }).getContext('2d', { willReadFrequently: true })!;
  toile.clearRect(0, 0, L, H);
  toile.fillStyle = '#fff';
  toile.textAlign = 'center';
  const largeurs = textes.map((t, i) => {
    toile!.font = `${i ? 600 : 700} 100px "Helvetica Neue", Arial, sans-serif`;
    const l = Math.max(1, toile!.measureText(t).width);
    const large = Math.min(1.25, (L - 24) / l);
    toile!.setTransform(large, 0, 0, 1.25, L / 2, (H / 2) * i + H / 4 + 45);
    toile!.fillText(t, 0, 0);
    toile!.setTransform(1, 0, 0, 1, 0, 0);
    // Largeur des lettres, puis de toute la case.
    return [l / 72, L / (72 * large)];
  });
  const image = new TextureUniform({
    typedArray: new Uint8Array(toile.getImageData(0, 0, L, H).data.buffer), width: L, height: H, repeat: false,
    minificationFilter: TextureMinificationFilter.LINEAR_MIPMAP_LINEAR,
  });
  return { image, largeurs };
}

/** Peint un modèle 3D aux couleurs de sa compagnie, sans changer le fichier. */
export class Peinture {
  private shader: CustomShader;
  private inverse = new Matrix4();
  private livree: Livree | null = null;
  private immat: string | null = null;

  constructor(
    modele: Model,
    private fichier: string,
  ) {
    const v3 = () => ({ type: UniformType.VEC3, value: new Cartesian3() });
    const v4 = () => ({ type: UniformType.VEC4, value: new Cartesian4() });
    this.shader = new CustomShader({
      uniforms: {
        u_actif: { type: UniformType.FLOAT, value: 0 }, u_jour: { type: UniformType.FLOAT, value: 1 }, u_demi: { type: UniformType.FLOAT, value: CATALOGUE[fichier].envergure / 2 }, u_versAvion: { type: UniformType.MAT4, value: this.inverse },
        u_origine: v4(), u_fuselage: v3(), u_queue: { type: UniformType.VEC2, value: new Cartesian2() },
        u_corps: v3(), u_ventre: v3(), u_ligne: { type: UniformType.FLOAT, value: -1 }, u_anneaux: v4(),
        u_couleurQueue: v3(), u_queue2: v3(), u_motif: { type: UniformType.INT, value: 0 }, u_arriere: v4(), u_moteurs: v3(),
        u_textes: { type: UniformType.SAMPLER_2D, value: new TextureUniform({ typedArray: new Uint8Array(4), width: 1, height: 1 }) },
        u_nom: v4(), u_immat: v4(), u_encre: v3(), u_encreImmat: v3(),
      },
      fragmentShaderText: FRAGMENT,
    });
    modele.customShader = this.shader;
  }

  choisir(l: Livree | null, immat: string | null = null): void {
    if (l === this.livree && immat === this.immat) return;
    this.livree = l;
    this.immat = immat;
    const m = (MESURES as unknown as Record<string, Mesures>)[this.fichier];
    const mettre = (nom: string, v: unknown) => this.shader.setUniform(nom, v as never);
    mettre('u_actif', l && m ? 1 : 0);
    if (!m) return;
    mettre('u_fuselage', new Cartesian3(m[0], m[1], m[2]));
    this.nommer(m, l, immat);
    if (!l) return;
    const option = (c?: string) => {
      const { x, y, z } = lineaire(c ?? '#000');
      return new Cartesian4(x, y, z, c ? 1 : 0);
    };
    mettre('u_origine', new Cartesian4(m[6], m[7], m[8], 1 - Math.min(m[6], m[7], m[8]) / Math.max(m[6], m[7], m[8])));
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

  private nommer(m: Mesures, l: Livree | null, immat: string | null): void {
    const mettre = (nom: string, v: unknown) => this.shader.setUniform(nom, v as never);
    const { image, largeurs } = ecrire([l?.nom.toUpperCase() ?? '', immat ?? '']);
    mettre('u_textes', image);
    const rayon = (m[1] - m[0]) / 2;
    const longueur = m[3] - m[4];
    const place = PLACES.find(([r]) => r.test(this.fichier))?.[1] ?? PLACE;
    // Une case de texte est 1,42 fois plus haute que ses majuscules.
    const poser = (nom: string, majuscule: number, [, large]: number[], x: number, angle: number) => mettre(nom, new Cartesian4(x, angle * rayon, large * majuscule, majuscule * 1.42));
    if (l) {
      const taille = Math.min(place.taille * rayon, (longueur * 0.34) / largeurs[0][0]);
      poser('u_nom', taille, largeurs[0], m[3] - longueur * place.debut - (largeurs[0][0] * taille) / 2, place.angle);
    } else mettre('u_nom', new Cartesian4());
    if (immat && m[9] !== undefined) poser('u_immat', rayon * 0.2, largeurs[1], m[9], m[10]!);
    else mettre('u_immat', new Cartesian4());
    const corps = l?.corps ?? BLANC;
    mettre('u_encre', lineaire(encre(corps, l ? [l.titre, l.queue, l.queue2, l.moteurs] : [])));
    mettre('u_encreImmat', lineaire(encre(corps, [])));
  }

  /** Juste avant l'image, une fois la caméra à sa place. */
  avancer(vue: Matrix4, avion: Matrix4, nuit = 0): void {
    this.shader.setUniform('u_jour', 1 - nuit);
    Matrix4.inverseTransformation(Matrix4.multiplyTransformation(vue, avion, this.inverse), this.inverse);
    this.shader.setUniform('u_versAvion', this.inverse as never);
  }
}
