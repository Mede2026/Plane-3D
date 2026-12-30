import type { Depart, Lieu } from '../../supabase/functions/avions/traces';
import { type Aeroport, type Ici, type Trajet, choisirTrajet, distanceSphere } from './infos';
import { type Endroit, chargerAeroports } from './lieux';

export type { Depart };
const PROXY: string | undefined = import.meta.env.VITE_PROXY_AVIONS;

/** Ce qu'on sait du trajet. Une moitié peut manquer. */
export interface Parcours {
  de: Aeroport | null;
  a: Aeroport | null;
  /** Le départ a été vu dans la trace de l'avion : il est sûr. */
  vu: boolean;
  /** L'arrivée est déduite du trajet inverse : elle n'est que probable. */
  inverse?: boolean;
}

const LOT = 6;
const ESSAIS = 5;
type Suite = (d: Depart | null) => void;
const file = new Map<string, { suites: Suite[]; essais: number }>();
let minuterie: ReturnType<typeof setTimeout> | undefined;
let enCours = false;

/** Vrai départ de l'avion, lu dans sa trace par le proxy. Les demandes sont groupées par six. */
export function demanderDepart(hex: string, indicatif: string | null): Promise<Depart | null> {
  const vol = indicatif ?? '';
  if (!PROXY || !/^[0-9a-f]{6}$/.test(hex) || !/^[A-Z\d]{0,8}$/.test(vol)) return Promise.resolve(null);
  return new Promise((ok) => {
    const cle = `${hex}.${vol}`;
    const deja = file.get(cle);
    if (deja) deja.suites.push(ok);
    else file.set(cle, { suites: [ok], essais: 0 });
    planifier(150);
  });
}

function planifier(ms: number): void {
  if (minuterie || enCours || !file.size) return;
  minuterie = setTimeout(() => {
    minuterie = undefined;
    void envoyer();
  }, ms);
}

async function envoyer(): Promise<void> {
  enCours = true;
  // Les dernières demandes d'abord : c'est l'avion que l'utilisateur vient de toucher.
  const lot = [...file.keys()].slice(-LOT);
  let recus: Record<string, Depart> = {};
  try {
    const rep = await fetch(`${PROXY}?departs=${lot.join()}`, { signal: AbortSignal.timeout(20_000) });
    if (!rep.ok) throw new Error(String(rep.status));
    recus = await rep.json();
  } catch (e) {
    console.warn('Départs non disponibles', e);
  }
  let manque = false;
  for (const cle of lot) {
    const x = file.get(cle)!;
    file.delete(cle);
    if (recus[cle] || ++x.essais >= ESSAIS) x.suites.forEach((f) => f(recus[cle] ?? null));
    else {
      manque = true;
      // Au début de la file : les autres passent avant.
      const reste = [...file];
      file.clear();
      file.set(cle, x);
      for (const [c, v] of reste) file.set(c, v);
    }
  }
  enCours = false;
  planifier(manque ? 15_000 : 150);
}

/** Aéroport à cet endroit. Vu en l'air, il doit être le seul grand aéroport possible. */
export function nommer(l: Lieu | null, aeroports: Endroit[]): Aeroport | null {
  if (!l) return null;
  const tri = aeroports
    .filter((a) => Math.abs(a.lat - l.lat) < 1)
    .map((a) => ({ a, d: distanceSphere(a.lat, a.lon, l.lat, l.lon) }))
    .sort((x, y) => x.d - y.d);
  const grands = tri.filter((x) => x.a.grand);
  if (!tri.length) return null;
  const choix = tri[0].d < 6_000 ? tri[0]
    : !l.sol && grands[0] && grands[0].d < 15_000 && (!grands[1] || grands[1].d > 2 * grands[0].d) && grands[0].d < 3 * tri[0].d ? grands[0] : null;
  return choix && { code: choix.a.code, ville: choix.a.nom, lat: choix.a.lat, lon: choix.a.lon };
}

const pareil = (x: { lat: number; lon: number }, y: { lat: number; lon: number }) => distanceSphere(x.lat, x.lon, y.lat, y.lon) < 15_000;

/** Trajet observé la dernière semaine par FlyItalyADSB, donné avec chaque avion. */
function observe(texte: string | null | undefined, aeroports: Endroit[]): Trajet[] {
  const [de, a] = (texte ?? '').split('-').map((c) => aeroports.find((x) => x.code === c));
  const lire = (x: Endroit): Aeroport => ({ code: x.code, ville: x.nom, lat: x.lat, lon: x.lon });
  return de && a ? [{ de: lire(de), a: lire(a), source: 'FlyItalyADSB' }] : [];
}

/** Un avion qui monte encore si bas a décollé tout près : un départ à plus de cette distance est faux. */
const MONTEE_BASSE_M = 3_500;
const PRES_DU_DEPART = 130_000;

