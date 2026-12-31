// Vraie météo des aéroports : bulletins METAR publics, sans compte.
import { centreZone } from '../../supabase/functions/avions/logique';
import { ZONE } from '../config';
import { distanceM } from '../mouvement/trajectoire';

export interface Bulletin {
  aeroport: string;
  lat: number;
  lon: number;
  quandMs: number;
  /** Texte original, tel que publié. */
  brut: string;
  temperature: number | null;
  /** Direction d'où vient le vent. `null` = variable. */
  ventDe: number | null;
  ventKt: number;
  rafalesKt: number | null;
  visibiliteKm: number | null;
  /** Force de 0 à 1. */
  pluie: number;
  neige: number;
  orage: boolean;
  brouillard: boolean;
  verglas: boolean;
  /** Part du ciel couverte, de 0 à 1. */
  couvert: number;
  /** Couches de nuages : base en mètres au-dessus de l'aéroport, part du ciel couverte. */
  nuages: { baseM: number; part: number; orage: boolean }[];
  /** Mètres au-dessus de l'aéroport. */
  plafondM: number | null;
  /** Pression au niveau de la mer, en hPa : corrige l'altitude des avions. */
  pressionHpa: number | null;
}

const COUVERT: Record<string, number> = { FEW: 0.2, SCT: 0.45, BKN: 0.75, OVC: 1, VV: 1 };
const PHENOMENE = /^([-+])?(VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)*)$/;

/** Lit un bulletin METAR. Les remarques (après RMK) sont ignorées. */
export function lireMetar(brut: string): Omit<Bulletin, 'aeroport' | 'lat' | 'lon' | 'quandMs'> {
  const b = {
    brut, temperature: null as number | null, ventDe: null as number | null, ventKt: 0, rafalesKt: null as number | null,
    visibiliteKm: null as number | null, pluie: 0, neige: 0, orage: false, brouillard: false, verglas: false, couvert: 0, nuages: [] as Bulletin['nuages'], plafondM: null as number | null, pressionHpa: null as number | null,
  };
  const mots = brut.split(/\s+RMK\b/)[0].split(/\s+/).slice(1);
  mots.forEach((mot, i) => {
    let m: RegExpMatchArray | null;
    if ((m = mot.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT$/))) {
      b.ventDe = m[1] === 'VRB' ? null : Number(m[1]);
      b.ventKt = Number(m[2]);
      b.rafalesKt = m[3] ? Number(m[3]) : null;
    } else if ((m = mot.match(/^[PM]?(?:(\d{1,2})|(\d)\/(\d{1,2}))SM$/))) {
      const entier = m[2] && /^\d$/.test(mots[i - 1] ?? '') ? Number(mots[i - 1]) : 0;
      b.visibiliteKm = (m[1] ? Number(m[1]) : entier + Number(m[2]) / Number(m[3])) * 1.609;
    } else if ((m = mot.match(/^(M?\d{2})\/(M?\d{2})?$/))) {
      b.temperature = Number(m[1].replace('M', '-')) || 0;
    } else if ((m = mot.match(/^([AQ])(\d{4})$/))) {
      b.pressionHpa = m[1] === 'Q' ? Number(m[2]) : (Number(m[2]) / 100) * 33.8639;
    } else if ((m = mot.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?/))) {
      b.couvert = Math.max(b.couvert, COUVERT[m[1]]);
      b.nuages.push({ baseM: Number(m[2]) * 30.48, part: COUVERT[m[1]], orage: m[3] === 'CB' });
      if (COUVERT[m[1]] >= 0.75) b.plafondM = Math.min(b.plafondM ?? Infinity, Number(m[2]) * 30.48);
    } else if ((m = mot.match(PHENOMENE)) && (m[3] || m[4])) {
      // VC = dans les environs, pas à l'aéroport.
      if (m[2]) return;
      const force = m[1] === '-' ? 0.35 : m[1] === '+' ? 1 : 0.65;
      if (/DZ|RA|UP/.test(m[4])) b.pluie = Math.max(b.pluie, force);
      if (/SN|SG|IC|PL|GR|GS/.test(m[4]) && m[3] !== 'DR') b.neige = Math.max(b.neige, force);
      if (m[3] === 'TS') b.orage = true;
      if (/FG/.test(m[4])) b.brouillard = true;
      if (m[3] === 'FZ' && /DZ|RA|UP/.test(m[4])) b.verglas = true;
    }
  });
  return b;
}

const FORCES = (f: number) => (f < 0.5 ? ' faible' : f > 0.9 ? ' forte' : '');

