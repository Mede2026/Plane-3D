import { type Model, type ModelAnimation, ModelAnimationLoop } from 'cesium';
import type { Commandes } from '../mouvement/phases';
import type { FicheModele } from './modeles';

/** Nom dans le fichier, durée du clip en secondes, position de repos. */
const POSES: [keyof Commandes, string, number, number][] = [
  ['train', 'train', 8, 1],
  ['volets', 'volets', 10, 0],
  ['aerofreins', 'aerofreins', 0.8, 0],
  ['inverseurs', 'inverseurs', 1.5, 0],
  ['suspension', 'suspension', 1.5, 1],
  ['flexion', 'flexion_ailes', 2, 0],
  ['arrondi', 'arrondi', 3, 0],
  ['repli', 'repli_ailes', 6, 0],
  ['portes', 'portes', 3.5, 0],
  ['portes', 'soutes', 4, 0],
  ['phares', 'phares', 0.1, 0],
  ['logo', 'logo', 0.1, 0],
  ['hublots', 'hublots_nuit', 0.1, 0],
];

interface Piste {
  instant: number;
  anim: ModelAnimation;
}

/** Place les animations d'un modèle à l'instant voulu. Cesium ne recalcule que celles qui ont bougé. */
export class Animateur {
  private pistes = new Map<string, Piste>();
  private visibles = new Map<string, boolean>();

  constructor(
    private modele: Model,
    private fiche: Pick<FicheModele, 'animations' | 'demarrageS' | 'trainCache'>,
  ) {
    modele.activeAnimations.animateWhilePaused = true;
  }

  /** `instant` et `duree` en secondes. Ne fait rien si l'avion n'a pas cette animation. */
  placer(nom: string, instant: number, duree: number, repos = NaN): void {
    let p = this.pistes.get(nom);
    if (!p) {
      if (instant === repos || !this.fiche.animations.includes(nom)) return;
      p = { instant, anim: null! };
      const piste = p;
      p.anim = this.modele.activeAnimations.add({ name: nom, loop: ModelAnimationLoop.NONE, animationTime: () => piste.instant / duree });
      this.pistes.set(nom, p);
    }
    p.instant = Math.min(duree, Math.max(0, instant));
  }

  enlever(nom: string): void {
    const p = this.pistes.get(nom);
    if (!p) return;
    this.modele.activeAnimations.remove(p.anim);
    this.pistes.delete(nom);
  }

  /** Une pièce éteinte ou rentrée ne se voit pas : autant ne pas la dessiner. */
  private montrer(cle: string, noms: string[], visible: boolean): void {
    if (this.visibles.get(cle) === visible) return;
    this.visibles.set(cle, visible);
    for (const nom of noms) {
      const n = this.modele.getNode(nom);
      if (n) n.show = visible;
    }
  }

  appliquer(c: Commandes): void {
    this.montrer('train', this.fiche.trainCache, c.train > 0);
    this.montrer('phares', ['phares', 'phare_roulage'], c.phares > 0);
    // La peinture éclaire elle-même la dérive (peinture.ts).
    this.montrer('logo', ['logo'], false);
    this.montrer('hublots', ['hublots_nuit'], c.hublots > 0);
    this.montrer('portes', ['ouverture_portes', 'ouverture_soutes'], c.portes > 0);
    for (const [cle, nom, duree, repos] of POSES) this.placer(nom, (c[cle] as number) * duree, duree, repos * duree);

    // « demarrage » et « moteurs » font tourner les mêmes pièces : une seule des deux à la fois.
    if (c.moteurs === 'demarrage') {
      this.enlever('moteurs');
      this.placer('demarrage', c.tempsMoteurs, this.fiche.demarrageS);
    } else {
      this.enlever('demarrage');
      this.placer('moteurs', c.moteurs === 'arret' ? 0 : c.tempsMoteurs % 1, 1, 0);
    }
    this.placer('roues', c.roues % 1, 1, 0);
    this.placer('gouvernes', c.gouvernes, 8, 0);
    this.placer('feux', c.moteurs === 'arret' ? 1.2 : c.feux % 1.2, 1.2);
  }
}

