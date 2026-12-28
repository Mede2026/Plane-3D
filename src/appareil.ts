/** Téléphone ou tablette : on allège l'affichage. */
export const MOBILE = typeof matchMedia !== 'undefined' && (matchMedia('(pointer: coarse)').matches);
