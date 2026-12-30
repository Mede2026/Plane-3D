import type { Retard } from '../../supabase/functions/avions/logique';

const PROXY: string | undefined = import.meta.env.VITE_PROXY_AVIONS;
let liste: Record<string, Retard[]> = {};
let prochain = 0;

/** Retards annoncés par la FAA (États-Unis). Relus toutes les 5 minutes, seulement si une fiche d'aéroport est ouverte. */
export function retards(code: string): Retard[] {
  if (PROXY && Date.now() > prochain) {
    prochain = Date.now() + 300_000;
    fetch(`${PROXY}?retards=1`, { signal: AbortSignal.timeout(12_000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((l) => (liste = l))
      .catch((e) => console.warn('Retards non disponibles', e));
  }
  return liste[code] ?? [];
}

const CAUSES: [RegExp, string][] = [
  [/snow|ice/i, 'neige ou glace'], [/thunder/i, 'orages'], [/wind/i, 'vent'], [/visib|fog/i, 'mauvaise visibilité'], [/ceiling/i, 'nuages bas'],
  [/runway|rwy/i, 'piste fermée'], [/equipment/i, 'panne d’équipement'], [/staff/i, 'manque de personnel'], [/vol|demand/i, 'trop d’avions'], [/WX|weather/i, 'météo'],
];
const duree = (t: string) => t.replace(/ hours?( and )?/, ' h ').replace(/ minutes?/, ' min').trim();

export function decrire(r: Retard): string {
  const cause = CAUSES.find(([m]) => m.test(r.cause))?.[1] ?? null;
  const quoi = { depart: 'Départs retardés', arrivee: 'Arrivées retardées', sol: 'Départs vers cet aéroport retenus', arret: 'Départs vers cet aéroport arrêtés', ferme: 'Aéroport fermé' }[r.genre];
  return `${quoi}${r.duree ? ` : ${duree(r.duree)}${r.max ? ` à ${duree(r.max)}` : ''}` : ''}${cause ? ` (${cause})` : ''}.`;
}
