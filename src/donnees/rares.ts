import type { Releve } from './types';

/** Pourquoi cet avion est spécial. Pour en ajouter un : son code de type, son nom, une raison. */
const TYPES: Record<string, [string, string]> = {
  A388: ['Airbus A380', 'Le plus gros avion de passagers au monde.'],
  B741: ['Boeing 747-100', 'Le premier « Jumbo Jet », presque disparu.'],
  B742: ['Boeing 747-200', 'Un « Jumbo Jet » des années 1970.'],
  B743: ['Boeing 747-300', 'Il n’en vole presque plus.'],
  B744: ['Boeing 747-400', 'Le « Jumbo Jet », de plus en plus rare.'],
  B748: ['Boeing 747-8', 'La dernière version du « Jumbo Jet ».'],
  B74S: ['Boeing 747SP', 'Un 747 raccourci : 45 seulement ont été construits.'],
  B74R: ['Boeing 747SR', 'Un 747 pour les vols courts.'],
  BLCF: ['Boeing Dreamlifter', 'Il transporte des morceaux de 787. Il en existe quatre.'],
  A124: ['Antonov An-124', 'Un des plus gros avions-cargos au monde.'],
  A337: ['Airbus BelugaXL', 'Il transporte des ailes d’avion. Il en existe six.'],
  A3ST: ['Airbus Beluga', 'Il transporte des morceaux d’avions.'],
  A342: ['Airbus A340-200', 'Un quadriréacteur très rare.'],
  A343: ['Airbus A340-300', 'Un quadriréacteur en voie de disparition.'],
  A345: ['Airbus A340-500', 'Un quadriréacteur très rare.'],
  A346: ['Airbus A340-600', 'Un des avions les plus longs au monde.'],
  MD11: ['McDonnell Douglas MD-11', 'Un des derniers avions à trois réacteurs.'],
  DC10: ['McDonnell Douglas DC-10', 'Un avion à trois réacteurs des années 1970.'],
  B703: ['Boeing 707', 'Le premier grand succès de Boeing à réaction.'],
  B722: ['Boeing 727', 'Un avion à trois réacteurs des années 1960.'],
  B732: ['Boeing 737-200', 'Un vieux 737, encore utile dans le Nord canadien.'],
  DC3: ['Douglas DC-3', 'Une légende des années 1930.'],
  CONI: ['Lockheed Constellation', 'Une légende des années 1940.'],
  B17: ['Boeing B-17', 'Un bombardier de la Seconde Guerre mondiale.'],
  LANC: ['Avro Lancaster', 'Un bombardier de la Seconde Guerre mondiale.'],
  P51: ['P-51 Mustang', 'Un chasseur de la Seconde Guerre mondiale.'],
  SPIT: ['Spitfire', 'Un chasseur de la Seconde Guerre mondiale.'],
  CL2T: ['Canadair CL-415', 'L’avion-citerne québécois qui combat les feux de forêt.'],
  CL2P: ['Canadair CL-215', 'L’avion-citerne québécois qui combat les feux de forêt.'],
  C17: ['Boeing C-17', 'Un gros avion de transport militaire.'],
  C5M: ['Lockheed C-5 Galaxy', 'Le plus gros avion militaire américain.'],
  K35R: ['Boeing KC-135', 'Il ravitaille d’autres avions en plein vol.'],
  E6: ['Boeing E-6 Mercury', 'Un poste de commandement volant américain.'],
  E3TF: ['Boeing E-3 Sentry', 'Un avion-radar.'],
  E3CF: ['Boeing E-3 Sentry', 'Un avion-radar.'],
  P8: ['Boeing P-8 Poseidon', 'Un avion de patrouille en mer.'],
  V22: ['V-22 Osprey', 'Il décolle comme un hélicoptère et vole comme un avion.'],
  U2: ['Lockheed U-2', 'Un avion espion qui vole à plus de 21 km d’altitude.'],
  B1: ['B-1 Lancer', 'Un bombardier supersonique.'],
  B2: ['B-2 Spirit', 'Un bombardier furtif, difficile à voir au radar.'],
  B52: ['B-52', 'Un bombardier en service depuis 1955.'],
  A10: ['A-10', 'Un avion d’attaque.'],
  F15: ['F-15', 'Un avion de chasse.'],
  F16: ['F-16', 'Un avion de chasse.'],
  F18H: ['F/A-18 Hornet', 'Un avion de chasse, aussi utilisé par le Canada.'],
  F18S: ['F/A-18 Super Hornet', 'Un avion de chasse.'],
  F22: ['F-22 Raptor', 'Un avion de chasse furtif.'],
  F35: ['F-35', 'Un avion de chasse furtif.'],
};

export interface Rarete {
  nom: string;
  raison: string;
}

export function rarete(r: Pick<Releve, 'type' | 'indicatif'> & { details?: Pick<Releve['details'], 'militaire'> }): Rarete | null {
  if (/^AF[12]$/.test(r.indicatif ?? '')) return { nom: 'Air Force One ou Two', raison: 'Indicatif de l’avion du président ou du vice-président américain.' };
  const t = r.type ? TYPES[r.type] : undefined;
  if (t) return { nom: t[0], raison: t[1] };
  return r.details?.militaire ? { nom: `Avion militaire${r.type ? ` ${r.type}` : ''}`, raison: 'Il appartient à une armée.' } : null;
}
