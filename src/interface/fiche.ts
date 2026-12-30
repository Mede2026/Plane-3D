import { CATALOGUE, type ChoixModele } from '../carte/modeles';
import { rvb } from '../carte/couleurs';
import { type Depart, type Parcours, combiner, demanderDepart, nommer } from '../donnees/departs';
import { chargerAeroports } from '../donnees/lieux';
import { type Aeroport, type Infos, chargerInfos, chargerPhoto, distanceSphere } from '../donnees/infos';
import type { Livree } from '../carte/livrees';
import type { Rarete } from '../donnees/rares';
import type { Releve } from '../donnees/types';
import type { Passage } from '../mouvement/passages';
import type { Vol } from '../mouvement/journal';
import type { Etat } from '../mouvement/trajectoire';
import { sections } from './details';
import * as f from './format';
import { heureExacte, rebours } from './photo';

const LIGNES = [
  ['altitude', 'Altitude', f.altitude],
  ['vitesse', 'Vitesse', f.vitesse],
  ['montee', 'Montée', f.montee],
  ['cap', 'Cap', f.cap],
] as const;

/** Sous 18 000 pi, un altimètre se règle sur la pression du jour. Au-dessus, tous utilisent 1013 hPa. */
const TRANSITION_M = 5_486;
const M_PAR_HPA = 8.23;
/** S'éloigner d'autant de la destination prouve qu'elle est fausse. */
const ELOIGNEMENT = 40_000;

export interface Situation {
  etat: Etat;
  altM: number;
  hauteurSolM: number;
  passage: Passage | null;
  maintenant: number;
  /** Pression au sol, en hPa. */
  pressionHpa: number | null;
  /** Décollage et atterrissage vus depuis que la page est ouverte. */
  vol: Vol;
  /** Distance à voler jusqu'à la piste, en mètres. */
  resteM: number | null;
  /** Piste d'où il a décollé sous nos yeux. */
  decolle: { lat: number; lon: number } | null;
}

/** Les valeurs de l'instant affiché, entre deux relevés : elles changent en continu. */
export function enDirect({ etat: e, pressionHpa }: Pick<Situation, 'etat' | 'pressionHpa'>): Releve {
  const r = e.releve;
  let p = e.pression;
  if (p !== null && p < TRANSITION_M && pressionHpa !== null) p += (pressionHpa - 1013.25) * M_PAR_HPA;
  return { ...r, auSol: e.sol > 0.5, altPressionM: p, vitesseMs: r.vitesseMs === null ? null : e.vitesse, route: r.route === null ? null : e.route, capVrai: r.capVrai === null ? null : e.cap, monteeMs: r.monteeMs === null ? null : e.vz };
}

/** Fiche de l'avion choisi. Textes insérés avec textContent : aucun HTML venu d'Internet. */
export class Fiche {
  private q: <T extends Element = HTMLElement>(s: string) => T;
  private dernier: Releve | null = null;
  private livree: Livree | null = null;
  private infosDe = '';
  private infos: Infos | null = null;
  private parcours: Parcours | null = null;
  /** « d'un petit aérodrome près de… », quand le départ n'a pas de vols réguliers. */
  private petit = '';
  private plusPres = Infinity;
  private devinee: Aeroport | null = null;
  /** Piste d'où il a décollé sous nos yeux. */
  private decolle: { lat: number; lon: number } | null = null;
  /** Dernière phase qui prouve quelque chose : il monte de tout près, descend tout près, ou roule. */
  private phase = '';
  private reunir: (() => void) | null = null;
  private hauteurSol: number | null = null;

