import { Cartesian3, type CesiumWidget, type DirectionalLight, Material, Matrix4 } from 'cesium';
import { adoucir, melanger } from '../mouvement/angles';
import { hauteurSoleil, nuit } from '../mouvement/soleil';
import type { CoucheAvions, Visuel } from './avions';
import { versCesium } from './effets';
import { CATALOGUE } from './modeles';

/**
 * Nuit et vrai projecteur. Cesium n'a pas de « SpotLight » : on calcule le faisceau
 * nous-mêmes, pour chaque pixel du sol. La nuit assombrit la photo, le phare la révèle.
 */
const SOURCE = `
uniform float nuit;
uniform float puissance;
uniform vec3 lampe;
uniform vec3 direction;
czm_material czm_getMaterial(czm_materialInput entree) {
  czm_material m = czm_getDefaultMaterial(entree);
  vec3 rayon = -entree.positionToEyeEC - lampe;
  float d = max(length(rayon), 0.1);
  float cone = smoothstep(0.93, 0.995, dot(rayon / d, direction));
  float lumiere = puissance * cone * smoothstep(420.0, 60.0, d);
  float halo = puissance * 0.35 * smoothstep(38.0, 4.0, d);
  lumiere = clamp(lumiere + halo, 0.0, 1.0);
  m.diffuse = mix(vec3(0.012, 0.022, 0.045), vec3(1.0, 0.93, 0.78), lumiere * 0.75);
  m.alpha = nuit * mix(0.68, 0.15, lumiere);
  return m;
}`;

export class Eclairage {
  /** `null` = selon le vrai Soleil. */
  choix: boolean | null = null;
  /** Nuit réelle ou choisie, sans tenir compte de la distance. */
  nuit = 0;
  /** Part du ciel couverte de nuages, de 0 à 1. */
  couvert = 0;
  /** Nuit affichée : 0 de loin, pour garder la carte lisible. */
  ambiance = 0;
  private sol = new Material({
    fabric: { type: 'NuitEtPhare', uniforms: { nuit: 0, puissance: 0, lampe: new Cartesian3(), direction: new Cartesian3(1, 0, 0) }, source: SOURCE },
  });
  private jour: { ciel: number; air: number; lumiere: number };

  constructor(
    private carte: CesiumWidget,
    private couche: CoucheAvions,
  ) {
    const { scene } = carte;
    this.jour = { ciel: scene.skyAtmosphere!.brightnessShift, air: scene.globe.atmosphereBrightnessShift, lumiere: (scene.light as DirectionalLight).intensity };
  }

  /** À appeler après la caméra. `dt` en secondes. */
  avancer(dt: number, maintenantMs: number, suivi: Visuel | null): void {
    const { scene, camera } = this.carte;
    const cam = camera.positionCartographic;
    const soleil = nuit(hauteurSoleil(maintenantMs, (cam.latitude * 180) / Math.PI, (cam.longitude * 180) / Math.PI));
    this.nuit = this.choix === null ? soleil : Number(this.choix);
    this.couche.nuit = this.nuit;

    // De loin, la carte reste claire pour être lisible : la nuit tombe en s'approchant, sauf si on l'a demandée.
    const pres = suivi || this.choix !== null ? 1 : 1 - adoucir((cam.height - 4_000) / 10_000);
    const but = this.nuit * pres;
    this.ambiance += (but - this.ambiance) * (1 - Math.exp(-dt / 0.7));
    if (Math.abs(but - this.ambiance) < 0.002) this.ambiance = but;

    const n = this.ambiance;
    const actif = n > 0;
    // Le jour, aucun calcul de plus sur le sol.
    if (actif !== (scene.globe.material === this.sol)) scene.globe.material = actif ? this.sol : (undefined as unknown as Material);
    scene.skyAtmosphere!.brightnessShift = melanger(this.jour.ciel, -0.72, n);
    scene.globe.atmosphereBrightnessShift = melanger(this.jour.air, -0.75, n);
    (scene.light as DirectionalLight).intensity = melanger(this.jour.lumiere * (1 - 0.3 * this.couvert), 0.55, n);
    if (actif) this.viser(n);
  }

  /** Accroche le projecteur à l'avion le plus proche qui a ses phares allumés près du sol. */
  private viser(n: number): void {
    const u = this.sol.uniforms;
    u.nuit = n;
    let meilleur: Visuel | null = null;
    for (const v of this.couche.visuels.values()) {
      if (!v.en3d || !v.phases.c.phares || v.hauteur - v.solM > 350) continue;
      if (!meilleur || v.distance < meilleur.distance) meilleur = v;
    }
    u.puissance = 0;
    if (!meilleur) return;
    const [, , avant] = CATALOGUE[meilleur.choix!.fichier].contactAvant;
    const vue = Matrix4.multiply(this.carte.camera.viewMatrix, meilleur.matrice, new Matrix4());
    Matrix4.multiplyByPoint(vue, versCesium([0, 2.2, avant]), u.lampe);
    Matrix4.multiplyByPointAsVector(vue, new Cartesian3(1, 0, -0.075), u.direction);
    Cartesian3.normalize(u.direction, u.direction);
    u.puissance = meilleur.avion.opacite;
  }
}
