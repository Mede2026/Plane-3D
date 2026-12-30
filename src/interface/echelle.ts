import { ALT_MAX, rvb } from '../carte/couleurs';
import type { Visuel } from '../carte/avions';
import { metresVersPieds } from '../mouvement/unites';

const pieds = (m: number) => `${Math.round(metresVersPieds(m) / 100) * 100}`.replace(/(\d)(?=(\d{3})+$)/g, '$1 ');

/** Écarte des hauteurs triées d'au moins `pas`, en restant entre `min` et `max`. */
export function placer(ys: number[], pas: number, min: number, max: number): number[] {
  const r = ys.map((v) => Math.min(max, Math.max(min, v)));
  for (let i = 1; i < r.length; i++) r[i] = Math.max(r[i], r[i - 1] + pas);
  if (r.length) r[r.length - 1] = Math.min(max, r[r.length - 1]);
  for (let i = r.length - 2; i >= 0; i--) r[i] = Math.min(r[i], r[i + 1] - pas);
  return r;
}

/** Coupe verticale du ciel : la légende des couleurs, avec un trait par avion à sa vraie altitude. */
export class Echelle {
  private ctx: CanvasRenderingContext2D;
  private liste: HTMLElement;
  private boutons = new Map<string, HTMLButtonElement>();
  private prochain = 0;
  ouverte = false;

  /** Toucher l'échelle l'agrandit ; toucher un avion de la liste mène à lui. */
  constructor(
    private boite: HTMLElement,
    choisir: (hex: string) => void,
  ) {
    this.toile = boite.querySelector('canvas')!;
    this.ctx = this.toile.getContext('2d')!;
    this.liste = boite.querySelector('.niveaux')!;
    boite.querySelector<HTMLButtonElement>('.ouvrir')!.onclick = () => this.basculer(!this.ouverte);
    this.liste.onclick = (e) => {
      const hex = (e.target as Element).closest<HTMLElement>('[data-hex]')?.dataset.hex;
      if (!hex) return;
      this.basculer(false);
      choisir(hex);
    };
  }

  private toile: HTMLCanvasElement;

  basculer(ouverte: boolean): void {
    this.ouverte = ouverte;
    this.prochain = 0;
    this.boite.classList.toggle('ouverte', ouverte);
    document.body.classList.toggle('echelle-ouverte', ouverte);
    const b = this.boite.querySelector<HTMLButtonElement>('.ouvrir')!;
    b.setAttribute('aria-expanded', String(ouverte));
    b.setAttribute('aria-label', ouverte ? 'Fermer la liste des avions par altitude' : 'Agrandir l’échelle : avions par altitude');
  }

  /** Un nom par avion, à sa hauteur, sans chevauchement. Les plus proches de la caméra d'abord s'il en manque. */
  private nommer(visuels: Visuel[], y: (m: number) => number, h: number, choisi: string | null): void {
    const t = performance.now();
    if (t < this.prochain) return;
    this.prochain = t + 1000;
    const pas = 34;
    const places = Math.floor((h - 8) / pas);
    const vus = visuels
      .filter((v) => v.avion.opacite > 0.3 && !v.avion.sortant && v.avion.etat)
      .sort((a, b) => Number(b.avion.hex === choisi) - Number(a.avion.hex === choisi) || a.distance - b.distance)
      .slice(0, places)
      .sort((a, b) => b.altitude - a.altitude);
    const ys = placer(vus.map((v) => y(v.altitude)), pas, 4 + pas / 2, h - 4 - pas / 2);
    const restants = new Set(this.boutons.keys());
    vus.forEach((v, i) => {
      const { hex } = v.avion;
      restants.delete(hex);
      let b = this.boutons.get(hex);
      if (!b) {
        b = Object.assign(document.createElement('button'), { type: 'button' });
        b.dataset.hex = hex;
        b.append(document.createElement('b'), document.createElement('span'));
        this.liste.append(b);
        this.boutons.set(hex, b);
      }
      const r = v.avion.etat!.releve;
      const textes = [r.indicatif ?? r.immatriculation ?? hex.toUpperCase(), v.avion.etat!.sol > 0.5 ? 'au sol' : `${pieds(v.altitude)} pi`];
      textes.forEach((x, k) => b!.children[k].textContent !== x && (b!.children[k].textContent = x));
      b.style.top = `${ys[i]}px`;
      b.style.setProperty('--teinte', `rgb(${rvb(v.altitude).join(' ')})`);
      b.setAttribute('aria-pressed', String(hex === choisi));
    });
    for (const hex of restants) {
      this.boutons.get(hex)!.remove();
      this.boutons.delete(hex);
    }
  }

  dessiner(tous: Iterable<Visuel>, choisi: string | null): void {
    const visuels = [...tous];
    const { toile, ctx } = this;
    const [l, h] = [toile.clientWidth, toile.clientHeight];
    if (!l || !h) return;
    const d = Math.min(2, devicePixelRatio);
    if (toile.width !== Math.round(l * d) || toile.height !== Math.round(h * d)) {
      toile.width = Math.round(l * d);
      toile.height = Math.round(h * d);
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, l, h);
    const [y0, y1] = [h - 10, 10];
    const y = (m: number) => y0 + (y1 - y0) * Math.min(1, Math.max(0, m / ALT_MAX));
    const x = l - 5;

    const degrade = ctx.createLinearGradient(0, y0, 0, y1);
    for (let i = 0; i <= 12; i++) degrade.addColorStop(i / 12, `rgb(${rvb((ALT_MAX * i) / 12).join(' ')})`);
    ctx.fillStyle = degrade;
    ctx.beginPath();
    ctx.roundRect(x, y1, 3, y0 - y1, 2);
    ctx.fill();

    ctx.font = '10px "B612 Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgb(4 11 18 / .9)';
    ctx.shadowBlur = 5;
    ctx.fillStyle = 'rgb(220 233 243 / .85)';
    for (let pi = 0; pi <= 40_000; pi += 10_000) {
      const texte = pi === 0 ? 'mer' : l > 70 && !this.ouverte ? `${pi / 1000} 000 pi` : `${pi / 1000}k`;
      ctx.fillText(texte, x - 26, y(pi * 0.3048));
    }
    if (this.ouverte) this.nommer(visuels, y, h, choisi);
    let vu: Visuel | null = null;
    for (const v of visuels) {
      if (v.avion.opacite < 0.05) continue;
      if (v.avion.hex === choisi) vu = v;
      ctx.globalAlpha = v.avion.opacite * (choisi && v.avion.hex !== choisi ? 0.4 : 0.95);
      ctx.fillStyle = `rgb(${rvb(v.altitude).join(' ')})`;
      ctx.fillRect(x - 19, y(v.altitude) - 1, 15, 2);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    if (vu && !this.ouverte) {
      const yy = y(vu.altitude);
      ctx.fillStyle = '#eaf2f8';
      ctx.beginPath();
      ctx.moveTo(x - 4, yy);
      ctx.lineTo(x - 14, yy - 6);
      ctx.lineTo(x - 14, yy + 6);
      ctx.fill();
      if (l > 70) {
        ctx.beginPath();
        ctx.roundRect(0, yy - 10, x - 14, 20, 5);
        ctx.fill();
        ctx.fillStyle = '#07121c';
        ctx.font = '700 11px "B612 Mono", monospace';
        ctx.fillText(`${pieds(vu.altitude)} pi`, x - 20, yy + 0.5);
      }
    }
  }
}
