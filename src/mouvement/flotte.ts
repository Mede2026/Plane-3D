import type { Lot, Releve } from '../donnees/types';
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

/** Tous les avions connus, et leur état à l'instant affiché. */
export class Flotte {
  readonly avions = new Map<number, Avion>();
  private parHex = new Map<string, Avion>();
  private ecarts = new Map<string, number>();
  private suivant = 1;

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

    for (const r of lot.avions) {
      const alt = this.altitudeMer(r, median);
      let a = this.parHex.get(r.hex) ?? this.creer(r.hex);
      if (a.traj.ajouter(r, alt, rendu) === 'rupture') {
        a.sortant = true;
        a = this.creer(r.hex);
        a.traj.ajouter(r, alt, rendu);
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
        }
      }
    }
    return t;
  }

  vider(): void {
    this.avions.clear();
    this.parHex.clear();
    this.ecarts.clear();
    this.horloge.vider();
  }
}
