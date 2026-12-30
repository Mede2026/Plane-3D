/** Endroits proposés dans la recherche : nom, région, latitude, longitude de l'aéroport. */
export interface Endroit {
  nom: string;
  code: string;
  pays: string;
  lat: number;
  lon: number;
  /** Grand aéroport : visible de plus loin. */
  grand?: boolean;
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
  Europe: [
    ['Paris', 'CDG', 49.01, 2.55], ['Londres', 'LHR', 51.47, -0.45], ['Amsterdam', 'AMS', 52.31, 4.76], ['Francfort', 'FRA', 50.03, 8.57],
    ['Madrid', 'MAD', 40.47, -3.56], ['Barcelone', 'BCN', 41.3, 2.08], ['Rome', 'FCO', 41.8, 12.24], ['Zurich', 'ZRH', 47.46, 8.55],
    ['Lisbonne', 'LIS', 38.77, -9.13], ['Reykjavik', 'KEF', 63.99, -22.62], ['Istanbul', 'IST', 41.26, 28.74], ['Athènes', 'ATH', 37.94, 23.94],
    ['Nice', 'NCE', 43.66, 7.21], ['Bruxelles', 'BRU', 50.9, 4.48], ['Copenhague', 'CPH', 55.62, 12.65],
  ],
  Asie: [
    ['Tokyo', 'HND', 35.55, 139.78], ['Séoul', 'ICN', 37.47, 126.45], ['Hong Kong', 'HKG', 22.31, 113.91], ['Singapour', 'SIN', 1.36, 103.99],
    ['Bangkok', 'BKK', 13.68, 100.75], ['Delhi', 'DEL', 28.56, 77.1], ['Dubaï', 'DXB', 25.25, 55.36], ['Doha', 'DOH', 25.27, 51.61],
  ],
  Afrique: [['Casablanca', 'CMN', 33.37, -7.59], ['Le Caire', 'CAI', 30.12, 31.41], ['Dakar', 'DSS', 14.67, -17.07], ['Johannesburg', 'JNB', -26.13, 28.24]],
  'Amérique du Sud': [['São Paulo', 'GRU', -23.43, -46.47], ['Buenos Aires', 'EZE', -34.82, -58.54], ['Bogota', 'BOG', 4.7, -74.15], ['Lima', 'LIM', -12.02, -77.11], ['Santiago du Chili', 'SCL', -33.39, -70.79]],
  Océanie: [['Sydney', 'SYD', -33.95, 151.18], ['Melbourne', 'MEL', -37.67, 144.84], ['Auckland', 'AKL', -37.01, 174.79]],
  Antilles: [['La Havane', 'HAV', 22.99, -82.41], ['San Juan', 'SJU', 18.44, -66], ['Montego Bay', 'MBJ', 18.5, -77.91], ['Nassau', 'NAS', 25.04, -77.47]],
};
export const LIEUX: Endroit[] = Object.entries(BRUT).flatMap(([pays, l]) => l.map(([nom, code, lat, lon]) => ({ nom, code, pays, lat, lon })));

const simple = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f’'.\s-]/g, '').toUpperCase();

let tous: Promise<Endroit[]> | null = null;
let autres: Endroit[] = [];
/** Les 3 000 aéroports du monde qui ont des vols réguliers (OurAirports). Téléchargés une seule fois. */
export function chargerAeroports(): Promise<Endroit[]> {
  tous ??= fetch(`${import.meta.env.BASE_URL}aeroports.json`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((l: [string, string, string, number, number, number][]) => {
      const pays = new Intl.DisplayNames('fr', { type: 'region' });
      const connus = new Map(LIEUX.map((x) => [x.code, x]));
      const liste = l.map(([nom, code, iso, lat, lon, grand]) => ({ nom: connus.get(code)?.nom ?? nom, code, pays: pays.of(iso) ?? iso, lat, lon, grand: grand === 1 }));
      autres = liste.filter((a) => !connus.has(a.code));
      return liste;
    })
    .catch((e) => {
      console.warn('Aéroports illisibles', e);
      tous = null;
      return LIEUX;
    });
  return tous;
}

/** Villes, codes d'aéroport ou pays qui commencent par le texte. Sans texte : tous les endroits. */
export function chercherLieux(texte: string): Endroit[] {
  const q = simple(texte);
  if (!q) return LIEUX;
  const va = (l: Endroit) => simple(l.nom).startsWith(q) || l.code === q || (q.length > 2 && simple(l.pays).startsWith(q));
  const premiers = LIEUX.filter(va);
  return [...premiers, ...autres.filter(va).slice(0, 30)].sort((a, b) => Number(b.code === q) - Number(a.code === q));
}
