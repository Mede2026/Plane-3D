import { borner } from './angles';

/** Ce qu'on sait de l'avion à l'instant affiché. */
export interface Situation {
  /** 0 = en vol, 1 = au sol. */
  sol: number;
  /** Mètres au-dessus du terrain. */
  hauteur: number;
  vitesse: number;
  /** m/s, positif en montée. */
  montee: number;
  /** 0 = plein jour, 1 = nuit. */
  nuit: number;
  /** Démo : avion au stationnement, portes ouvertes. */
  escale?: boolean;
}

export type Moteurs = 'arret' | 'demarrage' | 'marche';

/** Position de chaque commande : 0 à 1, sauf les boucles (en tours ou en secondes). */
export interface Commandes {
  train: number;
  volets: number;
  aerofreins: number;
  inverseurs: number;
  suspension: number;
  flexion: number;
  arrondi: number;
  repli: number;
  portes: number;
  phares: number;
  logo: number;
  hublots: number;
  moteurs: Moteurs;
  /** Tours de moteur, ou secondes de démarrage. */
  tempsMoteurs: number;
  /** Tours de roue. */
  roues: number;
  feux: number;
  /** Secondes dans l'essai des gouvernes, 0 = au repos. */
  gouvernes: number;
}

const vers = (x: number, but: number, pas: number) => (x < but ? Math.min(but, x + pas) : Math.max(but, x - pas));

/**
 * Déduit la position du train, des volets, des phares… de la hauteur et de la vitesse.
 * L'avion ne transmet pas ces détails : c'est ce qu'un équipage fait normalement à ce moment du vol.
 */
export class Phases {
  readonly c: Commandes = {
    train: 1, volets: 0, aerofreins: 0, inverseurs: 0, suspension: 1, flexion: 0, arrondi: 0, repli: 0, portes: 0,
    phares: 0, logo: 0, hublots: 0, moteurs: 'marche', tempsMoteurs: 0, roues: 0, feux: 0, gouvernes: 0,
  };
  private neuf = true;
  private trainSorti = true;
  private vientDuVol = false;
  private depuisContact = 0;
  private enMarche = 0;
  private essaiFait = false;
  /** L'avion a fini de freiner après son atterrissage. */
  private ralenti = false;
  /** Vrai pendant une seule image : les roues viennent de toucher. */
  contact = false;

  constructor(
    private rayonRoue: number,
    private demarrageS: number,
  ) {}

  avancer(s: Situation, dt: number): Commandes {
    const { c } = this;
    const auSol = s.sol >= 0.9;
    this.contact = false;
    if (this.neuf) {
      if (auSol && s.vitesse < 0.5) c.moteurs = 'arret';
      this.vientDuVol = !auSol;
    } else if (!auSol && s.sol < 0.5) {
      this.vientDuVol = true;
      this.ralenti = false;
      this.depuisContact = 0;
    } else if (auSol && this.vientDuVol) {
      if (this.depuisContact === 0 && s.vitesse > 25) this.contact = true;
      this.depuisContact += dt;
      if (s.vitesse < 14) this.ralenti = true;
    }
    const descend = s.montee < -0.8;
    const monte = s.montee > 1;

    // Train : sort vers 600 m en approche, rentre juste après le décollage.
    if (auSol || (descend && s.hauteur < 620)) this.trainSorti = true;
    else if ((monte && s.hauteur > 45) || s.hauteur > 1000 || (this.neuf && s.hauteur > 620)) this.trainSorti = false;

    const freine = auSol && this.vientDuVol && !this.ralenti && s.vitesse > 32;
    let volets = 0;
    if (auSol) volets = this.vientDuVol ? (!this.ralenti ? 1 : s.vitesse > 20 ? 0.4 : 0) : c.moteurs !== 'arret' ? 0.4 : 0;
    else if (monte) volets = s.hauteur < 450 ? 0.4 : 0;
    else if (s.hauteur < 450) volets = 1;
    else if (s.hauteur < 900) volets = s.vitesse < 115 ? 0.6 : 0.2;
    else if (s.hauteur < 1500 && s.vitesse < 120) volets = 0.2;

    const arrondi = auSol || !descend ? 0 : borner((14 - s.hauteur) / 11, 0, 1);
    const portance = auSol ? borner(s.vitesse / 78, 0, 1) ** 2 : 1;
    const allume = auSol ? c.moteurs !== 'arret' && s.vitesse > 1 && (s.nuit > 0.3 || s.vitesse > 20) : s.hauteur < 3000;

    const direct = this.neuf;
    const regler = (cle: 'train' | 'volets' | 'aerofreins' | 'inverseurs' | 'suspension' | 'flexion' | 'arrondi' | 'repli' | 'portes', but: number, duree: number) => {
      c[cle] = direct ? but : vers(c[cle], but, dt / duree);
    };
    regler('train', this.trainSorti ? 1 : 0, 8);
    regler('volets', volets, 10);
    regler('aerofreins', freine ? 1 : 0, 0.8);
    regler('inverseurs', freine && this.depuisContact > 0.8 ? 1 : 0, 1.5);
    regler('suspension', auSol ? 1 : 0, 1.5);
    regler('flexion', portance, 2);
    regler('arrondi', arrondi, arrondi < c.arrondi ? 4 : 2.5);
    regler('repli', auSol && s.vitesse < 18 ? 1 : 0, 6);
    regler('portes', s.escale ? 1 : 0, 3.5);
    c.phares = allume ? 1 : 0;
    c.hublots = s.nuit > 0.5 ? 1 : 0;
    c.logo = s.nuit > 0.5 && s.hauteur < 3000 ? 1 : 0;

    this.faireTourner(s, dt, auSol, monte);
    this.neuf = false;
    return c;
  }

  private faireTourner(s: Situation, dt: number, auSol: boolean, monte: boolean): void {
    const { c } = this;
    if (c.moteurs === 'arret' && (!auSol || s.vitesse > 0.8)) {
      // Déjà en vol : il est trop tard pour montrer un démarrage.
      c.moteurs = auSol ? 'demarrage' : 'marche';
      c.tempsMoteurs = 0;
    } else if (c.moteurs === 'demarrage') {
      c.tempsMoteurs += dt;
      if (c.tempsMoteurs >= this.demarrageS || !auSol) {
        c.moteurs = 'marche';
        c.tempsMoteurs = 0;
      }
    } else if (c.moteurs === 'marche') {
      this.enMarche += dt;
      const vitesse = auSol && s.vitesse < 25 ? 2 : monte ? 3.4 : s.montee < -0.8 && s.hauteur < 3000 ? 2.4 : 3;
      c.tempsMoteurs = (c.tempsMoteurs + dt * vitesse) % 1000;
    }
    if (auSol) c.roues = (c.roues + (s.vitesse * dt) / (2 * Math.PI * this.rayonRoue)) % 1000;
    if (c.moteurs !== 'arret') c.feux = (c.feux + dt) % 1200;

    // Essai des gouvernes, une fois, pendant le roulage avant le départ.
    if (auSol && !this.vientDuVol && c.moteurs === 'marche' && !this.essaiFait && this.enMarche > 4 && s.vitesse < 15) {
      c.gouvernes += dt;
      if (c.gouvernes >= 8) this.essaiFait = true;
    } else if (c.gouvernes > 0 && c.gouvernes < 8) c.gouvernes = Math.min(8, c.gouvernes + dt);
    if (this.essaiFait) c.gouvernes = 0;
  }
}
