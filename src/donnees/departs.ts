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
}

const LOT = 6;
const ESSAIS = 3;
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
  planifier(manque ? 8000 : 150);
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
    : !l.sol && grands[0] && grands[0].d < 30_000 && (!grands[1] || grands[1].d > 2 * grands[0].d) && grands[0].d < 3 * tri[0].d ? grands[0] : null;
  return choix && { code: choix.a.code, ville: choix.a.nom, lat: choix.a.lat, lon: choix.a.lon };
}

const pareil = (x: { lat: number; lon: number }, y: { lat: number; lon: number }) => distanceSphere(x.lat, x.lon, y.lat, y.lon) < 15_000;

/** Réunit les bases de trajets, le départ observé et le dernier vol du même numéro. */
export function combiner(bases: Trajet[], depart: Depart | null, ici: Ici, aeroports: Endroit[]): Parcours | null {
  const vu = nommer(depart?.de ?? null, aeroports);
  const pose = nommer(depart?.a ?? null, aeroports);
  if (depart?.a) return vu || pose ? { de: vu, a: pose, vu: vu !== null } : null;
  const avantA = nommer(depart?.avant?.a ?? null, aeroports);
  const avantDe = nommer(depart?.avant?.de ?? null, aeroports);
  const vols: Trajet[] = [];
  if (vu) {
    const essayer = (l: Trajet[]) => choisirTrajet(l, ici);
    // Le même numéro de vol, vu la dernière fois : plus sûr qu'une base jamais corrigée.
    if (avantA && (!avantDe || pareil(avantDe, vu)) && !pareil(avantA, vu)) vols.push({ de: vu, a: avantA, source: 'vu' });
    const t = essayer(vols) ?? essayer(bases.filter((x) => pareil(x.de, vu)).map((x) => ({ ...x, de: vu })))
      // Beaucoup de vols font l'aller et le retour : la base a souvent l'autre sens.
      ?? essayer(bases.filter((x) => pareil(x.a, vu)).map((x) => ({ ...x, de: vu, a: x.de })));
    return { de: vu, a: t?.a ?? null, vu: true };
  }
  // Décollé d'un petit aérodrome sans vols réguliers : les bases parlent d'un autre vol.
  if (depart?.de?.sol) return null;
  if (avantDe && avantA) vols.push({ de: avantDe, a: avantA, source: 'vu' });
  const t = choisirTrajet(vols, ici) ?? choisirTrajet(bases, ici);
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
  demander(r: Ici & { hex: string; indicatif: string | null }, douteux?: (p: Parcours) => boolean): Parcours | null {
    const cle = `${r.hex}.${r.indicatif ?? ''}`;
    let x = this.connus.get(cle);
    if (!x) {
      if (this.connus.size > 1500) this.connus.clear();
      this.connus.set(cle, (x = { bases: null }));
      this.file.push(cle);
      this.lancer();
    }
    if (!x.bases) return null;
    const p = combiner(x.bases, x.depart ?? null, r, this.aeroports);
    if (x.depart === undefined && (!p || douteux?.(p))) {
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
