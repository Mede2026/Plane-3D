import { PostProcessStage, type Scene } from 'cesium';
import { MOBILE } from '../appareil';
import type { Bulletin } from '../donnees/meteo';
import { borner } from '../mouvement/angles';

/** Pluie et neige dessinées devant la caméra, en trois profondeurs. */
const SOURCE = `
uniform sampler2D colorTexture;
uniform float temps;
uniform float pluie;
uniform float neige;
uniform float clarte;
in vec2 v_textureCoordinates;
float hasard(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec4 fond = texture(colorTexture, v_textureCoordinates);
  vec2 uv = v_textureCoordinates * vec2(czm_viewport.z / czm_viewport.w, 1.0);
  float eau = 0.0;
  float flocons = 0.0;
  for (int i = 0; i < COUCHES; i++) {
    float k = float(i);
    if (pluie > 0.0) {
      vec2 p = vec2(uv.x + uv.y * 0.12 + k * 3.7, uv.y) * vec2(34.0 + 16.0 * k, 2.6 + 1.2 * k);
      float colonne = hasard(vec2(floor(p.x), k + 1.0));
      p.y += temps * (4.6 + 1.5 * colonne) + colonne * 20.0;
      float presente = step(1.0 - 0.55 * pluie, hasard(vec2(floor(p.x), floor(p.y))));
      vec2 c = fract(p);
      eau += presente * smoothstep(0.09, 0.0, abs(c.x - 0.5)) * smoothstep(0.0, 0.5, c.y) * smoothstep(1.0, 0.85, c.y) * (0.34 - 0.08 * k);
    }
    if (neige > 0.0) {
      float taille = 9.0 + 9.0 * k;
      vec2 p = uv * taille + vec2(temps * (0.5 + 0.2 * k) + sin(temps * 0.6 + k * 2.0) * 0.4, temps * (1.7 + 0.5 * k));
      vec2 case_ = floor(p);
      vec2 centre = vec2(hasard(case_ + k), hasard(case_ + 7.1 + k)) * 0.7 + 0.15;
      float present = step(1.0 - 0.75 * neige, hasard(case_ + 3.3));
      flocons += present * smoothstep(0.085, 0.015, length(fract(p) - centre)) * (0.75 - 0.15 * k);
    }
  }
  vec3 couleur = mix(fond.rgb, vec3(0.80, 0.86, 0.93) * clarte, clamp(eau, 0.0, 0.5));
  out_FragColor = vec4(mix(couleur, vec3(0.97) * clarte, clamp(flocons, 0.0, 0.85)), fond.a);
}`;

export class Precipitations {
  private u = { temps: 0, pluie: 0, neige: 0, clarte: 1 };
  private etape: PostProcessStage;

  constructor(scene: Scene) {
    const { u } = this;
    this.etape = new PostProcessStage({
      fragmentShader: SOURCE.replace('COUCHES', MOBILE ? '2' : '3'),
      uniforms: { temps: () => u.temps, pluie: () => u.pluie, neige: () => u.neige, clarte: () => u.clarte },
    });
    this.etape.enabled = false;
    scene.postProcessStages.add(this.etape);
  }

  /** La caméra doit être sous les nuages. `hauteurCamera` en mètres au-dessus de la mer. */
  avancer(dt: number, b: Bulletin | null, hauteurCamera: number, nuit: number): void {
    const { u } = this;
    const plafond = Math.min(b?.plafondM ?? 1_500, 1_500) + 60;
    const dessous = borner((plafond + 250 - hauteurCamera) / 250, 0, 1);
    const k = 1 - Math.exp(-dt / 0.8);
    u.pluie += ((b?.pluie ?? 0) * dessous - u.pluie) * k;
    u.neige += ((b?.neige ?? 0) * dessous - u.neige) * k;
    u.temps = (u.temps + dt) % 600;
    u.clarte = 1 - 0.55 * nuit;
    // Par temps sec ou de haut, aucun calcul.
    this.etape.enabled = u.pluie + u.neige > 0.01;
  }
}
