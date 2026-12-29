import { type Endroit, chercherLieux } from '../donnees/lieux';
import type { Flotte } from '../mouvement/flotte';

/** Avions affichés dont l'indicatif contient le texte ; ceux qui commencent par lui d'abord. */
export function chercher(flotte: Flotte, texte: string): { hex: string; indicatif: string; type: string | null }[] {
  const q = texte.replace(/\s/g, '').toUpperCase();
  if (!q) return [];
  return [...flotte.avions.values()]
    .flatMap((a) => {
      const r = a.etat?.releve;
      return !a.sortant && a.opacite > 0 && r?.indicatif?.toUpperCase().includes(q) ? [{ hex: a.hex, indicatif: r.indicatif, type: r.type }] : [];
    })
    .sort((a, b) => Number(b.indicatif.startsWith(q)) - Number(a.indicatif.startsWith(q)) || a.indicatif.localeCompare(b.indicatif))
    .slice(0, 8);
}

export function brancherRecherche(flotte: Flotte, choisir: (hex: string) => void, aller: (l: Endroit) => void, rares: () => { hex: string; nom: string; indicatif: string }[]): void {
  const champ = document.querySelector<HTMLInputElement>('#recherche')!;
  const liste = document.querySelector<HTMLUListElement>('#resultats')!;
  const boite = champ.closest<HTMLElement>('.recherche')!;

  const fermer = () => (liste.hidden = true);
  const prendre = (action: () => void) => {
    champ.value = '';
    fermer();
    champ.blur();
    action();
  };
    const ligne = (nom: string, detail: string, action: () => void) => {
        const li = document.createElement('li');
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: nom });
        b.append(Object.assign(document.createElement('small'), { textContent: detail }));
        b.onclick = () => prendre(action);
        li.append(b);
        return li;
    };
  const afficher = () => {
    const lieux = chercherLieux(champ.value).map((l) => ligne(l.nom, `${l.code} · ${l.pays}`, () => aller(l)));
    const avions = chercher(flotte, champ.value).map((a) => ligne(a.indicatif, a.type ?? '', () => choisir(a.hex)));
    liste.hidden = false;
    liste.replaceChildren(...lieux, ...avions);
    if (!lieux.length && !avions.length) {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('p'), { textContent: 'Aucune ville ni avion affiché avec ce nom.' }));
      liste.append(li);
    }
  };
  document.querySelector<HTMLButtonElement>('#rares')!.onclick = () => {
    if (!liste.hidden) return fermer();
    liste.hidden = false;
    liste.replaceChildren(...rares().slice(0, 12).map((a) => ligne(`★ ${a.nom}`, a.indicatif, () => choisir(a.hex))));
  };
  champ.addEventListener('input', afficher);
  champ.addEventListener('focus', afficher);
  boite.addEventListener('keydown', (e) => {
    const boutons = [...liste.querySelectorAll('button')];
    const i = boutons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Enter' && document.activeElement === champ) boutons[0]?.click();
    else if (e.key === 'ArrowDown') boutons[Math.min(i + 1, boutons.length - 1)]?.focus();
    else if (e.key === 'ArrowUp') (i > 0 ? boutons[i - 1] : champ).focus();
    else if (e.key === 'Escape') {
      fermer();
      champ.blur();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  document.addEventListener('pointerdown', (e) => {
    if (!boite.contains(e.target as Node)) fermer();
  });
}
