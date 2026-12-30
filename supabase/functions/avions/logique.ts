// Logique du proxy, séparée de Supabase pour pouvoir la tester.
import { type Depart, type Pas, aRetenir, chemin, joindre, lireTrace, resumer, urlTrace } from './traces.ts';
import { URLS_ALERTES, lireAlertes, lireRapports, urlRapports } from './dangers.ts';

/** Rayon de chaque demande, le maximum permis par adsb.fi. */
export const RAYON_NM = 250;
/** Les centres sont sur une grille : deux visiteurs au même endroit partagent la même réponse. */
const PAS = 2;

/** Centre de la grille le plus proche de ce point. */
export function centreZone(lat: number, lon: number): { lat: number; lon: number } {
  const la = Math.min(84, Math.max(-84, Math.round(lat / PAS) * PAS));
  const lo = Math.round(lon / PAS) * PAS;
  // La grille fait le tour de la Terre : 180° et -180° sont le même méridien. `+ 0` évite le zéro négatif.
  return { lat: la + 0, lon: (((lo + 180) % 360) + 360) % 360 - 180 + 0 };
}

const AGE_FRAIS_MS = 1800;
const AGE_SECOURS_MS = 15_000;

/** Bulletins météo (METAR) des aéroports autour d'un point, au plus une demande par 4 minutes et par zone. */
export const urlMeteo = (lat: number, lon: number) =>
  `https://aviationweather.gov/api/data/metar?bbox=${lat - 2.5},${Math.max(-180, lon - 3)},${lat + 2.5},${Math.min(180, lon + 3)}&format=json`;

/** Seuls les champs lus par le site sont renvoyés : la réponse est bien plus légère. */
const CHAMPS_AVION = (
  'hex flight r t desc lat lon seen_pos alt_baro alt_geom gs track true_heading baro_rate geom_rate roll type ownOp year category dbFlags squawk ' +
  'emergency nav_altitude_mcp nav_heading nav_qnh nav_modes ias tas mach mag_heading track_rate wd ws oat messages rssi trajet'
).split(' ');
const CHAMPS_METEO = ['icaoId', 'obsTime', 'rawOb', 'lat', 'lon'];
type Objet = Record<string, unknown>;
const garder = (o: Objet, champs: string[]) => Object.fromEntries(champs.filter((c) => o[c] !== undefined).map((c) => [c, o[c]]));

interface Demande {
  cle: string;
  url: string;
  fraisMs: number;
  secoursMs: number;
  /** Deuxième source, facultative : ses avions complètent la première. */
  complement?: string;
  flyitaly?: string;
  /** Plusieurs adresses lues ensemble : `alleger` reçoit la liste, avec `null` pour celles en panne. */
  urls?: string[];
  /** La réponse est du texte, pas du JSON. */
  texte?: boolean;
  /** Vérifie et allège la réponse. `null` = illisible. */
  alleger(corps: unknown): unknown;
}

export interface Retard {
  genre: 'depart' | 'arrivee' | 'sol' | 'arret' | 'ferme';
  cause: string;
  duree: string | null;
  max: string | null;
}

/** Lit le bulletin XML de la FAA : retards par aéroport américain (code à 3 lettres). */
export function lireRetards(xml: string): Record<string, Retard[]> | null {
  if (!xml.includes('<AIRPORT_STATUS_INFORMATION')) return null;
  const par: Record<string, Retard[]> = {};
  const lire = (bloc: string, nom: string) => bloc.match(new RegExp(`<${nom}>([^<]*)</${nom}>`))?.[1]?.trim() ?? null;
  const chaque = (balise: string, f: (bloc: string) => Omit<Retard, 'cause'> | null) => {
    for (const [, bloc] of xml.matchAll(new RegExp(`<${balise}>(.*?)</${balise}>`, 'gs'))) {
      const code = lire(bloc, 'ARPT');
      const r = code && /^[A-Z0-9]{3,4}$/.test(code) ? f(bloc) : null;
      if (r) (par[code!] ??= []).push({ ...r, cause: (lire(bloc, 'Reason') ?? '').slice(0, 80) });
    }
  };
  chaque('Ground_Delay', (b) => ({ genre: 'sol', duree: lire(b, 'Avg'), max: lire(b, 'Max') }));
  chaque('Program', () => ({ genre: 'arret', duree: null, max: null }));
  chaque('Delay', (b) => ({ genre: b.includes('Type="Arrival"') ? 'arrivee' : 'depart', duree: lire(b, 'Min'), max: lire(b, 'Max') }));
  // « CLSD TO » : fermé à certains avions seulement.
  chaque('Airport', (b) => (/CLSD TO /.test(b) ? null : { genre: 'ferme', duree: null, max: null }));
  return par;
}

