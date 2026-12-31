import { trouverPosition } from '../donnees/position';
import type { Bulletin } from '../donnees/meteo';
import type { Releve } from '../donnees/types';
import { RAD, borner, ecart, normaliser } from '../mouvement/angles';
import type { Flotte } from '../mouvement/flotte';
import type { Lieu } from '../mouvement/passages';
import { soleil } from '../mouvement/soleil';
import { metresVersPieds, msVersKmh } from '../mouvement/unites';
import { type Axes, type Vec, type Vu, avancer, cote, ecartBoussole, projeter, regard, regardLibre, vers, versAngles } from '../mouvement/viser';

/** Champ de vision du grand côté de l'image d'une caméra arrière d'iPhone ou d'iPad, en degrés. */
const CHAMP = 62;
/** Au-delà, un avion est trop petit pour être vu à l'oeil. */
const LOIN_M = 90_000;
const NOMS_MAX = 18;
const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 1 });
const entier = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 });
const nom = (r: Releve) => r.indicatif ?? r.immatriculation ?? r.hex.toUpperCase();
const km = (m: number) => `${m < 10_000 ? nb.format(m / 1000) : entier.format(m / 1000)} km`;

type AvecBoussole = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number };
type AvecPermission = { requestPermission?: () => Promise<string> };

export interface OptionsViseur {
  flotte: Flotte;
  lieu: () => Lieu | null;
  retenir: (l: Lieu) => void;
  altitude: (l: Lieu) => number;
  /** Nord vrai moins nord magnétique, en degrés. */
  declinaison: () => number;
  bulletin: (l: Lieu) => Bulletin | null;
  auCarnet: (hex: string) => boolean;
  ajouter: (r: Releve) => void;
  voir: (hex: string) => void;
  fermer: () => void;
}

interface Cible { hex: string; r: Releve; vu: Vu; alt: number; vitesse: number; cache: boolean }

/** Viser le ciel : l'image de la caméra, avec le nom de chaque avion à sa vraie place. Rien n'est envoyé. */
export class Viseur {
  private flux: MediaStream | null = null;
  private capteur: { alpha: number; beta: number; gamma: number } | null = null;
  /** Correction du nord, en degrés. `null` tant que la boussole n'a pas parlé. */
  private tour: number | null = null;
  /** La personne a aligné elle-même : la boussole ne touche plus à rien. */
  private manuel = false;
  private boussoleFaible = false;
  private libre = { direction: 0, hauteur: 22 };
  private choisi: string | null = null;
  private avant = 0;
  private derniere = 0;
  private image = 0;
  private ouvert = false;
  private noms = new Map<string, HTMLButtonElement>();
  private reperes = new Map<string, HTMLElement>();
  private veille: { release: () => Promise<void> } | null = null;
  private absolu = false;
  private refuse = false;
  private debut = 0;

