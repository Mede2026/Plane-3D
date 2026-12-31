import type { Carnet } from '../donnees/carnet';

const heure = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/** Où en est la copie du carnet en ligne, en une phrase. */
export function etatCopie(c: Pick<Carnet, 'enCopie' | 'panne' | 'aCopier' | 'copieMs'>): string {
  if (c.enCopie) return 'Copie en cours…';
  if (c.panne) return `Copie impossible pour l’instant${c.aCopier ? ` : ${pluriel(c.aCopier, 'changement')} en attente` : ''}. Rien n’est perdu.`;
  if (c.aCopier) return `${pluriel(c.aCopier, 'changement')} à copier.`;
  return c.copieMs ? `Tout est copié en ligne, à ${heure.format(c.copieMs)}.` : 'Pas encore copié pendant cette visite.';
}

/** Panneau « Mon compte » : créer un compte, se connecter, voir si le carnet est bien copié. */
export class PanneauCompte {
  private nouveau = true;
  /** Marche à suivre après l'envoi du courriel. */
  private info = '';

  constructor(private el: HTMLElement, private carnet: Carnet, actions: { fermer: () => void; carnet: () => void; dire: (t: string) => void }) {
    el.innerHTML = `
      <header><div><h2>Mon compte</h2><p class="etat"></p></div>
        <button type="button" class="fermer" aria-label="Fermer"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="connecte" hidden>
        <div class="qui"><i aria-hidden="true"></i><b></b></div>
        <div class="tuiles"><div><b data-n="vus"></b><span>avions vus</span></div><div><b data-n="photos"></b><span>en photo</span></div></div>
        <p class="copie" role="status"></p>
        <p class="note" role="alert" hidden></p>
        <button type="button" class="bouton plein" data-a="carnet">Ouvrir mon carnet</button>
        <div class="deux"><button type="button" class="bouton" data-a="copier">Copier maintenant</button><button type="button" class="bouton" data-a="sortir">Se déconnecter</button></div>
      </div>
      <form>
        <div class="onglets" role="group" aria-label="Créer un compte ou se connecter"><button type="button" data-o="1">Créer un compte</button><button type="button" data-o="">Se connecter</button></div>
        <p class="aide"></p>
        <label>Courriel<input type="email" name="courriel" autocomplete="email" inputmode="email" autocapitalize="off" spellcheck="false" required maxlength="200"></label>
        <label>Mot de passe<span class="secret"><input type="password" name="mdp" autocapitalize="off" spellcheck="false" maxlength="72" required><button type="button" class="lien voir" aria-pressed="false">Voir</button></span></label>
        <p class="note" role="alert" hidden></p>
        <button type="submit" class="bouton plein"></button>
        <button type="button" class="lien oublie">Mot de passe oublié ?</button>
        <p class="petit">Facultatif : sans compte, le carnet marche quand même, mais il reste dans cet appareil. C’est le même compte que le jeu Wordle-fr.</p>
      </form>
      <form class="nouveau-mdp" hidden>
        <p class="aide">Choisis ton nouveau mot de passe. Il servira aussi pour Wordle-fr.</p>
        <label>Nouveau mot de passe<input type="password" name="nouveau" autocomplete="new-password" placeholder="8 caractères ou plus" minlength="8" maxlength="72" required></label>
        <p class="note" role="alert" hidden></p>
        <button type="submit" class="bouton plein">Enregistrer</button>
      </form>`;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('[data-a=carnet]').onclick = actions.carnet;
    this.q<HTMLButtonElement>('[data-a=copier]').onclick = () => void this.essayer(() => carnet.synchroniser());
    this.q<HTMLButtonElement>('[data-a=sortir]').onclick = () => void this.essayer(async () => {
      await carnet.deconnecter();
      this.nouveau = false;
      actions.dire('Tu es déconnecté. Ton carnet reste en ligne.');
    });
    for (const b of el.querySelectorAll<HTMLButtonElement>('.onglets button')) {
      b.onclick = () => {
        this.nouveau = Boolean(b.dataset.o);
        this.note('');
        this.dessiner();
      };
    }
    this.q<HTMLButtonElement>('.oublie').onclick = () => {
      const c = this.q<HTMLInputElement>('[name=courriel]');
      if (!c.value.trim() || !c.checkValidity()) {
        this.note('Écris d’abord ton courriel, puis touche « Mot de passe oublié ? ».');
        return c.focus();
      }
      void this.essayer(async () => {
        await carnet.oublie(c.value);
        this.info = 'Si ce courriel a un compte, un lien vient de partir. Regarde aussi dans les indésirables. Le lien peut ouvrir Wordle-fr : choisis ton nouveau mot de passe là, puis reviens te connecter ici.';
      });
    };
    this.q<HTMLFormElement>('.nouveau-mdp').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target as HTMLFormElement;
      void this.essayer(async () => {
        await carnet.changer(String(new FormData(f).get('nouveau')));
        f.reset();
        actions.dire('Nouveau mot de passe enregistré. Te voilà connecté.');
      });
    };
    const mdp = this.q<HTMLInputElement>('[name=mdp]');
    const voir = this.q<HTMLButtonElement>('.voir');
    const montrer = (oui: boolean) => {
      mdp.type = oui ? 'text' : 'password';
      voir.textContent = oui ? 'Cacher' : 'Voir';
      voir.setAttribute('aria-pressed', String(oui));
    };
    voir.onclick = () => montrer(mdp.type === 'password');
    this.q<HTMLFormElement>('form').onsubmit = (e) => {
      e.preventDefault();
      const f = e.target as HTMLFormElement;
      const d = new FormData(f);
      void this.essayer(async () => {
        const cree = await carnet.connecter(String(d.get('courriel')), String(d.get('mdp')), this.nouveau);
        f.reset();
        montrer(false);
        actions.dire(cree ? 'Compte créé. Ton carnet est maintenant gardé en ligne.' : 'Te voilà connecté.');
      });
    };
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }
  private note(t: string): void {
    for (const n of this.el.querySelectorAll<HTMLElement>('.note')) {
      n.hidden = !t;
      n.textContent = t;
    }
  }
  private async essayer(f: () => Promise<void>): Promise<void> {
    const boutons = this.el.querySelectorAll<HTMLButtonElement>('button:not(.fermer)');
    for (const b of boutons) b.disabled = true;
    this.note('');
    this.info = '';
    this.q('[type=submit]').textContent = 'Un instant…';
    try {
      await f();
    } catch (e) {
      this.note((e as Error).message);
      // Ce courriel existe déjà : on passe à « Se connecter », sans effacer ce qui est écrit.
      if ((e as { existe?: boolean }).existe) this.nouveau = false;
    } finally {
      for (const b of boutons) b.disabled = false;
      this.dessiner();
    }
  }

  ouvrir(erreur = ''): void {
    this.el.hidden = false;
    this.el.scrollTop = 0;
    if (erreur) this.nouveau = false;
    this.note(erreur);
    this.dessiner();
    void this.carnet.synchroniser();
  }
  fermer(): void {
    this.el.hidden = true;
  }

  dessiner(): void {
    if (this.el.hidden) return;
    const { vus, expiree, retour } = this.carnet;
    const courriel = retour ? null : this.carnet.courriel;
    this.q('.etat').textContent = courriel ? 'Connecté' : expiree ? 'Ta session est terminée : reconnecte-toi.' : 'Tu n’es pas connecté.';
    this.q('.etat').classList.toggle('oui', Boolean(courriel));
    this.q('.connecte').hidden = !courriel;
    this.q('form').hidden = Boolean(courriel || retour);
    this.q('.nouveau-mdp').hidden = !retour;
    this.q('.oublie').hidden = this.nouveau;
    if (courriel) {
      this.q('.qui b').textContent = courriel;
      this.q('.qui i').textContent = courriel[0].toUpperCase();
      this.q('[data-n=vus]').textContent = String(vus.length);
      this.q('[data-n=photos]').textContent = String(vus.filter((v) => v.photographie).length);
      this.q('.copie').textContent = etatCopie(this.carnet);
      return;
    }
    if (expiree && this.nouveau) this.nouveau = false;
    for (const b of this.el.querySelectorAll<HTMLElement>('.onglets button')) b.setAttribute('aria-pressed', String(Boolean(b.dataset.o) === this.nouveau));
    this.q('.aide').classList.toggle('envoye', Boolean(this.info));
    this.q('.aide').textContent = this.info ? this.info : this.nouveau ? (vus.length ? `Tes ${pluriel(vus.length, 'avion')} seront gardés en ligne, sur tous tes appareils.`.replace('Tes 1 avion seront gardés', 'Ton avion sera gardé') : 'Ton carnet te suit sur tous tes appareils.') : 'Tu as un compte Wordle-fr ? Il marche ici aussi.';
    this.q('[type=submit]').textContent = this.nouveau ? 'Créer mon compte' : 'Se connecter';
    const mdp = this.q<HTMLInputElement>('[name=mdp]');
    mdp.setAttribute('autocomplete', this.nouveau ? 'new-password' : 'current-password');
    mdp.placeholder = this.nouveau ? '8 caractères ou plus' : '';
  }
}
