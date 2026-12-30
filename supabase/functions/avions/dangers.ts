// Alertes météo pour l'aviation et rapports de pilotes, publiés par aviationweather.gov (NOAA).

type Objet = Record<string, unknown>;

export type Genre = 'turbulence' | 'relief' | 'cisaillement' | 'orage' | 'givre' | 'cendres' | 'cyclone' | 'autre';
export type Force = 'legere' | 'moderee' | 'forte' | 'extreme';

export interface Alerte {
  genre: Genre;
  force: Force | null;
  /** Limites en pieds. `null` = non précisée. */
  bas: number | null;
  haut: number | null;
  /** Secondes depuis 1970. */
  de: number;
  a: number;
  /** Direction et vitesse (nœuds) du déplacement. */
  vers: string | null;
  vitesse: number | null;
  origine: string;
  brut: string;
  /** Un ou plusieurs contours : [lon, lat, lon, lat…]. */
  contours: number[][];
}

export interface Rapport {
  lat: number;
  lon: number;
  quand: number;
  pieds: number | null;
  avion: string | null;
  /** `null` = le pilote dit que l'air est calme. */
  force: Force | null;
  sorte: string | null;
  frequence: string | null;
  bas: number | null;
  haut: number | null;
  brut: string;
}

const API = 'https://aviationweather.gov/api/data';
/** SIGMET des États-Unis, SIGMET du reste du monde, G-AIRMET (alertes modérées, États-Unis). */
export const URLS_ALERTES = [`${API}/airsigmet?format=json`, `${API}/isigmet?format=json`, `${API}/gairmet?format=json`];
export const urlRapports = (lat: number, lon: number) =>
  `${API}/pirep?format=json&age=3&bbox=${Math.max(-90, lat - 7)},${Math.max(-180, lon - 9)},${Math.min(90, lat + 7)},${Math.min(180, lon + 9)}`;

const nombre = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Les G-AIRMET et les pilotes donnent les altitudes en centaines de pieds. « SFC » = le sol. */
const centaines = (v: unknown) => (v === 'SFC' ? 0 : nombre(v) === null ? null : nombre(v)! * 100);

function genre(h: string): Genre {
  if (/TURB/.test(h)) return 'turbulence';
  if (/MTW/.test(h)) return 'relief';
  if (/LLWS/.test(h)) return 'cisaillement';
  if (/TS|CONV/.test(h)) return 'orage';
  if (/ICE|ICING/.test(h)) return 'givre';
  if (/VA|ASH/.test(h)) return 'cendres';
  if (/TC|TROP/.test(h)) return 'cyclone';
  return 'autre';
}

const FORCES: [RegExp, Force][] = [[/EXTRM|EXTREME/, 'extreme'], [/SEV/, 'forte'], [/MOD/, 'moderee'], [/LGT/, 'legere']];
/** « LGT-MOD » compte comme modérée : on garde le plus fort des deux. */
export const lireForce = (t: unknown): Force | null => FORCES.find(([m]) => m.test(String(t ?? '')))?.[1] ?? null;

function lireContours(coords: unknown): number[][] {
  if (!Array.isArray(coords) || !coords.length) return [];
  const boucles = (Array.isArray(coords[0]) ? coords : [coords]) as { lat: unknown; lon: unknown }[][];
  // 0,01° ≈ 1 km : bien assez précis pour une zone de 300 km.
  const court = (v: unknown) => Math.round(Number(v) * 100) / 100;
  return boucles
    .map((b) => b.flatMap((p) => [court(p.lon), court(p.lat)]))
    .filter((b) => b.length >= 6 && b.every(Number.isFinite));
}