  constructor(private el: HTMLElement, private o: OptionsViseur) {
    el.innerHTML = `
      <video playsinline muted autoplay aria-hidden="true"></video><canvas aria-hidden="true"></canvas>
      <div class="ciel-noms"></div>
      <div class="fleche" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 4 9 8-9 8"/></svg><span></span></div>
      <p class="verre etat" role="status"></p>
      <button type="button" class="verre bouton rond quitter" aria-label="Fermer"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      <button type="button" class="verre bouton recaler" hidden>Reprendre la boussole</button>
      <article class="verre cible" hidden><header><h2></h2><p></p></header><dl class="mesures"><div><dt>Distance</dt><dd data-m="d"></dd></div><div><dt>Altitude</dt><dd data-m="a"></dd></div><div><dt>Vitesse</dt><dd data-m="v"></dd></div></dl>
        <p class="nuage" hidden>Des nuages le cachent probablement.</p>
        <div class="deux"><button type="button" class="bouton or" data-a="carnet"></button><button type="button" class="bouton" data-a="voir">Voir en 3D</button></div></article>
      <section class="verre depart"><h2>Viser le ciel</h2>
        <p>Pointe ton appareil vers un avion : son nom s’affiche dessus.</p>
        <ul><li>L’image de la caméra et ta position restent dans ton appareil.</li><li>Si les noms sont décalés, glisse le doigt pour les replacer sur les avions.</li><li>Ne regarde jamais le Soleil directement.</li></ul>
        <button type="button" class="bouton or commencer">Commencer</button><button type="button" class="bouton annuler">Annuler</button></section>`;
    this.q<HTMLButtonElement>('.quitter').onclick = this.q<HTMLButtonElement>('.annuler').onclick = () => o.fermer();
    this.q<HTMLButtonElement>('.commencer').onclick = () => void this.commencer();
    this.q<HTMLButtonElement>('.recaler').onclick = () => {
      this.manuel = false;
      this.tour = null;
    };
    this.q<HTMLButtonElement>('[data-a=voir]').onclick = () => this.choisi && o.voir(this.choisi);
    this.q<HTMLButtonElement>('[data-a=carnet]').onclick = () => {
      const r = this.choisi && o.flotte.trouver(this.choisi)?.traj.dernier;
      if (r) o.ajouter(r);
    };
    let doigt: { id: number; x: number; y: number; bouge: number } | null = null;
    el.addEventListener('pointerdown', (e) => {
      if (!(e.target as Element).closest('button, .cible, .depart')) doigt = { id: e.pointerId, x: e.clientX, y: e.clientY, bouge: 0 };
    });
    el.addEventListener('pointermove', (e) => {
      if (!doigt || e.pointerId !== doigt.id) return;
      const [dx, dy] = [e.clientX - doigt.x, e.clientY - doigt.y];
      doigt = { ...doigt, x: e.clientX, y: e.clientY, bouge: doigt.bouge + Math.hypot(dx, dy) };
      if (doigt.bouge > 8) this.glisser(dx, dy);
    });
    for (const n of ['pointerup', 'pointercancel'] as const) {
      el.addEventListener(n, () => {
        if (doigt && doigt.bouge <= 8 && n === 'pointerup') this.choisi = null;
        doigt = null;
      });
    }
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }

  get actif(): boolean {
    return this.ouvert;
  }

  ouvrir(hex: string | null): void {
    this.el.hidden = false;
    this.ouvert = true;
    this.choisi = hex;
    this.el.classList.remove('en-marche');
    this.q('.depart').hidden = false;
    this.q('.etat').textContent = '';
  }

