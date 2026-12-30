import type { Carnet, Vu } from '../donnees/carnet';
import { etatCopie } from './compte';

const jour = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'short', year: 'numeric' });

/** Panneau du carnet : les avions vus et ceux photographiés. */
export class PanneauCarnet {
  private filtre = '';

  constructor(private el: HTMLElement, private carnet: Carnet, actions: { fermer: () => void; choisir: (hex: string) => boolean; compte: () => void }) {
    el.innerHTML = `
      <header><div><h2>Mon carnet</h2><p class="modele"></p></div>
        <button type="button" class="fermer" aria-label="Fermer"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="tuiles"><div><b data-n="vus"></b><span>avions vus</span></div><div><b data-n="photos"></b><span>en photo</span></div><div><b data-n="types"></b><span>modèles</span></div></div>
      <button type="button" class="bouton vers-compte"></button>
      <input type="search" class="filtre" placeholder="Chercher dans le carnet" aria-label="Chercher dans le carnet">
      <p class="vide"></p><ul class="vus"></ul>
      <p class="note" role="status" hidden></p>`;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('.vers-compte').onclick = actions.compte;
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
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }
  private note(t: string): void {
    this.q('.note').hidden = !t;
    this.q('.note').textContent = t;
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
    this.q('.modele').textContent = courriel ? etatCopie(this.carnet) : 'Dans cet appareil seulement';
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
    this.q('.vers-compte').hidden = Boolean(courriel);
    this.q('.vers-compte').textContent = 'Garder mon carnet en ligne : créer un compte';
  }
}