/** Écarte ce que l'avion contredit sous nos yeux. `ici` passe toujours avant la trace, et la trace avant les bases. */
function verifier(depart: Depart | null, ici: Ici & Observe): { depart: Depart | null; possible: (de: { lat: number; lon: number }) => boolean } {
  const { decolle } = ici;
  if (decolle) {
    const memeVol = depart?.de && !depart.a && distanceSphere(depart.de.lat, depart.de.lon, decolle.lat, decolle.lon) < 15_000;
    return { depart: memeVol ? depart : { de: { lat: decolle.lat, lon: decolle.lon, sol: true }, a: null, avant: depart?.avant ?? null }, possible: () => true };
  }
  const bas = !ici.auSol && (ici.monteeMs ?? 0) > 2.5 && ici.altPressionM != null && ici.altPressionM < MONTEE_BASSE_M;
  const possible = (de: { lat: number; lon: number }) => !bas || distanceSphere(de.lat, de.lon, ici.lat, ici.lon) < PRES_DU_DEPART;
  // Un vol de ligne qui descend, bas, ne vient pas de l'aéroport juste devant lui : c'était son vol d'avant.
  const revient = ligne(ici.indicatif) && !ici.auSol && (ici.monteeMs ?? 0) < -1.5 && ici.altPressionM != null && ici.altPressionM < MONTEE_BASSE_M && depart?.de && distanceSphere(depart.de.lat, depart.de.lon, ici.lat, ici.lon) < 60_000;
  // La trace parle du vol précédent : on garde seulement l'habitude de ce numéro de vol.
  if (depart && (revient || (depart.de && !possible(depart.de)) || (depart.a && !ici.auSol))) return { depart: { de: null, a: null, avant: depart.avant }, possible };
  // Au sol loin du départ : il est arrivé ici.
  if (depart?.de && !depart.a && ici.auSol && distanceSphere(depart.de.lat, depart.de.lon, ici.lat, ici.lon) > 30_000) return { depart: { ...depart, a: { lat: ici.lat, lon: ici.lon, sol: true } }, possible };
  return { depart, possible };
}

const ligne = (indicatif: string | null | undefined) => /^[A-Z]{3}\d/.test(indicatif ?? '');

/** Ce que le site voit lui-même de l'avion. */
export interface Observe {
  indicatif?: string | null;
  trajet?: string | null;
  altPressionM?: number | null;
  /** Piste d'où il a décollé sous nos yeux. */
  decolle?: { lat: number; lon: number } | null;
}

/** Réunit les bases de trajets, le départ observé et le dernier vol du même numéro. */
export function combiner(bases: Trajet[], trace: Depart | null, ici: Ici & Observe, aeroports: Endroit[]): Parcours | null {
  const { depart, possible } = verifier(trace, ici);
  const vu = nommer(depart?.de ?? null, aeroports);
  const pose = nommer(depart?.a ?? null, aeroports);
  if (depart?.a) return vu || pose ? { de: vu, a: pose, vu: vu !== null } : null;
  const avantA = nommer(depart?.avant?.a ?? null, aeroports);
  const avantDe = nommer(depart?.avant?.de ?? null, aeroports);
  const vols: Trajet[] = [];
  // Du plus sûr au moins sûr : ce qui a été observé passe avant les bases remplies à la main.
  const listes = [observe(ici.trajet, aeroports), bases].map((l) => l.filter((x) => possible(x.de) || (vu && possible(x.a))));
  const premier = (f: (l: Trajet[]) => Trajet[]) => listes.reduce<Trajet | null>((t, l) => t ?? choisirTrajet(f(l), ici), null);
  if (vu) {
    // Le même numéro de vol, vu la dernière fois : plus sûr qu'une base jamais corrigée.
    if (avantA && (!avantDe || pareil(avantDe, vu)) && !pareil(avantA, vu)) vols.push({ de: vu, a: avantA, source: 'vu' });
    const direct = choisirTrajet(vols, ici) ?? premier((l) => l.filter((x) => pareil(x.de, vu)).map((x) => ({ ...x, de: vu })));
    const t = direct
      // Beaucoup de vols font l'aller et le retour : la base a souvent l'autre sens.
      ?? premier((l) => l.filter((x) => pareil(x.a, vu)).map((x) => ({ ...x, de: vu, a: x.de })));
    return { de: vu, a: t?.a ?? null, vu: true, ...(t && !direct ? { inverse: true } : {}) };
  }
  // Décollé d'ailleurs que le dit une base : elle parle d'un autre vol.
  const parti = depart?.de;
  const proche = (l: Trajet[]) => (parti ? l.filter((x) => distanceSphere(x.de.lat, x.de.lon, parti.lat, parti.lon) < 40_000) : l);
  if (avantDe && avantA && possible(avantDe)) vols.push({ de: avantDe, a: avantA, source: 'vu' });
  const t = choisirTrajet(proche(vols), ici) ?? premier(proche);
  return t && { de: t.de, a: t.a, vu: false };
}

/** Trajets connus pour le tableau d'un aéroport : les bases d'abord, la trace seulement si elles se trompent. */
export class Trajets {
  private connus = new Map<string, { bases: Trajet[] | null; depart?: Depart | null }>();
  private file: string[] = [];
  private enCours = 0;
  private aeroports: Endroit[] = [];

  constructor(private charger: (indicatif: string) => Promise<Trajet[]>) {
    void chargerAeroports().then((l) => (this.aeroports = l));
  }

  /** `douteux` : l'avion fait autre chose que ce que disent les bases. */
  demander(r: Ici & Observe & { hex: string; indicatif: string | null }, douteux?: (p: Parcours) => boolean): Parcours | null {
    const cle = `${r.hex}.${r.indicatif ?? ''}`;
    let x = this.connus.get(cle);
    if (!x) {
      if (this.connus.size > 1500) this.connus.clear();
      this.connus.set(cle, (x = { bases: null }));
      this.file.push(cle);
      this.lancer();
    }
    if (!x.bases && !r.trajet) return null;
    const p = combiner(x.bases ?? [], x.depart ?? null, r, this.aeroports);
    if (x.bases && x.depart === undefined && (!p || douteux?.(p))) {
      const y = x;
      y.depart = null;
      void demanderDepart(r.hex, r.indicatif).then((d) => (y.depart = d));
    }
    return p;
  }

  private lancer(): void {
    while (this.enCours < 4 && this.file.length) {
      const cle = this.file.shift()!;
      this.enCours++;
      void this.charger(cle.slice(cle.indexOf('.') + 1)).then((l) => {
        const x = this.connus.get(cle);
        if (x) x.bases = l;
        this.enCours--;
        this.lancer();
      });
    }
  }
}
