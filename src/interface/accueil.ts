import type { Endroit } from '../donnees/lieux';
import type { Lieu, Passage } from '../mouvement/passages';
import type { Arrivee } from './aeroport';
import { cotes, heureExacte, rebours } from './photo';

const jour = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 1 });

export interface Nouvelles {
  maintenant: number;
  lieu: Lieu | null;
  prochain: Passage | null;
  suivants: Passage[];
  avions: number;
  demo: boolean;
  /** Température, ciel et vent du poste le plus proche. */
  meteo: { temperature: string; ciel: string } | null;
  rare: { hex: string; nom: string } | null;
  aeroport: Endroit | null;
  arrivees: Arrivee[];
  /** Avions dans le carnet. */
  carnet: number;
}

/** Page d'accueil : la prochaine photo en grand, la météo et les arrivées de l'aéroport voisin. */
export class Accueil {
  private cherche = false;
  private bouton = '';

  constructor(
    private el: HTMLElement,
    private actions: { fermer: () => void; position: () => void; photo: () => void; choisir: (hex: string) => void; aeroport: () => void; carnet: () => void; viser: () => void },
  ) {
    el.innerHTML = `
      <button type="button" class="fermer" aria-label="Fermer l’accueil"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button>
      <p class="date"></p><h2></h2>
      <div class="vedette">
        <p class="titre">Prochaine photo</p>
        <p class="grande" hidden></p>
        <p class="attente"></p>
        <p class="vol"></p>
        <p class="vers"></p>
        <button type="button" class="bouton or"></button>
      </div>
      <ul class="ensuite" hidden></ul>
      <div class="tuiles">
        <div><b data-t="avions"></b><span>avions autour</span></div>
        <div><b data-t="temp"></b><span data-t="ciel"></span></div>
        <button type="button" data-t="rare"><b>★</b><span></span></button>
      </div>
      <section class="arrivees" hidden><header><h3></h3><button type="button" class="lien">Voir tout</button></header><ul></ul></section>
      <button type="button" class="bouton viser">Viser le ciel avec la caméra</button>
      <button type="button" class="bouton carnet-ouvrir"></button>
      <button type="button" class="bouton explorer">Explorer la carte</button>`;
    this.q<HTMLButtonElement>('.carnet-ouvrir').onclick = actions.carnet;
    this.q<HTMLButtonElement>('.viser').onclick = actions.viser;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('.explorer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('.lien').onclick = actions.aeroport;
    el.addEventListener('click', (e) => {
      const hex = (e.target as Element).closest<HTMLElement>('[data-hex]')?.dataset.hex;
      if (hex) actions.choisir(hex);
    });
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }
  private ecrire(s: string, texte: string): void {
    const el = this.q(s);
    el.hidden = !texte;
    if (el.textContent !== texte) el.textContent = texte;
  }
  /** Garde les mêmes boutons : un toucher pendant la mise à jour n'est pas perdu. */
  private liste(ul: HTMLElement, lignes: { hex: string; textes: string[] }[]): void {
    while (ul.children.length > lignes.length) ul.lastElementChild!.remove();
    lignes.forEach(({ hex, textes }, i) => {
      if (!ul.children[i]) {
        const li = document.createElement('li');
        const b = Object.assign(document.createElement('button'), { type: 'button' });
        b.append(...textes.map(() => document.createElement('span')));
        li.append(b);
        ul.append(li);
      }
      const b = ul.children[i].firstElementChild as HTMLElement;
      b.dataset.hex = hex;
      textes.forEach((t, k) => b.children[k].textContent !== t && (b.children[k].textContent = t));
    });
  }

  /** Montre sur le bouton que la position est en train d'être cherchée. */
  chercher(oui: boolean): void {
    this.cherche = oui;
    this.ecrire('.vedette .bouton', oui ? 'Recherche…' : this.bouton);
  }

  dessiner(n: Nouvelles): void {
    if (this.el.hidden) return;
    const h = new Date(n.maintenant).getHours();
    this.ecrire('.date', jour.format(n.maintenant));
    this.ecrire('h2', h >= 5 && h < 18 ? 'Bonjour' : 'Bonsoir');
    const p = n.prochain;
    const nom = (x: Passage) => [x.releve.indicatif ?? x.releve.immatriculation ?? x.releve.hex.toUpperCase(), x.releve.type].filter(Boolean).join(' · ');
    this.ecrire('.grande', p ? heureExacte(p.quandMs) : '');
    this.ecrire('.attente', p ? (p.quandMs - n.maintenant > 0 ? `dans ${rebours(p.quandMs - n.maintenant)}` : 'maintenant') : '');
    this.ecrire('.vol', p ? nom(p) : n.lieu ? 'Aucun avion ne vient vers toi en ce moment.' : 'Où es-tu ?');
    this.ecrire('.vers', p ? `Regarde vers ${cotes(p.directionDeg)}, à ${Math.round(p.hauteurDeg)}° de haut. Il passera à ${nb.format(p.distanceM / 1000)}\u00a0km.`
      : n.lieu ? 'La liste se met à jour toute seule.' : 'Donne ta position : tu sauras quel avion passe au-dessus de toi, et à quelle heure. Elle reste dans ton appareil.');
    const b = this.q<HTMLButtonElement>('.vedette .bouton');
    this.bouton = p ? 'Voir où il est' : n.lieu ? 'Actualiser ma position' : 'Utiliser ma position';
    this.chercher(this.cherche && !p);
    b.onclick = p ? this.actions.photo : this.actions.position;
    this.q('.ensuite').hidden = !n.suivants.length;
    this.liste(this.q('.ensuite'), n.suivants.slice(0, 2).map((x) => ({ hex: x.releve.hex, textes: [heureExacte(x.quandMs).slice(0, 5), nom(x), `${nb.format(x.distanceM / 1000)} km`] })));

    this.ecrire('[data-t=avions]', String(n.avions));
    this.ecrire('[data-t=temp]', n.meteo?.temperature ?? '–');
    this.ecrire('[data-t=ciel]', n.meteo?.ciel ?? 'météo');
    const r = this.q('[data-t=rare]');
    r.hidden = !n.rare;
    if (n.rare) {
      r.dataset.hex = n.rare.hex;
      r.lastElementChild!.textContent = n.rare.nom;
    }
    this.ecrire('.carnet-ouvrir', n.carnet ? `Mon carnet · ${n.carnet} avion${n.carnet > 1 ? 's' : ''}` : 'Mon carnet');
    this.q('.arrivees').hidden = !n.aeroport || !n.arrivees.length;
    if (n.aeroport) this.ecrire('.arrivees h3', `Arrivées à ${n.aeroport.nom} (${n.aeroport.code})`);
    this.liste(this.q('.arrivees ul'), n.arrivees.slice(0, 3).map((x) => ({ hex: x.hex, textes: [x.heure, x.nom, x.de] })));
  }
}