export function lireAlertes([etatsUnis, monde, gairmet]: unknown[], maintenantS: number): Alerte[] | null {
  if (![etatsUnis, monde, gairmet].some(Array.isArray)) return null;
  const liste = (l: unknown) => (Array.isArray(l) ? (l as Objet[]) : []);
  const alertes: Alerte[] = [];
  const texte = (v: unknown) => String(v ?? '').trim();
  const bruts = (v: unknown) => texte(v).slice(0, 700);

  for (const x of liste(etatsUnis)) {
    // « OUTLOOK » : simple perspective pour plus tard, pas une alerte.
    if (x.airSigmetType === 'OUTLOOK') continue;
    const vitesse = nombre(x.movementSpd);
    alertes.push({
      genre: genre(texte(x.hazard)), force: x.airSigmetType === 'SIGMET' ? 'forte' : 'moderee',
      bas: nombre(x.altitudeLow1), haut: nombre(x.altitudeHi1), de: Number(x.validTimeFrom), a: Number(x.validTimeTo),
      // Un vent « 21040KT » vient du 210° : la zone va dans l'autre sens.
      vers: vitesse && nombre(x.movementDir) !== null ? String((Number(x.movementDir) + 180) % 360) : null, vitesse: vitesse || null,
      origine: 'États-Unis', brut: bruts(x.rawAirSigmet), contours: lireContours(x.coords),
    });
  }
  for (const x of liste(monde)) {
    const vitesse = nombre(x.spd);
    alertes.push({
      genre: genre(texte(x.hazard)), force: 'forte', bas: nombre(x.base), haut: nombre(x.top),
      de: Number(x.validTimeFrom), a: Number(x.validTimeTo), vers: vitesse && x.dir !== '-' ? texte(x.dir) || null : null, vitesse: vitesse || null,
      origine: texte(x.firName).replace(/^\S{4}\s+/, ''), brut: bruts(x.rawSigmet), contours: lireContours(x.coords),
    });
  }
  // Les G-AIRMET sont des photos prises toutes les 3 heures : on garde la plus proche de maintenant.
  const g = liste(gairmet).filter((x) => /^(TURB-HI|TURB-LO|LLWS|ICE)$/.test(texte(x.hazard)) && x.geom === 'AREA');
  const heure = (x: Objet) => Date.parse(texte(x.validTime)) / 1000;
  const proche = new Map<string, number>();
  for (const x of g) {
    const h = texte(x.hazard);
    const deja = proche.get(h);
    if (deja === undefined || Math.abs(heure(x) - maintenantS) < Math.abs(deja - maintenantS)) proche.set(h, heure(x));
  }
  for (const x of g) {
    const t = heure(x);
    if (proche.get(texte(x.hazard)) !== t || Math.abs(t - maintenantS) > 3 * 3600) continue;
    alertes.push({
      genre: genre(texte(x.hazard)), force: lireForce(x.severity) ?? 'moderee', bas: centaines(x.base), haut: centaines(x.top),
      de: t - 5400, a: t + 5400, vers: null, vitesse: null, origine: 'États-Unis', brut: '', contours: lireContours(x.coords),
    });
  }
  return alertes.filter((x) => x.contours.length && x.a > maintenantS && Number.isFinite(x.de));
}

/** Rapports qui parlent de turbulence, y compris « aucune ». */
export function lireRapports(c: unknown): Rapport[] | null {
  if (!Array.isArray(c)) return null;
  const rapports: Rapport[] = [];
  for (const x of c as Objet[]) {
    const deux = lireForce(x.tbInt2);
    const un = lireForce(x.tbInt1);
    if ((!un && !deux && x.tbInt1 !== 'NEG') || nombre(x.lat) === null || nombre(x.lon) === null) continue;
    const ordre = FORCES.map(([, f]) => f);
    const second = Boolean(deux && (!un || ordre.indexOf(deux) < ordre.indexOf(un)));
    const n = second ? 2 : 1;
    const pieds = centaines(x.fltLvl);
    rapports.push({
      lat: Number(x.lat), lon: Number(x.lon), quand: Number(x.obsTime), pieds: pieds || null,
      avion: String(x.acType ?? '').trim() || null, force: second ? deux : un,
      sorte: String(x[`tbType${n}`] ?? '') || null, frequence: String(x[`tbFreq${n}`] ?? '') || null,
      bas: centaines(x[`tbBas${n}`]), haut: centaines(x[`tbTop${n}`]), brut: String(x.rawOb ?? '').slice(0, 400),
    });
  }
  return rapports;
}
