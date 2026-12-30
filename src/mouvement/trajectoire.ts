// Le coeur de la fluidité : transforme des points reçus aux 2 secondes en mouvement continu.
import type { Releve } from '../donnees/types';
import { type Approche, altPiste, relatif, surAxe } from './pistes';
import { RAD, borner, adoucir, ecart, melanger, melangerAngles, normaliser } from './angles';

const G = 9.81;
const M_PAR_DEG = 111_195;
/** Durée de prolongation (ms) sans nouvelle donnée, puis l'avion disparaît. */
const PROLONGE_VOL = 12_000;
/** Au sol, un avion éteint souvent son transpondeur : il reste à sa dernière place connue. */
const PROLONGE_ROULAGE = 180_000;
const PROLONGE_ARRET = 20 * 60_000;
/** Vitesse en fin de freinage (m/s), freinage normal (m/s²), et temps d'attente après (s). */
const V_ROULAGE = 8;
const FREINAGE = 1.9;
const ATTENTE_PISTE = 20;
/** L'avion vise ce point après le seuil ; avec l'arrondi, il touche 190 m plus loin. */
const VISE = 150;
const ARRONDI = 10;
/** Avant le premier point, on recule un peu pour afficher l'avion dès son arrivée. */
const RECUL = 7_000;
const TROU_MAX = 25_000;
const CONSERVE = 60_000;
const TAU_CORRECTION = 1_500;
/** Une grosse correction se fait plus lentement : au plus cette part de la vitesse, donc l'avion ne recule jamais. */
const PART_CORRECTION = 0.35;
/** Une position plus vieille que ce que dit son heure, d'au moins ce temps (s), est remise à sa vraie place. */
const RETARD_POINT = 0.8;
/** Retard ajouté aux avions mal captés : on attend le point suivant au lieu d'inventer la suite. */
const EXTRA_MAX = 11_000;

interface Point {
  t: number;
  lat: number;
  lon: number;
  /** Mètres au-dessus du niveau de la mer, `null` au sol. */
  alt: number | null;
  sol: boolean;
  v: number;
  route: number;
  cap: number;
  vz: number;
  roulis: number | null;
  /** Piste où il arrive ou freine : sert à continuer l'atterrissage si le signal se perd. */
  piste: Approche | null;
  releve: Releve;
}

export interface Etat {
  /** Altitude-pression à cet instant, en mètres. */
  pression: number | null;
  /** Montée à cet instant, en m/s. */
  vz: number;
  lat: number;
  lon: number;
  /** Mètres au-dessus de la mer. Sans valeur utile quand `sol` = 1. */
  alt: number;
  /** 0 = en vol, 1 = au sol, entre les deux = transition. */
  sol: number;
  route: number;
  cap: number;
  vitesse: number;
  tangage: number;
  roulis: number;
  visible: boolean;
  /** Plus de signal : la position est calculée. */
  estime: boolean;
  releve: Releve;
}

export type Resultat = 'ajoute' | 'ignore' | 'rupture';

const mLon = (lat: number) => M_PAR_DEG * Math.cos(lat * RAD);

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return Math.hypot((lat2 - lat1) * M_PAR_DEG, ecart(lon1, lon2) * mLon((lat1 + lat2) / 2));
}

const vx = (p: Point) => p.v * Math.sin(p.route * RAD);
const vy = (p: Point) => p.v * Math.cos(p.route * RAD);

/** Courbe de Hermite : passe par les deux points en respectant la vitesse à chacun. */
function hermite(p0: number, m0: number, p1: number, m1: number, k: number): number {
  const k2 = k * k;
  const k3 = k2 * k;
  return (2 * k3 - 3 * k2 + 1) * p0 + (k3 - 2 * k2 + k) * m0 + (3 * k2 - 2 * k3) * p1 + (k3 - k2) * m1;
}

export class Trajectoire {
  private points: Point[] = [];
  private suspect: Releve | null = null;
  /** Écart entre l'ancienne et la nouvelle courbe, absorbé petit à petit. */
  private corr = { x: 0, y: 0, z: 0, t: 0, tau: TAU_CORRECTION };
  private refus = 0;
  /** Retard propre à cet avion, en ms, et celui qu'il lui faudrait. */
  private extra = 0;
  private extraVoulu = 0;
  private vuA = -Infinity;

  get dernier(): Releve | null {
    return this.points.at(-1)?.releve ?? null;
  }

  /** Dernier état connu, sans le retard d'affichage : sert aux prédictions. */
  get actuel(): { alt: number | null; virage: number } {
    return { alt: this.points.at(-1)?.alt ?? null, virage: this.virage(this.points.length - 1) };
  }

