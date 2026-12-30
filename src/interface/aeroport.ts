import type { Visuel } from '../carte/avions';
import type { Endroit } from '../donnees/lieux';
import { type Bulletin, resumer } from '../donnees/meteo';
import { type Parcours, Trajets } from '../donnees/departs';
import { chargerTrajets, distanceSphere } from '../donnees/infos';
import { type Place, enService, placePhoto } from '../mouvement/service';
import { ecart } from '../mouvement/angles';
import type { Journal, Vol } from '../mouvement/journal';
import type { Pistes } from '../mouvement/pistes';
import type { Releve } from '../donnees/types';
import { decrire, retards } from '../donnees/retards';
import { dureeVol } from './fiche';
import { heureExacte } from './photo';
import { metresVersPieds } from '../mouvement/unites';

const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 });
export interface Arrivee { hex: string; heure: string; nom: string; de: string }
export interface Ligne { v: Visuel; trajet: Parcours | null; distanceM: number; vol: Vol }
export interface Groupes { sol: Ligne[]; arrivees: Ligne[]; departs: Ligne[] }
const RECENT = 30 * 60_000;
/** Endroits publics connus pour regarder les avions. */
const CONSEILS: Record<string, string> = {
  YUL: ' Le parc Jacques-de-Lesseps, à Dorval, est fait pour ça : il est à côté des pistes 06R et 24L.',
};

/** Range les avions autour d'un aéroport : ceux qui arrivent, ceux qui partent, ceux qui sont au sol. */
export function trier(a: Endroit, visuels: Iterable<Visuel>, pistes: Pistes, trajetDe: (r: Releve, douteux?: (p: Parcours) => boolean) => Parcours | null, journal: Journal, maintenant: number): Groupes {
  const g: Groupes = { sol: [], arrivees: [], departs: [] };
  const seuils = new Set(pistes.autour(a.lat, a.lon, 7_000));
  const alt = [...seuils][0]?.alt ?? 0;
  const ici = (x: { lat: number; lon: number }) => distanceSphere(a.lat, a.lon, x.lat, x.lon) < 9_000;
  // Les plus proches d'abord : leurs trajets sont cherchés en premier.
  const proches = [...visuels]
    .filter((v) => v.avion.etat && !v.avion.sortant && v.avion.opacite >= 0.2)
    .map((v) => ({ v, d: distanceSphere(a.lat, a.lon, v.avion.etat!.lat, v.avion.etat!.lon) }))
    .filter((x) => x.d < 400_000)
    .sort((x, y) => x.d - y.d);
  for (const { v, d } of proches) {
    const e = v.avion.etat!;
    const r = e.releve;
    const vol = journal.de(r.hex);
    if (e.sol > 0.5) {
      if (d > 7_000) continue;
      // Au sol ici : son trajet doit commencer ou finir ici.
      const l = { v, trajet: trajetDe(r, (p) => !(p.de && ici(p.de)) && !(p.a && ici(p.a))), distanceM: d, vol };
      g.sol.push(l);
      if (vol.atterri && maintenant - vol.atterri < RECENT) g.arrivees.push(l);
      continue;
    }
    const h = e.alt - alt;
    const parti = vol.decolle && maintenant - vol.decolle < RECENT;
    if (fuit(a, e)) {
      if (!(parti || (e.vz > 2 && d < 40_000 && h < 5_000))) continue;
      const trajet = trajetDe(r, (p) => d < 25_000 && h < 3_500 && !(p.de && ici(p.de)));
      // Il a pu décoller d'un aéroport voisin.
      if (trajet?.de ? ici(trajet.de) : d < 25_000 && h < 3_500) g.departs.push({ v, trajet, distanceM: d, vol });
      continue;
    }
    const p = e.vz < 1 && h < 3_000 && d < 45_000 ? pistes.finale(r, e.alt) : null;
    if (p && !seuils.has(p)) continue;
    // Les bases de trajets sont consultées seulement pour les avions qui peuvent arriver ici bientôt.
    if (!p && e.vz > 2) continue;
    const trajet = trajetDe(r, (x) => Boolean(p) && !(x.a && ici(x.a)));
    const pourIci = Boolean(trajet?.a && ici(trajet.a));
    // Aligné sur une piste d'ici alors que la base dit ailleurs : seul un départ observé est gardé.
    if (p || pourIci) g.arrivees.push({ v, trajet: pourIci || trajet?.vu ? trajet : null, distanceM: d, vol });
  }
  g.arrivees.sort((x, y) => Number(Boolean(x.vol.atterri)) - Number(Boolean(y.vol.atterri)) || x.distanceM - y.distanceM);
  g.departs.sort((x, y) => x.distanceM - y.distanceM);
  g.sol.sort((x, y) => y.v.avion.etat!.vitesse - x.v.avion.etat!.vitesse);
  return g;
}

function fuit(a: Endroit, e: { lat: number; lon: number; route: number }): boolean {
  const cap = (Math.atan2(ecart(a.lon, e.lon) * Math.cos((a.lat * Math.PI) / 180), e.lat - a.lat) * 180) / Math.PI;
  return Math.abs(ecart(cap, e.route)) < 100;
}

