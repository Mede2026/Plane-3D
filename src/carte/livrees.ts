// Couleurs des compagnies, simplifiées et sans logo. Pour en ajouter une : une ligne dans LIVREES.
export interface Livree {
  nom: string;
  corps: string;
  /** Couleur du nom écrit sur le fuselage, si ce n'est pas celle de la queue. */
  titre?: string;
  /** Dessous du fuselage, jusqu'à cette part de sa hauteur. */
  ventre?: string;
  ligne?: number;
  queue: string;
  /** Deuxième couleur de la queue et sa forme. */
  queue2?: string;
  motif?: 'diagonale' | 'bandes' | 'rayures' | 'rond';
  /** Bout arrière du fuselage. */
  arriere?: string;
  moteurs?: string;
  /** Anneaux de couleur sur tout le fuselage. */
  anneaux?: string;
}

export const BLANC = '#f4f5f6';
const L = (nom: string, queue: string, plus: Partial<Livree> = {}): Livree => ({ nom, corps: BLANC, queue, ...plus });

/** Trois premières lettres de l'indicatif (code OACI de la compagnie). */
export const LIVREES: Record<string, Livree> = {
  // Canada
  ACA: L('Air Canada', '#101113', { queue2: '#e01f26', motif: 'rond', ventre: '#101113', ligne: 0.26 }),
  ROU: L('Air Canada Rouge', '#c8102e', { moteurs: '#c8102e' }),
  WJA: L('WestJet', '#003a5d', { queue2: '#00a7b5', motif: 'diagonale' }),
  POE: L('Porter', '#0b2341'),
  TSC: L('Air Transat', '#003a70', { queue2: '#00a3e0', motif: 'diagonale' }),
  FLE: L('Flair', '#14151a', { queue2: '#b4d331', motif: 'diagonale' }),
  CJT: L('Cargojet', '#17294d', { queue2: '#f2b233', motif: 'diagonale' }),
  // États-Unis
  AAL: L('American Airlines', '#0b3a82', { corps: '#cfd5da', queue2: '#c8102e', motif: 'bandes' }),
  DAL: L('Delta', '#0b1f41', { queue2: '#c8102e', motif: 'diagonale', ventre: '#0b1f41', ligne: 0.2 }),
  UAL: L('United', '#0033a0', { queue2: '#1f78d1', motif: 'diagonale', ventre: '#b9bfc6', ligne: 0.34, moteurs: '#0b2f86' }),
  SWA: L('Southwest', '#f9b612', { corps: '#304cb2', queue2: '#d5152e', motif: 'diagonale', arriere: '#304cb2', moteurs: '#304cb2' }),
  JBU: L('JetBlue', '#003876', { queue2: '#4b9cd3', motif: 'bandes' }),
  ASA: L('Alaska', '#01426a', { queue2: '#2a8fb8', motif: 'diagonale' }),
  HAL: L('Hawaiian', '#413691', { queue2: '#ce0c88', motif: 'diagonale' }),
  FFT: L('Frontier', '#006643'),
  NKS: L('Spirit', '#ffe600', { corps: '#ffe600' }),
  AAY: L('Allegiant', '#01579b', { queue2: '#f7941d', motif: 'diagonale', arriere: '#01579b' }),
  MXY: L('Breeze', '#0f2a5e', { queue2: '#3aa0e8', motif: 'diagonale' }),
  SCX: L('Sun Country', '#00529b', { queue2: '#f37021', motif: 'diagonale' }),
  UPS: L('UPS', '#4b2e1e', { queue2: '#ffb500', motif: 'diagonale', arriere: '#4b2e1e' }),
  FDX: L('FedEx', '#4d148c', { arriere: '#4d148c' }),
  DHL: L('DHL', '#ffcc00', { corps: '#ffcc00', queue2: '#d40511', motif: 'bandes' }),
  // Mexique, Antilles, Amérique latine
  AMX: L('Aeroméxico', '#0b2343'),
  VOI: L('Volaris', '#a3238e'),
  VIV: L('Viva', '#00a84f'),
  CMP: L('Copa', '#003087'),
  AVA: L('Avianca', '#e1261c', { arriere: '#e1261c' }),
  LAN: L('LATAM', '#1b0088', { queue2: '#e8114b', motif: 'diagonale' }),
  // Europe
  AFR: L('Air France', BLANC, { queue2: '#0a2360', motif: 'rayures' }),
  BAW: L('British Airways', '#1d3a7a', { queue2: '#d0202e', motif: 'diagonale', ventre: '#1d3a7a', ligne: 0.3, moteurs: '#1d3a7a' }),
  DLH: L('Lufthansa', '#05164d'),
  KLM: L('KLM', BLANC, { corps: '#00a1e4', ventre: '#e9edf0', ligne: 0.45 }),
  SWR: L('Swiss', '#e2001a'),
  AUA: L('Austrian', '#e2001a'),
  THY: L('Turkish Airlines', '#d4102a'),
  EIN: L('Aer Lingus', '#00666e', { moteurs: '#00666e' }),
  ICE: L('Icelandair', '#0b1f63'),
  TAP: L('TAP Air Portugal', '#00a14b', { queue2: '#e3001b', motif: 'diagonale' }),
  IBE: L('Iberia', '#d7192d', { queue2: '#ffb81c', motif: 'diagonale' }),
  VIR: L('Virgin Atlantic', '#c8102e', { corps: '#e7e8ea', moteurs: '#c8102e' }),
  SAS: L('SAS', '#000f66', { corps: '#ece9e3' }),
  LOT: L('LOT', '#11397e'),
  CFG: L('Condor', '#f5b700', { anneaux: '#f5b700', queue2: BLANC, motif: 'rayures' }),
  // Afrique, Moyen-Orient, Asie, Océanie
  RAM: L('Royal Air Maroc', '#c1272d', { queue2: '#006233', motif: 'bandes' }),
  ETH: L('Ethiopian', '#078930', { queue2: '#fcdd09', motif: 'diagonale' }),
  UAE: L('Emirates', '#c8102e', { queue2: '#00843d', motif: 'bandes' }),
  QTR: L('Qatar Airways', '#5c0632', { corps: '#dcdcda' }),
  ETD: L('Etihad', '#b08d4c', { corps: '#ebe4d6' }),
  JAL: L('Japan Airlines', BLANC, { queue2: '#d7000f', motif: 'rond' }),
  ANA: L('ANA', '#13448f'),
  KAL: L('Korean Air', '#8ec6e8', { corps: '#8ec6e8', ventre: '#d9dee2', ligne: 0.38 }),
  CPA: L('Cathay Pacific', '#006564'),
  SIA: L('Singapore Airlines', '#0b2a63', { queue2: '#d6a532', motif: 'diagonale' }),
  QFA: L('Qantas', '#e0001b', { arriere: '#e0001b' }),
};

/** Transporteurs régionaux et filiales qui volent aux couleurs d'une grande compagnie. */
const FILIALES: Record<string, string> = {
  JZA: 'ACA', WEN: 'WJA', EDV: 'DAL', ENY: 'AAL', JIA: 'AAL', PDT: 'AAL', GJS: 'UAL', UCA: 'UAL', ASH: 'UAL',
  SLI: 'AMX', CLH: 'DLH', CFE: 'BAW', KLC: 'KLM', TAM: 'LAN', LPE: 'LAN', DHK: 'DHL', BCS: 'DHL', DAE: 'DHL',
};

/** `null` = compagnie inconnue : l'avion garde ses couleurs d'origine. */
export function choisirLivree(indicatif: string | null): Livree | null {
  const code = /^([A-Z]{3})\d/.exec(indicatif ?? '')?.[1];
  return code ? (LIVREES[FILIALES[code] ?? code] ?? null) : null;
}