  /**
   * Ajoute un point. `alt` est l'altitude au-dessus de la mer, `tRendu` l'instant affiché.
   * « rupture » : le point n'est pas raccordable, il faut une nouvelle trajectoire.
   */
  ajouter(r: Releve, alt: number | null, tRendu: number, piste: Approche | null = null): Resultat {
    const p = this.points.at(-1);
    if (p && r.instantMs - p.t < 50) return 'ignore';
    const n: Point = {
      t: r.instantMs,
      lat: r.lat,
      lon: r.lon,
      alt: r.auSol ? null : (alt ?? p?.alt ?? null),
      sol: r.auSol,
      v: r.vitesseMs ?? p?.v ?? 0,
      route: r.route ?? r.capVrai ?? p?.route ?? 0,
      cap: r.capVrai ?? r.route ?? p?.cap ?? 0,
      vz: r.auSol ? 0 : (r.monteeMs ?? 0),
      roulis: r.auSol ? 0 : r.roulis,
      piste,
      releve: r,
    };
    if (!p) {
      this.points.push(n);
      return 'ajoute';
    }

    const dt = (n.t - p.t) / 1000;
    const d = distanceM(p.lat, p.lon, n.lat, n.lon);
    const vMax = Math.max(150, 1.6 * Math.max(p.v, n.v));
    if (d > 1000 && d / dt > vMax) {
      // Trop loin pour être vrai. On attend qu'un deuxième point le confirme.
      const s = this.suspect;
      const confirme = s && r.instantMs - s.instantMs < 10_000 &&
        distanceM(s.lat, s.lon, r.lat, r.lon) / ((r.instantMs - s.instantMs) / 1000) < vMax;
      if (confirme) return 'rupture';
      this.suspect = r;
      return 'ignore';
    }
    this.suspect = null;
    if (n.t - p.t > TROU_MAX && d > 300) return 'rupture';

    if (!this.recaler(p, n, dt)) return 'ignore';
    if (!n.sol && !p.sol && dt < 10) this.lisser(p, n, dt);

    const ici = tRendu - this.extra;
    const avant = this.etat(tRendu);
    this.points.push(n);
    while (this.points.length > 2 && this.points[1].t < ici - CONSERVE) this.points.shift();
    const apres = avant && this.brut(ici);
    if (avant && apres) {
      const x = ecart(apres.lon, avant.lon) * mLon(apres.lat);
      const y = (avant.lat - apres.lat) * M_PAR_DEG;
      const tau = Math.min(20, Math.hypot(x, y) / Math.max(1.5, apres.vitesse * PART_CORRECTION)) * 1000;
      this.corr = { x, y, z: avant.sol < 1 && apres.sol < 1 ? avant.alt - apres.alt : 0, t: tRendu, tau: Math.max(TAU_CORRECTION, tau) };
    }
    // Le point est arrivé après le moment où il fallait l'afficher : cet avion a besoin de plus de retard.
    const manque = tRendu - p.t;
    this.extraVoulu = borner(Math.max(manque > 0 ? manque + 700 : 0, this.extraVoulu - 250), 0, EXTRA_MAX);
    return 'ajoute';
  }

  /**
   * Les réseaux d'antennes datent parfois une vieille position d'une heure trop récente : l'avion semble reculer.
   * Sa vitesse dit où il devait être ; on corrige l'heure du point. Faux : le point n'apporte rien.
   */
  private recaler(p: Point, n: Point, dt: number): boolean {
    const v = (p.v + n.v) / 2;
    if (v < 25 || dt > 15 || Math.abs(ecart(p.route, n.route)) > 40) return true;
    const x = ecart(p.lon, n.lon) * mLon(n.lat);
    const y = (n.lat - p.lat) * M_PAR_DEG;
    const route = melangerAngles(p.route, n.route, 0.5) * RAD;
    const retard = dt - (x * Math.sin(route) + y * Math.cos(route)) / v;
    if (retard < RETARD_POINT || this.refus >= 4) {
      this.refus = 0;
      return true;
    }
    n.t -= retard * 1000;
    if (n.t - p.t >= 200) return true;
    this.refus++;
    return false;
  }

  /** Mélange la mesure et la prévision : enlève le petit tremblement des données. */
  private lisser(p: Point, n: Point, dt: number): void {
    const dx = ((vx(p) + vx(n)) / 2) * dt;
    const dy = ((vy(p) + vy(n)) / 2) * dt;
    const ex = (n.lon - p.lon) * mLon(n.lat) - dx;
    const ey = (n.lat - p.lat) * M_PAR_DEG - dy;
    if (n.v > 40 && Math.hypot(ex, ey) < 200) {
      const garde = 0.4;
      n.lon -= (ex * garde) / mLon(n.lat);
      n.lat -= (ey * garde) / M_PAR_DEG;
    }
    if (n.alt !== null && p.alt !== null) {
      const ez = n.alt - (p.alt + ((p.vz + n.vz) / 2) * dt);
      if (Math.abs(ez) < 60) n.alt -= ez * 0.65;
    }
  }