function ciel(b: Bulletin): string {
  const temps: string[] = [];
  if (b.orage) temps.push('orage');
  if (b.pluie) temps.push(`${b.verglas ? 'pluie verglaçante' : 'pluie'}${FORCES(b.pluie)}`);
  if (b.neige) temps.push(`neige${FORCES(b.neige)}`);
  if (b.brouillard) temps.push('brouillard');
  if (!temps.length) temps.push(b.couvert >= 0.95 ? 'couvert' : b.couvert >= 0.7 ? 'nuageux' : b.couvert > 0.3 ? 'quelques nuages' : 'dégagé');
  return temps.join(' et ');
}

/** Pour l'accueil : « -3° », « quelques nuages ». */
export const resumerCourt = (b: Bulletin) => ({ temperature: b.temperature === null ? '–' : `${b.temperature}°`, ciel: ciel(b) });

export function resumer(b: Bulletin): string {
  const kmh = (kt: number) => Math.round(kt * 1.852);
  const vent = b.ventKt === 0 ? 'vent nul' : `vent ${kmh(b.ventKt)}${b.rafalesKt ? `, rafales ${kmh(b.rafalesKt)}` : ''} km/h`;
  const heure = new Date(b.quandMs).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }).replace(/\s/g, '\u00a0');
  return `${b.aeroport} · ${b.temperature === null ? '' : `${b.temperature} °C · `}${ciel(b)} · ${vent} · ${heure}`;
}

const PROXY: string | undefined = import.meta.env.VITE_PROXY_AVIONS;
const ADRESSE = PROXY ? `${PROXY}?meteo=1` : import.meta.env.DEV ? '/api/meteo?meteo=1' : null;
/** Secours : même bulletin, mais souvent en retard d'une heure. Montréal-Trudeau seulement. */
const SECOURS = 'https://api.weather.gov/stations/CYUL/observations/latest';
const PERIODE_MS = 5 * 60_000;
/** Un bulletin sort chaque heure. Après 3 heures, on ne montre plus rien. */
const AGE_MAX_MS = 3 * 3_600_000;

interface MetarBrut { icaoId: string; obsTime: number; rawOb: string; lat: number; lon: number }

async function charger(zone: { lat: number; lon: number }): Promise<Bulletin[]> {
  try {
    if (!ADRESSE) throw new Error('pas de proxy');
    const rep = await fetch(`${ADRESSE}&lat=${zone.lat}&lon=${zone.lon}`, { signal: AbortSignal.timeout(10_000) });
    if (!rep.ok) throw new Error(String(rep.status));
    const liste = (await rep.json()) as MetarBrut[];
    return liste.map((m) => ({ ...lireMetar(m.rawOb.replace(/^(METAR|SPECI)\s+/, '')), aeroport: m.icaoId, lat: m.lat, lon: m.lon, quandMs: m.obsTime * 1000 }));
  } catch (e) {
    const chezNous = centreZone(ZONE.lat, ZONE.lon);
    if (zone.lat !== chezNous.lat || zone.lon !== chezNous.lon) throw e;
    const rep = await fetch(SECOURS, { signal: AbortSignal.timeout(10_000) });
    if (!rep.ok) throw new Error(`Météo : ${rep.status}`);
    const { properties: p } = (await rep.json()) as { properties: { rawMessage: string; timestamp: string } };
    if (!p.rawMessage) return [];
    return [{ ...lireMetar(p.rawMessage), aeroport: 'CYUL', lat: 45.4705, lon: -73.7409, quandMs: Date.parse(p.timestamp) }];
  }
}

export class SuiviMeteo {
  bulletins: Bulletin[] = [];
  private prochain = 0;
  private zone = centreZone(ZONE.lat, ZONE.lon);

  constructor() {
    void this.actualiser();
    setInterval(() => void this.actualiser(), 30_000);
    document.addEventListener('visibilitychange', () => void this.actualiser());
  }

  /** Change de région : les bulletins sont redemandés tout de suite. */
  aller(zone: { lat: number; lon: number }): void {
    if (zone.lat === this.zone.lat && zone.lon === this.zone.lon) return;
    this.zone = zone;
    this.prochain = 0;
    void this.actualiser();
  }

  private async actualiser(): Promise<void> {
    if (document.hidden || Date.now() < this.prochain) return;
    this.prochain = Date.now() + PERIODE_MS;
    const { zone } = this;
    try {
      const recus = await charger(zone);
      if (zone === this.zone) this.bulletins = recus;
    } catch (e) {
      console.warn('Météo non disponible', e);
      // Relais occupé : on réessaie au prochain passage de la minuterie (30 s).
      if (zone === this.zone) this.prochain = 0;
    }
  }

  /** Bulletin récent de l'aéroport le plus proche, à moins de 80 km. */
  pres(lat: number, lon: number): Bulletin | null {
    let choix: Bulletin | null = null;
    let min = 80_000;
    for (const b of this.bulletins) {
      const d = distanceM(lat, lon, b.lat, b.lon);
      if (d < min && Date.now() - b.quandMs < AGE_MAX_MS) {
        min = d;
        choix = b;
      }
    }
    return choix;
  }
}