function lireDemande(q: URLSearchParams): Demande | null {
  if (q.get('retards') === '1') {
    return { cle: 'retards', url: 'https://nasstatus.faa.gov/api/airport-status-information', texte: true, fraisMs: 300_000, secoursMs: 1_800_000, alleger: (c) => lireRetards(c as string) };
  }
  if (q.get('alertes') === '1') {
    return { cle: 'alertes', url: URLS_ALERTES[0], urls: URLS_ALERTES, fraisMs: 300_000, secoursMs: 1_800_000, alleger: (c) => lireAlertes(c as unknown[], Date.now() / 1000) };
  }
  const zone = validerZone(q);
  if (zone && q.get('rapports') === '1') {
    return { cle: `rapports:${zone.lat},${zone.lon}`, url: urlRapports(zone.lat, zone.lon), fraisMs: 300_000, secoursMs: 1_800_000, alleger: lireRapports };
  }
  if (zone && q.get('meteo') === '1') {
    return {
      cle: `meteo:${zone.lat},${zone.lon}`, url: urlMeteo(zone.lat, zone.lon), fraisMs: 240_000, secoursMs: 5_400_000,
      alleger: (c) => (Array.isArray(c) ? c.map((m) => garder(m, CHAMPS_METEO)) : null),
    };
  }
  return zone && {
    cle: `${zone.lat},${zone.lon},${zone.dist}`,
    url: `https://opendata.adsb.fi/api/v3/lat/${zone.lat}/lon/${zone.lon}/dist/${zone.dist}`,
    complement: `https://api.adsb.lol/v2/point/${zone.lat}/${zone.lon}/${zone.dist}`,
    // Leur rayon est en kilomètres. `with=route` ajoute le trajet observé de chaque numéro de vol.
    flyitaly: `${FLYITALY}/v2/lat/${zone.lat}/lon/${zone.lon}/dist/${Math.floor(zone.dist * 1.852)}?with=route`,
    fraisMs: AGE_FRAIS_MS,
    secoursMs: AGE_SECOURS_MS,
    alleger: (c) => {
      const { now, ac } = c as { now?: unknown; ac?: unknown };
      return Array.isArray(ac) ? { now, ac: ac.map((a) => garder(a, CHAMPS_AVION)) } : null;
    },
  };
}

export const FLYITALY = 'https://api.flyitalyadsb.com';
interface Lot { now: number; ac: Objet[] }
const enMs = (t: number) => (t < 1e11 ? t * 1000 : t);

const RADIAN = Math.PI / 180;
/**
 * Écart entre les heures des deux réseaux, en secondes. Chacun date ses positions à sa façon : sans correction,
 * un avion avance ou recule de 200 m quand sa source change. Les avions vus par les deux le mesurent :
 * la distance entre les deux positions, divisée par la vitesse, donne le vrai temps entre elles.
 */
export function decalage(a: Lot, b: Lot): number {
  const par = new Map(a.ac.map((x) => [x.hex, x]));
  const retard = (enMs(a.now) - enMs(b.now)) / 1000;
  const ecarts: number[] = [];
  for (const y of b.ac) {
    const x = par.get(y.hex);
    const n = [x?.lat, x?.lon, x?.gs, x?.track, x?.seen_pos, y.lat, y.lon, y.gs, y.track, y.seen_pos];
    if (!n.every((v): v is number => typeof v === 'number')) continue;
    const [la, lo, v, c, ageA, lb, lob, vb, cb, ageB] = n;
    const vire = Math.abs(((cb - c + 540) % 360) - 180);
    if (v < 150 || vb < 150 || vire > 3 || ageA > 10 || ageB > 20) continue;
    const est = (((lob - lo + 540) % 360) - 180) * 111_195 * Math.cos(la * RADIAN);
    const nord = (lb - la) * 111_195;
    const vrai = (est * Math.sin(c * RADIAN) + nord * Math.cos(c * RADIAN)) / (((v + vb) / 2) * 0.5144);
    // Heure annoncée de `y` moins celle de `x`.
    ecarts.push(vrai - (ageA - ageB - retard));
  }
  if (ecarts.length < 8) return 0;
  const m = ecarts.sort((p, q) => p - q)[ecarts.length >> 1];
  return Math.abs(m) < 5 ? m : 0;
}

