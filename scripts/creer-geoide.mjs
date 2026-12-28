// Crée public/geoide.bin : hauteur du niveau de la mer (EGM96), en centimètres, à chaque degré.
import { writeFileSync } from 'node:fs';
import { meanSeaLevel } from 'egm96-universal';
const grille = new Int16Array(181 * 361);
for (let i = 0; i <= 180; i++)
  for (let j = 0; j <= 360; j++) grille[i * 361 + j] = Math.round(meanSeaLevel(90 - i, j - 180) * 100);
writeFileSync(new URL('../public/geoide.bin', import.meta.url), Buffer.from(grille.buffer));
console.log('Montréal :', grille[(90 - 45) * 361 + (180 - 73)] / 100, 'm');