  constructor(
    private el: HTMLElement,
    actions: { fermer: () => void; suivre: () => void; trajet: () => void; hublot: () => void; revoir: () => void; carnet: (r: Releve, infos: Infos | null) => void },
  ) {
    el.innerHTML = `
      <header><div><h2></h2><p class="modele"></p></div>
        <button type="button" class="fermer" aria-label="Fermer la fiche"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <a class="cliche" target="_blank" rel="noopener" hidden><img alt="" loading="lazy" referrerpolicy="no-referrer"><small></small></a>
      <div class="trajet" hidden><b class="de"></b><i></i><b class="vers"></b><span class="de-v"></span><span class="vers-v"></span><em></em></div>
      <p class="arrivee"></p>
      <p class="rare" hidden></p>
      <dl class="mesures">${LIGNES.map(([id, nom]) => `<div><dt>${nom}</dt><dd data-id="${id}"></dd></div>`).join('')}</dl>
      <p class="proche" hidden></p>
      <p class="approche" hidden></p>
      <p class="perdu" hidden></p>
      <div class="actions"><button type="button" class="bouton plein suivre" aria-pressed="false">Suivre</button>
        <button type="button" class="bouton voir-trajet" hidden>Où il va</button>
        <button type="button" class="bouton hublot-bouton" hidden>Hublot</button>
        <button type="button" class="bouton revoir" hidden>Revoir le vol</button>
        <button type="button" class="bouton carnet-bouton" aria-pressed="false">Ajouter au carnet</button>
        <button type="button" class="bouton plus" aria-expanded="false">Plus d’infos</button></div>
      <div class="tout" hidden><a class="photo" target="_blank" rel="noopener" hidden>Voir une photo de cet avion sur airport-data.com</a><div class="sections"></div></div>`;
    this.q = (s) => el.querySelector(s)!;
    this.q<HTMLButtonElement>('.fermer').onclick = actions.fermer;
    this.q<HTMLButtonElement>('.suivre').onclick = actions.suivre;
    this.q<HTMLButtonElement>('.voir-trajet').onclick = actions.trajet;
    this.q<HTMLButtonElement>('.hublot-bouton').onclick = actions.hublot;
    this.q<HTMLButtonElement>('.revoir').onclick = actions.revoir;
    this.q<HTMLButtonElement>('.carnet-bouton').onclick = () => this.dernier && actions.carnet(this.dernier, this.infos);
    const plus = this.q<HTMLButtonElement>('.plus');
    plus.onclick = () => {
      const ouvert = this.q('.tout').hidden;
      this.q('.tout').hidden = !ouvert;
      plus.setAttribute('aria-expanded', String(ouvert));
      plus.textContent = ouvert ? 'Moins d’infos' : 'Plus d’infos';
      if (this.dernier) this.dessinerTout(this.dernier);
    };
  }

  montrer(s: Situation, { choix, livree, rare }: { choix: ChoixModele | null; livree: Livree | null; rare: Rarete | null }): void {
    const { altM, passage, maintenant, etat } = s;
    const r = etat.releve;
    const direct = enDirect(s);
    this.hauteurSol = s.hauteurSolM;
    this.el.style.setProperty('--teinte', `rgb(${rvb(r.auSol ? 0 : altM).join(' ')})`);
    this.el.hidden = false;
    const perdu = !etat.visible
      ? 'Signal perdu : aucune antenne ne capte cet avion en ce moment. C’est fréquent près du sol.'
      : etat.estime ? `Position estimée : plus de signal depuis quelques secondes.${direct.auSol ? ' Dernière place connue.' : ''}` : '';
    this.q('.perdu').hidden = !perdu;
    if (perdu && this.q('.perdu').textContent !== perdu) this.q('.perdu').textContent = perdu;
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
    this.observer(r, s.decolle);
    this.ecrireArrivee(direct, maintenant, s.resteM, s.vol);
    for (const [id, , lire] of LIGNES) this.valeur(this.q(`[data-id=${id}]`), lire(direct));
    if (r === this.dernier) return;
    this.dernier = r;
    this.q('h2').textContent = r.indicatif ?? r.immatriculation ?? r.hex.toUpperCase();
    this.entete(r);
    if (!this.q('.tout').hidden) this.dessinerTout(r);
  }

  /** Aéroport d'arrivée de l'avion affiché : celui du vol, sinon celui vers lequel il descend. */
  get arrivee(): Aeroport | null {
    return this.parcours?.a ?? this.devinee;
  }
  /** Vrai si aucune base ne donne la destination : on peut alors la deviner. */
  get sansTrajet(): boolean {
    return this.infos !== null && !this.parcours?.a;
  }
  deviner(a: Aeroport | null): void {
    if (a?.code === this.devinee?.code) return;
    this.devinee = a;
    this.dessinerTrajet();
  }

  /** Refait le trajet dès que l'avion montre lui-même d'où il part. */
  private observer(r: Releve, decolle: { lat: number; lon: number } | null): void {
    const bas = !r.auSol && (r.altPressionM ?? Infinity) < 3_500;
    const vz = r.monteeMs ?? 0;
    const phase = r.auSol ? 'sol' : bas && vz > 2.5 ? 'monte' : bas && vz < -1.5 ? 'descend' : this.phase;
    if (decolle?.lat === this.decolle?.lat && phase === this.phase) return;
    this.decolle = decolle;
    this.phase = phase;
    this.reunir?.();
  }

