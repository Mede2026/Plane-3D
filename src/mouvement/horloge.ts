import { RETARD_MS } from '../config';

/**
 * Traduit l'heure de l'appareil en heure du serveur.
 * Une horloge mal réglée ou un réseau lent ne doit pas faire sauter les avions :
 * on garde la réponse la plus rapide, et on s'y ajuste progressivement.
 */
export class Horloge {
  private mesures: number[] = [];
  private decalage: number | null = null;

  constructor(private local: () => number = () => performance.timeOrigin + performance.now()) {}

  recevoir(serveurMs: number): void {
    this.mesures.push(this.local() - serveurMs);
    if (this.mesures.length > 30) this.mesures.shift();
    this.decalage ??= this.mesures[0];
  }

  /** À appeler une fois par image. `dt` en secondes. */
  avancer(dt: number): void {
    if (this.decalage === null) return;
    const but = Math.min(...this.mesures);
    const pas = 80 * dt; // au plus 8 % plus vite ou plus lent : invisible à l'oeil
    this.decalage += Math.max(-pas, Math.min(pas, but - this.decalage));
  }

  /** Instant à afficher, avec le retard volontaire. */
  rendu(): number | null {
    return this.decalage === null ? null : this.local() - this.decalage - RETARD_MS;
  }

  /**
   * Heure réelle, pour les comptes à rebours. L'horloge de l'appareil est bonne d'habitude ;
   * si elle s'écarte trop du serveur, on se fie au serveur (dont la photo a environ 1 s).
   */
  reel(): number {
    const d = this.decalage;
    const bonne = d === null || (d > -500 && d < 6000);
    return this.local() - (bonne ? 0 : d - 1100);
  }

  vider(): void {
    this.mesures = [];
    this.decalage = null;
  }
}
