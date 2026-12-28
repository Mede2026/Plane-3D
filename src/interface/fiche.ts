import type { Releve } from '../donnees/types';
import { rvb } from '../carte/couleurs';
import * as f from './format';

const ECART_LIGNES = [
  ['vitesse', 'Vitesse', f.vitesse],
  ['montee', 'Montée / descente', f.montee],
  ['cap', 'Cap', f.cap],
  ['immat', 'Immatriculation', (r: Releve): f.Mesure => (r.immatriculation ? [r.immatriculation, ''] : null)],
] as const;

/** Panneau d'information de l'avion choisi. Textes insérés avec textContent : aucun HTML externe. */
export class Fiche {
  private q: <T extends Element>(s: string) => T;
  private dernier: Releve | null = null;

  constructor(
    private el: HTMLElement,
    actions: { fermer: () => void; suivre: () => void },
  ) {
    el.innerHTML = `
      <header><div><h2></h2><p class="modele"></p></div>
        <button type="button" class="fermer" aria-label="Fermer la fiche"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="principal"><div><small>Altitude</small><b></b><small class="alt2"></small></div>
        <svg class="boussole" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29"/><text x="32" y="12">N</text>
          <path class="aiguille" d="M32 15l8 27-8-5-8 5z"/></svg></div>
      <dl class="mesures">${ECART_LIGNES.map(([id, nom]) => `<div><dt>${nom}</dt><dd data-id="${id}"></dd></div>`).join('')}</dl>
      <button type="button" class="bouton plein suivre" aria-pressed="false">Suivre</button>`;
    this.q = (s) => el.querySelector(s)!;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('.suivre').onclick = actions.suivre;
  }

  montrer(r: Releve, altM: number): void {
    this.el.style.setProperty('--teinte', `rgb(${rvb(r.auSol ? 0 : altM).join(' ')})`);
    if (this.el.hidden) {
      this.el.hidden = false;
      document.body.classList.add('fiche-ouverte');
    }
    if (r === this.dernier) return;
    this.dernier = r;
    this.q('h2').textContent = r.indicatif ?? f.ABSENT;
    this.q('.modele').textContent = r.type ? [r.type, r.description].filter(Boolean).join(' · ') : `Type : ${f.ABSENT.toLowerCase()}`;
    const a = f.altitude(r);
    this.q('.principal b').textContent = a?.[0] ?? f.ABSENT;
    this.q('.principal b').classList.toggle('absent', !a);
    this.q('.alt2').textContent = a?.[1] ?? '';
    for (const [id, , lire] of ECART_LIGNES) {
      const dd = this.q<HTMLElement>(`[data-id=${id}]`);
      const m = lire(r);
      dd.classList.toggle('absent', !m);
      dd.textContent = m?.[0] ?? f.ABSENT;
      if (m?.[1]) dd.append(Object.assign(document.createElement('small'), { textContent: m[1] }));
    }
    const cap = r.capVrai ?? r.route;
    const aiguille = this.q<SVGElement>('.aiguille');
    aiguille.style.display = cap === null ? 'none' : '';
    if (cap !== null) aiguille.style.transform = `rotate(${cap}deg)`;
  }

  suivi(actif: boolean): void {
    const b = this.q<HTMLButtonElement>('.suivre');
    b.setAttribute('aria-pressed', String(actif));
    b.textContent = actif ? 'Arrêter le suivi' : 'Suivre';
  }

  fermer(): void {
    this.el.hidden = true;
    this.dernier = null;
    document.body.classList.remove('fiche-ouverte');
  }
}
