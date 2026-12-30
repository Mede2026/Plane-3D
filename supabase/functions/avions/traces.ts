// Vrai départ d'un avion, lu dans sa trace des dernières 24 heures (adsb.lol, licence ODbL).
// Les bases de trajets se trompent souvent : ici, on regarde d'où l'avion a vraiment décollé.

/** `sol` : vu au sol, donc à l'aéroport même. Sinon, vu à basse altitude tout près. */
export interface Lieu { lat: number; lon: number; sol: boolean }
export interface Troncon { vol: string | null; de: Lieu | null; a: Lieu | null; debut: number; fin: number | null; /** Dernier point lu : heure et altitude (pieds). */ dernier?: { t: number; alt: number | null } }
export interface Depart {
  de: Lieu | null;
  /** Rempli quand l'avion s'est posé. */
  a: Lieu | null;
  /** Où ce numéro de vol est allé la dernière fois qu'on l'a vu. */
  avant: { de: Lieu | null; a: Lieu } | null;
}

export const urlTrace = (hex: string) => `https://api.adsb.lol/1/trace/full/${hex}`;

const TROU_S = 900;
const BAS_PI = 12_000;
/** Descendu sous cette altitude, perdu de vue, puis revu en montée : il s'est posé entre les deux. */
const POSE_PI = 7_000;
const POSE_S = 240;
/** Un relevé erroné « au sol » en plein décollage coupe le vol en deux : le petit morceau est jeté. */
const COURT_S = 240;

interface Instant { t: number; lat: number; lon: number; alt: number | null; vz: number }

/** Découpe une trace en vols. Chaque point : [secondes, lat, lon, altitude ou « ground », vitesse, route, drapeaux, montée, détails…]. */
export function lireTrace(c: unknown): Troncon[] | null {
  const { timestamp, trace } = (c ?? {}) as { timestamp?: unknown; trace?: unknown };
  if (typeof timestamp !== 'number' || !Array.isArray(trace)) return null;
  const vols: Troncon[] = [];
  let ici: Troncon | null = null;
  let vol: string | null = null;
  let sol: (Lieu & { t: number }) | null = null;
  let avant = null as Instant | null;
  /** Dernier long silence du vol en cours : si le numéro de vol a changé depuis, l'avion s'est posé là. */
  let silence = null as { avant: Instant; apres: Instant } | null;
  const place = (x: { lat: number; lon: number }, auSol: boolean): Lieu => ({ lat: Math.round(x.lat * 1e4) / 1e4, lon: Math.round(x.lon * 1e4) / 1e4, sol: auSol });
  const fermer = (a: Lieu | null, t: number) => {
    if (!ici) return;
    ici.a = a;
    ici.fin = t;
    if (t - ici.debut >= COURT_S) vols.push(ici);
    ici = null;
  };

  for (const p of trace as unknown[][]) {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number' || typeof p[2] !== 'number') continue;
    const t = timestamp + p[0];
    const x = { t, lat: p[1], lon: p[2], alt: typeof p[3] === 'number' ? p[3] : null, vz: typeof p[7] === 'number' ? p[7] : 0 };
    const nouveau: string | null = String((p[8] as { flight?: unknown } | null)?.flight ?? '').trim() || null;
    if (p[3] === 'ground') {
      if (nouveau) vol = nouveau;
      fermer(place(x, true), t);
      sol = { ...place(x, true), t };
      avant = x;
      continue;
    }
    const monte = (y: { alt: number | null; vz: number }) => y.alt !== null && y.alt < BAS_PI && y.vz > 200;
    const couper = (la: Instant) => {
      const pose: boolean = la.alt !== null && la.alt < BAS_PI && la.vz < -200;
      fermer(pose ? place(la, false) : null, la.t);
      sol = silence = null;
    };
    const trou = avant !== null && t - avant.t > TROU_S;
    if (ici && trou) silence = { avant: avant!, apres: x };
    const escale = avant !== null && t - avant.t > POSE_S && avant.alt !== null && avant.alt < POSE_PI && avant.vz < -200 && x.alt !== null && x.alt < POSE_PI && x.vz > 200;
    // Posé puis reparti sans être capté : le drapeau 2 de readsb, une escale évidente ou un nouveau numéro de vol le révèle.
    if (ici && ((trou && (Number(p[6]) & 2) !== 0) || escale)) couper(avant!);
    else if (ici && silence && nouveau && vol && nouveau !== vol) {
      // Le numéro arrive souvent quelques points après la reprise du signal : le nouveau vol commence à la reprise.
      const { avant: la, apres } = silence;
      couper(la);
      ici = { vol: nouveau, de: monte(apres) ? place(apres, false) : null, a: null, debut: apres.t, fin: null };
    }
    if (nouveau) vol = nouveau;
    if (!ici) {
      // Le dernier point au sol compte seulement si l'avion n'a pas pu faire un autre vol entre-temps.
      const de: Lieu | null = sol && t - sol.t < 7200 ? place(sol, true) : monte(x) ? place(x, false) : null;
      ici = { vol, de, a: null, debut: t, fin: null };
    }
    if (nouveau) ici.vol = nouveau;
    avant = x;
  }
  if (ici) vols.push(ici);
  if (vols.length && avant) vols.at(-1)!.dernier = { t: avant.t, alt: avant.alt };
  return vols;
}

