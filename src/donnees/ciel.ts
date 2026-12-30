// Météo de n'importe quel endroit : modèles des services météo nationaux, servis par Open-Meteo (CC BY 4.0).

export interface Heure { quand: number; temperature: number; code: number; pluiePct: number | null; jour: boolean }
export interface Ciel {
  temperature: number;
  ressenti: number;
  code: number;
  jour: boolean;
  nuages: number;
  humidite: number;
  pression: number;
  pluieMm: number;
  ventKmh: number;
  ventDe: number;
  rafalesKmh: number;
  visibiliteKm: number | null;
  altitudeM: number;
  /** Vent vers 34 000 pi, là où volent les avions de ligne. */
  hautKmh: number | null;
  hautDe: number | null;
  /** Décalage de l'heure locale, en secondes. */
  decalage: number;
  heures: Heure[];
}

const CODES: [number, string, string][] = [
  // code maximum, texte, symbole
  [0, 'Dégagé', '☀️'], [1, 'Plutôt dégagé', '🌤️'], [2, 'Partiellement nuageux', '⛅'], [3, 'Couvert', '☁️'], [48, 'Brouillard', '🌫️'], [55, 'Bruine', '🌦️'],
  [57, 'Bruine verglaçante', '🌧️'], [61, 'Pluie faible', '🌦️'], [63, 'Pluie', '🌧️'], [65, 'Forte pluie', '🌧️'], [67, 'Pluie verglaçante', '🌧️'],
  [71, 'Neige faible', '🌨️'], [73, 'Neige', '🌨️'], [75, 'Forte neige', '❄️'], [77, 'Neige en grains', '🌨️'], [81, 'Averses', '🌦️'], [82, 'Fortes averses', '🌧️'],
  [86, 'Averses de neige', '🌨️'], [95, 'Orage', '⛈️'], [99, 'Orage avec grêle', '⛈️'],
];
/** Code météo de l'Organisation météorologique mondiale → mots simples. */
export function lireCode(code: number, jour: boolean): { texte: string; symbole: string } {
  const [, texte, symbole] = CODES.find(([max]) => code <= max) ?? [0, 'Inconnu', '·'];
  return { texte, symbole: !jour && code <= 1 ? '🌙' : !jour && code === 2 ? '☁️' : symbole };
}

const ACTUEL = 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,visibility';
const PAR_HEURE = 'temperature_2m,weather_code,precipitation_probability,is_day,wind_speed_250hPa,wind_direction_250hPa';

type Colonnes = Record<string, (number | null)[]>;
export function lireCiel(r: { elevation: number; utc_offset_seconds: number; current: Record<string, number>; hourly: Colonnes }): Ciel {
  const c = r.current;
  const h = r.hourly;
  return {
    temperature: c.temperature_2m, ressenti: c.apparent_temperature, code: c.weather_code, jour: c.is_day === 1, nuages: c.cloud_cover, humidite: c.relative_humidity_2m,
    pression: c.pressure_msl, pluieMm: c.precipitation, ventKmh: c.wind_speed_10m, ventDe: c.wind_direction_10m, rafalesKmh: c.wind_gusts_10m,
    visibiliteKm: c.visibility == null ? null : c.visibility / 1000, altitudeM: r.elevation, decalage: r.utc_offset_seconds,
    hautKmh: h.wind_speed_250hPa?.[0] ?? null, hautDe: h.wind_direction_250hPa?.[0] ?? null,
    heures: (h.time ?? []).slice(1, 7).map((t, i) => ({
      quand: t! * 1000, temperature: h.temperature_2m[i + 1]!, code: h.weather_code[i + 1]!, pluiePct: h.precipitation_probability?.[i + 1] ?? null, jour: h.is_day?.[i + 1] !== 0,
    })),
  };
}

const gardes = new Map<string, { quand: number; ciel: Promise<Ciel> }>();

/** L'endroit touché est arrondi à 1 km. La même place n'est pas redemandée avant 10 minutes. */
export function chargerCiel(lat: number, lon: number): Promise<Ciel> {
  const cle = `latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}`;
  const deja = gardes.get(cle);
  if (deja && Date.now() - deja.quand < 600_000) return deja.ciel;
  const ciel = fetch(`https://api.open-meteo.com/v1/forecast?${cle}&current=${ACTUEL}&hourly=${PAR_HEURE}&forecast_hours=7&timeformat=unixtime&timezone=auto`, { signal: AbortSignal.timeout(12_000) }).then(async (rep) => {
    if (!rep.ok) throw new Error(`Open-Meteo : ${rep.status}`);
    return lireCiel(await rep.json());
  });
  gardes.set(cle, { quand: Date.now(), ciel });
  ciel.catch(() => gardes.delete(cle));
  return ciel;
}
