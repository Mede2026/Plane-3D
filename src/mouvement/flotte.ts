import type { Lot, Releve } from '../donnees/types';
import { type Approche, PENTE, type Pistes, TOUCHER, altPiste, relatif } from './pistes';
import { Horloge } from './horloge';
import { type Etat, Trajectoire } from './trajectoire';

export interface Avion {
  /** Unique par trajectoire : change si l'avion réapparaît ailleurs. */
  id: number;
  hex: string;
  traj: Trajectoire;
  etat: Etat | null;
  /** 0 = invisible, 1 = opaque. Change toujours en douceur. */
  opacite: number;
  /** Remplacé par une nouvelle trajectoire : on le laisse s'effacer. */
  sortant: boolean;
}

const FONDU_S = 1.2;
/** Sous ce relevé, un avion en finale est ramené vers la vraie pente : l'altitude GPS se trompe de 5 à 15 m. */
const CALAGE_M = 150;

/** Tous les avions connus, et leur état à l'instant affiché. */
export class Flotte {
  readonly avions = new Map<number, Avion>();
  private parHex = new Map<string, Avion>();
  private ecarts = new Map<string, number>();
  private suivant = 1;
  pistes: Pistes | null = null;
  /** Piste d'où chaque avion a décollé sous nos yeux. C'est plus sûr que n'importe quelle base. */
  readonly decolles = new Map<string, Approche>();
  private approches = new Map<string, number>();

  constructor(
    /** Hauteur du niveau de la mer par rapport à l'ellipsoïde WGS84, en mètres. */
    private geoide: (lat: number, lon: number) => number,
    readonly horloge = new Horloge(),
  ) {}

  trouver(hex: string): Avion | undefined {
    return this.parHex.get(hex);
  }

  recevoir(lot: Lot): void {
    this.horloge.recevoir(lot.maintenantMs);
    const rendu = this.horloge.rendu() ?? lot.maintenantMs;
    // GPS - pression, par avion : sert à ceux qui n'envoient que la pression.
    for (const r of lot.avions) {
      if (!r.auSol && r.altGpsM !== null && r.altPressionM !== null) this.ecarts.set(r.hex, r.altGpsM - r.altPressionM);
    }
    const tries = lot.avions.flatMap((r) => this.ecarts.get(r.hex) ?? []).sort((a, b) => a - b);
    const median = tries.length ? tries[tries.length >> 1] : 0;

    for (const recu of lot.avions) {
      const { r, alt, piste } = this.pres(recu, this.altitudeMer(recu, median));
      if (r.auSol && (r.vitesseMs ?? 0) < 30) {
        this.decolles.delete(r.hex);
        this.approches.delete(r.hex);
      } else {
        // Une remise des gaz ressemble à un départ : celui qui venait se poser n'a pas décollé d'ici.
        if (piste && !r.auSol) this.approches.set(r.hex, r.instantMs);
        const approche = this.approches.get(r.hex);
        // Déjà vu décoller, et pas revenu vers une piste depuis : inutile de chercher encore.
        const chercher = approche === undefined ? !this.decolles.has(r.hex) : r.instantMs - approche > 900_000;
        const d = chercher ? this.pistes?.quittee(r, alt) : null;
        if (d) {
          this.decolles.set(r.hex, d);
          this.approches.delete(r.hex);
        }
      }
      let a = this.parHex.get(r.hex) ?? this.creer(r.hex);
      if (a.traj.ajouter(r, alt, rendu, piste) === 'rupture') {
        a.sortant = true;
        a = this.creer(r.hex);
        a.traj.ajouter(r, alt, rendu, piste);
      }
    }
  }

  private creer(hex: string): Avion {
    const a: Avion = { id: this.suivant++, hex, traj: new Trajectoire(), etat: null, opacite: 0, sortant: false };
    this.avions.set(a.id, a);
    this.parHex.set(hex, a);
    return a;
  }

  private altitudeMer(r: Releve, median: number): number | null {
    if (r.auSol) return null;
    if (r.altGpsM !== null) return r.altGpsM - this.geoide(r.lat, r.lon);
    if (r.altPressionM === null) return null;
    return r.altPressionM + (this.ecarts.get(r.hex) ?? median) - this.geoide(r.lat, r.lon);
  }

  /**
   * Près des pistes : beaucoup d'avions s'annoncent « en vol » alors que leurs roues touchent déjà,
   * et leur altitude GPS les ferait flotter. On corrige avec la vraie position de la piste.
   */
  private pres(r: Releve, alt: number | null): { r: Releve; alt: number | null; piste: Approche | null } {
    const rien = { r, alt, piste: null };
    const v = r.vitesseMs ?? 0;
    const vz = r.monteeMs ?? 0;
    if (!this.pistes || r.escale || v > 125 || (alt !== null && alt > 6_000)) return rien;
    const avant = this.trouver(r.hex)?.traj.dernier;
    const accelere = avant && r.instantMs > avant.instantMs ? (v - (avant.vitesseMs ?? v)) / ((r.instantMs - avant.instantMs) / 1000) : 0;
    if (!r.auSol && alt !== null && v < 18 && !['A7', 'B1', 'B2', 'B4', 'B6'].includes(r.details.categorie ?? '') && r.type && Math.abs(vz) < 1) {
      // Trop lent pour voler : il roule.
      const a = this.pistes.autour(r.lat, r.lon, 4_500)[0];
      if (a && Math.abs(alt - a.alt) < 60) return { r: { ...r, auSol: true }, alt: null, piste: null };
    }
    const piste = this.pistes.finale(r, alt);
    if (!piste) return rien;
    const p = relatif(piste, r.lat, r.lon);
    if (r.auSol) return { r, alt, piste: v > 15 && accelere < -0.2 ? piste : null };
    if (alt === null) return rien;
    const sol = altPiste(piste, p.avant);
    const h = alt - sol;
    if (p.avant > -60 && h < 25 && Math.abs(vz) < 1.3 && v < 90) return { r: { ...r, auSol: true }, alt: null, piste: accelere < -0.2 ? piste : null };
    if (vz > -0.8) return rien;
    this.pistes.observer(r, alt);
    const pente = Math.max(0, TOUCHER - p.avant) * PENTE;
    const poids = Math.min(1, Math.max(0, 1 - h / CALAGE_M));
    const calee = Math.abs(h - pente) < 60 ? sol + h + (pente - h) * poids : alt;
    return { r, alt: calee, piste: p.avant > -13_000 ? piste : null };
  }

  /** À appeler une fois par image. `dt` en secondes. */
  avancer(dt: number): number | null {
    this.horloge.avancer(dt);
    const t = this.horloge.rendu();
    if (t === null) return null;
    for (const a of this.avions.values()) {
      a.etat = a.traj.etat(t);
      const visible = a.etat?.visible && !a.sortant;
      a.opacite = Math.min(1, Math.max(0, a.opacite + ((visible ? 1 : -1) * dt) / FONDU_S));
      const perdu = t - (a.traj.dernier?.instantMs ?? 0) > 90_000;
      if (a.opacite === 0 && (a.sortant || perdu)) {
        this.avions.delete(a.id);
        if (this.parHex.get(a.hex) === a) {
          this.parHex.delete(a.hex);
          this.ecarts.delete(a.hex);
          this.decolles.delete(a.hex);
          this.approches.delete(a.hex);
        }
      }
    }
    return t;
  }

  vider(): void {
    this.avions.clear();
    this.parHex.clear();
    this.ecarts.clear();
    this.decolles.clear();
    this.approches.clear();
    this.horloge.vider();
  }
}