/** Fiche d'aéroport : météo, pistes en service, avions au sol, arrivées et départs. */
export class PanneauAeroport {
  aeroport: Endroit | null = null;
  private trajets = new Trajets(chargerTrajets);
  private prochain = 0;
  private place: Place | null = null;

  constructor(
    private el: HTMLElement,
    private pistes: Pistes,
    private journal: Journal,
    private decolles: ReadonlyMap<string, { lat: number; lon: number }>,
    private actions: { fermer: () => void; choisir: (hex: string) => void; voir: (a: Endroit) => void; placer: (l: { lat: number; lon: number }) => void },
  ) {
    el.innerHTML = `
      <header><div><h2></h2><p class="modele"></p></div>
        <button type="button" class="fermer" aria-label="Fermer"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <p class="temps"></p>
      <p class="retards" hidden></p>
      <div class="service" hidden><b></b><p></p><button type="button" class="bouton placer">Me placer là</button></div>
      <button type="button" class="bouton plein voir">Voir l’aéroport de près</button>
      <div class="listes"></div>`;
    el.querySelector<HTMLButtonElement>('.fermer')!.onclick = actions.fermer;
    el.querySelector<HTMLButtonElement>('.voir')!.onclick = () => this.aeroport && actions.voir(this.aeroport);
    el.querySelector<HTMLButtonElement>('.placer')!.onclick = () => this.place && actions.placer(this.place);
    el.addEventListener('click', (e) => {
      const hex = (e.target as Element).closest<HTMLElement>('[data-hex]')?.dataset.hex;
      if (hex) this.actions.choisir(hex);
    });
  }

  ouvrir(a: Endroit): void {
    this.aeroport = a;
    this.prochain = 0;
    this.place = null;
    this.el.hidden = false;
    this.el.scrollTop = 0;
  }

  fermer(): void {
    this.aeroport = null;
    this.el.hidden = true;
  }

  /** Prochaines arrivées, pour l'accueil. */
  prochaines(a: Endroit, visuels: Iterable<Visuel>, maintenant: number): Arrivee[] {
    const { arrivees } = trier(a, visuels, this.pistes, (r, f) => this.trajets.demander({ ...r, decolle: this.decolles.get(r.hex) }, f), this.journal, maintenant);
    return arrivees.filter((l) => !l.vol.atterri).map((l) => ({ hex: l.v.avion.hex, heure: heureArrivee(l, maintenant), nom: nom(l), de: de(l.trajet) }));
  }