  /** État à afficher à l'instant `t`, corrections comprises. */
  etat(t: number): Etat | null {
    // Le retard change en douceur : l'avion va au plus 20 % moins vite pendant qu'il s'installe.
    const ms = borner(t - this.vuA, 0, 500);
    if (this.vuA > -Infinity) this.extra += borner(this.extraVoulu - this.extra, -0.06 * ms, 0.2 * ms);
    this.vuA = Math.max(this.vuA, t);
    const e = this.brut(t - this.extra);
    if (!e) return null;
    const k = Math.exp(-Math.max(0, t - this.corr.t) / this.corr.tau);
    if (k > 0.001) {
      e.lat += (this.corr.y * k) / M_PAR_DEG;
      e.lon += (this.corr.x * k) / mLon(e.lat);
      e.alt += this.corr.z * k;
    }
    return e;
  }

  private brut(t: number): Etat | null {
    const pts = this.points;
    if (!pts.length) return null;
    const premier = pts[0];
    const fin = pts[pts.length - 1];
    if (t <= premier.t) return this.prolonger(premier, 0, t);
    if (t >= fin.t) return this.prolonger(fin, pts.length - 1, t);
    let i = pts.length - 2;
    while (pts[i].t > t) i--;
    return this.entre(i, t);
  }

  /** Vitesse de virage (degrés/s) autour du point `i`. */
  private virage(i: number): number {
    if (this.points.length < 2) return 0;
    const a = this.points[Math.max(0, i - 1)];
    const b = this.points[Math.min(this.points.length - 1, i + 1)];
    const dt = (b.t - a.t) / 1000;
    if (dt <= 0 || dt > 30) return 0;
    return borner(ecart(a.route, b.route) / dt, -6, 6);
  }

  private roulisDe(i: number): number {
    const p = this.points[i];
    if (p.sol) return 0;
    if (p.roulis !== null) return p.roulis;
    const w = this.virage(i);
    if (Math.abs(w) < 0.08) return 0;
    return borner(Math.atan((w * RAD * p.v) / G) / RAD, -35, 35);
  }

  /** Nez levé : pente de la trajectoire + angle d'attaque (plus grand à basse vitesse). */
  private tangageDe(p: Point): number {
    if (p.sol || p.v < 20) return 0;
    const pente = Math.atan2(p.vz, p.v) / RAD;
    const attaque = melanger(6, 2, borner((p.v - 65) / 135, 0, 1));
    return borner(pente + attaque, -15, 20);
  }

  private entre(i: number, t: number): Etat {
    const a = this.points[i];
    const b = this.points[i + 1];
    const s = (b.t - a.t) / 1000;
    const k = (t - a.t) / (b.t - a.t);
    const ml = mLon((a.lat + b.lat) / 2);
    const x1 = ecart(a.lon, b.lon) * ml;
    const y1 = (b.lat - a.lat) * M_PAR_DEG;

    // Si la vitesse annoncée contredit la distance parcourue, une ligne droite est plus sûre.
    const corde = Math.hypot(x1, y1);
    const prevu = ((a.v + b.v) / 2) * s;
    const fiable = prevu > 1 && corde / prevu > 0.6 && corde / prevu < 1.6 && Math.abs(ecart(a.route, b.route)) < 120;
    const x = fiable ? hermite(0, vx(a) * s, x1, vx(b) * s, k) : x1 * k;
    const y = fiable ? hermite(0, vy(a) * s, y1, vy(b) * s, k) : y1 * k;

    let alt = a.alt ?? b.alt ?? 0;
    if (a.alt !== null && b.alt !== null) {
      const dz = b.alt - a.alt;
      const coherent = Math.abs(((a.vz + b.vz) / 2) * s - dz) < 60;
      alt = coherent ? hermite(a.alt, a.vz * s, b.alt, b.vz * s, k) : melanger(a.alt, b.alt, k);
    }
    const [pa, pb] = [a.releve.altPressionM, b.releve.altPressionM];
    return {
      pression: pa === null || pb === null ? (pa ?? pb) : melanger(pa, pb, k),
      vz: melanger(a.vz, b.vz, k),
      lat: a.lat + y / M_PAR_DEG,
      lon: a.lon + x / ml,
      alt,
      sol: a.sol === b.sol ? Number(a.sol) : a.sol ? 1 - adoucir(k) : adoucir(k),
      route: melangerAngles(a.route, b.route, k),
      cap: melangerAngles(a.cap, b.cap, k),
      vitesse: melanger(a.v, b.v, k),
      tangage: melanger(this.tangageDe(a), this.tangageDe(b), k),
      roulis: melanger(this.roulisDe(i), this.roulisDe(i + 1), k),
      visible: true,
      estime: false,
      releve: k < 0.5 ? a.releve : b.releve,
    };
  }

