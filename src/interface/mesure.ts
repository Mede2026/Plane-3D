import type { Scene } from 'cesium';

/** Compteur affiché avec « ?fps » : images par seconde, image la plus lente, netteté. */
export function mesurer(scene: Scene, nettete: () => number): void {
  const el = Object.assign(document.createElement('output'), { className: 'mesure verre' });
  document.body.append(el);
  let images = 0;
  let pire = 0;
  let debut = performance.now();
  let avant = debut;
  scene.postRender.addEventListener(() => {
    const t = performance.now();
    images++;
    pire = Math.max(pire, t - avant);
    avant = t;
    if (t - debut < 1000) return;
    el.textContent = `${Math.round((images * 1000) / (t - debut))} images/s · pire ${Math.round(pire)} ms · netteté ${Math.round(nettete() * devicePixelRatio * 100)} %`;
    images = pire = 0;
    debut = t;
  });
}
