import type { Avion } from './flotte';

export interface Vol { decolle?: number; atterri?: number; estime?: boolean }

/**
 * Note l'heure exacte de chaque décollage et atterrissage vus pendant que la page est ouverte.
 * Aucune base gratuite ne donne ces heures : on les observe.
 */
export class Journal {
  private vols = new Map<string, Vol>();
  private avant = new Map<number, { auSol: boolean; depuis: number }>();

  /** `t` : instant affiché, en ms. */
  avancer(avions: Iterable<Avion>, t: number): void {
    const vus = new Set<number>();
    for (const a of avions) {
      const e = a.etat;
      if (!e || !e.visible || a.sortant) continue;
      vus.add(a.id);
      const auSol = e.sol > 0.5;
      const x = this.avant.get(a.id);
      if (!x) {
        this.avant.set(a.id, { auSol, depuis: t });
        continue;
      }
      if (x.auSol === auSol) continue;
      this.avant.set(a.id, { auSol, depuis: t });
      // Un rebond de quelques secondes ou un relevé erroné n'est pas un vol.
      const v = this.vols.get(a.hex) ?? {};
      if (auSol) {
        if (v.decolle && t - v.decolle < 15_000) delete v.decolle;
        else [v.atterri, v.estime] = [t, e.estime];
      } else if (v.atterri && t - v.atterri < 15_000) delete v.atterri;
      else {
        v.decolle = t;
        delete v.atterri;
      }
      this.vols.set(a.hex, v);
    }
    for (const id of this.avant.keys()) if (!vus.has(id)) this.avant.delete(id);
  }

  de(hex: string): Vol {
    return this.vols.get(hex) ?? {};
  }

  vider(): void {
    this.vols.clear();
    this.avant.clear();
  }
}