/**
 * Ajoute les avions de la deuxième source. Pour un avion vu par les deux, la position la plus récente gagne :
 * chaque réseau a ses propres antennes, et l'un capte souvent un atterrissage que l'autre perd.
 */
export function fusionner(a: Lot, b: Lot): Lot {
  const now = enMs(a.now);
  const retard = (now - enMs(b.now)) / 1000 - decalage(a, b);
  const par = new Map(a.ac.map((x) => [x.hex, x]));
  for (const x of b.ac) {
    if (typeof x.seen_pos !== 'number' || typeof x.hex !== 'string') continue;
    // Âge de la position ramené à l'heure de la première source. Il peut être un peu négatif : plus récent que son dernier lot.
    const age = Math.round(Math.max(-4, x.seen_pos + retard) * 1000) / 1000;
    const vu = par.get(x.hex);
    if (vu && typeof vu.seen_pos === 'number' && vu.seen_pos <= age + 0.3) {
      if (x.trajet) par.set(x.hex, { ...vu, trajet: x.trajet });
      continue;
    }
    par.set(x.hex, { ...vu, ...x, seen_pos: age });
  }
  return { now, ac: [...par.values()] };
}

/**
 * adsb.lol permet 500 demandes par jour et par adresse. La moitié est réservée aux traces, qui donnent les départs :
 * sinon, compléter la carte toutes les 2 secondes épuiserait tout en un quart d'heure.
 */
const RESERVE = 250;
let complementApres = 0;
let tracesApres = 0;
export const oublierPannes = () => {
  complementApres = tracesApres = flyitalyApres = 0;
  copies.clear();
  traces.length = 0;
};

function noterQuota(rep: Response): void {
  const lire = (nom: string) => Number.parseInt(rep.headers.get(nom) ?? '', 10);
  const reste = lire('x-ratelimit-remaining');
  const fin = Date.now() + (lire('retry-after') || lire('x-ratelimit-reset') || 60) * 1000;
  if (rep.status === 429) complementApres = tracesApres = fin;
  else if (reste < 10) complementApres = tracesApres = fin;
  else if (reste < RESERVE) complementApres = fin;
}

/** 30 demandes par minute et 300 000 par mois : la même réponse sert deux ou trois fois. */
const COPIE_MS = 4500;
const COPIE_MAX_MS = 15_000;
let flyitalyApres = 0;
const copies = new Map<string, { lot: Lot; recu: number }>();

/** Appelle FlyItalyADSB en respectant ses limites. `null` : en pause. */
async function appelerFlyitaly(url: string, o: Outils, delaiMs?: number): Promise<Response | null> {
  if (!o.flyitaly || Date.now() < flyitalyApres) return null;
  const rep = await o.appeler(url, delaiMs);
  const lire = (nom: string) => Number(rep.headers.get(nom)) || 0;
  const [vus, max] = [lire('x-fia-used-month'), lire('x-fia-quota-month')];
  let pause = 0;
  if (rep.status === 429) pause = lire('retry-after') || 3600;
  else if (rep.status === 401 || rep.status === 403) pause = 1800;
  else if (max && vus > max * 0.98) pause = 3600;
  if (pause) {
    console.warn(`FlyItalyADSB en pause ${pause} s : ${rep.status}, ${vus}/${max} ce mois-ci`);
    flyitalyApres = Date.now() + pause * 1000;
  }
  return rep;
}

