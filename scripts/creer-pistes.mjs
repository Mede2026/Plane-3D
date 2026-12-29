// Écrit public/pistes.json : pistes éclairées d'Amérique du Nord et des Antilles.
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
  if (la1 < 8 || la1 > 72 || lo1 < -170 || lo1 > -50) continue;
  const m = Math.hypot((la2 - la1) * 111195, (lo2 - lo1) * 111195 * Math.cos((la1 * Math.PI) / 180));
  // Longueur dessinée trop différente de la longueur publiée : coordonnées fausses.
  if (Math.abs(m - r.length_ft * 0.3048) > 0.15 * m + 60) continue;
  // Ouest, sud, est, nord : extrémités ; largeur et seuils décalés en mètres.
  pistes.push([n(la1, 6), n(lo1, 6), n(la2, 6), n(lo2, 6), n(r.width_ft * 0.3048 || 45, 0), n(r.le_displaced_threshold_ft * 0.3048, 0), n(r.he_displaced_threshold_ft * 0.3048, 0)]);
}
writeFileSync(new URL('../public/pistes.json', import.meta.url), JSON.stringify(pistes));
console.log(pistes.length, 'pistes');
