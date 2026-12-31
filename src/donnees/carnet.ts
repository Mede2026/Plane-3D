// Carnet de spotter : gardé dans l'appareil, et copié en ligne si la personne se connecte.
const BASE = 'https://yiubbduljiqnamtcjqkd.supabase.co';
/** Clé publique : elle est faite pour être visible. Chaque ligne du carnet est protégée par la base. */
const CLE_PUBLIQUE = 'sb_publishable_0Pl1_nSsDFWR3ItriA5v3w_rJdxyJ9A';
const LOCAL = 'plane3d.carnet';
const SESSION = 'plane3d.session';

export interface Vu {
  hex: string;
  immatriculation: string | null;
  type: string | null;
  modele: string | null;
  compagnie: string | null;
  indicatif: string | null;
  photographie: boolean;
  vu_le: string;
}
interface Session { jeton: string; suite: string; finMs: number; courriel: string }
interface Garde { vus: Vu[]; effaces: string[]; aEnvoyer: string[] }

const lire = <T>(cle: string, defaut: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(cle) ?? 'null') as T) ?? defaut;
  } catch {
    return defaut;
  }
};
const ecrire = (cle: string, v: unknown) => {
  try {
    if (v === null) localStorage.removeItem(cle);
    else localStorage.setItem(cle, JSON.stringify(v));
  } catch {
    /* Navigation privée : le carnet vaut pour cette visite. */
  }
};

const MESSAGES: [RegExp, string][] = [
  [/invalid login/i, 'Courriel ou mot de passe incorrect.'],
  [/already registered|already been registered|user_already_exists/i, 'Ce courriel a déjà un compte : choisis « Se connecter ».'],
  [/not.?authorized/i, 'Le courriel ne peut pas partir : le service gratuit écrit seulement à l’équipe du site.'],
  [/same.?password|different from the old/i, 'Choisis un mot de passe différent de l’ancien.'],
  [/password/i, 'Mot de passe trop court ou trop simple : 8 caractères ou plus.'],
  [/rate|too many|security purposes/i, 'Trop d’essais. Attends un peu avant de recommencer.'],
  [/email/i, 'Ce courriel n’est pas valide.'],
];

async function refus(rep: Response, defaut: string): Promise<string> {
  const j = (await rep.json().catch(() => ({}))) as { error_code?: string; msg?: string };
  return MESSAGES.find(([re]) => re.test(`${j.error_code ?? ''} ${j.msg ?? ''}`))?.[1] ?? defaut;
}

/** Réunit deux carnets : on garde la première fois où l'avion a été vu, et la photo si l'un des deux l'a. */
export function reunir(a: Vu[], b: Vu[]): Vu[] {
  const m = new Map(a.map((v) => [v.hex, v]));
  for (const v of b) {
    const x = m.get(v.hex);
    m.set(v.hex, x ? { ...v, ...x, photographie: x.photographie || v.photographie, vu_le: Date.parse(x.vu_le) < Date.parse(v.vu_le) ? x.vu_le : v.vu_le } : v);
  }
  return [...m.values()].sort((x, y) => Date.parse(y.vu_le) - Date.parse(x.vu_le));
}

export class Carnet {
  vus: Vu[];
  private effaces: string[];
  /** Avions ajoutés ou changés ici, pas encore copiés en ligne. */
  private aEnvoyer: Set<string>;
  private session: Session | null = lire<Session | null>(SESSION, null);
  private enCours: Promise<void> | null = null;
  /** Dernière copie réussie pendant cette visite. */
  copieMs: number | null = null;
  /** La dernière copie a échoué (pas d'Internet, serveur arrêté). */
  panne = false;
  /** Session ouverte par le lien « mot de passe oublié », en attendant le nouveau mot de passe. */
  retour: Session | null = null;
  /** Le serveur a mis fin à la session : il faut se reconnecter. */
  expiree = false;

  constructor(private change: () => void = () => {}) {
    const g = lire<Garde>(LOCAL, { vus: [], effaces: [], aEnvoyer: [] });
    this.vus = Array.isArray(g.vus) ? g.vus : [];
    this.effaces = g.effaces ?? [];
    this.aEnvoyer = new Set(g.aEnvoyer ?? []);
  }

