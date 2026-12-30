import { type Ciel, chargerCiel, lireCode } from '../donnees/ciel';
import { type Alerte, type Rapport, type SuiviDangers, type Texte, decrireAlerte, decrireRapport } from '../donnees/dangers';

const nb = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 0 });
const un = new Intl.NumberFormat('fr-CA', { maximumFractionDigits: 1 });
const POINTS = ['du nord', 'du nord-est', 'de l’est', 'du sud-est', 'du sud', 'du sud-ouest', 'de l’ouest', 'du nord-ouest'];
const dou = (deg: number) => POINTS[Math.round(deg / 45) % 8];
const degre = (v: number) => `${nb.format(v).replace(/^-0$/, '0')}°`;

/** Texte d'une source extérieure : jamais lu comme du HTML. */
const net = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

const carteDe = (t: Texte) => `
  <article style="--teinte:${t.couleur}"><h4>${net(t.titre)}</h4><p>${t.lignes.map(net).join('<br>')}</p>${t.explication ? `<p class="dit">${net(t.explication)}</p>` : ''}
  ${t.brut ? `<details><summary>Message original</summary><pre>${net(t.brut)}</pre></details>` : ''}</article>`;

export interface Point { lat: number; lon: number; nom: string }

/** Météo et signalements de l'endroit touché, ou détail d'un rapport de pilote. */
export class PanneauEndroit {
  point: Point | null = null;
  rapport: Rapport | null = null;
  private ciel: Ciel | 'attente' | 'erreur' = 'attente';
  private cle = '';

  constructor(
    private el: HTMLElement,
    private dangers: SuiviDangers,
    /** Bulletin d'un aéroport proche, si Open-Meteo ne répond pas. */
    private secours: (lat: number, lon: number) => string | null,
    actions: { fermer: () => void; meteo: (p: Point) => void },
  ) {
    el.innerHTML = `
      <header><div><h2></h2><p class="modele"></p></div><button type="button" class="fermer" aria-label="Fermer"><svg viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"/></svg></button></header>
      <div class="ciel"></div><section class="signalements"></section>`;
    el.querySelector<HTMLButtonElement>('.fermer')!.onclick = actions.fermer;
    el.addEventListener('click', (e) => {
      if ((e.target as Element).closest('[data-a=meteo]') && this.point) actions.meteo(this.point);
      if ((e.target as Element).closest('[data-a=essai]') && this.point) this.ouvrir(this.point);
    });
  }

  ouvrir(point: Point, rapport: Rapport | null = null): void {
    this.point = point;
    this.rapport = rapport;
    this.ciel = 'attente';
    this.cle = '';
    this.el.hidden = false;
    this.el.scrollTop = 0;
    if (!rapport) {
      chargerCiel(point.lat, point.lon).then(
        (c) => { if (this.point === point) this.ciel = c; },
        (e) => { console.warn(e); if (this.point === point) this.ciel = 'erreur'; },
      ).finally(() => this.dessiner());
    }
    this.dessiner();
  }

  fermer(): void {
    this.el.hidden = true;
    this.point = this.rapport = null;
  }

  /** Redessine seulement si quelque chose a changé : un détail ouvert reste ouvert. */
  dessiner(): void {
    const { point, rapport } = this;
    if (!point) return;
    const secours = this.ciel === 'erreur' ? this.secours(point.lat, point.lon) : null;
    const cle = [typeof this.ciel === 'object' ? 'ok' : this.ciel, secours, this.dangers.version, this.dangers.etat, Math.floor(Date.now() / 60_000)].join();
    if (cle === this.cle || (this.cle && this.el.querySelector('details[open]'))) return;
    this.cle = cle;
    const q = (s: string) => this.el.querySelector<HTMLElement>(s)!;
    q('h2').textContent = rapport ? 'Rapport d’un pilote' : point.nom;
    const ns = `${un.format(Math.abs(point.lat))}° ${point.lat < 0 ? 'S' : 'N'} · ${un.format(Math.abs(point.lon))}° ${point.lon < 0 ? 'O' : 'E'}`;
    q('.modele').textContent = rapport ? point.nom : typeof this.ciel === 'object' ? `${ns} · altitude ${nb.format(this.ciel.altitudeM)} m` : ns;
    q('.ciel').innerHTML = rapport ? carteDe(decrireRapport(rapport)) + '<button type="button" class="bouton voir" data-a="meteo">Météo à cet endroit</button>' : this.dessinerCiel(secours);
    q('.ciel').classList.toggle('signalements', rapport !== null);
    q('section').innerHTML = rapport ? '' : this.dessinerDangers(this.dangers.ici(point.lat, point.lon), this.dangers.autour(point.lat, point.lon));
  }

