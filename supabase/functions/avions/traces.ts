// Vrai départ d'un avion, lu dans sa trace des dernières 24 heures (adsb.lol, licence ODbL).
// Les bases de trajets se trompent souvent : ici, on regarde d'où l'avion a vraiment décollé.

/** `sol` : vu au sol, donc à l'aéroport même. Sinon, vu à basse altitude tout près. */
export interface Lieu { lat: number; lon: number; sol: boolean }
export interface Troncon { vol: string | null; de: Lieu | null; a: Lieu | null; debut: number; fin: number | null }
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
/** Un relevé erroné « au sol » en plein décollage coupe le vol en deux : le petit morceau est jeté. */
const COURT_S = 240;

/** Découpe une trace en vols. Chaque point : [secondes, lat, lon, altitude ou « ground », vitesse, route, drapeaux, montée, détails…]. */
export function lireTrace(c: unknown): Troncon[] | null {
  const { timestamp, trace } = (c ?? {}) as { timestamp?: unknown; trace?: unknown };
  if (typeof timestamp !== 'number' || !Array.isArray(trace)) return null;
  const vols: Troncon[] = [];
  let ici: Troncon | null = null;
  let vol: string | null = null;
  let sol: (Lieu & { t: number }) | null = null;
  let avant: { t: number; lat: number; lon: number; alt: number | null; vz: number } | null = null;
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
    const trou = avant !== null && t - avant.t > TROU_S;
    // Posé puis reparti sans être capté : le drapeau 2 de readsb ou un nouveau numéro de vol le révèle.
    if (ici && trou && ((Number(p[6]) & 2) !== 0 || (nouveau && vol && nouveau !== vol))) {
      const pose: boolean = avant!.alt !== null && avant!.alt < BAS_PI && avant!.vz < -200;
      fermer(pose ? place(avant!, false) : null, avant!.t);
      sol = null;
    }
    if (nouveau) vol = nouveau;
    if (!ici) {
      const monte = x.alt !== null && x.alt < BAS_PI && x.vz > 200;
      // Le dernier point au sol compte seulement si l'avion n'a pas pu faire un autre vol entre-temps.
      const de: Lieu | null = sol && t - sol.t < 7200 ? place(sol, true) : monte ? place(x, false) : null;
      ici = { vol, de, a: null, debut: t, fin: null };
    }
    if (nouveau) ici.vol = nouveau;
    avant = x;
  }
  if (ici) vols.push(ici);
  return vols;
}

interface Trace { timestamp: number; trace: unknown[][] }
const estTrace = (c: unknown): c is Trace => typeof (c as Trace | null)?.timestamp === 'number' && Array.isArray((c as Trace).trace);

/** Met deux jours bout à bout : un vol de nuit commence dans la trace de la veille. */
export function joindre(veille: unknown, jour: unknown): unknown {
  if (!estTrace(veille) || !estTrace(jour)) return jour;
  const ecart = jour.timestamp - veille.timestamp;
  return { timestamp: veille.timestamp, trace: [...veille.trace, ...jour.trace.map((p) => [Number(p[0]) + ecart, ...p.slice(1)])] };
}

/** Trajet du vol en cours, ou du dernier vol si l'avion est au sol. */
export function resumer(vols: Troncon[], vol: string | null): Depart {
  const d = vols.at(-1);
  if (!d) return { de: null, a: null, avant: null };
  const pareil = vol ? vols.slice(0, -1).reverse().find((x) => x.vol === vol && x.a) : undefined;
  return { de: d.de, a: d.a, avant: pareil ? { de: pareil.de, a: pareil.a! } : null };
}

/** Vols complets, d'une piste à l'autre : à retenir pour la prochaine fois que ce numéro de vol passe. */
export function aRetenir(vols: Troncon[]): Record<string, { de: Lieu; a: Lieu }> {
  const l: Record<string, { de: Lieu; a: Lieu }> = {};
  for (const x of vols) {
    if (x.vol && /^[A-Z]{3}\d[A-Z\d]{0,4}$/.test(x.vol) && x.de?.sol && x.a?.sol) l[`vol:${x.vol}`] = { de: x.de, a: x.a };
  }
  return l;
}
