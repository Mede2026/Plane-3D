import { CATALOGUE, type ChoixModele } from '../carte/modeles';
import { rvb } from '../carte/couleurs';
import { type Infos, chargerInfos, distanceSphere } from '../donnees/infos';
import type { Livree } from '../carte/livrees';
import type { Rarete } from '../donnees/rares';
import type { Releve } from '../donnees/types';
import type { Passage } from '../mouvement/passages';
import { sections } from './details';
import * as f from './format';
import { heureExacte, rebours } from './photo';

const LIGNES = [
  ['altitude', 'Altitude', f.altitude],
  ['vitesse', 'Vitesse', f.vitesse],
  ['montee', 'Montée', f.montee],
  ['cap', 'Cap', f.cap],
] as const;

/** Fiche de l'avion choisi. Textes insérés avec textContent : aucun HTML venu d'Internet. */
export class Fiche {
  private q: <T extends Element = HTMLElement>(s: string) => T;
  private dernier: Releve | null = null;
  private livree: Livree | null = null;
  private infosDe = '';
  private infos: Infos | null = null;

  constructor(
    private el: HTMLElement,
    actions: { fermer: () => void; suivre: () => void; trajet: () => void },
  ) {
    el.innerHTML = `
      <header><div><h2></h2><p class="modele"></p></div>
        <button type="button" class="fermer" aria-label="Fermer la fiche"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="trajet" hidden><b class="de"></b><i></i><b class="vers"></b><span class="de-v"></span><span class="vers-v"></span><em>Trajet probable</em></div>
      <p class="arrivee"></p>
      <p class="rare" hidden></p>
      <dl class="mesures">${LIGNES.map(([id, nom]) => `<div><dt>${nom}</dt><dd data-id="${id}"></dd></div>`).join('')}</dl>
      <p class="proche" hidden></p>
      <p class="approche" hidden></p>
      <p class="perdu" hidden>Signal perdu : aucune antenne ne capte cet avion en ce moment. C’est fréquent près du sol.</p>
      <div class="actions"><button type="button" class="bouton plein suivre" aria-pressed="false">Suivre</button>
        <button type="button" class="bouton voir-trajet" hidden>Où il va</button>
        <button type="button" class="bouton plus" aria-expanded="false">Plus d’infos</button></div>
      <div class="tout" hidden><a class="photo" target="_blank" rel="noopener" hidden>Voir une photo de cet avion sur airport-data.com</a><div class="sections"></div></div>`;
    this.q = (s) => el.querySelector(s)!;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('.suivre').onclick = actions.suivre;
    this.q<HTMLButtonElement>('.voir-trajet').onclick = actions.trajet;
    const plus = this.q<HTMLButtonElement>('.plus');
    plus.onclick = () => {
      const ouvert = this.q('.tout').hidden;
      this.q('.tout').hidden = !ouvert;
      plus.setAttribute('aria-expanded', String(ouvert));
      plus.textContent = ouvert ? 'Moins d’infos' : 'Plus d’infos';
      if (this.dernier) this.dessinerTout(this.dernier);
    };
  }

  montrer(r: Releve, altM: number, passage: Passage | null, maintenant: number, visible: boolean, { choix, livree, rare }: { choix: ChoixModele | null; livree: Livree | null; rare: Rarete | null }): void {
    this.el.style.setProperty('--teinte', `rgb(${rvb(r.auSol ? 0 : altM).join(' ')})`);
    this.el.hidden = false;
    this.q('.perdu').hidden = visible;
    this.livree = livree;
    const special = rare ? `★ ${rare.nom} : ${rare.raison}` : '';
    this.q('.rare').hidden = !rare;
    if (this.q('.rare').textContent !== special) this.q('.rare').textContent = special;
    const approche = this.q('.approche');
    approche.hidden = choix?.exact === true;
    const texte = choix ? `Modèle 3D semblable : ${CATALOGUE[choix.fichier].nom}` : 'Pas de modèle 3D pour ce type d’avion.';
    if (approche.textContent !== texte) approche.textContent = texte;
    const proche = this.q('.proche');
    proche.hidden = !passage || passage.quandMs < maintenant - 3000;
    if (passage) proche.textContent = `Passe près de toi à ${heureExacte(passage.quandMs)} (${rebours(passage.quandMs - maintenant)})`;
    this.demanderInfos(r);
    this.ecrireArrivee(r, maintenant);
    if (r === this.dernier) return;
    this.dernier = r;
    this.q('h2').textContent = r.indicatif ?? r.immatriculation ?? r.hex.toUpperCase();
    this.entete(r);
    for (const [id, , lire] of LIGNES) this.valeur(this.q(`[data-id=${id}]`), lire(r));
    if (!this.q('.tout').hidden) this.dessinerTout(r);
  }