  get courriel(): string | null {
    return this.session?.courriel ?? null;
  }
  get enCopie(): boolean {
    return this.enCours !== null;
  }
  /** Changements d'ici pas encore copiés en ligne. */
  get aCopier(): number {
    return this.session ? this.aEnvoyer.size + this.effaces.length : 0;
  }
  trouver(hex: string): Vu | null {
    return this.vus.find((v) => v.hex === hex) ?? null;
  }
  private garder(): void {
    ecrire(LOCAL, { vus: this.vus, effaces: this.effaces, aEnvoyer: [...this.aEnvoyer] });
    this.change();
  }

  ajouter(v: Omit<Vu, 'photographie' | 'vu_le'>): boolean {
    const court = (t: string | null, n: number) => t?.slice(0, n) ?? null;
    // Les avions inventés de la démo n'ont pas de vrai code.
    if (!/^[0-9a-f]{6}$/.test(v.hex)) return false;
    this.effaces = this.effaces.filter((h) => h !== v.hex);
    if (this.trouver(v.hex)) return true;
    this.vus.unshift({
      hex: v.hex, immatriculation: court(v.immatriculation, 12), type: court(v.type, 8), modele: court(v.modele, 60), compagnie: court(v.compagnie, 60), indicatif: court(v.indicatif, 10),
      photographie: false, vu_le: new Date().toISOString(),
    });
    this.aEnvoyer.add(v.hex);
    this.garder();
    void this.synchroniser();
    return true;
  }
  photographier(hex: string, oui: boolean): void {
    this.vus = this.vus.map((v) => (v.hex === hex ? { ...v, photographie: oui } : v));
    this.aEnvoyer.add(hex);
    this.garder();
    void this.synchroniser();
  }
  effacer(hex: string): void {
    this.vus = this.vus.filter((v) => v.hex !== hex);
    this.aEnvoyer.delete(hex);
    if (this.session) this.effaces.push(hex);
    this.garder();
    void this.synchroniser();
  }

  private async demander(chemin: string, init: RequestInit & { jeton?: string } = {}): Promise<Response> {
    const { jeton, ...reste } = init;
    return fetch(`${BASE}${chemin}`, {
      signal: AbortSignal.timeout(15_000), ...reste,
      headers: { apikey: CLE_PUBLIQUE, 'Content-Type': 'application/json', ...(jeton && { Authorization: `Bearer ${jeton}` }), ...(reste.headers as Record<string, string>) },
    });
  }

  private async ouvrir(chemin: string, corps: object): Promise<void> {
    let rep: Response;
    try {
      rep = await this.demander(chemin, { method: 'POST', body: JSON.stringify(corps) });
    } catch {
      throw new Error('Pas de réponse. Vérifie ta connexion Internet.');
    }
    const j = (await rep.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; user?: { email?: string }; msg?: string; error_description?: string; error_code?: string };
    if (!rep.ok || !j.access_token || !j.refresh_token) {
      const texte = `${j.error_code ?? ''} ${j.msg ?? j.error_description ?? ''}`;
      const e = new Error(MESSAGES.find(([re]) => re.test(texte))?.[1] ?? 'Connexion impossible pour l’instant.');
      throw Object.assign(e, { existe: /already|user_already_exists|email_exists/i.test(texte), refus: rep.status >= 400 && rep.status < 500 && rep.status !== 429 });
    }
    this.session = { jeton: j.access_token, suite: j.refresh_token, finMs: Date.now() + (j.expires_in ?? 3600) * 1000, courriel: j.user?.email ?? this.session?.courriel ?? '' };
    this.expiree = false;
    ecrire(SESSION, this.session);
  }

