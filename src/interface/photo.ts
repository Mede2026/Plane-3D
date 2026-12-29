import type { Flotte } from '../mouvement/flotte';
import { type Lieu, type Passage, prevoir, situer } from '../mouvement/passages';

const CLE = 'plane3d.lieu';
const POINTS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 1 });
const jour = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
const heure = new Intl.DateTimeFormat('fr-CA', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

export const heureExacte = (ms: number) => heure.format(ms).replace(/\s*(?:h|min)\s*/g, ':').replace(/\s*s$/, '');

/** « 4 min 07 s », « 12 s », « maintenant ». */
export function rebours(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s <= 0) return s > -4 ? 'maintenant' : 'passé';
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/** Panneau « Prochaine photo ». La position reste dans l'appareil : elle n'est envoyée nulle part. */
export class PanneauPhoto {
  lieu: Lieu | null = null;
  passages: Passage[] = [];
  placement = false;
  private corps: HTMLElement;

  constructor(
    private el: HTMLElement,
    private flotte: Flotte,
    private altitude: (l: Lieu) => number,
    private actions: { choisir: (hex: string) => void; fermer: () => void; placer: (actif: boolean) => void; lieu: (l: Lieu) => void; voir: () => void },
  ) {
    try {
      const l = JSON.parse(localStorage.getItem(CLE) ?? 'null');
      if (Number.isFinite(l?.lat) && Number.isFinite(l?.lon)) this.lieu = { lat: l.lat, lon: l.lon };
    } catch {
      /* Rien d'enregistré. */
    }
    el.innerHTML = `
      <header><h2>Prochaine photo</h2>
        <button type="button" class="fermer" aria-label="Fermer"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="corps"></div>
      <p class="note" hidden></p>
      <div class="deux"><button type="button" class="bouton" data-a="gps">Ma position</button><button type="button" class="bouton" data-a="carte">Sur la carte</button></div>`;
    this.corps = el.querySelector('.corps')!;
    el.querySelector<HTMLButtonElement>('.fermer')!.onclick = actions.fermer;
    el.querySelector<HTMLButtonElement>('[data-a=gps]')!.onclick = () => this.gps();
    el.querySelector<HTMLButtonElement>('[data-a=carte]')!.onclick = () => this.activerPlacement(!this.placement);
  }

  ouvrir(): void {
    this.el.hidden = false;
    this.dessiner();
  }
  fermer(): void {
    this.el.hidden = true;
    this.activerPlacement(false);
  }

  private note(texte: string): void {
    const n = this.el.querySelector<HTMLElement>('.note')!;
    n.hidden = !texte;
    n.textContent = texte;
  }

  activerPlacement(actif: boolean): void {
    if (this.placement === actif) return;
    this.placement = actif;
    this.el.querySelector('[data-a=carte]')!.setAttribute('aria-pressed', String(actif));
    this.note(actif ? 'Touche la carte là où tu seras avec ton appareil photo.' : '');
    this.actions.placer(actif);
  }

  private gps(): void {
    if (!navigator.geolocation) return this.note('Ton navigateur ne donne pas la position. Choisis-la sur la carte.');
    this.note('Recherche de ta position…');
    navigator.geolocation.getCurrentPosition(
      (p) => this.fixer({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => this.note('Position refusée ou introuvable. Choisis-la sur la carte.'),
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 },
    );
  }

  fixer(l: Lieu): void {
    this.lieu = l;
    try {
      localStorage.setItem(CLE, JSON.stringify(l));
    } catch {
      /* Navigation privée : la position sera oubliée. */
    }
    this.activerPlacement(false);
    this.note('');
    this.calculer();
    this.actions.lieu(l);
    this.dessiner();
  }

  /** Prédictions à partir des positions les plus récentes, sans le retard d'affichage. */
  calculer(): void {
    const { lieu } = this;
    if (!lieu) return;
    const maintenant = this.flotte.horloge.reel();
    const alt = this.altitude(lieu);
    this.passages = [];
    for (const a of this.flotte.avions.values()) {
      const r = a.traj.dernier;
      if (!r || a.sortant || maintenant - r.instantMs > 20_000) continue;
      const { alt: altMer, virage } = a.traj.actuel;
      const p = altMer === null ? null : prevoir(r, altMer, virage, lieu, alt, maintenant);
      if (p) this.passages.push(p);
    }
    this.passages.sort((a, b) => a.quandMs - b.quandMs);
  }

  de(hex: string): Passage | null {
    return this.passages.find((p) => p.releve.hex === hex) ?? null;
  }

  /** Le prochain passage, celui affiché en grand. */
  get prochain(): Passage | null {
    const maintenant = this.flotte.horloge.reel();
    return this.passages.find((x) => x.quandMs - maintenant > -3000) ?? null;
  }

  dessiner(): void {
    if (this.el.hidden) return;
    const maintenant = this.flotte.horloge.reel();
    if (!this.lieu) {
      this.corps.innerHTML = '<p class="vide">Dis-moi où tu seras. Je te dirai quel avion passe près de toi, à quelle seconde et où regarder.</p>';
      return;
    }
    const [p, ...suite] = this.passages.filter((x) => x.quandMs - maintenant > -3000);
    if (!p) {
      this.corps.innerHTML = '<p class="vide">Aucun avion ne se dirige vers toi dans les 10 prochaines minutes. La liste se met à jour toute seule.</p>';
      return;
    }
    // Garder les mêmes éléments évite de perdre un clic pendant la mise à jour.
    if (!this.corps.querySelector('.passage')) {
      this.corps.innerHTML = `
        <button type="button" class="passage"><span class="nom"></span><b class="rebours"></b><span class="quand"></span></button>
        <p class="ou"></p>
        <button type="button" class="bouton plein voir">Voir où il est</button>
        <dl class="mesures"><div><dt>Regarde vers</dt><dd data-p="dir"></dd></div><div><dt>Hauteur</dt><dd data-p="haut"></dd></div>
          <div><dt>Distance</dt><dd data-p="dist"></dd></div><div><dt>Précision</dt><dd data-p="marge"></dd></div></dl>
        <ul class="suite"></ul>`;
      this.corps.querySelector<HTMLButtonElement>('.voir')!.onclick = () => this.actions.voir();
      this.corps.querySelector<HTMLElement>('.passage')!.title = 'Ouvrir la fiche de l’avion';
      this.corps.onclick = (e) => {
        const hex = (e.target as Element).closest<HTMLElement>('[data-hex]')?.dataset.hex;
        if (hex) this.actions.choisir(hex);
      };
    }
    const q = (s: string) => this.corps.querySelector<HTMLElement>(s)!;
    const nom = (x: Passage) => x.releve.indicatif ?? x.releve.immatriculation ?? x.releve.hex;
    q('.passage').dataset.hex = p.releve.hex;
    q('.passage').classList.toggle('bientot', p.quandMs - maintenant < 30_000);
    q('.nom').textContent = [nom(p), p.releve.type].filter(Boolean).join(' · ');
    q('.rebours').textContent = rebours(p.quandMs - maintenant);
    q('.quand').textContent = `${jour.format(p.quandMs)} à ${heureExacte(p.quandMs)}`;
    const etat = this.flotte.trouver(p.releve.hex)?.etat ?? p.releve;
    const ou = situer(this.lieu, etat);
    q('.ou').textContent = `En ce moment : à ${nb.format(ou.distanceM / 1000)} km de toi, côté ${POINTS[Math.round(ou.directionDeg / 45) % 8]}`;
    q('[data-p=dir]').textContent = `${POINTS[Math.round(p.directionDeg / 45) % 8]} (${Math.round(p.directionDeg)}°)`;
    q('[data-p=haut]').textContent = p.hauteurDeg > 75 ? `${Math.round(p.hauteurDeg)}°, au-dessus` : `${Math.round(p.hauteurDeg)}°`;
    q('[data-p=dist]').textContent = `${nb.format(p.distanceM / 1000)} km`;
    q('[data-p=marge]').textContent = p.margeS > 90 ? `trop tôt${p.enVirage ? ', il tourne' : ''}` : `± ${p.margeS} s${p.enVirage ? ', il tourne' : ''}`;
    const liste = q('.suite');
    const cles = suite.slice(0, 4);
    while (liste.children.length < cles.length) {
      const li = document.createElement('li');
      li.innerHTML = '<button type="button"><span></span><span></span></button>';
      liste.append(li);
    }
    while (liste.children.length > cles.length) liste.lastElementChild!.remove();
    cles.forEach((x, i) => {
      const b = liste.children[i].firstElementChild as HTMLElement;
      b.dataset.hex = x.releve.hex;
      b.children[0].textContent = nom(x);
      b.children[1].textContent = `${heureExacte(x.quandMs)} · ${nb.format(x.distanceM / 1000)} km`;
    });
  }
}