  /** Aéroport d'arrivée probable de l'avion affiché. */
  get arrivee() {
    return this.infos?.trajet?.a ?? null;
  }

  private ecrireArrivee(r: Releve, maintenant: number): void {
    const { arrivee } = this;
    const el = this.q('.arrivee');
    this.q('.voir-trajet').hidden = !arrivee;
    let texte = '';
    if (arrivee) {
      const d = distanceSphere(r.lat, r.lon, arrivee.lat, arrivee.lon);
      texte = d < 8000 && r.auSol ? `Arrivé à ${arrivee.ville}.` : `Encore ${Math.round(d / 1000)} km jusqu’à ${arrivee.ville}`;
      if (!r.auSol && (r.vitesseMs ?? 0) > 60) texte += `, vers ${heureExacte(maintenant + (d / r.vitesseMs!) * 1000).slice(0, 5)} (estimation).`;
    } else if (this.infos) texte = r.auSol ? 'Destination non disponible.' : 'Destination non disponible. La ligne bleue montre sa direction pour les 5 prochaines minutes.';
    if (el.textContent !== texte) el.textContent = texte;
  }

  private entete(r: Releve): void {
    this.q('.modele').textContent = [r.type ?? 'Type non disponible', r.immatriculation ?? 'immat. non disponible', this.infos?.compagnie ?? this.livree?.nom].filter(Boolean).join(' · ');
  }

  private valeur(dd: HTMLElement, m: f.Mesure): void {
    dd.classList.toggle('absent', !m);
    dd.textContent = m?.[0] ?? f.ABSENT;
    if (m?.[1]) dd.append(Object.assign(document.createElement('small'), { textContent: m[1] }));
  }

  private demanderInfos(r: Releve): void {
    const cle = `${r.hex}/${r.indicatif ?? ''}`;
    if (cle === this.infosDe) return;
    this.infosDe = cle;
    this.infos = null;
    this.q('.trajet').hidden = true;
    this.q('.photo').hidden = true;
    void chargerInfos(r.hex, r.indicatif, r).then((i) => {
      if (this.infosDe !== cle) return;
      this.infos = i;
      this.entete(r);
      this.q('.trajet').hidden = !i.trajet;
      if (i.trajet) {
        this.q('.de').textContent = i.trajet.de.code;
        this.q('.vers').textContent = i.trajet.a.code;
        this.q('.de-v').textContent = i.trajet.de.ville;
        this.q('.vers-v').textContent = i.trajet.a.ville;
      }
      this.q('.photo').hidden = !i.photo;
      if (i.photo) this.q<HTMLAnchorElement>('.photo').href = i.photo;
      if (this.dernier) this.dessinerTout(this.dernier);
    });
  }

  private dessinerTout(r: Releve): void {
    const toutes = sections(r);
    toutes[0][1].splice(1, 0, ['Immatriculation', r.immatriculation], ['Propriétaire', this.infos?.proprietaire ?? r.details.proprietaire], ['Pays', this.infos?.pays ?? null], ['Compagnie', this.infos?.compagnie ?? null]);
    if (this.infos?.modele) toutes[0][1][0][1] = this.infos.modele;
    this.q('.sections').replaceChildren(
      ...toutes.flatMap(([titre, lignes]) => {
        const h = Object.assign(document.createElement('h3'), { textContent: titre });
        const dl = document.createElement('dl');
        for (const [nom, v] of lignes) {
          const dd = Object.assign(document.createElement('dd'), { textContent: v ?? f.ABSENT, className: v === null ? 'absent' : '' });
          dl.append(Object.assign(document.createElement('dt'), { textContent: nom }), dd);
        }
        return [h, dl];
      }),
    );
  }

  suivi(actif: boolean): void {
    const b = this.q<HTMLButtonElement>('.suivre');
    b.setAttribute('aria-pressed', String(actif));
    b.textContent = actif ? 'Arrêter' : 'Suivre';
  }

  fermer(): void {
    this.el.hidden = true;
    this.dernier = null;
    this.infosDe = '';
    this.infos = null;
  }
}