async function lireFlyitaly(d: Demande, o: Outils): Promise<Lot | null> {
  if (!d.flyitaly) return null;
  const copie = copies.get(d.cle);
  const age = copie ? Date.now() - copie.recu : Infinity;
  if (age < COPIE_MS) return copie!.lot;
  try {
    const rep = await appelerFlyitaly(d.flyitaly, o, 2500);
    if (rep?.ok) {
      const { now, ac } = (await rep.json()) as { now?: unknown; ac?: unknown };
      if (typeof now !== 'number' || !Array.isArray(ac)) throw new Error('FlyItalyADSB : réponse inattendue');
      const lot = { now, ac: ac.map((a: Objet) => {
        const r = a.route as { from_iata?: string; to_iata?: string } | undefined;
        return garder(r?.from_iata && r.to_iata ? { ...a, trajet: `${r.from_iata}-${r.to_iata}` } : a, CHAMPS_AVION);
      }) };
      if (!copies.size) console.log(`FlyItalyADSB : ${ac.length} avions, ${rep.headers.get('x-fia-used-month')} demandes ce mois-ci`);
      if (copies.size > 8) copies.clear();
      copies.set(d.cle, { lot, recu: Date.now() });
      return lot;
    }
  } catch (e) {
    console.warn(e);
  }
  return age < COPIE_MAX_MS ? copie!.lot : null;
}

/** FlyItalyADSB d'abord ; adsb.lol prend la relève, pour garder son petit quota. */
const completer = async (d: Demande, o: Outils) => (await lireFlyitaly(d, o)) ?? completerLol(d, o);

async function completerLol(d: Demande, o: Outils): Promise<Lot | null> {
  if (!d.complement || Date.now() < complementApres) return null;
  try {
    const rep = await o.appeler(d.complement, 2500);
    noterQuota(rep);
    if (!rep.ok) throw new Error(`${d.complement} : ${rep.status}`);
    const lot = d.alleger(await rep.json()) as Lot | null;
    return lot && typeof lot.now === 'number' ? lot : null;
  } catch (e) {
    console.warn(e);
    complementApres = Math.max(complementApres, Date.now() + 60_000);
    return null;
  }
}

/** La carte prend 14 demandes par minute au plus ; le reste va aux traces. */
const TRACES_MIN = 14;
const traces: number[] = [];

const jourUtc = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Trace d'aujourd'hui selon FlyItalyADSB, avec la veille si l'avion était déjà en vol à minuit (UTC). */
async function traceFlyitaly(hex: string, o: Outils): Promise<unknown> {
  const lire = async (t: number) => {
    while (traces.length && Date.now() - traces[0] > 60_000) traces.shift();
    if (traces.length >= TRACES_MIN) throw new Error('Assez de traces pour cette minute');
    traces.push(Date.now());
    const rep = await appelerFlyitaly(`${FLYITALY}/v2/history/${hex}/${jourUtc(t)}`, o);
    if (!rep?.ok) return null;
    return (await rep.json()) as unknown;
  };
  try {
    const jour = await lire(Date.now());
    const vols = lireTrace(jour);
    if (!vols || vols.length !== 1 || vols[0].de || vols[0].a) return jour;
    return joindre(await lire(Date.now() - 86_400_000), jour);
  } catch (e) {
    console.warn(e);
    return null;
  }
}

async function traceLol(hex: string, o: Outils): Promise<unknown> {
  if (Date.now() < tracesApres) return null;
  try {
    const rep = await o.appeler(urlTrace(hex));
    noterQuota(rep);
    const c: unknown = rep.status === 404 ? { timestamp: 0, trace: [] } : rep.ok ? await rep.json() : null;
    if (!lireTrace(c)) throw new Error(`Trace ${hex} : ${rep.status}`);
    return c;
  } catch (e) {
    console.warn(e);
    return null;
  }
}

const DEPARTS_MAX = 6;
/** Le « 2 » écarte les départs gardés avant la correction du découpage des vols. */
const cleDepart = (x: string) => `depart:2:${x}`;
interface Copie extends Depart { ttl: number }

