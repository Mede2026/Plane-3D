import type { Carnet, Vu } from '../donnees/carnet';

const jour = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });

/** Panneau du carnet : les avions vus, ceux photographiés, et le compte facultatif. */
export class PanneauCarnet {
  private nouveau = true;
  private filtre = '';

  constructor(private el: HTMLElement, private carnet: Carnet, actions: { fermer: () => void; choisir: (hex: string) => boolean }) {
    el.innerHTML = `
      <header><div><h2>Mon carnet</h2><p class="modele"></p></div>
        <button type="button" class="fermer" aria-label="Fermer"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="tuiles"><div><b data-n="vus"></b><span>avions vus</span></div><div><b data-n="photos"></b><span>en photo</span></div><div><b data-n="types"></b><span>modèles</span></div></div>
      <input type="search" class="filtre" placeholder="Chercher dans le carnet" aria-label="Chercher dans le carnet">
      <p class="vide"></p><ul class="vus"></ul>
      <section class="compte">
        <div class="ouvert" hidden><p></p><button type="button" class="bouton sortir">Se déconnecter</button></div>
        <form><h3>Garder ton carnet sur tous tes appareils</h3><p>Facultatif. Sans compte, il reste dans cet appareil. Le compte est le même que celui du jeu Wordle-fr.</p>
          <input type="email" name="courriel" placeholder="Courriel" autocomplete="email" required maxlength="200"><input type="password" name="mdp" placeholder="Mot de passe (8 caractères ou plus)" minlength="6" maxlength="72" required>
          <button type="submit" class="bouton plein"></button><button type="button" class="lien bascule"></button></form>
        <p class="note" role="status" hidden></p>
      </section>`;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLInputElement>('.filtre').oninput = (e) => {
      this.filtre = (e.target as HTMLInputElement).value.trim().toLowerCase();
      this.dessiner();
    };
    this.q('.vus').onclick = (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-a]');
      const hex = b?.closest<HTMLElement>('[data-hex]')?.dataset.hex;
      if (!b || !hex) return;
      if (b.dataset.a === 'photo') carnet.photographier(hex, !carnet.trouver(hex)?.photographie);
      else if (b.dataset.a === 'effacer') {
        // Deux appuis : on n'efface pas un avion par erreur.
        if (b.dataset.sur) carnet.effacer(hex);
        else {
          b.dataset.sur = '1';
          b.textContent = 'Effacer ?';
          setTimeout(() => {
            delete b.dataset.sur;
            b.textContent = '×';
          }, 3000);
        }
      } else if (!actions.choisir(hex)) this.note('Cet avion n’est pas dans la zone affichée en ce moment.');
    };
    this.q('.bascule').onclick = () => {
      this.nouveau = !this.nouveau;
      this.dessiner();
    };
    this.q<HTMLButtonElement>('.sortir').onclick = () => void this.essayer(() => carnet.deconnecter());
    this.q<HTMLFormElement>('form').onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(e.target as HTMLFormElement);
      void this.essayer(async () => {
        await carnet.connecter(String(f.get('courriel')), String(f.get('mdp')), this.nouveau);
        (e.target as HTMLFormElement).reset();
      });
    };
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }
  private note(t: string): void {
    this.q('.note').hidden = !t;
    this.q('.note').textContent = t;
  }
  private async essayer(f: () => Promise<void>): Promise<void> {
    const boutons = this.el.querySelectorAll<HTMLButtonElement>('.compte button');
    for (const b of boutons) b.disabled = true;
    this.note('Un instant…');
    try {
      await f();
      this.note('');
    } catch (e) {
      this.note((e as Error).message);
    } finally {
      for (const b of boutons) b.disabled = false;
      this.dessiner();
    }
  }

  ouvrir(): void {
    this.el.hidden = false;
    this.el.scrollTop = 0;
    this.note('');
    this.dessiner();
    void this.carnet.synchroniser();
  }
  fermer(): void {
    this.el.hidden = true;
  }

  dessiner(): void {
    if (this.el.hidden) return;
    const { vus, courriel } = this.carnet;
    const nombres = { vus: vus.length, photos: vus.filter((v) => v.photographie).length, types: new Set(vus.map((v) => v.type).filter(Boolean)).size };
    for (const [c, n] of Object.entries(nombres)) this.q(`[data-n=${c}]`).textContent = String(n);
    this.q('.modele').textContent = courriel ? `Copié en ligne · ${courriel}` : 'Dans cet appareil seulement';
    this.q('.filtre').hidden = vus.length < 8;
    const texte = (v: Vu) => [v.immatriculation, v.type, v.modele, v.compagnie, v.indicatif].join(' ').toLowerCase();
    const l = vus.filter((v) => !this.filtre || texte(v).includes(this.filtre));
    const vide = !vus.length ? 'Touche un avion, puis « Ajouter au carnet ».' : l.length ? (l.length > 200 ? `Les 200 plus récents sur ${l.length}.` : '') : 'Aucun avion ne correspond.';
    this.q('.vide').textContent = vide;
    this.q('.vide').hidden = !vide;
    this.q('.vus').replaceChildren(...l.slice(0, 200).map((v) => {
      const li = document.createElement('li');
      li.dataset.hex = v.hex;
      const nom = Object.assign(document.createElement('button'), { type: 'button', className: 'nom' });
      nom.dataset.a = 'voir';
      nom.append(Object.assign(document.createElement('b'), { textContent: v.immatriculation ?? v.hex.toUpperCase() }), Object.assign(document.createElement('small'), { textContent: [v.modele ?? v.type, v.compagnie, jour.format(Date.parse(v.vu_le))].filter(Boolean).join(' · ') }));
      const photo = Object.assign(document.createElement('button'), { type: 'button', className: 'coche', textContent: '📷', title: v.photographie ? 'Photographié' : 'Noter comme photographié' });
      photo.dataset.a = 'photo';
      photo.setAttribute('aria-pressed', String(v.photographie));
      photo.setAttribute('aria-label', 'Photographié');
      const non = Object.assign(document.createElement('button'), { type: 'button', className: 'effacer', textContent: '×' });
      non.dataset.a = 'effacer';
      non.setAttribute('aria-label', 'Effacer du carnet');
      li.append(nom, photo, non);
      return li;
    }));
    this.q('.ouvert').hidden = !courriel;
    this.q('form').hidden = Boolean(courriel);
    this.q('.ouvert p').textContent = courriel ? `Connecté : ${courriel}` : '';
    this.q('[type=submit]').textContent = this.nouveau ? 'Créer mon compte' : 'Se connecter';
    this.q('.bascule').textContent = this.nouveau ? 'J’ai déjà un compte' : 'Créer un compte';
    this.q('[name=mdp]').setAttribute('autocomplete', this.nouveau ? 'new-password' : 'current-password');
  }
}
