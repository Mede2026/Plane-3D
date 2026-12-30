import type { Alerte, Force, Genre, Rapport } from '../../supabase/functions/avions/dangers';
import { distanceSphere } from './infos';

const PROXY: string | undefined = import.meta.env.VITE_PROXY_AVIONS;
const PERIODE_MS = 5 * 60_000;

export type { Alerte, Rapport };

export const COULEURS: Record<'calme' | 'legere' | 'moderee' | 'forte' | 'orage' | 'autre', string> = {
  calme: '#7fe3b0', legere: '#ffe27a', moderee: '#ffa53d', forte: '#ff5a4f', orage: '#c48bff', autre: '#8fc6ee',
};
export const teinte = (genre: Genre, force: Force | null) =>
  genre === 'orage' ? COULEURS.orage : genre === 'givre' || genre === 'cendres' || genre === 'cyclone' || genre === 'autre' ? COULEURS.autre : COULEURS[force === 'extreme' ? 'forte' : (force ?? 'calme')];

/** Ces dangers secouent les avions : ce sont ceux dessinés sur la carte. */
export const SECOUE: Genre[] = ['turbulence', 'relief', 'cisaillement', 'orage'];

/** Le point est-il dans une des boucles ? Les longitudes sont comptées à partir du premier coin : une zone peut traverser le Pacifique. */
export function contient(a: Alerte, lat: number, lon: number): boolean {
  return a.contours.some((c) => {
    const ecart = (l: number) => ((((l - c[0] + 180) % 360) + 360) % 360) - 180;
    const x = ecart(lon);
    let dedans = false;
    for (let i = 0, j = c.length - 2; i < c.length; j = i, i += 2) {
      const [x1, x2, y1, y2] = [ecart(c[i]), ecart(c[j]), c[i + 1], c[j + 1]];
      if (y1 > lat !== y2 > lat && x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1) > x) dedans = !dedans;
    }
    return dedans;
  });
}

const POINTS = ['le nord', 'le nord-est', 'l’est', 'le sud-est', 'le sud', 'le sud-ouest', 'l’ouest', 'le nord-ouest'];
const ANGLES: Record<string, number> = { N: 0, NNE: 22.5, NE: 45, ENE: 67.5, E: 90, ESE: 112.5, SE: 135, SSE: 157.5, S: 180, SSW: 202.5, SW: 225, WSW: 247.5, W: 270, WNW: 292.5, NW: 315, NNW: 337.5 };
const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 });
const pieds = (p: number) => `${nb.format(Math.round(p / 100) * 100)} pi`;
const heure = (s: number) => new Date(s * 1000).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }).replace(/\s/g, '\u00a0');

const FORCES: Record<Force, string> = { legere: 'légère', moderee: 'modérée', forte: 'forte', extreme: 'extrême' };
/** Ce que la force veut dire dans la cabine (définitions de la FAA, simplifiées). */
export const EFFETS: Record<Force | 'calme', string> = {
  calme: 'Le pilote dit que l’air est calme.',
  legere: 'Petites secousses. On sent un peu la ceinture.',
  moderee: 'Bonnes secousses. Marcher dans l’avion devient difficile, mais l’avion reste bien contrôlé.',
  forte: 'Grands mouvements brusques. Tout ce qui n’est pas attaché bouge. Les pilotes contournent ces endroits.',
  extreme: 'L’avion est presque impossible à contrôler. Très rare : tout le monde évite.',
};
const NOMS: Record<Genre, string> = {
  turbulence: 'Turbulence', relief: 'Ondes de montagne', cisaillement: 'Cisaillement du vent près du sol', orage: 'Orages', givre: 'Givrage', cendres: 'Cendres volcaniques', cyclone: 'Cyclone tropical', autre: 'Danger météo',
};
const EXPLIQUE: Record<Genre, string> = {
  turbulence: '',
  relief: 'Le vent passe par-dessus les montagnes et fait des vagues dans l’air, comme l’eau sur une roche.',
  cisaillement: 'Le vent change d’un coup de vitesse ou de direction. C’est surtout gênant au décollage et à l’atterrissage.',
  orage: 'L’air monte et descend très vite dans un orage : fortes turbulences, grêle et éclairs. Les avions les contournent.',
  givre: 'De la glace peut se former sur les ailes. Les avions de ligne ont un système pour la faire fondre.',
  cendres: 'La cendre abîme les moteurs. Les avions n’entrent jamais dans cette zone.',
  cyclone: 'Vents très violents et gros orages autour du cyclone.',
  autre: '',
};

export interface Texte { titre: string; lignes: string[]; explication: string; couleur: string; brut: string }

export function decrireAlerte(a: Alerte): Texte {
  const titre = a.genre === 'turbulence' ? `Turbulence ${a.force ? FORCES[a.force] : ''}`.trim() : a.genre === 'givre' && a.force ? `Givrage ${a.force === 'moderee' ? 'modéré' : 'fort'}` : NOMS[a.genre];
  const lignes: string[] = [];
  const { bas, haut } = a;
  if (haut !== null) lignes.push(bas ? `Entre ${pieds(bas)} et ${pieds(haut)}` : `Du sol à ${pieds(haut)}`.replace('Du sol à', bas === 0 ? 'Du sol à' : 'Jusqu’à'));
  else if (bas) lignes.push(`Au-dessus de ${pieds(bas)}`);
  lignes.push(a.de * 1000 > Date.now() ? `De ${heure(a.de)} à ${heure(a.a)}` : `Valide jusqu’à ${heure(a.a)}`);
  const cap = a.vers === null ? null : (ANGLES[a.vers] ?? (Number.isFinite(Number(a.vers)) ? Number(a.vers) : null));
  if (cap !== null && a.vitesse) lignes.push(`Se déplace vers ${POINTS[Math.round(cap / 45) % 8]} à ${nb.format(a.vitesse * 1.852)} km/h`);
  return {
    titre, lignes, couleur: teinte(a.genre, a.force), brut: a.brut,
    explication: a.genre === 'turbulence' && a.force ? EFFETS[a.force] : EXPLIQUE[a.genre],
  };
}