  /** Crée un compte ou ouvre le sien, puis réunit le carnet de l'appareil et celui en ligne. Vrai si le compte vient d'être créé. */
  async connecter(courriel: string, motDePasse: string, nouveau: boolean): Promise<boolean> {
    if (nouveau && motDePasse.length < 8) throw new Error('Choisis un mot de passe de 8 caractères ou plus.');
    const corps = { email: courriel.trim(), password: motDePasse };
    const entrer = () => this.ouvrir('/auth/v1/token?grant_type=password', corps);
    let cree = nouveau;
    if (!nouveau) await entrer();
    else {
      try {
        await this.ouvrir('/auth/v1/signup', corps);
      } catch (e) {
        if (!(e as { existe?: boolean }).existe) throw e;
        // Le compte existe déjà (celui de Wordle-fr, par exemple) : si le mot de passe est le bon, on entre.
        cree = false;
        await entrer().catch((x: { refus?: boolean }) => {
          throw x.refus ? Object.assign(new Error('Ce courriel a déjà un compte, avec un autre mot de passe. Entre celui de ce compte.'), { existe: true }) : x;
        });
      }
    }
    this.aEnvoyer = new Set(this.vus.map((v) => v.hex));
    this.effaces = [];
    this.garder();
    await this.synchroniser();
    return cree;
  }

  /** Envoie le courriel « mot de passe oublié ». Le serveur répond pareil si le compte n'existe pas. */
  async oublie(courriel: string): Promise<void> {
    const rep = await this.demander(`/auth/v1/recover?redirect_to=${encodeURIComponent(location.origin + location.pathname)}`, { method: 'POST', body: JSON.stringify({ email: courriel.trim() }) })
      .catch(() => Promise.reject(new Error('Pas de réponse. Vérifie ta connexion Internet.')));
    if (!rep.ok) throw new Error(await refus(rep, 'Le courriel n’est pas parti. Réessaie plus tard.'));
  }