/** Un point du chemin parcouru : secondes, lat, lon, altitude GPS et altitude de pression en pieds. Au sol : pas d'altitude. */
export type Pas = [number, number, number, number | null, number | null];
const PAS_MAX = 1_500;

/** Chemin du vol en cours depuis le décollage, avec les 5 dernières minutes de roulage. Au sol : le dernier vol. */
export function chemin(c: unknown): Pas[] | null {
  const vols = lireTrace(c);
  if (!vols) return null;
  const { timestamp, trace } = c as Trace;
  const debut = (vols.at(-1)?.debut ?? timestamp) - 300;
  const l: Pas[] = [];
  for (const p of trace) {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number' || typeof p[2] !== 'number' || timestamp + p[0] < debut) continue;
    const n = (v: unknown) => (p[3] !== 'ground' && typeof v === 'number' ? v : null);
    l.push([Math.round(timestamp + p[0]), Math.round(p[1] * 1e5) / 1e5, Math.round(p[2] * 1e5) / 1e5, n(p[10]), n(p[3])]);
  }
  // Un long vol : on garde tout près du sol, et moins de points en croisière.
  const saut = Math.ceil(l.length / PAS_MAX);
  return saut > 1 ? l.filter((x, i) => i % saut === 0 || i === l.length - 1 || (x[4] ?? 0) < 10_000) : l;
}

interface Trace { timestamp: number; trace: unknown[][] }
const estTrace = (c: unknown): c is Trace => typeof (c as Trace | null)?.timestamp === 'number' && Array.isArray((c as Trace).trace);

/** Met deux jours bout à bout : un vol de nuit commence dans la trace de la veille. */
export function joindre(veille: unknown, jour: unknown): unknown {
  if (!estTrace(veille) || !estTrace(jour)) return jour;
  const ecart = jour.timestamp - veille.timestamp;
  return { timestamp: veille.timestamp, trace: [...veille.trace, ...jour.trace.map((p) => [Number(p[0]) + ecart, ...p.slice(1)])] };
}

/** Trajet du vol en cours, ou du dernier vol si l'avion est au sol. `maintenant` en secondes. */
export function resumer(vols: Troncon[], vol: string | null, maintenant = 0): Depart {
  const d = vols.at(-1);
  if (!d) return { de: null, a: null, avant: null };
  // La trace s'arrête bas depuis un moment, ou sur un autre numéro de vol : l'avion s'est posé, et vole peut-être déjà ailleurs.
  const age = maintenant - (d.dernier?.t ?? maintenant);
  const perime = !d.a && ((age > 480 && (d.dernier?.alt ?? Infinity) < 10_000) || (age > 120 && Boolean(vol && d.vol && vol !== d.vol)));
  const pareil = vol ? vols.slice(0, -1).reverse().find((x) => x.vol === vol && x.a) : undefined;
  return { de: perime ? null : d.de, a: d.a, avant: pareil ? { de: pareil.de, a: pareil.a! } : null };
}

/** Vols complets, d'une piste à l'autre : à retenir pour la prochaine fois que ce numéro de vol passe. */
export function aRetenir(vols: Troncon[]): Record<string, { de: Lieu; a: Lieu }> {
  const l: Record<string, { de: Lieu; a: Lieu }> = {};
  for (const x of vols) {
    if (x.vol && /^[A-Z]{3}\d[A-Z\d]{0,4}$/.test(x.vol) && x.de?.sol && x.a?.sol) l[`vol:${x.vol}`] = { de: x.de, a: x.a };
  }
  return l;
}
