/** Endroits proposés dans la recherche : nom, région, latitude, longitude de l'aéroport. */
export interface Endroit {
  nom: string;
  code: string;
  pays: string;
  lat: number;
  lon: number;
}
const BRUT: Record<string, [string, string, number, number][]> = {
  Canada: [
    ['Montréal', 'YUL', 45.47, -73.74], ['Québec', 'YQB', 46.79, -71.39], ['Ottawa', 'YOW', 45.32, -75.67], ['Toronto', 'YYZ', 43.68, -79.63],
    ['Halifax', 'YHZ', 44.88, -63.51], ['St. John’s', 'YYT', 47.62, -52.75], ['Winnipeg', 'YWG', 49.91, -97.24], ['Calgary', 'YYC', 51.12, -114.01],
    ['Edmonton', 'YEG', 53.31, -113.58], ['Vancouver', 'YVR', 49.19, -123.18],
  ],
  'États-Unis': [
    ['New York', 'JFK', 40.64, -73.78], ['Boston', 'BOS', 42.36, -71.01], ['Washington', 'DCA', 38.85, -77.04], ['Atlanta', 'ATL', 33.64, -84.43],
    ['Orlando', 'MCO', 28.43, -81.31], ['Miami', 'MIA', 25.79, -80.29], ['Chicago', 'ORD', 41.98, -87.9], ['Dallas', 'DFW', 32.9, -97.04],
    ['Houston', 'IAH', 29.98, -95.34], ['Denver', 'DEN', 39.86, -104.67], ['Las Vegas', 'LAS', 36.08, -115.15], ['Los Angeles', 'LAX', 33.94, -118.41],
    ['San Francisco', 'SFO', 37.62, -122.38], ['Seattle', 'SEA', 47.45, -122.31], ['Honolulu', 'HNL', 21.32, -157.92], ['Anchorage', 'ANC', 61.17, -149.99],
  ],
  Mexique: [
    ['Mexico', 'MEX', 19.44, -99.07], ['Cancún', 'CUN', 21.04, -86.87], ['Guadalajara', 'GDL', 20.52, -103.31], ['Monterrey', 'MTY', 25.78, -100.11],
    ['Puerto Vallarta', 'PVR', 20.68, -105.25], ['Los Cabos', 'SJD', 23.15, -109.72], ['Tijuana', 'TIJ', 32.54, -116.97],
  ],
  'République dominicaine': [
    ['Punta Cana', 'PUJ', 18.57, -68.36], ['Saint-Domingue', 'SDQ', 18.43, -69.67], ['Puerto Plata', 'POP', 19.76, -70.57], ['Santiago', 'STI', 19.41, -70.6],
  ],
  Antilles: [['La Havane', 'HAV', 22.99, -82.41], ['San Juan', 'SJU', 18.44, -66], ['Montego Bay', 'MBJ', 18.5, -77.91], ['Nassau', 'NAS', 25.04, -77.47]],
};
export const LIEUX: Endroit[] = Object.entries(BRUT).flatMap(([pays, l]) => l.map(([nom, code, lat, lon]) => ({ nom, code, pays, lat, lon })));

const simple = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f’'.\s-]/g, '').toUpperCase();

/** Villes, codes d'aéroport ou pays qui commencent par le texte. Sans texte : tous les endroits. */
export function chercherLieux(texte: string): Endroit[] {
  const q = simple(texte);
  if (!q) return LIEUX;
  return LIEUX.filter((l) => simple(l.nom).startsWith(q) || l.code === q || (q.length > 2 && simple(l.pays).startsWith(q)));
}
