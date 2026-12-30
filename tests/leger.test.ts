import { describe, expect, it, vi } from 'vitest';
import { Memoire } from '../src/donnees/source';
import { type Outils, alleger, dater, lireJournal, repondre } from '../supabase/functions/avions/logique';

const T = 1_800_000_000_000;
const avion = (hex: string, plus = {}) => ({ hex, flight: `V${hex}`, r: 'C-X', t: 'B738', trajet: 'YUL-CDG', lat: 45, mach: 0.8, ...plus });

describe('données allégées', () => {
  it('le visiteur retrouve exactement les mêmes avions, lot après lot', () => {
    const m = new Memoire();
    const lots = [
      [avion('a'), avion('b')],
      [avion('a', { lat: 46 }), avion('b', { squawk: '7700' }), avion('c')],
      // Un réseau oublie des renseignements, l'horloge recule, un avion part.
      [{ hex: 'a', lat: 47 }, avion('c', { flight: 'NEUF', trajet: undefined })],
      [avion('b'), avion('a', { trajet: 'YUL-LHR' })],
    ];
    const heures = [T, T + 3000, T + 2000, T + 9000];
    let corps: string | null = null;
    lots.forEach((ac, i) => {
      corps = JSON.stringify(dater({ now: heures[i], ac: JSON.parse(JSON.stringify(ac)) }, corps));
      const depuis = Number(/depuis=(\d+)/.exec(m.demande('z', null))![1]);
      const recu = m.completer(JSON.parse(alleger(corps, depuis, 'a')), 'z').ac!;
      const vrai = JSON.parse(corps).ac;
      for (const [j, a] of recu.entries()) for (const c of ['hex', 'flight', 'r', 't', 'trajet', 'squawk', 'lat'] as const) expect(a[c], `${i} ${a.hex} ${c}`).toBe(vrai[j][c]);
    });
    const fin = JSON.parse(corps!).ac;
    expect(fin.find((a: { hex: string }) => a.hex === 'a').trajet).toBe('YUL-LHR');
  });
  it('un nouveau vol perd le trajet de l’ancien', () => {
    const un = JSON.stringify(dater({ now: T, ac: [avion('a')] }, null));
    expect(dater({ now: T + 1, ac: [{ hex: 'a', flight: 'AUTRE' }] }, un).ac[0]).not.toHaveProperty('trajet');
  });
  it('un renseignement perdu est redemandé au tour suivant', () => {
    const m = new Memoire();
    m.demande('z', null);
    m.completer({ now: T, ac: [{ hex: 'a', m: 1 }] }, 'z');
    expect(m.demande('z', 'abc')).toBe('&depuis=0&pour=abc');
  });
});

describe('journal de bugs', () => {
  const texte = (x: object) => JSON.stringify({ session: 'abcdef12', version: 'v', appareil: 'iPad', lignes: [{ genre: 'erreur', message: 'x'.repeat(900) }], ...x });
  it('raccourcit et refuse ce qui est étrange', () => {
    expect(lireJournal(texte({}))!.lignes[0].message).toHaveLength(600);
    for (const t of ['', '{}', 'null', texte({ session: '<b>' }), texte({ lignes: 4 }), 'x'.repeat(20_000)]) expect(lireJournal(t)).toBeNull();
    expect(lireJournal(texte({ lignes: [null, { donnees: 'x'.repeat(3000) }] }))!.lignes).toHaveLength(2);
  });
  it('note seulement ce qui vient du site', async () => {
    const noter = vi.fn(async () => {});
    const envoyer = (origin: string) => repondre(new Request('https://x.co/avions?journal=1', { method: 'POST', headers: { origin }, body: texte({}) }), { noter, origines: ['https://s.ca'] } as unknown as Outils);
    expect((await envoyer('https://s.ca')).status).toBe(204);
    expect((await envoyer('https://autre.ca')).status).toBe(403);
    expect(noter).toHaveBeenCalledTimes(1);
  });
});