  private dessinerCiel(secours: string | null): string {
    const c = this.ciel;
    if (c === 'attente') return '<p class="attend">Lecture de la météo…</p>';
    if (c === 'erreur') {
      return `<p class="attend">${secours ? `La prévision ne répond pas. Mesure de l’aéroport le plus proche :<br><b>${net(secours)}</b>` : 'La météo ne répond pas en ce moment.'}</p><button type="button" class="bouton voir" data-a="essai">Réessayer</button>`;
    }
    const { texte, symbole } = lireCode(c.code, c.jour);
    // Heure de l'endroit touché, pas celle de l'appareil.
    const h = (ms: number) => `${new Date(ms + c.decalage * 1000).getUTCHours()} h`;
    const dl: [string, string][] = [
      ['Vent', c.ventKmh < 1 ? 'Nul' : `${nb.format(c.ventKmh)} km/h ${dou(c.ventDe)}`], ['Rafales', `${nb.format(c.rafalesKmh)} km/h`],
      ['Nuages', `${nb.format(c.nuages)} %`], ['Humidité', `${nb.format(c.humidite)} %`],
      ['Pression', `${nb.format(c.pression)} hPa`],
    ];
    if (c.visibiliteKm !== null) dl.push(['Visibilité', `${c.visibiliteKm < 10 ? un.format(c.visibiliteKm) : nb.format(c.visibiliteKm)} km`]);
    if (c.pluieMm > 0) dl.push(['Précipitations', `${un.format(c.pluieMm)} mm`]);
    if (c.hautKmh !== null) dl.push(['Vent à 34 000 pi', `${nb.format(c.hautKmh)} km/h${c.hautDe === null ? '' : ` ${dou(c.hautDe)}`}`]);
    return `
      <div class="maintenant"><span aria-hidden="true">${symbole}</span><b>${degre(c.temperature)}</b><p>${texte}<small>Ressenti ${degre(c.ressenti)}</small></p></div>
      <ol class="heures">${c.heures.map((x) => `<li>${h(x.quand)}<i aria-hidden="true">${lireCode(x.code, x.jour).symbole}</i><b>${degre(x.temperature)}</b><small>${x.pluiePct ? `${x.pluiePct} %` : ''}</small></li>`).join('')}</ol>
      <div class="sections"><dl>${dl.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></div>
      <p class="source">Prévision : <a href="https://open-meteo.com/" target="_blank" rel="noopener">Weather data by Open-Meteo.com</a></p>`;
  }

  private dessinerDangers(alertes: Alerte[], rapports: Rapport[]): string {
    const { etat } = this.dangers;
    let html = '<h3>Signalements pour les avions</h3>';
    if (etat !== 'pret') return `${html}<p class="attend">${etat === 'erreur' ? 'Les signalements ne répondent pas en ce moment.' : 'Lecture des signalements…'}</p>`;
    html += alertes.length ? alertes.map((a) => carteDe(decrireAlerte(a))).join('') : '<p class="attend">Aucune alerte officielle ici.</p>';
    if (rapports.length) html += `<h3>Pilotes à moins de 120 km</h3>${rapports.slice(0, 4).map((r) => carteDe(decrireRapport(r))).join('')}`;
    return html;
  }
}
