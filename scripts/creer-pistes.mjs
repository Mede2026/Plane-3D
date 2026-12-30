// Écrit public/pistes.json : pistes éclairées du monde entier ; et public/aeroports.json : aéroports avec des vols réguliers.
// Données : OurAirports (domaine public). Usage : node scripts/creer-pistes.mjs dossier-avec-airports.csv-et-runways.csv
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

function csv(f) {
  const [titres, ...lignes] = readFileSync(join(process.argv[2], f), 'utf8').trim().split('\n').map((l) =>
    [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|\r?$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replaceAll('""', '"')));
  return lignes.map((l) => Object.fromEntries(titres.map((t, i) => [t, l[i] ?? ''])));
}
const aeroports = new Map(csv('airports.csv').filter((a) => /^(large|medium)_airport$/.test(a.type)).map((a) => [a.id, a]));
const n = (v, d) => Math.round(Number(v) * 10 ** d) / 10 ** d;
const pistes = [];
for (const r of csv('runways.csv')) {
  const [la1, lo1, la2, lo2] = [r.le_latitude_deg, r.le_longitude_deg, r.he_latitude_deg, r.he_longitude_deg];
  if (!aeroports.has(r.airport_ref) || r.closed !== '0' || r.lighted !== '1' || !la1 || !la2 || !lo1 || !lo2) continue;
  const m = Math.hypot((la2 - la1) * 111195, (lo2 - lo1) * 111195 * Math.cos((la1 * Math.PI) / 180));
  // Longueur dessinée trop différente de la longueur publiée : coordonnées fausses.
  if (Math.abs(m - r.length_ft * 0.3048) > 0.15 * m + 60) continue;
  // Extrémités ; largeur et seuils décalés en mètres ; altitude de chaque bout en mètres ; noms des deux bouts.
  const alt = (v) => n((v || aeroports.get(r.airport_ref).elevation_ft || 0) * 0.3048, 0);
  pistes.push([n(la1, 5), n(lo1, 5), n(la2, 5), n(lo2, 5), n(r.width_ft * 0.3048 || 45, 0), n(r.le_displaced_threshold_ft * 0.3048, 0), n(r.he_displaced_threshold_ft * 0.3048, 0), alt(r.le_elevation_ft), alt(r.he_elevation_ft), r.le_ident, r.he_ident]);
}
writeFileSync(new URL('../public/pistes.json', import.meta.url), JSON.stringify(pistes));
console.log(pistes.length, 'pistes');

const lieux = [...aeroports.values()].filter((a) => a.scheduled_service === 'yes' && a.iata_code && a.municipality)
  .sort((a, b) => a.type.localeCompare(b.type) || a.municipality.localeCompare(b.municipality))
  .map((a) => [a.municipality.replace(/ *[(,/].*$/, ''), a.iata_code, a.iso_country, n(a.latitude_deg, 2), n(a.longitude_deg, 2), a.type === 'large_airport' ? 1 : 0]);
writeFileSync(new URL('../public/aeroports.json', import.meta.url), JSON.stringify(lieux));
console.log(lieux.length, 'aéroports');