  /** Les permissions d'iOS se demandent directement dans le toucher, avant toute attente. */
  private async commencer(): Promise<void> {
    this.q('.depart').hidden = true;
    this.el.classList.add('en-marche');
    this.debut = performance.now();
    const demande = (globalThis.DeviceOrientationEvent as unknown as AvecPermission | undefined)?.requestPermission;
    const mouvement = demande ? demande.call(DeviceOrientationEvent).catch(() => 'denied') : Promise.resolve('granted');
    const camera = navigator.mediaDevices?.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } } })
      .catch(() => null) ?? Promise.resolve(null);
    const place = trouverPosition().then((p) => this.o.retenir({ lat: p.lat, lon: p.lon })).catch((e: Error) => {
      if (!this.o.lieu()) this.dire(e.message);
    });
    this.avant = performance.now();
    this.boucler();
    const permis = (await mouvement) === 'granted';
    this.refuse = !permis;
    if (permis && this.ouvert) {
      addEventListener('deviceorientation', this.tourner);
      addEventListener('deviceorientationabsolute' as 'deviceorientation', this.tourner);
    }
    const flux = await camera;
    // Fermé pendant la question : la caméra ne doit pas rester allumée.
    if (!this.ouvert) return flux?.getTracks().forEach((t) => t.stop());
    this.flux = flux;
    const v = this.q<HTMLVideoElement>('video');
    v.srcObject = flux;
    if (flux) await v.play().catch(() => {});
    this.veille = await (navigator as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').catch(() => null) ?? null;
    if (!this.ouvert) void this.veille?.release();
    await place;
  }

  fermer(): void {
    if (!this.ouvert) return;
    this.ouvert = false;
    this.el.hidden = true;
    cancelAnimationFrame(this.image);
    removeEventListener('deviceorientation', this.tourner);
    removeEventListener('deviceorientationabsolute' as 'deviceorientation', this.tourner);
    this.flux?.getTracks().forEach((t) => t.stop());
    this.flux = null;
    this.q<HTMLVideoElement>('video').srcObject = null;
    void this.veille?.release().catch(() => {});
    this.veille = this.capteur = this.tour = null;
    this.manuel = this.absolu = this.boussoleFaible = false;
    for (const l of [this.noms, this.reperes]) {
      for (const n of l.values()) n.remove();
      l.clear();
    }
    this.message = '';
  }

  private tourner = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const { webkitCompassHeading: cap, webkitCompassAccuracy: marge } = e as AvecBoussole;
    const absolu = e.type === 'deviceorientationabsolute' || (e.absolute && cap === undefined);
    // Android envoie deux séries : on garde celle qui connaît le nord.
    if (this.absolu && !absolu) return;
    this.absolu ||= absolu;
    this.capteur = { alpha: e.alpha, beta: e.beta, gamma: e.gamma };
    this.boussoleFaible = marge !== undefined && (marge < 0 || marge > 35);
    if (this.manuel) return;
    const nord = this.o.declinaison();
    const but = absolu ? nord : cap === undefined || (marge ?? 0) < 0 ? null : ecartBoussole(e.alpha, e.beta, e.gamma, normaliser(cap + nord));
    if (but === null) return;
    // Le gyroscope est précis mais dérive ; la boussole est juste mais tremble. On suit la boussole lentement.
    if (this.tour === null) this.tour = but;
    else {
      const de = ecart(this.tour, but);
      this.tour += de * (Math.abs(de) > 25 ? 0.05 : 0.012);
    }
  };

  /** Le doigt replace les noms sur les avions, ou tourne la vue sans capteur. */
  private glisser(dx: number, dy: number): void {
    const parPixel = 1 / (this.focale() * RAD);
    if (this.capteur) {
      const { haut } = this.axes();
      // Appareil penché : c'est le mouvement le long de l'horizon qui compte.
      const roulis = Math.atan2(this.axes().droite[2], haut[2]);
      this.tour = (this.tour ?? 0) - (dx * Math.cos(roulis) + dy * Math.sin(roulis)) * parPixel;
      this.manuel = true;
    } else {
      this.libre.direction = normaliser(this.libre.direction - dx * parPixel);
      this.libre.hauteur = borner(this.libre.hauteur + dy * parPixel, -20, 88);
    }
  }

  /** Focale en pixels de l'écran, selon la façon dont l'image de la caméra le remplit. */
  private focale(): number {
    const { videoWidth: l, videoHeight: h } = this.q<HTMLVideoElement>('video');
    const k = l ? Math.max(innerWidth / l, innerHeight / h) * Math.max(l, h) : Math.max(innerWidth, innerHeight);
    return k / 2 / Math.tan((CHAMP / 2) * RAD);
  }

  private axes(): Axes {
    const { capteur: c } = this;
    if (!c) return regardLibre(this.libre.direction, this.libre.hauteur);
    const ecran = typeof window.orientation === 'number' ? window.orientation : (screen.orientation?.angle ?? 0);
    return regard(c.alpha, c.beta, c.gamma, ecran, this.tour ?? 0);
  }

  private message = '';
  private dire(t: string): void {
    this.message = t;
  }

  private boucler = (): void => {
    if (!this.ouvert) return;
    this.image = requestAnimationFrame(this.boucler);
    const t = performance.now();
    this.o.flotte.avancer(Math.min(0.25, (t - this.avant) / 1000));
    this.avant = t;
    this.dessiner(t);
  };

  private cibles(ici: Lieu & { alt: number }): Cible[] {
    const { flotte } = this.o;
    const rendu = flotte.horloge.rendu();
    // L'affichage a quelques secondes de retard : le vrai avion est déjà plus loin.
    const s = rendu === null ? 0 : borner((flotte.horloge.reel() - rendu) / 1000, 0, 20);
    const b = this.o.bulletin(ici);
    const l: Cible[] = [];
    for (const a of flotte.avions.values()) {
      const { etat: e } = a;
      if (!e || !e.visible || a.sortant || e.sol > 0.5) continue;
      const p = avancer(e, s, a.traj.actuel.virage);
      const vu = vers(ici, p);
      if (vu.distanceM > LOIN_M && a.hex !== this.choisi) continue;
      if (vu.hauteurDeg < 0 && a.hex !== this.choisi) continue;
      l.push({ hex: a.hex, r: e.releve, vu, alt: p.alt, vitesse: e.vitesse, cache: b?.plafondM != null && p.alt - ici.alt > b.plafondM + 150 });
    }
    return l.sort((x, y) => Number(y.hex === this.choisi) - Number(x.hex === this.choisi) || x.vu.distanceM - y.vu.distanceM);
  }

  private dessiner(t: number): void {
    const axes = this.axes();
    const f = this.focale();
    this.fond(axes, f);
    const [cx, cy] = [innerWidth / 2, innerHeight / 2];
    const lieu = this.o.lieu();
    const pret = lieu !== null && (this.capteur === null || this.tour !== null);
    const ici = lieu && { ...lieu, alt: this.o.altitude(lieu) + 1.6 };
    const cibles = ici ? this.cibles(ici) : [];

    // Points cardinaux et Soleil : ils aident à vérifier l'alignement.
    const reperes: [string, string, Vec][] = POINTS.map((p, i) => [p, p, versAngles(i * 45, 0)]);
    if (ici) {
      const s = soleil(this.o.flotte.horloge.reel(), ici.lat, ici.lon);
      if (s.hauteur > 0) reperes.push(['soleil', 'Soleil', versAngles(s.azimut, s.hauteur)]);
    }
    const restes = new Set(this.reperes.keys());
    for (const [cle, texte, v] of reperes) {
      const p = pret || !this.capteur ? projeter(v, axes, f) : null;
      if (!p || Math.abs(p.x) > cx + 40 || Math.abs(p.y) > cy + 40) continue;
      restes.delete(cle);
      let el = this.reperes.get(cle);
      if (!el) {
        el = Object.assign(document.createElement('span'), { className: `repere${cle === 'soleil' ? ' astre' : ''}`, textContent: texte });
        this.reperes.set(cle, el);
        this.q('.ciel-noms').append(el);
      }
      el.style.transform = `translate(${(cx + p.x).toFixed(1)}px, ${(cy + p.y).toFixed(1)}px)`;
    }
    for (const c of restes) {
      this.reperes.get(c)!.remove();
      this.reperes.delete(c);
    }

    const partis = new Set(this.noms.keys());
    const places: { x: number; y: number }[] = [];
    if (pret) {
      for (const c of cibles) {
        const p = projeter(c.vu.vers, axes, f);
        if (!p || Math.abs(p.x) > cx + 20 || Math.abs(p.y) > cy + 20) continue;
        partis.delete(c.hex);
        const [x, y] = [cx + p.x, cy + p.y];
        // Deux noms l'un sur l'autre sont illisibles : le plus proche garde le sien, l'autre garde son point.
        const seul = places.length < NOMS_MAX && !places.some((q) => Math.abs(q.x - x) < 128 && Math.abs(q.y - y) < 46);
        if (seul) places.push({ x, y });
        this.nommer(c, x, y, seul);
      }
    }
    for (const h of partis) {
      this.noms.get(h)!.remove();
      this.noms.delete(h);
    }

    // Une flèche mène vers l'avion choisi, ou vers le plus proche si l'image est vide.
    const but = pret ? cibles.find((c) => c.hex === this.choisi && !this.noms.has(c.hex)) ?? (this.noms.size || this.choisi ? null : cibles[0]) : null;
    const fleche = this.q('.fleche');
    fleche.hidden = !but;
    if (but) {
      const a = cote(but.vu.vers, axes);
      const rayon = Math.min(cx, cy) - 74;
      fleche.style.transform = `translate(${cx + Math.cos(a * RAD) * rayon}px, ${cy + Math.sin(a * RAD) * rayon}px)`;
      fleche.querySelector('svg')!.style.transform = `rotate(${a}deg)`;
      this.ecrire(fleche.querySelector('span')!, `${nom(but.r)} · ${km(but.vu.distanceM)}`);
    }
    if (t - this.derniere < 200) return;
    this.derniere = t;
    this.q('.recaler').hidden = !this.manuel;
    const n = cibles.length;
    this.ecrire(this.q('.etat'), this.message && !lieu ? this.message
      : !lieu ? 'Recherche de ta position…'
      : !pret ? (t - this.debut > 6000 ? 'Pas de boussole : glisse le doigt pour aligner.' : 'Tiens ton appareil droit devant toi un instant…')
      : this.boussoleFaible && !this.manuel ? 'Boussole imprécise : bouge l’appareil en forme de 8, ou glisse le doigt.'
      : this.refuse ? 'Accès au mouvement refusé. Recharge la page pour le permettre, ou glisse le doigt.'
      : !this.capteur ? `Glisse pour regarder autour · ${n} avion${n > 1 ? 's' : ''}`
      : n ? `${n} avion${n > 1 ? 's' : ''} dans le ciel autour de toi` : 'Aucun avion autour de toi en ce moment');
    const c = cibles.find((x) => x.hex === this.choisi);
    this.q('.cible').hidden = !c;
    this.el.classList.toggle('avec-cible', Boolean(c));
    if (!c) return;
    this.ecrire(this.q('.cible h2'), nom(c.r));
    this.ecrire(this.q('.cible header p'), [c.r.description ?? c.r.type, c.r.immatriculation].filter(Boolean).join(' · '));
    this.ecrire(this.q('[data-m=d]'), km(c.vu.distanceM));
    this.ecrire(this.q('[data-m=a]'), `${entier.format(Math.round(metresVersPieds(c.alt) / 100) * 100)} pi`);
    this.ecrire(this.q('[data-m=v]'), `${Math.round(msVersKmh(c.vitesse))} km/h`);
    this.q('.nuage').hidden = !c.cache;
    const deja = this.o.auCarnet(c.hex);
    const b = this.q<HTMLButtonElement>('[data-a=carnet]');
    this.ecrire(b, deja ? '✓ Dans ton carnet' : 'Je l’ai vu !');
    b.disabled = deja;
  }

  private ecrire(el: Element, t: string): void {
    if (el.textContent !== t) el.textContent = t;
  }

  private nommer(c: Cible, x: number, y: number, seul: boolean): void {
    let b = this.noms.get(c.hex);
    if (!b) {
      b = Object.assign(document.createElement('button'), { type: 'button', className: 'nom-avion' });
      b.append(document.createElement('i'), document.createElement('b'), document.createElement('span'));
      b.onclick = () => (this.choisi = c.hex);
      this.noms.set(c.hex, b);
      this.q('.ciel-noms').append(b);
    }
    b.classList.toggle('seul', !seul);
    b.classList.toggle('voile', c.cache);
    b.classList.toggle('choisi', c.hex === this.choisi);
    b.classList.toggle('a-gauche', x > innerWidth - 130);
    this.ecrire(b.children[1], nom(c.r));
    this.ecrire(b.children[2], [c.r.type, km(c.vu.distanceM)].filter(Boolean).join(' · '));
    b.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  /** Ligne d'horizon. Sans caméra, un ciel dessiné prend sa place. */
  private fond(axes: Axes, f: number): void {
    const toile = this.q<HTMLCanvasElement>('canvas');
    const [l, h] = [innerWidth, innerHeight];
    if (toile.width !== l || toile.height !== h) [toile.width, toile.height] = [l, h];
    const ctx = toile.getContext('2d')!;
    const camera = Boolean(this.flux);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, l, h);
    ctx.translate(l / 2, h / 2);
    ctx.rotate(Math.atan2(axes.droite[2], axes.haut[2]));
    const pente = Math.hypot(axes.droite[2], axes.haut[2]);
    const y = pente < 0.02 ? 1e5 * Math.sign(axes.avant[2]) : borner((axes.avant[2] / pente) * f, -1e5, 1e5);
    const r = l + h;
    if (!camera) {
      const d = ctx.createLinearGradient(0, y - f * 1.4, 0, y);
      d.addColorStop(0, '#0d3a66');
      d.addColorStop(0.7, '#3f86bd');
      d.addColorStop(1, '#a9cfe6');
      ctx.fillStyle = d;
      ctx.fillRect(-r, -r, 2 * r, 2 * r);
      ctx.fillStyle = '#16241f';
      if (y < r) ctx.fillRect(-r, y, 2 * r, r + Math.abs(y) + r);
    }
    ctx.fillStyle = 'rgb(255 255 255 / 0.55)';
    ctx.fillRect(-r, y - 0.75, 2 * r, 1.5);
  }
}