/** Départs vus dans les traces. Un avion absent de la réponse n'a pas pu être lu : le site peut réessayer plus tard. */
async function lireDeparts(q: string, o: Outils): Promise<Record<string, Depart> | null> {
  const demandes = [...new Set(q.split(','))];
  if (demandes.length > DEPARTS_MAX || !demandes.every((x) => /^[0-9a-f]{6}\.[A-Z\d]{0,8}$/.test(x))) return null;
  const cles = demandes.flatMap((x) => [cleDepart(x), `vol:${x.slice(7)}`]);
  const gardes = new Map((await o.lire(cles)).map((c) => [c.cle, c]));
  const nouveaux: Record<string, string> = {};
  const rendus = await Promise.all(demandes.map(async (x): Promise<[string, Depart] | null> => {
    const [hex, vol] = x.split('.');
    const copie = gardes.get(cleDepart(x));
    const connu = gardes.get(`vol:${vol}`);
    const avant = connu ? (JSON.parse(connu.corps) as NonNullable<Depart['avant']>) : null;
    if (copie) {
      const { ttl, ...d } = JSON.parse(copie.corps) as Copie;
      if (copie.age_ms < ttl) return [x, { ...d, avant: d.avant ?? avant }];
    }
    let vols = lireTrace(await traceFlyitaly(hex, o));
    // Décollage non capté par le premier réseau : l'autre l'a peut-être vu.
    if (!vols?.at(-1)?.de) {
      const autres = lireTrace(await traceLol(hex, o));
      if (autres && (!vols || autres.at(-1)?.de)) vols = autres;
    }
    if (!vols) return null;
    const d = resumer(vols, vol || null, Date.now() / 1000);
    // Le départ d'un vol de ligne ne change pas. Un petit avion se pose et repart souvent sous le même nom.
    const ligne = /^[A-Z]{3}\d/.test(vol);
    const fin = vols.at(-1)?.dernier;
    // Sûr seulement si la trace montre l'avion en plein vol en ce moment. Sinon, elle parle peut-être du vol d'avant.
    const enVol = Boolean(fin && Date.now() / 1000 - fin.t < 600 && (fin.alt ?? 0) > 10_000);
    const ttl = !d.de || d.a || !enVol ? 240_000 : ligne ? 10 * 3_600_000 : 1_800_000;
    nouveaux[cleDepart(x)] = JSON.stringify({ ...d, ttl } satisfies Copie);
    for (const [cle, v] of Object.entries(aRetenir(vols))) nouveaux[cle] = JSON.stringify(v);
    return [x, { ...d, avant: d.avant ?? avant }];
  }));
  if (Object.keys(nouveaux).length) await o.retenir(nouveaux);
  return Object.fromEntries(rendus.filter((r) => r !== null));
}

/** Chemin parcouru par un avion depuis son décollage. `null` : aucun réseau ne répond. */
async function lireChemin(hex: string, o: Outils): Promise<string | null> {
  const cle = `trace:${hex}`;
  const [copie] = await o.lire([cle]);
  if (copie && copie.age_ms < 90_000) return copie.corps;
  const debute = (l: Pas[] | null) => Boolean(l?.length && (l[0][4] ?? 0) < 5_000);
  let l = chemin(await traceFlyitaly(hex, o));
  if (!debute(l)) {
    const autre = chemin(await traceLol(hex, o));
    if (autre && (!l || debute(autre))) l = autre;
  }
  if (!l) return copie?.corps ?? null;
  const corps = JSON.stringify(l);
  await o.retenir({ [cle]: corps });
  return corps;
}

/** Renseignements qui ne changent presque jamais : envoyés une seule fois à chaque visiteur. */
const FIXES = 'flight r t desc type ownOp year category dbFlags squawk emergency trajet'.split(' ');
/** Lus seulement dans la fiche de l'avion choisi. */
const DETAILS = 'messages rssi ias tas mach mag_heading track_rate wd ws oat nav_modes nav_qnh nav_altitude_mcp'.split(' ');
/** Un avion sur douze garde ses détails : le site en tire la déclinaison magnétique du coin. */
const TEMOIN = 12;

/** Ajoute à chaque avion `st` : l'heure du lot où ses renseignements fixes ont changé. */
export function dater(lot: Lot, ancien: string | null): Lot {
  let avant = new Map<unknown, Objet>();
  let heure = lot.now;
  try {
    if (ancien) {
      const l = JSON.parse(ancien) as Lot;
      avant = new Map(l.ac.map((a) => [a.hex, a]));
      // Toujours après le lot précédent, même si l'horloge du réseau recule : aucun changement n'est manqué.
      heure = Math.max(lot.now, enMs(l.now) + 1);
    }
  } catch {
    // Copie illisible : tout est renvoyé.
  }
  return { now: lot.now, ac: lot.ac.map((a) => {
    const v = avant.get(a.hex);
    if (typeof v?.st !== 'number') return { ...a, st: heure };
    // Un réseau ne connaît pas toujours tout : ce que l'autre a déjà dit reste vrai.
    const x: Objet = { ...garder(v, FIXES), ...a };
    // Autre numéro de vol : l'ancien trajet ne vaut plus rien.
    if (x.flight !== v.flight && a.trajet === undefined) delete x.trajet;
    return { ...x, st: FIXES.every((c) => x[c] === v[c]) ? v.st : heure };
  }) };
}