const SORTES: Record<string, string> = {
  CHOP: 'Secousses rapides et régulières, comme en auto sur un chemin de terre.',
  CAT: 'Turbulence en air clair : aucun nuage ne l’annonce.',
  MWAVE: 'Causée par le vent qui passe par-dessus des montagnes.',
  LLWS: 'Le vent change d’un coup près du sol.',
};
const FREQUENCES: Record<string, string> = { CONT: 'Sans arrêt', OCNL: 'De temps en temps', INT: 'Par moments', INTMT: 'Par moments' };

/** « il y a 12 min », « il y a 1 h 05 ». */
export function ilYA(quandS: number, maintenant = Date.now()): string {
  const min = Math.max(0, Math.round((maintenant / 1000 - quandS) / 60));
  return min < 1 ? 'à l’instant' : min < 60 ? `il y a ${min} min` : `il y a ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

export function decrireRapport(r: Rapport): Texte {
  const lignes: string[] = [];
  const { bas, haut, pieds: niveau } = r;
  if (bas !== null && haut !== null && haut > bas) lignes.push(`Entre ${pieds(bas)} et ${pieds(haut)}`);
  else if (niveau) lignes.push(`À ${pieds(niveau)} (${nb.format(niveau * 0.3048)} m)`);
  lignes.push(`Signalé ${ilYA(r.quand)}, à ${heure(r.quand)}`);
  // Certains rapports donnent le numéro de vol à la place du modèle.
  if (r.avion && /^[A-Z][A-Z0-9]{2,3}$/.test(r.avion) && r.avion !== 'JET') lignes.push(`Par le pilote d’un ${r.avion}`);
  else lignes.push('Par le pilote d’un avion');
  if (r.frequence && FREQUENCES[r.frequence]) lignes.push(FREQUENCES[r.frequence]);
  return {
    titre: r.force ? `Turbulence ${FORCES[r.force]}` : 'Aucune turbulence', lignes, couleur: teinte('turbulence', r.force), brut: r.brut,
    explication: [EFFETS[r.force ?? 'calme'], r.force && r.sorte ? SORTES[r.sorte] : ''].filter(Boolean).join(' '),
  };
}

type Zone = { lat: number; lon: number };

/** Alertes du monde et rapports de pilotes autour de la zone regardée. Rien n'est demandé tant que `actif` est faux. */
export class SuiviDangers {
  alertes: Alerte[] = [];
  rapports: Rapport[] = [];
  /** Change à chaque nouvelle réponse. */
  version = 0;
  etat: 'attente' | 'pret' | 'erreur' = 'attente';
  private prochaines = 0;
  private prochains = 0;
  private zone = '';

  avancer(zone: Zone, actif: boolean): void {
    const cle = `${zone.lat},${zone.lon}`;
    const t = Date.now();
    if (!actif || document.hidden) return;
    if (!PROXY) return void (this.etat = 'erreur');
    if (t > this.prochaines) {
      this.prochaines = t + PERIODE_MS;
      this.lire<Alerte[]>('alertes=1').then(
        (l) => { this.alertes = l; this.etat = 'pret'; this.version++; },
        () => { this.prochaines = Date.now() + 8_000; if (!this.alertes.length) this.etat = 'erreur'; },
      );
    }
    if (cle !== this.zone || t > this.prochains) {
      this.zone = cle;
      this.prochains = t + PERIODE_MS;
      this.lire<Rapport[]>(`rapports=1&lat=${zone.lat}&lon=${zone.lon}`).then(
        (l) => { if (cle === this.zone) { this.rapports = l; this.version++; } },
        () => { if (cle === this.zone) this.prochains = Date.now() + 8_000; },
      );
    }
  }

  private async lire<T>(q: string): Promise<T> {
    const rep = await fetch(`${PROXY}?${q}`, { signal: AbortSignal.timeout(20_000) });
    if (!rep.ok) throw new Error(`Dangers : ${rep.status}`);
    return rep.json() as Promise<T>;
  }

  /** Alertes en vigueur à cet endroit, les plus graves d'abord. */
  ici(lat: number, lon: number): Alerte[] {
    const s = Date.now() / 1000;
    const rang = (a: Alerte) => (SECOUE.includes(a.genre) ? 0 : 10) - ['legere', 'moderee', 'forte', 'extreme'].indexOf(a.force ?? 'legere');
    return this.alertes.filter((a) => a.a > s && contient(a, lat, lon)).sort((a, b) => rang(a) - rang(b));
  }

  /** Rapports de pilotes à moins de 120 km, les plus récents d'abord. */
  autour(lat: number, lon: number): Rapport[] {
    return this.rapports.filter((r) => distanceSphere(r.lat, r.lon, lat, lon) < 120_000).sort((a, b) => b.quand - a.quand);
  }
}