  /**
   * La personne revient du lien reçu par courriel : ouvre sa session et demande un nouveau mot de passe.
   * Les jetons sont retirés de l'adresse tout de suite. Renvoie un message d'erreur, ou `null`.
   */
  revenir(): string | null {
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('access_token') && !h.has('error_code')) return null;
    history.replaceState(null, '', location.pathname + location.search);
    const [jeton, suite] = [h.get('access_token'), h.get('refresh_token')];
    if (h.get('type') !== 'recovery' || !jeton || !suite) return h.has('error_code') ? 'Ce lien a expiré ou a déjà servi. Demande un nouveau courriel.' : null;
    this.retour = { jeton, suite, finMs: Date.now() + Number(h.get('expires_in') ?? 3600) * 1000, courriel: '' };
    return null;
  }

  /** Enregistre le nouveau mot de passe, puis connecte la personne. */
  async changer(motDePasse: string): Promise<void> {
    if (motDePasse.length < 8) throw new Error('Choisis un mot de passe de 8 caractères ou plus.');
    const { retour } = this;
    if (!retour) throw new Error('Ce lien a expiré. Demande un nouveau courriel.');
    const rep = await this.demander('/auth/v1/user', { method: 'PUT', jeton: retour.jeton, body: JSON.stringify({ password: motDePasse }) })
      .catch(() => Promise.reject(new Error('Pas de réponse. Vérifie ta connexion Internet.')));
    if (!rep.ok) throw new Error(await refus(rep, 'Ce lien a expiré. Demande un nouveau courriel.'));
    this.session = { ...retour, courriel: ((await rep.json()) as { email?: string }).email ?? '' };
    this.retour = null;
    this.expiree = false;
    ecrire(SESSION, this.session);
    this.aEnvoyer = new Set(this.vus.map((v) => v.hex));
    this.effaces = [];
    this.garder();
    await this.synchroniser();
  }

  /** Ferme la session. Le carnet en ligne reste ; celui de l'appareil est vidé, au cas où il est partagé. */
  async deconnecter(): Promise<void> {
    await this.synchroniser();
    if (this.aEnvoyer.size || this.effaces.length) throw new Error('Des changements ne sont pas encore copiés en ligne. Réessaie avec Internet.');
    const { session } = this;
    this.session = null;
    ecrire(SESSION, null);
    this.copieMs = null;
    this.panne = false;
    this.vus = [];
    this.garder();
    if (session) await this.demander('/auth/v1/logout?scope=local', { method: 'POST', jeton: session.jeton }).catch(() => {});
  }

  private async jeton(): Promise<string | null> {
    if (!this.session) return null;
    if (Date.now() < this.session.finMs - 60_000) return this.session.jeton;
    try {
      await this.ouvrir('/auth/v1/token?grant_type=refresh_token', { refresh_token: this.session.suite });
    } catch (e) {
      // Un autre onglet l'a peut-être déjà renouvelée.
      const autre = lire<Session | null>(SESSION, null);
      if (autre && autre.suite !== this.session.suite) this.session = autre;
      else {
        // Session refusée : le carnet reste dans l'appareil. Panne de réseau : on réessaiera.
        if ((e as { refus?: boolean }).refus) {
          this.session = null;
          this.expiree = true;
          ecrire(SESSION, null);
          return null;
        }
        throw e;
      }
    }
    return this.session.jeton;
  }

  /** Une seule copie à la fois ; un changement pendant ce temps est repris à la suivante. */
  synchroniser(): Promise<void> {
    if (!this.session) return Promise.resolve();
    const suite = (this.enCours ?? Promise.resolve()).then(() => this.copier()).then(() => {
      this.panne = false;
      if (this.session) this.copieMs = Date.now();
    }).catch((e) => {
      this.panne = true;
      console.warn('Carnet non copié', e);
    });
    this.enCours = suite;
    this.change();
    void suite.then(() => {
      if (this.enCours !== suite) return;
      this.enCours = null;
      this.change();
    });
    return suite;
  }

  private async copier(): Promise<void> {
    const jeton = await this.jeton();
    if (!jeton) return;
    const table = '/rest/v1/carnet_avions';
    const verifier = (r: Response) => {
      if (!r.ok) throw new Error(`Carnet : ${r.status}`);
      return r;
    };
    const effaces = [...this.effaces];
    for (let i = 0; i < effaces.length; i += 100) verifier(await this.demander(`${table}?hex=in.(${effaces.slice(i, i + 100).join(',')})`, { method: 'DELETE', jeton }));
    this.effaces = this.effaces.filter((h) => !effaces.includes(h));
    // Ce qui est en ligne d'abord : une photo notée sur un autre appareil n'est pas perdue.
    const ligne: Vu[] = [];
    for (let i = 0; ; i += 1000) {
      const l = (await verifier(await this.demander(`${table}?select=hex,immatriculation,type,modele,compagnie,indicatif,photographie,vu_le&order=hex&offset=${i}&limit=1000`, { jeton })).json()) as Vu[];
      ligne.push(...l);
      if (l.length < 1000) break;
    }
    const envoi = new Set(this.aEnvoyer);
    const change = this.vus.filter((v) => envoi.has(v.hex)).map((v) => {
      const x = ligne.find((l) => l.hex === v.hex);
      return x && Date.parse(x.vu_le) < Date.parse(v.vu_le) ? { ...v, vu_le: x.vu_le } : v;
    });
    for (let i = 0; i < change.length; i += 500) {
      verifier(await this.demander(`${table}?on_conflict=user_id,hex`, { method: 'POST', jeton, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(change.slice(i, i + 500)) }));
    }
    for (const v of change) if (JSON.stringify(this.trouver(v.hex)) === JSON.stringify(v) || this.trouver(v.hex)?.photographie === v.photographie) this.aEnvoyer.delete(v.hex);
    // Ce qui n'est plus en ligne a été effacé ailleurs ; ce qui a changé ici pendant la copie est gardé.
    const enLigne = new Map(ligne.map((v) => [v.hex, v]));
    for (const v of change) enLigne.set(v.hex, v);
    for (const h of this.effaces) enLigne.delete(h);
    for (const v of this.vus) if (this.aEnvoyer.has(v.hex)) enLigne.set(v.hex, v);
    this.vus = reunir([...enLigne.values()], []);
    this.garder();
  }
}