  /** Avant le premier point ou après le dernier : même vitesse, et le virage en cours qui s'arrête doucement. */
  private prolonger(p: Point, i: number, t: number): Etat {
    const ms = t - p.t;
    if (p.piste && ms > 0) return this.poser(p, p.piste, ms / 1000);
    const limite = !p.sol ? PROLONGE_VOL : p.v < 2 ? PROLONGE_ARRET : PROLONGE_ROULAGE;
    // Au sol, un avion qui ne donne plus de nouvelles ralentit plutôt que de traverser le terminal.
    const s = p.sol && ms > 0 ? 3 * (1 - Math.exp(-ms / 3000)) : borner(ms, -RECUL, limite * 1.5) / 1000;
    const tourne = p.sol || s <= 0 ? 0 : borner(this.virage(i), -3, 3) * 5 * (1 - Math.exp(-s / 5));
    const cap = (p.route + tourne / 2) * RAD;
    return {
      pression: p.releve.altPressionM,
      vz: p.vz,
      lat: p.lat + (p.v * Math.cos(cap) * s) / M_PAR_DEG,
      lon: p.lon + (p.v * Math.sin(cap) * s) / mLon(p.lat),
      alt: (p.alt ?? 0) + p.vz * borner(s, -RECUL / 1000, 8),
      sol: Number(p.sol),
      route: normaliser(p.route + tourne),
      cap: normaliser(p.cap + tourne),
      vitesse: p.sol && ms > 0 ? p.v * Math.exp(-ms / 3000) : p.v,
      tangage: this.tangageDe(p),
      roulis: this.roulisDe(i) * Math.exp(-Math.abs(ms) / 4000),
      visible: ms > -RECUL && ms < limite,
      estime: ms > 4000,
      releve: p.releve,
    };
  }

  /** Signal perdu à l'atterrissage : descente vers la piste, arrondi, toucher, puis freinage dans l'axe. */
  private poser(p: Point, piste: Approche, s: number): Etat {
    const depart = relatif(piste, p.lat, p.lon);
    const v = Math.max(p.v, V_ROULAGE);
    const h0 = p.sol ? 0 : Math.max(0.5, (p.alt ?? 0) - altPiste(piste, depart.avant));
    // La hauteur baisse en ligne droite, puis l'arrondi adoucit les 10 derniers mètres.
    const vise = Math.max(VISE - depart.avant, h0 * 6);
    const pente = h0 / vise;
    const [debut, fin] = [h0 + ARRONDI, h0 > ARRONDI ? h0 + ARRONDI : 2 * Math.sqrt(ARRONDI * h0)];
    const vol = p.sol ? 0 : (h0 > ARRONDI ? debut : fin) / pente;
    const tVol = vol / v;
    let avance: number;
    let vitesse = v;
    let haut = 0;
    if (s < tVol) {
      avance = v * s;
      const droite = h0 - avance * pente;
      if (h0 > ARRONDI) haut = droite > ARRONDI ? droite : ((droite + ARRONDI) ** 2) / (4 * ARRONDI);
      else haut = h0 * (1 - s / tVol) ** 2;
    } else {
      const place = Math.max(200, piste.longueur - depart.avant - vol - 150);
      const a = Math.max(FREINAGE, (v * v - V_ROULAGE ** 2) / (2 * place));
      const dt = Math.min(s - tVol, (v - V_ROULAGE) / a);
      avance = vol + v * dt - (a * dt * dt) / 2;
      vitesse = v - a * dt;
    }
    const tFin = tVol + (v - V_ROULAGE) / FREINAGE;
    // Il s'écarte de l'axe de moins en moins, puis s'arrête en bout de freinage en attendant des nouvelles.
    const reste = Math.exp(-avance / 1_200);
    const bout = Math.min(depart.avant + avance, Math.max(depart.avant, piste.longueur - 60));
    const { lat, lon } = surAxe(piste, bout, depart.cote * reste);
    const cap = normaliser(piste.cap + ecart(piste.cap, p.cap) * reste);
    return {
      pression: p.releve.altPressionM === null ? null : p.releve.altPressionM - h0 + haut,
      vz: s < tVol ? -v * pente : 0,
      lat, lon, cap, route: normaliser(piste.cap + ecart(piste.cap, p.route) * reste), vitesse,
      alt: altPiste(piste, bout) + haut,
      sol: p.sol ? 1 : adoucir((s - (tVol - 1.5)) / 1.5),
      tangage: p.sol || s > tVol + 3 ? 0 : 3,
      roulis: 0,
      visible: s < tFin + ATTENTE_PISTE,
      estime: s > 4,
      releve: s < tVol ? p.releve : { ...p.releve, auSol: true, vitesseMs: vitesse, monteeMs: 0 },
    };
  }
}
