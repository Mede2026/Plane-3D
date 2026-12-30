// Journal de bugs : erreurs, vitesse d'affichage et temps d'ouverture, envoyés à la base du site.
// Jamais de position, de nom ni de recherche. Chacun peut le couper dans « Tous les crédits ».
const ADRESSE: string | undefined = import.meta.env?.VITE_PROXY_AVIONS;
const CLE = 'plane3d.journal';
/** Une panne qui se répète ne doit pas remplir la base. */
const PAR_MESSAGE = 3;
const PAR_VISITE = 120;

export interface LigneBug { genre: string; message: string; donnees: Record<string, unknown> | null }

/** Retire ce qui pourrait dire où est la personne : suites d'adresses, coordonnées, courriels. */
export const anonyme = (t: string): string => t
  .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[courriel]')
  .replace(/-?\d{1,3}\.\d{3,}/g, '#')
  .slice(0, 600);

const lire = () => {
  try {
    return localStorage.getItem(CLE);
  } catch {
    return null;
  }
};

export class JournalBugs {
  private file: LigneBug[] = [];
  private vus = new Map<string, number>();
  private total = 0;
  private session = Array.from(crypto.getRandomValues(new Uint8Array(8)), (o) => o.toString(16).padStart(2, '0')).join('');
  /** Fonctions d'origine de la console : le journal ne s'écoute pas lui-même. */
  actif: boolean;

  constructor(private envoyer: (texte: string) => boolean, actif = true) {
    this.actif = actif;
  }

  noter(genre: string, message: string, donnees: Record<string, unknown> | null = null): void {
    if (!this.actif || this.total >= PAR_VISITE) return;
    const m = anonyme(message);
    const cle = `${genre}|${m}`;
    const n = (this.vus.get(cle) ?? 0) + 1;
    this.vus.set(cle, n);
    if (genre !== 'mesure' && n > PAR_MESSAGE) return;
    this.total++;
    this.file.push({ genre, message: m, donnees });
    if (this.file.length >= 20) this.vider();
  }

  vider(): void {
    if (!this.file.length || !this.actif) return;
    const lignes = this.file.splice(0, 20);
    const texte = JSON.stringify({ session: this.session, version: __VERSION_SITE__, appareil: appareil(), lignes });
    if (!this.envoyer(texte)) this.actif = false;
  }

  couper(oui: boolean): void {
    this.actif = !oui;
    this.file = [];
    try {
      if (oui) localStorage.setItem(CLE, 'non');
      else localStorage.removeItem(CLE);
    } catch {
      /* Navigation privée : le choix vaut pour cette visite. */
    }
  }
}

function appareil(): string {
  const { userAgent, maxTouchPoints } = navigator;
  return `${userAgent} · ${innerWidth}×${innerHeight} @${devicePixelRatio} · ${maxTouchPoints} doigts`.slice(0, 300);
}

const enTexte = (x: unknown): string => {
  if (x instanceof Error) return `${x.name} : ${x.message} ${(x.stack ?? '').split('\n').slice(0, 4).join(' < ')}`;
  if (typeof x === 'object' && x !== null) return (x as { message?: string }).message ?? Object.prototype.toString.call(x);
  return String(x);
};

export const bugs = new JournalBugs((t) => Boolean(ADRESSE && navigator.sendBeacon?.(`${ADRESSE}?journal=1`, t)), Boolean(ADRESSE) && lire() !== 'non');

/** À lancer avant tout le reste, pour voir aussi les pannes du démarrage. */
export function ecouterBugs(): void {
  addEventListener('error', (e) => bugs.noter('erreur', e.error ? enTexte(e.error) : `${e.message} ${e.filename}:${e.lineno}`));
  addEventListener('unhandledrejection', (e) => bugs.noter('promesse', enTexte(e.reason)));
  for (const nom of ['error', 'warn'] as const) {
    const vrai = console[nom].bind(console);
    console[nom] = (...a: unknown[]) => {
      vrai(...a);
      bugs.noter(nom === 'error' ? 'erreur' : 'avertissement', a.map(enTexte).join(' '));
    };
  }
  setInterval(() => bugs.vider(), 20_000);
  document.addEventListener('visibilitychange', () => document.hidden && bugs.vider());
  addEventListener('pagehide', () => bugs.vider());
}

/** Compte les images et note, de moins en moins souvent, si l'affichage est fluide. */
export class MesureVitesse {
  private images = 0;
  private longues = 0;
  private debut = 0;
  private avant = 0;
  private rang = 0;

  /** À chaque image. `t` en ms ; `contexte` est lu seulement quand une mesure part. */
  image(t: number, contexte: () => Record<string, unknown>): void {
    const d = t - this.avant;
    this.avant = t;
    // Onglet caché ou premier passage : cette pause n'est pas une lenteur.
    if (!this.debut || d > 3_000) {
      this.debut = t;
      this.images = this.longues = 0;
      return;
    }
    this.images++;
    if (d > 120) this.longues++;
    const duree = this.rang === 0 ? 30_000 : this.rang === 1 ? 60_000 : 300_000;
    if (t - this.debut < duree) return;
    bugs.noter('mesure', 'vitesse', { ips: Math.round((this.images * 10_000) / (t - this.debut)) / 10, saccades: this.longues, secondes: Math.round((t - this.debut) / 1000), ...contexte() });
    this.rang++;
    this.debut = t;
    this.images = this.longues = 0;
  }
}
