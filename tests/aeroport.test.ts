import { describe, expect, it, vi } from 'vitest';
import { effacerBlanc } from '../src/carte/photos-europe';
import { decrire } from '../src/donnees/retards';
import type { Avion } from '../src/mouvement/flotte';
import { Journal } from '../src/mouvement/journal';
import { lireRetards, repondre } from '../supabase/functions/avions/logique';

const XML = `<AIRPORT_STATUS_INFORMATION><Ground_Delay_List><Ground_Delay><ARPT>SFO</ARPT><Reason>wind</Reason><Avg>1 hour and 40 minutes</Avg><Max>4 hours and 2 minutes</Max></Ground_Delay></Ground_Delay_List>
<Ground_Stop_List><Program><ARPT>LGA</ARPT><Reason>thunderstorms</Reason><End_Time>5:00 pm</End_Time></Program></Ground_Stop_List>
<Arrival_Departure_Delay_List><Delay><ARPT>EWR</ARPT><Reason>VOL:Multi-taxi</Reason><Arrival_Departure Type="Departure"><Min>31 minutes</Min><Max>45 minutes</Max></Arrival_Departure></Delay></Arrival_Departure_Delay_List>
<Airport_Closure_List><Airport><ARPT>LAX</ARPT><Reason>LAX AD AP CLSD TO NON SKED</Reason></Airport><Airport><ARPT>ASE</ARPT><Reason>ASE AD AP CLSD</Reason></Airport></Airport_Closure_List></AIRPORT_STATUS_INFORMATION>`;

describe('retards de la FAA', () => {
  it('lit le bulletin et l’explique simplement', () => {
    const l = lireRetards(XML)!;
    expect(Object.keys(l).sort()).toEqual(['ASE', 'EWR', 'LGA', 'SFO']);
    expect(decrire(l.SFO[0])).toBe('Départs vers cet aéroport retenus : 1 h 40 min à 4 h 2 min (vent).');
    expect(decrire(l.LGA[0])).toBe('Départs vers cet aéroport arrêtés (orages).');
    expect(decrire(l.EWR[0])).toBe('Départs retardés : 31 min à 45 min (trop d’avions).');
    expect(lireRetards('<html>')).toBeNull();
  });
  it('passe par le relais', async () => {
    const enregistrer = vi.fn(async () => {});
    const rep = await repondre(new Request('https://x/avions?retards=1', { headers: { Origin: 'https://s' } }), {
      origines: ['https://s'], reserver: async () => ({ corps: null, age_ms: null, reserve: true }), enregistrer, bloquer: async () => {}, appeler: async () => new Response(XML), dormir: async () => {},
    } as never);
    expect((await rep.json()).SFO[0].genre).toBe('sol');
    expect(enregistrer).toHaveBeenCalledOnce();
  });
});

describe('journal des vols', () => {
  const avion = (sol: number) => [{ id: 1, hex: 'a', sortant: false, etat: { sol, visible: true, estime: false } }] as unknown as Avion[];
  it('note l’heure du décollage et de l’atterrissage, pas celle de l’apparition', () => {
    const j = new Journal();
    j.avancer(avion(0), 1_000);
    expect(j.de('a')).toEqual({});
    j.avancer(avion(1), 60_000);
    expect(j.de('a').atterri).toBe(60_000);
    j.avancer(avion(0), 3_000_000);
    expect(j.de('a')).toMatchObject({ decolle: 3_000_000 });
    expect(j.de('a').atterri).toBeUndefined();
  });
  it('ignore un rebond', () => {
    const j = new Journal();
    for (const [s, t] of [[0, 0], [1, 60_000], [0, 62_000], [1, 64_000]]) j.avancer(avion(s), t);
    expect(j.de('a').decolle).toBeUndefined();
    expect(j.de('a').atterri).toBeGreaterThanOrEqual(60_000);
  });
});

it('le blanc hors frontière devient transparent, pas le reste', () => {
  const p = new Uint8ClampedArray([255, 255, 255, 255, 250, 255, 255, 255]);
  expect(effacerBlanc(p)).toBe(true);
  expect([p[3], p[7]]).toEqual([0, 255]);
});