  dessiner(visuels: Iterable<Visuel>, bulletin: Bulletin | null, maintenant: number): void {
    const a = this.aeroport;
    // Une fois par seconde suffit pour un tableau.
    const t = performance.now();
    if (!a || t < this.prochain) return;
    this.prochain = t + 1000;
    const q = (s: string) => this.el.querySelector<HTMLElement>(s)!;
    const ecrire = (el: HTMLElement, t: string) => el.textContent !== t && (el.textContent = t);
    ecrire(q('h2'), `${a.code} · ${a.nom}`);
    const seuils = this.pistes.autour(a.lat, a.lon, 7_000);
    ecrire(q('.modele'), [a.pays, seuils[0] && `altitude ${nb.format(seuils[0].alt)} m`].filter(Boolean).join(' · '));
    ecrire(q('.temps'), bulletin ? resumer(bulletin) : 'Météo non disponible pour cet aéroport.');

    const vent = bulletin && { de: bulletin.ventDe, kt: bulletin.ventKt };
    const sert = enService(this.pistes, a, maintenant, vent);
    q('.service').hidden = !sert;
    if (sert) {
      const p = placePhoto(sert.piste, maintenant);
      // La place suit le Soleil sans changer à chaque seconde.
      if (!this.place || distanceSphere(this.place.lat, this.place.lon, p.lat, p.lon) > 50) this.place = p;
      ecrire(q('.service b'), `${sert.vus ? 'Atterrissages' : 'Atterrissages probables'} : piste ${sert.piste.nom}`);
      ecrire(q('.service p'), `${sert.vus ? `${sert.vus} avion${sert.vus > 1 ? 's' : ''} vu${sert.vus > 1 ? 's' : ''} depuis 25 minutes.` : 'D’après le vent.'} Pour la photo : environ 1 km avant la piste, ils passent à ${p.hauteurM} m de haut${p.soleilDansLeDos ? ', Soleil dans le dos' : ''}. Choisis un endroit public près de là.${CONSEILS[a.code] ?? ''}`);
    }

    const r = retards(a.code).map(decrire).join(' ');
    q('.retards').hidden = !r;
    ecrire(q('.retards'), r);

    const g = trier(a, visuels, this.pistes, (x, f) => this.trajets.demander({ ...x, decolle: this.decolles.get(x.hex) }, f), this.journal, maintenant);
    const pistes = seuils
      .map((s) => ({ s, n: this.pistes.utilisee(s, maintenant) }))
      .sort((x, y) => y.n - x.n || x.s.nom.localeCompare(y.s.nom));
    const arrivee = (l: Ligne): string[] => {
      const e = l.v.avion.etat!;
      const heure = heureArrivee(l, maintenant);
      return l.vol.atterri
        ? [nom(l), `atterri ${heure}`, de(l.trajet), e.vitesse > 2 ? 'roule' : 'arrêté']
        : [nom(l), `prévu ${heure}`, de(l.trajet), `${nb.format(l.distanceM / 1000)} km · ${pi(e.alt)}`];
    };
    const depart = (l: Ligne): string[] => {
      const e = l.v.avion.etat!;
      return [nom(l), l.vol.decolle ? `décollé ${hm(l.vol.decolle)}` : 'en montée', vers(l.trajet), `${nb.format(l.distanceM / 1000)} km · ${pi(e.alt)}`];
    };
    const auSol = (l: Ligne): string[] => {
      const { vitesse } = l.v.avion.etat!;
      const part = l.trajet?.de && distanceSphere(a.lat, a.lon, l.trajet.de.lat, l.trajet.de.lon) < 9_000;
      return [nom(l), vitesse > 30 ? 'sur la piste' : vitesse > 2 ? 'roule' : 'arrêté', l.vol.atterri ? `atterri à ${hm(l.vol.atterri)}` : part && l.trajet?.a ? vers(l.trajet) : l.trajet?.de && !part ? de(l.trajet) : '', ''];
    };
    const vols = (l: Ligne[], f: (x: Ligne) => string[]): [string[], string?][] => l.slice(0, 40).map((x) => [f(x), x.v.avion.hex]);
    const lignes: [string, [string[], string?][], string][] = [
      [`Arrivées (${g.arrivees.length})`, vols(g.arrivees, arrivee), 'Aucune arrivée captée en ce moment.'],
      [`Départs (${g.departs.length})`, vols(g.departs, depart), 'Aucun départ capté en ce moment.'],
      [`Au sol (${g.sol.length})`, vols(g.sol, auSol), 'Aucun avion capté au sol. Il faut l’antenne d’un bénévole tout près de l’aéroport, et beaucoup d’avions stationnés éteignent leur émetteur.'],
      ['Pistes en service', pistes.filter((p) => p.n).map(({ s, n }) => [[`Piste ${s.nom}`, `${n} arrivée${n > 1 ? 's' : ''} récente${n > 1 ? 's' : ''}`]]), 'Aucune arrivée vue depuis que la page est ouverte.'],
      ['Toutes les pistes', pistes.filter((p) => p.s.cap < 180).map(({ s }) => [[`${s.nom} / ${opposee(s.nom)}`, `${nb.format(s.longueur)} m × ${s.largeur} m`]]), 'Pistes inconnues.'],
    ];
    const cle = JSON.stringify(lignes);
    if (cle === this.el.dataset.cle) return;
    this.el.dataset.cle = cle;
    q('.listes').replaceChildren(...lignes.flatMap(([titre, l, vide]) => {
      const h = Object.assign(document.createElement('h3'), { textContent: titre });
      if (!l.length) return [h, Object.assign(document.createElement('p'), { className: 'vide', textContent: vide })];
      const ul = document.createElement('ul');
      ul.className = 'suite';
      for (const [textes, hex] of l) {
        const li = document.createElement('li');
        const b = document.createElement(hex ? 'button' : 'div');
        if (hex) b.dataset.hex = hex;
        if (hex) b.className = 'vol';
        textes.forEach((t, i) => b.append(Object.assign(document.createElement(i < 2 ? 'span' : 'small'), { textContent: t })));
        li.append(b);
        ul.append(li);
      }
      return [h, ul];
    }));
  }
}

const hm = (ms: number) => heureExacte(ms).slice(0, 5);
const nom = ({ v }: Ligne) => {
  const x = v.avion.etat!.releve;
  return [x.indicatif ?? x.immatriculation ?? x.hex.toUpperCase(), x.type].filter(Boolean).join(' · ');
};
const vers = (t: Parcours | null) => (t?.a ? `vers ${t.a.ville} (${t.a.code})` : 'destination non publiée');
const de = (t: Parcours | null) => (t?.de ? `de ${t.de.ville} (${t.de.code})` : 'provenance non captée');

function heureArrivee(l: Ligne, maintenant: number): string {
  if (l.vol.atterri) return `${l.vol.estime ? '≈ ' : ''}${hm(l.vol.atterri)}`;
  // Un avion fait toujours un petit détour pour s'aligner avec la piste.
  const reste = l.distanceM * 1.06 + Math.min(12_000, l.distanceM * 0.2);
  return hm(maintenant + dureeVol(reste, Math.max(60, l.v.avion.etat!.vitesse)) * 1000);
}

const pi = (alt: number) => `${nb.format(Math.round(metresVersPieds(alt) / 100) * 100)} pi`;
const COTES: Record<string, string> = { L: 'R', R: 'L' };
/** Nom de la même piste dans l'autre sens : 24R → 06L. */
export function opposee(nom: string): string {
  const m = /^(\d{1,2})([LRC]?)$/.exec(nom);
  if (!m) return '?';
  return String(((Number(m[1]) + 17) % 36) + 1).padStart(2, '0') + (COTES[m[2]] ?? m[2]);
}