  /** Bas, en descente et aligné avec une piste : c'est là qu'il se pose, quoi qu'en disent les bases. */
  atterrir(a: Aeroport): void {
    const prevue = this.parcours?.a;
    if (prevue && distanceSphere(prevue.lat, prevue.lon, a.lat, a.lon) > 15_000) {
      // Un trajet deviné par une base et contredit par l'avion ne vaut plus rien ; un départ observé reste vrai.
      this.parcours = this.parcours!.vu ? { ...this.parcours!, a: null } : null;
      this.devinee = null;
    }
    // Il ne vient pas de l'aéroport où il se pose, sauf si on l'a vu en décoller.
    const { de } = this.parcours ?? {};
    if (de && !this.decolle && distanceSphere(de.lat, de.lon, a.lat, a.lon) < 15_000) this.parcours = null;
    if (!this.parcours?.a) this.deviner(a);
  }

  private dessinerTrajet(): void {
    const { de = null, vu = false } = this.parcours ?? {};
    const a = this.arrivee;
    this.q('.trajet').hidden = !de && !a;
    this.q('.de').textContent = de?.code ?? '?';
    this.q('.de-v').textContent = de?.ville ?? 'départ non capté';
    this.q('.vers').textContent = a?.code ?? '?';
    this.q('.vers-v').textContent = a?.ville ?? 'non publiée';
    this.q('.trajet em').textContent = vu ? (this.parcours?.inverse ? 'Destination probable' : 'Départ confirmé') : this.parcours ? 'Trajet probable' : 'Vu en approche';
  }

  private ecrireArrivee(r: Releve, maintenant: number, resteM: number | null, moments: Vol): void {
    const vol = this.parcours;
    if (vol?.a && !r.auSol) {
      const d = distanceSphere(r.lat, r.lon, vol.a.lat, vol.a.lon);
      this.plusPres = Math.min(this.plusPres, d);
      if (d > this.plusPres + ELOIGNEMENT) {
        this.parcours = vol.vu ? { ...vol, a: null } : null;
        this.dessinerTrajet();
      }
    }
    const { arrivee } = this;
    const el = this.q('.arrivee');
    this.q('.voir-trajet').hidden = !arrivee;
    let texte = '';
    if (arrivee) {
      const d = resteM ?? distanceSphere(r.lat, r.lon, arrivee.lat, arrivee.lon);
      texte = d < 8000 && r.auSol ? `Arrivé à ${arrivee.ville}.` : !this.parcours?.a ? `Il descend vers ${arrivee.ville} (${arrivee.code}), d’après sa trajectoire : encore ${Math.round(d / 1000)} km` : `Encore ${Math.round(d / 1000)} km jusqu’à ${arrivee.ville}`;
      if (!r.auSol && (r.vitesseMs ?? 0) > 60) texte += `, vers ${heureExacte(maintenant + dureeVol(d, r.vitesseMs!) * 1000).slice(0, 5)} (estimation).`;
    } else if (this.infos) {
      const ligne = /^[A-Z]{3}\d/.test(r.indicatif ?? '');
      texte = this.petit ? `Parti ${this.petit}. ` : '';
      texte += ligne ? 'Aucune source gratuite ne donne encore sa destination.' : 'Vol privé : sa destination n’est pas publique.';
      if (!r.auSol) texte += ' La ligne bleue montre sa direction pour les 5 prochaines minutes. L’aéroport s’affichera quand il descendra vers une piste.';
    }
    const hm = (ms: number) => heureExacte(ms).slice(0, 5);
    if (moments.atterri) texte = `Atterri à ${hm(moments.atterri)}${moments.estime ? ' (estimation)' : ''}. ${texte}`;
    else if (moments.decolle) texte = `Décollé à ${hm(moments.decolle)}. ${texte}`;
    if (el.textContent !== texte) el.textContent = texte;
  }

  private entete(r: Releve): void {
    this.q('.modele').textContent = [r.type ?? 'Type non disponible', r.immatriculation ?? 'immat. non disponible', this.infos?.compagnie ?? this.livree?.nom].filter(Boolean).join(' · ');
  }

  private valeur(dd: HTMLElement, m: f.Mesure): void {
    const cle = m ? m.join('|') : '';
    if (dd.dataset.v === cle) return;
    dd.dataset.v = cle;
    dd.classList.toggle('absent', !m);
    dd.textContent = m?.[0] ?? f.ABSENT;
    if (m?.[1]) dd.append(Object.assign(document.createElement('small'), { textContent: m[1] }));
  }

