import { MOBILE } from '../appareil';
import { RAD, borner } from '../mouvement/angles';
import type { Visuel } from './avions';
import { adressePhoto } from './photos-quebec';

/** Secondes d'avance. */
const AVANCES = [3, 6, 9, 13, 17, 22];
const ENSEMBLE = 6;
/** La case sous la trajectoire, puis ses voisines. */
const VOISINES = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/**
 * Télécharge d'avance les photos du sol que l'avion suivi va survoler. Elles vont dans la mémoire
 * du navigateur : quand la carte les demande, elles sont déjà là et le sol n'est pas flou.
 */
export class PhotosDevant {
  private vues = new Set<string>();
  private file: string[] = [];
  private enCours = 0;
  private prochain = 0;

  avancer(v: Visuel | null, hauteurEcran: number, maintenant: number): void {
    if (maintenant < this.prochain) return;
    this.prochain = maintenant + 700;
    const e = v?.avion.etat;
    // Plus haut, l'image satellite suffit.
    if (!v || !e || e.vitesse < 15 || v.hauteur - v.solM > 2_500) {
      this.file = [];
      return;
    }
    // Un pixel de photo par pixel d'écran, moins un niveau : on couvre quatre fois plus de terrain.
    const metresParPixel = ((v.hauteur - v.solM + 150) * 1.15) / hauteurEcran;
    const z = borner(Math.round(Math.log2((156_543 * Math.cos(e.lat * RAD)) / metresParPixel)) - 1, 13, MOBILE ? 17 : 18);
    this.file = [];
    // La carte va du flou au net, niveau par niveau : on prépare la chaîne dans le même ordre.
    for (let niveau = Math.max(12, z - 4); niveau <= z; niveau++) {
      for (const s of AVANCES) {
        const d = (e.vitesse * s) / 111_195;
        const lat = e.lat + d * Math.cos(e.route * RAD);
        const lon = e.lon + (d * Math.sin(e.route * RAD)) / Math.cos(e.lat * RAD);
        for (const [dx, dy] of VOISINES) {
          const u = adressePhoto(lat, lon, niveau, dx, dy);
          if (u && !this.vues.has(u) && !this.file.includes(u)) this.file.push(u);
        }
      }
    }
    this.lancer();
  }

  private lancer(): void {
    while (this.enCours < ENSEMBLE && this.file.length) {
      const u = this.file.shift()!;
      if (this.vues.size > 3_000) this.vues.clear();
      this.vues.add(u);
      this.enCours++;
      fetch(u, { credentials: 'omit', priority: 'low' })
        .then((r) => r.arrayBuffer(), () => null)
        .catch(() => null)
        .finally(() => {
          this.enCours--;
          this.lancer();
        });
    }
  }
}
