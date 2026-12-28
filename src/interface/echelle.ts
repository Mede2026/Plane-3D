import { ALT_MAX, rvb } from '../carte/couleurs';
import type { Visuel } from '../carte/avions';
import { metresVersPieds } from '../mouvement/unites';

/** Coupe verticale du ciel : la légende des couleurs, avec un trait par avion à sa vraie altitude. */
export class Echelle {
  private ctx: CanvasRenderingContext2D;

  constructor(private toile: HTMLCanvasElement) {
    this.ctx = toile.getContext('2d')!;
  }

  dessiner(visuels: Iterable<Visuel>, choisi: string | null): void {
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
      const texte = pi === 0 ? 'mer' : l > 70 ? `${pi / 1000} 000 pi` : `${pi / 1000}k`;
      ctx.fillText(texte, x - 26, y(pi * 0.3048));
    }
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
    if (vu) {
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
        ctx.fillText(`${Math.round(metresVersPieds(vu.altitude) / 100) * 100}`.replace(/(\d)(?=(\d{3})+$)/g, '$1 ') + ' pi', x - 20, yy + 0.5);
      }
    }
  }
}