  private demanderInfos(r: Releve): void {
    const cle = `${r.hex}/${r.indicatif ?? ''}`;
    if (cle === this.infosDe) return;
    this.infosDe = cle;
    this.infos = null;
    this.plusPres = Infinity;
    this.devinee = null;
    this.parcours = null;
    this.reunir = null;
    this.phase = '';
    this.decolle = null;
    this.petit = '';
    this.q('.trajet').hidden = true;
    this.q('.photo').hidden = true;
    this.q('.cliche').hidden = true;
    void chargerPhoto(r.hex).then((p) => {
      if (!p || this.infosDe !== cle) return;
      const a = this.q<HTMLAnchorElement>('.cliche');
      a.href = p.page;
      const img = a.querySelector('img')!;
      img.onload = () => (a.hidden = this.infosDe !== cle);
      img.src = p.image;
      img.alt = `Photo de cet avion par ${p.auteur}`;
      a.querySelector('small')!.textContent = `© ${p.auteur} · planespotters.net`;
    });
    let depart: Depart | null = null;
    // Les bases répondent en premier ; la trace de l'avion corrige ensuite.
    const reunir = async () => {
      const aeroports = await chargerAeroports();
      if (this.infosDe !== cle || !this.infos) return;
      this.parcours = combiner(this.infos.trajets, depart, { ...(this.dernier ?? r), decolle: this.decolle }, aeroports);
      const de = this.decolle ? { ...this.decolle, sol: true } : this.parcours?.de ? null : depart?.de;
      this.petit = '';
      if (de && !nommer(de, aeroports)) {
        const pres = aeroports.map((a) => ({ a, d: distanceSphere(a.lat, a.lon, de.lat, de.lon) })).sort((x, y) => x.d - y.d)[0];
        this.petit = pres && pres.d < 80_000 ? `d’un petit aérodrome, à environ ${Math.round(pres.d / 1000)} km de ${pres.a.nom}` : 'd’un petit aérodrome';
      }
      this.dessinerTrajet();
    };
    this.reunir = () => void reunir();
    void demanderDepart(r.hex, r.indicatif).then((d) => {
      depart = d;
      void reunir();
    });
    void chargerInfos(r.hex, r.indicatif).then((i) => {
      if (this.infosDe !== cle) return;
      this.infos = i;
      void reunir();
      this.entete(r);
      this.q('.photo').hidden = !i.photo;
      if (i.photo) this.q<HTMLAnchorElement>('.photo').href = i.photo;
      if (this.dernier) this.dessinerTout(this.dernier);
    });
  }

  private dessinerTout(r: Releve): void {
    const toutes = sections(r, this.hauteurSol);
    toutes[0][1].splice(1, 0, ['Immatriculation', r.immatriculation], ['Propriétaire', this.infos?.proprietaire ?? r.details.proprietaire], ['Pays', this.infos?.pays ?? null], ['Compagnie', this.infos?.compagnie ?? null]);
    if (this.infos?.modele) toutes[0][1][0][1] = this.infos.modele;
    // Seulement ce que l'avion transmet ; le reste tient en une phrase à la fin.
    const absents: string[] = [];
    const blocs = toutes.flatMap(([titre, lignes]) => {
      const dl = document.createElement('dl');
      for (const [nom, v] of lignes) {
        if (v === null) {
          absents.push(nom.toLowerCase());
          continue;
        }
        const bloc = document.createElement('div');
        if (v.length > 16 || nom.length > 22) bloc.className = 'large';
        bloc.append(Object.assign(document.createElement('dt'), { textContent: nom }), Object.assign(document.createElement('dd'), { textContent: v }));
        dl.append(bloc);
      }
      return dl.childElementCount ? [Object.assign(document.createElement('h3'), { textContent: titre }), dl] : [];
    });
    if (absents.length) blocs.push(Object.assign(document.createElement('p'), { className: 'absents', textContent: `Non transmis par cet avion : ${absents.join(', ')}.` }));
    this.q('.sections').replaceChildren(...blocs);
  }

  /** Le hublot demande un modèle 3D de cet avion. */
  hublot(possible: boolean): void {
    this.q('.hublot-bouton').hidden = !possible;
  }

  /** `revoir` : son chemin est connu. `note` : il est déjà dans le carnet. */
  boutons(revoir: boolean, note: boolean): void {
    this.q('.revoir').hidden = !revoir;
    const b = this.q('.carnet-bouton');
    const texte = note ? '✓ Dans ton carnet' : 'Ajouter au carnet';
    if (b.textContent !== texte) b.textContent = texte;
    b.setAttribute('aria-pressed', String(note));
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
    this.devinee = null;
    this.parcours = null;
  }
}

/** Un avion ralentit pendant ses 60 derniers kilomètres : environ 340 km/h en moyenne. */
export function dureeVol(resteM: number, vitesse: number): number {
  const fin = Math.min(resteM, 60_000);
  return (resteM - fin) / vitesse + fin / Math.min(vitesse, Math.max(80, (vitesse + 70) / 2));
}
