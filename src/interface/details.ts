import type { Releve } from '../donnees/types';

const nb = (v: number, d = 0) => new Intl.NumberFormat('fr-CA', { maximumFractionDigits: d }).format(v);
const u = (v: number | null, unite: string, d = 0) => (v === null ? null : `${nb(v, d)} ${unite}`);
const deg = (v: number | null) => (v === null ? null : `${String(Math.round(v) % 360).padStart(3, '0')}°`);

const CATEGORIES: Record<string, string> = {
  A1: 'Léger (moins de 7 t)', A2: 'Petit (7 à 34 t)', A3: 'Grand (34 à 136 t)', A4: 'Grand, forte turbulence', A5: 'Lourd (plus de 136 t)',
  A6: 'Haute performance', A7: 'Hélicoptère', B1: 'Planeur', B2: 'Ballon', B4: 'Ultraléger', B6: 'Drone', C1: 'Véhicule d’urgence', C2: 'Véhicule de service',
};
const URGENCES: Record<string, string> = {
  none: 'Aucune', general: 'Générale', lifeguard: 'Médicale', minfuel: 'Carburant minimum', nordo: 'Panne radio', unlawful: 'Détournement', downed: 'Écrasé', reserved: 'Réservé',
};
const MODES: Record<string, string> = { autopilot: 'pilote automatique', vnav: 'navigation verticale', althold: 'maintien d’altitude', approach: 'approche', lnav: 'navigation latérale', tcas: 'anticollision (TCAS)' };
const source = (t: string | null) =>
  t === null ? null : t.startsWith('adsb') ? 'ADS-B (GPS de l’avion)' : t === 'mlat' ? 'MLAT (calculée par les antennes)' : t.startsWith('tisb') ? 'TIS-B (radar)' : t.startsWith('adsr') ? 'ADS-R (relayée)' : t;

export type Ligne = [string, string | null];

/** Tout ce que l'avion transmet, rangé par thème. `null` = « Non disponible ». */
export function sections(r: Releve, hauteurSolM: number | null = null): [string, Ligne[]][] {
  const d = r.details;
  return [
    ['Avion', [
      ['Modèle', r.description ?? r.type],
      ['Année', d.annee],
      ['Catégorie', d.categorie === null ? null : (CATEGORIES[d.categorie] ?? d.categorie)],
      ['Militaire', d.militaire ? 'Oui' : 'Non signalé'],
      ['Code hex (OACI)', r.hex.toUpperCase()],
    ]],
    ['Altitude', [
      ['Au-dessus du sol', hauteurSolM === null || r.auSol ? null : `${nb(hauteurSolM / 0.3048)} pi · ${nb(hauteurSolM)} m`],
      ['Pression (brute)', r.auSol ? 'Au sol' : u(d.altPressionPi, 'pi')],
      ['GPS', u(d.altGpsPi, 'pi')],
      ['Choisie par le pilote', u(d.altChoisiePi, 'pi')],
      ['Calage altimétrique', u(d.calageHpa, 'hPa', 1)],
    ]],
    ['Vitesse', [
      ['Indiquée', u(d.vitesseIndiqueeKt, 'kt')],
      ['Dans l’air', u(d.vitesseAirKt, 'kt')],
      ['Mach', d.mach === null ? null : nb(d.mach, 3)],
    ]],
    ['Direction', [
      ['Route au sol', deg(r.route)],
      ['Cap vrai', deg(r.capVrai)],
      ['Cap magnétique', deg(d.capMagnetique)],
      ['Cap choisi', deg(d.capChoisi)],
      ['Inclinaison', r.roulis === null ? null : `${nb(Math.abs(r.roulis), 1)}° ${r.roulis < -0.5 ? 'à gauche' : r.roulis > 0.5 ? 'à droite' : ''}`.trim()],
      ['Virage', d.virage === null ? null : `${nb(d.virage, 2)} °/s`],
    ]],
    ['Météo autour', [
      ['Vent', d.ventDe === null || d.ventKt === null ? null : `${nb(d.ventKt)} kt, vient de ${deg(d.ventDe)}`],
      ['Température', u(d.tempExt, '°C')],
    ]],
    ['Signal', [
      ['Code transpondeur', d.transpondeur],
      ['Urgence', d.urgence === null ? null : (URGENCES[d.urgence] ?? d.urgence)],
      ['Pilote auto', d.modes.length ? d.modes.map((m) => MODES[m] ?? m).join(', ') : null],
      ['Position', `${r.lat.toFixed(4)}, ${r.lon.toFixed(4)}`],
      ['Type de position', source(d.source)],
      ['Messages reçus', d.messages === null ? null : nb(d.messages)],
      ['Force du signal', u(d.signalDb, 'dB', 1)],
    ]],
  ];
}
