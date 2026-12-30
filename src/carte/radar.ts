import { type CesiumWidget, ImageryLayer, UrlTemplateImageryProvider } from 'cesium';
import { adoucir } from '../mouvement/angles';

interface Cartes { host: string; radar: { past: { time: number; path: string }[] } }

/** Pluie et neige vues par les radars météo, publiées par RainViewer toutes les 10 minutes. */
export class Radar {
  actif = false;
  etat: 'attente' | 'pret' | 'erreur' = 'attente';
  /** Instant de l'image affichée, en ms. */
  quandMs = 0;
  private couches: ImageryLayer[] = [];
  private prochain = 0;
  private enCours = false;

  constructor(private carte: CesiumWidget) {}

  avancer(t: number): void {
    if (this.actif && !this.enCours && t > this.prochain) void this.charger(t);
    // De tout près, une image de 1 km par pixel cacherait le sol pour rien.
    const h = this.carte.camera.positionCartographic.height;
    const alpha = 0.25 + 0.45 * adoucir((h - 4_000) / 30_000);
    for (const c of this.couches) {
      c.show = this.actif;
      c.alpha = alpha;
    }
  }

  private async charger(t: number): Promise<void> {
    this.enCours = true;
    this.prochain = t + 5 * 60_000;
    try {
      const rep = await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal: AbortSignal.timeout(12_000) });
      if (!rep.ok) throw new Error(`Radar : ${rep.status}`);
      const { host, radar } = (await rep.json()) as Cartes;
      const image = radar.past.at(-1);
      if (!image || !/^https:\/\/[\w.-]+\.rainviewer\.com$/.test(host)) throw new Error('Radar : réponse inattendue');
      this.etat = 'pret';
      if (image.time * 1000 === this.quandMs) return;
      this.quandMs = image.time * 1000;
      const neuve = new ImageryLayer(new UrlTemplateImageryProvider({
        url: `${host}${image.path}/512/{z}/{x}/{y}/2/1_1.png`, tileWidth: 512, tileHeight: 512, maximumLevel: 7,
      }));
      this.carte.imageryLayers.add(neuve);
      // L'ancienne image reste le temps que la nouvelle arrive : pas de trou.
      const vieilles = this.couches.splice(0);
      this.couches = [...vieilles, neuve];
      setTimeout(() => {
        for (const c of vieilles) this.carte.imageryLayers.remove(c);
        this.couches = this.couches.filter((c) => !vieilles.includes(c));
      }, vieilles.length ? 6_000 : 0);
    } catch (e) {
      console.warn('Radar non disponible', e);
      if (!this.couches.length) this.etat = 'erreur';
      this.prochain = t + 45_000;
    } finally {
      this.enCours = false;
    }
  }
}