/** Réponse allégée : `depuis` = heure du dernier lot reçu par ce visiteur, `pour` = avion dont il lit la fiche. */
export function alleger(corps: string, depuis: number, pour: string | null): string {
  const { now, ac } = JSON.parse(corps) as Lot;
  return JSON.stringify({ now, ac: ac.map((a, i) => {
    const x = { ...a };
    if (a.hex !== pour && i % TEMOIN) for (const c of DETAILS) delete x[c];
    if (typeof a.st === 'number' && a.st <= depuis) {
      for (const c of FIXES) delete x[c];
      x.m = 1;
    }
    delete x.st;
    return x;
  }) });
}

/** Lignes du journal de bugs, vérifiées et raccourcies. `null` : message refusé. */
export function lireJournal(texte: string): { session: string; version: string; appareil: string; lignes: Objet[] } | null {
  if (texte.length > 16_000) return null;
  try {
    const { session, version, appareil, lignes } = JSON.parse(texte) as Record<string, unknown>;
    if (typeof session !== 'string' || !/^[\w-]{6,40}$/.test(session) || !Array.isArray(lignes)) return null;
    return {
      session, version: String(version ?? '').slice(0, 40), appareil: String(appareil ?? '').slice(0, 300),
      lignes: lignes.slice(0, 30).map((l: Objet) => ({ genre: String(l?.genre ?? '?').slice(0, 20), message: String(l?.message ?? '').slice(0, 600), donnees: JSON.stringify(l?.donnees ?? null).length < 2_000 ? l?.donnees ?? null : null })),
    };
  } catch {
    return null;
  }
}

export interface Outils {
  noter?(j: NonNullable<ReturnType<typeof lireJournal>>): Promise<void>;
  /** Lecture et écriture par lot, sans verrou. */
  lire(cles: string[]): Promise<{ cle: string; corps: string; age_ms: number }[]>;
  retenir(lot: Record<string, string>): Promise<void>;
  reserver(cle: string, ageMaxMs: number): Promise<{ corps: string | null; age_ms: number | null; reserve: boolean }>;
  enregistrer(cle: string, corps: string): Promise<void>;
  bloquer(ms: number): Promise<void>;
  appeler(url: string, delaiMs?: number): Promise<Response>;
  dormir(ms: number): Promise<void>;
  origines: string[];
  /** Vrai si la clé de FlyItalyADSB est installée. */
  flyitaly?: boolean;
}

export function validerZone(q: URLSearchParams): { lat: number; lon: number; dist: number } | null {
  // Pages déjà ouvertes avec l'ancienne version du site : elles demandent toujours Montréal.
  const ancienne = q.get('lat') === '45.5' && q.get('lon') === '-73.5';
  if (ancienne || (q.get('meteo') === '1' && !q.has('lat'))) return { ...centreZone(45.5, -73.5), dist: RAYON_NM };
  const lire = (nom: string) => {
    const t = q.get(nom);
    return t && /^-?\d{1,3}(\.\d{1,4})?$/.test(t) ? Number(t) : NaN;
  };
  const [lat, lon] = [lire('lat'), lire('lon')];
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  // Seuls les points de la grille sont permis : une adresse au hasard ne peut pas épuiser la limite d'adsb.fi.
  const c = centreZone(lat, lon);
  return c.lat === lat && c.lon === lon ? { lat, lon, dist: RAYON_NM } : null;
}

