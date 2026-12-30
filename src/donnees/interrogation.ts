import { INTERVALLE_MS } from '../config';
import { ErreurSource } from './source';
import type { Lot } from './types';

export type Statut =
  | { etat: 'connexion' }
  | { etat: 'direct' }
  | { etat: 'pause' }
  | { etat: 'erreur'; code: number; repriseMs: number };

const ATTENTE_MAX = 60_000;
const DELAI_REPONSE = 10_000;

/** Attente avant le prochain essai : 4 s, 8 s, 16 s... et au moins 15 s après un code 429. */
export function attenteApresErreur(echecs: number, code: number, demandee: number | null): number {
  const base = Math.min(ATTENTE_MAX, INTERVALLE_MS * 2 ** echecs);
  return Math.max(base, code === 429 ? 15_000 : 0, demandee ?? 0);
}

/** Demande les avions en boucle, une seule requête à la fois. */
export class Interrogation {
  private minuterie: ReturnType<typeof setTimeout> | undefined;
  private requete: AbortController | null = null;
  private echecs = 0;
  /** Pas de requête avant cet instant, même si l'onglet revient plus tôt. */
  private pasAvant = 0;
  private actif = false;

  constructor(
    private charger: (signal: AbortSignal) => Promise<Lot>,
    private surLot: (lot: Lot) => void,
    private surStatut: (s: Statut) => void,
    private maintenant: () => number = Date.now,
    private intervalle: () => number = () => INTERVALLE_MS,
  ) {}

  demarrer(): void {
    if (this.actif) return;
    this.actif = true;
    this.surStatut({ etat: 'connexion' });
    this.planifier();
  }

  arreter(): void {
    if (!this.actif) return;
    this.actif = false;
    clearTimeout(this.minuterie);
    this.requete?.abort();
    this.requete = null;
    this.surStatut({ etat: 'pause' });
  }

  private planifier(): void {
    clearTimeout(this.minuterie);
    this.minuterie = setTimeout(() => void this.tour(), Math.max(0, this.pasAvant - this.maintenant()));
  }

  private async tour(): Promise<void> {
    const ctrl = new AbortController();
    this.requete = ctrl;
    let expire = false;
    const limite = setTimeout(() => {
      expire = true;
      ctrl.abort();
    }, DELAI_REPONSE);
    const depart = this.maintenant();
    this.pasAvant = depart + INTERVALLE_MS;
    try {
      const lot = await this.charger(ctrl.signal);
      if (this.requete !== ctrl) return;
      this.echecs = 0;
      this.surStatut({ etat: 'direct' });
      this.surLot(lot);
      // Demandé après la réponse : on sait maintenant si les avions regardés manœuvrent.
      this.pasAvant = depart + this.intervalle();
    } catch (e) {
      if (this.requete !== ctrl || (ctrl.signal.aborted && !expire)) return;
      this.echecs++;
      const code = e instanceof ErreurSource ? e.code : 0;
      const demandee = e instanceof ErreurSource ? e.attendreMs : null;
      this.pasAvant = this.maintenant() + attenteApresErreur(this.echecs, code, demandee);
      this.surStatut({ etat: 'erreur', code, repriseMs: this.pasAvant });
    } finally {
      clearTimeout(limite);
    }
    if (this.actif && this.requete === ctrl) this.planifier();
  }
}
