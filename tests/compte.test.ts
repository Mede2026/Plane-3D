import { beforeEach, expect, it, vi } from 'vitest';
import { Carnet } from '../src/donnees/carnet';
import { etatCopie } from '../src/interface/compte';

// Faux serveur : un compte existe déjà, celui du jeu.
const comptes = new Map<string, string>();
let panne = false;
let refus = false;
let ligne: unknown[] = [];
const rep = (status: number, corps: unknown) => new Response(status === 204 ? null : JSON.stringify(corps), { status });
beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (c: string) => m.get(c) ?? null, setItem: (c: string, v: string) => void m.set(c, v), removeItem: (c: string) => void m.delete(c) });
  ligne = [];
  comptes.clear();
  comptes.set('jeu@exemple.ca', 'motdepasse');
  panne = refus = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (panne) throw new TypeError('réseau');
    if (url.includes('/auth/')) {
      const c = JSON.parse(String(init.body ?? '{}'));
      const ouvert = rep(200, { access_token: 'j', refresh_token: 's', expires_in: 3600, user: { email: c.email } });
      if (url.includes('refresh_token')) return refus ? rep(400, { msg: 'Invalid Refresh Token' }) : ouvert;
      if (url.includes('signup')) {
        if (comptes.has(c.email)) return rep(422, { error_code: 'user_already_exists', msg: 'User already registered' });
        comptes.set(c.email, c.password);
        return ouvert;
      }
      return comptes.get(c.email) === c.password ? ouvert : rep(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    if (init.method !== 'POST') return rep(200, ligne);
    ligne = JSON.parse(String(init.body));
    return rep(201, null);
  });
});
const avion = { hex: 'c0635c', immatriculation: 'C-GLQH', type: 'DH8D', modele: null, compagnie: null, indicatif: null };

it('dit si le compte vient d’être créé, et que tout est copié', async () => {
  const c = new Carnet();
  c.ajouter(avion);
  expect(await c.connecter('nouveau@exemple.ca', 'motdepasse', true)).toBe(true);
  expect(c.courriel).toBe('nouveau@exemple.ca');
  expect(c.aCopier).toBe(0);
  expect(etatCopie(c)).toMatch(/^Tout est copié en ligne, à \d\d/);
});
it('« Créer » avec le compte du jeu ouvre ce compte, sauf si le mot de passe est faux', async () => {
  expect(await new Carnet().connecter('jeu@exemple.ca', 'motdepasse', true)).toBe(false);
  await expect(new Carnet().connecter('jeu@exemple.ca', 'autre-mot', true)).rejects.toMatchObject({ existe: true, message: expect.stringContaining('déjà un compte') });
});
it('sans Internet, le changement attend et part ensuite', async () => {
  const c = new Carnet();
  await c.connecter('jeu@exemple.ca', 'motdepasse', false);
  panne = true;
  c.ajouter(avion);
  await c.synchroniser();
  expect(c.panne).toBe(true);
  expect(etatCopie(c)).toContain('1 changement en attente');
  panne = false;
  await c.synchroniser();
  expect(c.panne).toBe(false);
  expect(c.aCopier).toBe(0);
});
it('session finie : on le dit et le carnet reste', async () => {
  const c = new Carnet();
  await c.connecter('jeu@exemple.ca', 'motdepasse', false);
  c.ajouter(avion);
  await c.synchroniser();
  const s = JSON.parse(localStorage.getItem('plane3d.session')!);
  localStorage.setItem('plane3d.session', JSON.stringify({ ...s, finMs: 0 }));
  refus = true;
  const d = new Carnet();
  await d.synchroniser();
  expect(d.courriel).toBeNull();
  expect(d.expiree).toBe(true);
  expect(d.vus).toHaveLength(1);
});