export async function repondre(req: Request, o: Outils): Promise<Response> {
  const origine = req.headers.get('origin') ?? '';
  const permise = o.origines.includes(origine);
  const entetes: Record<string, string> = { Vary: 'Origin', 'Cache-Control': 'no-store' };
  if (permise) {
    entetes['Access-Control-Allow-Origin'] = origine;
    entetes['Access-Control-Expose-Headers'] = 'Retry-After';
  }
  const erreur = (code: number, message: string, plus: Record<string, string> = {}) =>
    new Response(JSON.stringify({ erreur: message }), {
      status: code,
      headers: { ...entetes, ...plus, 'Content-Type': 'application/json' },
    });
  const succes = (corps: string) =>
    new Response(corps, { headers: { ...entetes, 'Content-Type': 'application/json' } });

  if (!permise) return erreur(403, 'Origine non permise');
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...entetes, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '86400' } });
  }
  const q = new URL(req.url).searchParams;
  if (req.method === 'POST' && q.get('journal') === '1' && o.noter) {
    const j = lireJournal(await req.text());
    if (!j) return erreur(400, 'Journal illisible');
    await o.noter(j);
    return new Response(null, { status: 204, headers: entetes });
  }
  if (req.method !== 'GET') return erreur(405, 'Méthode non permise');
  const departs = q.get('departs');
  if (departs) {
    const l = await lireDeparts(departs, o);
    return l ? succes(JSON.stringify(l)) : erreur(400, 'Avions non permis');
  }
  const trace = q.get('trace');
  if (trace) {
    if (!/^[0-9a-f]{6}$/.test(trace)) return erreur(400, 'Avion non permis');
    const l = await lireChemin(trace, o);
    return l ? succes(l) : erreur(503, 'Trace non disponible', { 'Retry-After': '30' });
  }
  const d = lireDemande(q);
  if (!d) return erreur(400, 'Zone non permise');

  // Demande allégée : seulement pour les avions, et si le visiteur la comprend.
  const depuis = q.get('depuis');
  const pour = q.get('pour');
  const avions = (corps: string) => succes(d.complement && depuis !== null ? alleger(corps, Number(depuis) || 0, pour) : corps.replace(/,"st":\d+/g, ''));
  for (let essai = 0; essai < 8; essai++) {
    const c = await o.reserver(d.cle, d.fraisMs);
    const age = c.age_ms ?? Infinity;
    if (c.corps && age < d.fraisMs) return avions(c.corps);
    const secours = c.corps && age < d.secoursMs ? c.corps : null;

    if (!c.reserve) {
      // Quelqu'un d'autre est déjà en train de demander la suite.
      if (secours) return avions(secours);
      await o.dormir(400);
      continue;
    }
    try {
      if (d.urls) {
        const lus = await Promise.all(d.urls.map((u) => o.appeler(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
        const utile = d.alleger(lus);
        if (!utile) throw new Error('Réponse inattendue');
        const corps = JSON.stringify(utile);
        await o.enregistrer(d.cle, corps);
        return succes(corps);
      }
      const [rep, plus] = await Promise.all([o.appeler(d.url).catch((e) => new Response(String(e), { status: 504 })), completer(d, o)]);
      // adsb.fi en panne : l'autre réseau suffit pour ne pas vider la carte.
      const seul = async () => {
        const corps = JSON.stringify(dater({ ...plus!, now: enMs(plus!.now) }, c.corps));
        await o.enregistrer(d.cle, corps);
        return avions(corps);
      };
      if (rep.status === 429 && d.complement) {
        const s = Math.max(30, Number(rep.headers.get('retry-after')) || 0);
        await o.bloquer(s * 1000);
        if (plus?.ac.length) return await seul();
        return secours ? avions(secours) : erreur(429, 'Limite d’adsb.fi atteinte', { 'Retry-After': String(s) });
      }
      if (!rep.ok && plus?.ac.length) return await seul();
      if (!rep.ok) throw new Error(`${d.url} : ${rep.status}`);
      const utile = d.alleger(await (d.texte ? rep.text() : rep.json()));
      if (!utile) throw new Error('Réponse inattendue');
      const lot = d.complement && typeof (utile as Lot).now === 'number' ? (utile as Lot) : null;
      const corps = JSON.stringify(lot ? dater(plus ? fusionner(lot, plus) : { ...lot, now: enMs(lot.now) }, c.corps) : utile);
      await o.enregistrer(d.cle, corps);
      return avions(corps);
    } catch (e) {
      console.error(e);
      return secours ? avions(secours) : erreur(502, 'La source ne répond pas');
    }
  }
  return erreur(503, 'Réessaie dans un instant', { 'Retry-After': '3' });
}
