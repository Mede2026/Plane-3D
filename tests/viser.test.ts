import { expect, it } from 'vitest';
import { cote, ecartBoussole, projeter, avancer, regard, regardLibre, vers, versAngles } from '../src/mouvement/viser';
import { lireMetar } from '../src/donnees/meteo';
import { choisirCouches, teintes } from '../src/carte/ciel';

const proche = (v: number[], w: number[]) => v.forEach((x, i) => expect(x).toBeCloseTo(w[i], 5));

it('debout vers le nord, la caméra regarde le nord et le haut est en haut', () => {
  const a = regard(0, 90, 0, 0);
  proche(a.avant, [0, 1, 0]);
  proche(a.haut, [0, 0, 1]);
  proche(a.droite, [1, 0, 0]);
});
it('alpha tourne vers l’ouest, la correction tourne vers l’est', () => {
  proche(regard(90, 90, 0, 0).avant, [-1, 0, 0]);
  proche(regard(0, 90, 0, 0, 90).avant, [1, 0, 0]);
});
it('couché sur le côté (paysage), le haut de l’image reste en haut', () => {
  // iPad vertical, tourné d'un quart de tour vers la gauche : son côté droit est en haut.
  const a = regard(0, 0, -90, 90);
  proche(a.haut, [0, 0, 1]);
  expect(Math.abs(a.avant[2])).toBeLessThan(1e-6);
  const b = regard(0, 0, 90, 270);
  proche(b.haut, [0, 0, 1]);
});
it('regard capteur et regard au doigt donnent la même chose', () => {
  const [c, l] = [regard(360 - 130, 90 + 25, 0, 0), regardLibre(130, 25)];
  proche(c.avant, l.avant);
  proche(c.haut, l.haut);
  proche(c.droite, l.droite);
});
it('boussole : à plat ou debout elle compte, penché vers le ciel on ne la croit pas', () => {
  expect(ecartBoussole(0, 0, 0, 30)).toBeCloseTo(30);
  expect(ecartBoussole(0, 90, 0, 30)).toBeCloseTo(30);
  expect(ecartBoussole(20, 92, 0, 340)).toBeCloseTo(0);
  expect(ecartBoussole(0, 135, 0, 30)).toBeNull();
});
it('place un avion au bon endroit de l’écran', () => {
  const v = vers({ lat: 45.5, lon: -73.5, alt: 20 }, { lat: 45.5, lon: -73.3, alt: 10_000 });
  expect(v.directionDeg).toBeCloseTo(90, 3);
  expect(v.distanceM / 1000).toBeCloseTo(18.5, 0);
  expect(v.hauteurDeg).toBeGreaterThan(30);
  const p = projeter(v.vers, regardLibre(v.directionDeg, v.hauteurDeg), 900)!;
  expect(Math.hypot(p.x, p.y)).toBeLessThan(0.01);
  // Regarder un peu à gauche : l'avion est à droite. Derrière : pas dans l'image.
  expect(projeter(versAngles(90, 0), regardLibre(80, 0), 900)!.x).toBeGreaterThan(150);
  expect(projeter(versAngles(90, 0), regardLibre(270, 0), 900)).toBeNull();
  expect(cote(versAngles(170, 0), regardLibre(80, 0))).toBeCloseTo(0);
  expect(cote(versAngles(0, 80), regardLibre(0, 0))).toBeCloseTo(-90);
});
it('un avion loin et bas passe sous l’horizon', () => {
  expect(vers({ lat: 45, lon: -73, alt: 0 }, { lat: 47, lon: -73, alt: 3_000 }).hauteurDeg).toBeLessThan(0);
});
it('rattrape le retard de l’affichage', () => {
  const p = avancer({ lat: 45, lon: -73, alt: 3000, vitesse: 200, route: 0, vz: -5 }, 5);
  expect((p.lat - 45) * 111_195).toBeCloseTo(1000, 0);
  expect(p.alt).toBe(2975);
});

it('lit les couches de nuages du bulletin', () => {
  const b = lireMetar('CYUL 311200Z 25012KT 15SM FEW030 SCT080CB BKN240 M05/M10 A2992 RMK SC1');
  expect(b.nuages.map((n) => [Math.round(n.baseM), n.part, n.orage])).toEqual([[914, 0.2, false], [2438, 0.45, true], [7315, 0.75, false]]);
  const [bas, haut] = choisirCouches(b, 36);
  expect(bas!.base).toBeCloseTo(950.4, 0);
  expect(haut!.base).toBeCloseTo(36 + 7315.2, 0);
  expect(choisirCouches(lireMetar('CYUL 311200Z 25012KT 15SM SKC M05/M10 A2992'), 0)).toEqual([null, null]);
});
it('le ciel rougit seulement quand le Soleil est bas', () => {
  expect(teintes(30, 0).lueur).toBe(0);
  expect(teintes(1, 0.3).lueur).toBeGreaterThan(0.9);
  expect(teintes(-15, 1).lueur).toBe(0);
});
