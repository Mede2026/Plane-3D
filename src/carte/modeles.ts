import catalogue from './catalogue.json';
import type { Releve } from '../donnees/types';

/** À changer quand les modèles changent : les navigateurs gardent longtemps les anciens fichiers. */
const EDITION = 2;
export const adresseModele = (chemin: string) => `${import.meta.env.BASE_URL}models/${chemin}.glb?e=${EDITION}`;

export interface FicheModele {
  nom: string;
  longueur: number;
  envergure: number;
  rayonRoue: number;
  /** Positions dans le repère du modèle : x = gauche, y = haut, z = nez (mètres). */
  contrails: number[][];
  contacts: number[][];
  contactAvant: number[];
  porte: number[] | null;
  demarrageS: number;
  /** Animations réellement présentes dans le fichier. */
  animations: string[];
  /** Pièces invisibles quand le train est rentré. */
  trainCache: string[];
}
export const CATALOGUE = catalogue as Record<string, FicheModele>;

/** Code officiel du type d'avion (OACI) → nom du fichier 3D. */
const EXACTS: Record<string, string> = {
  BCS1: 'a220-100', BCS3: 'a220-300', A306: 'a300-600', A30B: 'a300b4', A310: 'a310-300',
  A318: 'a318', A319: 'a319', A19N: 'a319neo', A320: 'a320', A20N: 'a320neo', A321: 'a321-200', A21N: 'a321neo',
  A332: 'a330-200', A333: 'a330-300', A338: 'a330-800', A339: 'a330-900', A337: 'beluga-xl',
  A342: 'a340-200', A343: 'a340-300', A345: 'a340-500', A346: 'a340-600', A359: 'a350-900', A35K: 'a350-1000', A388: 'a380-800',
  B703: 'b707-320', B712: 'b717-200', B722: 'b727-200',
  B732: 'b737-200', B733: 'b737-300', B734: 'b737-400', B735: 'b737-500', B736: 'b737-600', B737: 'b737-700', B738: 'b737-800', B739: 'b737-900er',
  B37M: 'b737-max7', B38M: 'b737-max8', B39M: 'b737-max9', B3XM: 'b737-max10',
  B741: 'b747-100', B742: 'b747-200', B743: 'b747-300', B744: 'b747-400', B748: 'b747-8', B74S: 'b747sp',
  B752: 'b757-200', B753: 'b757-300', B762: 'b767-200er', B763: 'b767-300er', B764: 'b767-400er',
  B772: 'b777-200er', B77L: 'b777-200lr', B773: 'b777-300er', B77W: 'b777-300er', B778: 'b777-8', B779: 'b777-9',
  B788: 'b787-8', B789: 'b787-9', B78X: 'b787-10', C919: 'c919', MD11: 'md11',
  MD81: 'md80', MD82: 'md80', MD83: 'md80', MD87: 'md80', MD88: 'md80',
  AT43: 'atr42', AT45: 'atr42', AT46: 'atr42', AT72: 'atr72', AT73: 'atr72', AT75: 'atr72', AT76: 'atr72', DH8D: 'dash8-q400',
  CRJ1: 'crj200', CRJ2: 'crj200', CRJ7: 'crj700', CRJ9: 'crj900', CRJX: 'crj1000',
  E170: 'e170', E75L: 'e175', E75S: 'e175', E190: 'e190', E195: 'e195', E290: 'e190-e2', E295: 'e195-e2',
  CL30: 'challenger350', CL35: 'challenger350', CL60: 'challenger650', GL7T: 'global7500',
};

/** Pas de modèle exact : on prend un avion très semblable, et la fiche le dit. */
const PROCHES: [RegExp, string][] = [
  [/^(GLEX|GL5T|GL6T|GLF[4-6]|GA[5-8]C|FA7X|FA8X|FA6X|F900)$/, 'global7500'],
  [/^(C25[ABCM]|C5[0126]\w|C5[05]\d?|C56X|C650|C680|C68A|C700|C750|E50P|E55P|E545|E550|FA10|FA20|FA50|F2TH|LJ\d\d|H25[ABC]|HA4T|G150|G280|GALX|PRM1|SF50|HDJT|ASTR)$/, 'challenger350'],
  [/^(DH8A|DH8B|DH8C|SF34|SB20|D328|E120)$/, 'dash8-q400'],
  [/^(E135|E145|E35L|E45X)$/, 'crj200'],
  [/^(MD90|B721|DC9\d?)$/, 'md80'],
  [/^(A3ST)$/, 'beluga-xl'],
  [/^(DC10)$/, 'md11'],
];
/** Dernier recours : la catégorie de taille transmise par l'avion. */
const TAILLES: Record<string, string> = { A3: 'a320neo', A4: 'b757-200', A5: 'b777-300er' };

/** Avions qui partagent leur code avec une version cargo. */
const CARGOS: Record<string, string> = { A306: 'a300-600f', A332: 'a330-200f', B763: 'b767-300f', B77L: 'b777f' };
const CARGO = /^(FDX|UPS|CJT|GTI|ABX|ATN|DHK|DHL|BCS|GEC|CLX|QTR8|ETH3|MPH|CKS|PAC|TAY|AMZ)/;

export interface ChoixModele {
  fichier: string;
  /** Faux si c'est seulement un avion semblable. */
  exact: boolean;
}

/** `null` = aucun modèle honnête (petit avion à hélice, hélicoptère…) : l'icône reste. */
export function choisirModele(r: Pick<Releve, 'type' | 'indicatif'> & { details: { categorie: string | null } }): ChoixModele | null {
  const type = r.type ?? '';
  if (CARGOS[type] && CARGO.test(r.indicatif ?? '')) return { fichier: CARGOS[type], exact: true };
  if (EXACTS[type]) return { fichier: EXACTS[type], exact: true };
  const proche = PROCHES.find(([re]) => re.test(type))?.[1] ?? TAILLES[r.details.categorie?.slice(0, 2) ?? ''];
  return proche ? { fichier: proche, exact: false } : null;
}
