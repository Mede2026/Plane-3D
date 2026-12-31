import './donnees/ecoute';
import '@fontsource-variable/figtree';
import '@fontsource-variable/sora';
import '@fontsource/b612-mono/latin-400.css';
import '@fontsource/b612-mono/latin-700.css';
import './style.css';
import { BoundingSphere, type Cartesian2, Cartesian3, Cartographic, HeadingPitchRange, Math as CMath, Matrix4, Transforms, ScreenSpaceEventHandler, ScreenSpaceEventType } from 'cesium';
import { RAYON_NM, centreZone } from '../supabase/functions/avions/logique';
import { INTERVALLE_CALME_MS, INTERVALLE_MS, ZONE } from './config';
import { CoucheAvions } from './carte/avions';
import { CheminVu } from './carte/chemin';
import { DROIT, MOBILE, allerA, creerCarte, recentrer, regarde, surveillerQualite } from './carte/carte';
import { chargerGeoide } from './carte/geoide';
import { Decor } from './carte/decor';
import { Eclairage } from './carte/eclairage';
import { Effets } from './carte/effets';
import { Ciel } from './carte/ciel';
import { Precipitations } from './carte/precipitations';
import { PhotosDevant } from './carte/photos-devant';
import { Reperes } from './carte/reperes';
import { Aeroports } from './carte/aeroports';
import { Balises } from './carte/balises';
import { CoucheDangers } from './carte/dangers';
import { Batiments } from './carte/batiments';
import { Gestes } from './carte/gestes';
import { Hublot, OEIL } from './carte/hublot';
import { Ombres } from './carte/ombres';
import { Radar } from './carte/radar';
import type { SceneRelecture } from './carte/relecture';
import { Route } from './carte/route';
import { Poursuite } from './carte/poursuite';
import { MesureVitesse, bugs } from './donnees/bugs';
import { Carnet } from './donnees/carnet';
import { Demo } from './donnees/demo';
import { confirmer, trouverPosition } from './donnees/position';
import { resumerCourt, SuiviMeteo, resumer } from './donnees/meteo';
import { Interrogation, type Statut } from './donnees/interrogation';
import { COULEURS, SECOUE, SuiviDangers } from './donnees/dangers';
import { distanceSphere } from './donnees/infos';
import type { Endroit } from './donnees/lieux';
import type { Rapport } from './donnees/dangers';
import type { Releve } from './donnees/types';
import { chargerAvions, sourceDisponible } from './donnees/source';
import { Accueil } from './interface/accueil';
import { PanneauAeroport } from './interface/aeroport';
import type { PanneauCarnet } from './interface/carnet';
import type { PanneauCompte } from './interface/compte';
import type { Viseur } from './interface/viseur';
import { Echelle } from './interface/echelle';
import { PanneauEndroit } from './interface/endroit';
import { Fiche } from './interface/fiche';
import { PanneauPhoto, heureExacte } from './interface/photo';
import { mesurer } from './interface/mesure';
import { brancherRecherche } from './interface/recherche';
import { prolongerChemin } from './mouvement/passages';
import { Flotte } from './mouvement/flotte';
import { ecart } from './mouvement/angles';
import { Journal } from './mouvement/journal';
import { type Approche, Pistes } from './mouvement/pistes';
import { soleil } from './mouvement/soleil';
import { metresVersPieds, msVersKmh } from './mouvement/unites';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function avis(titre: string, texte: string, demo: boolean): void {
  const el = $('avis');
  el.querySelector('h2')!.textContent = titre;
  el.querySelector('p')!.textContent = texte;
  el.querySelector('button')!.hidden = !demo;
  el.hidden = false;
}

async function lancer(): Promise<void> {
  document.body.classList.toggle('mobile', MOBILE);
  const carte = creerCarte($('carte'));
  const { scene } = carte;
  recentrer(carte, true);
  // Les étiquettes de la carte ont besoin de la police avant d'être dessinées.
  const [geoide] = await Promise.all([chargerGeoide(), document.fonts.load('700 26px "B612 Mono"').catch(() => [])]);

  const flotte = new Flotte(geoide);
  const pistes = new Pistes();
  flotte.pistes = pistes;
  const journal = new Journal();
  // Sans les pistes, aucune arrivée n'est bien dessinée : on réessaie jusqu'à les avoir.
  const chargerPistes = (attente = 3000): void => void pistes.charger().catch((e) => {
    console.warn('Pistes illisibles', e);
    setTimeout(() => chargerPistes(Math.min(60_000, attente * 2)), attente);
  });
  chargerPistes();
  const couche = new CoucheAvions(scene, flotte);
  const poursuite = new Poursuite(scene);
  const gestes = new Gestes(carte, poursuite);
  const hublot = new Hublot(scene);
  /** Le viseur vient de rendre l'écran à la carte : cette pause n'est pas une lenteur. */
  let repriseMs = -1e9;
  surveillerQualite(carte, () => poursuite.hex !== null, () => (poursuite.hex !== null && !poursuite.pret) || performance.now() - repriseMs < 1500);
  const eclairage = new Eclairage(carte, couche);
  const effets = new Effets(scene, couche);
  const decor = new Decor(scene);
  const devant = new PhotosDevant();
  const ciel = new Ciel(scene);
  try {
    ciel.actif = localStorage.getItem('plane3d.nuages') !== 'non';
  } catch {
    /* Navigation privée. */
  }
  const precipitations = new Precipitations(scene);
  const batiments = new Batiments(scene);
  const balises = new Balises(scene, batiments, pistes);
  const ombres = new Ombres(scene, couche);
  const meteo = new SuiviMeteo();
  const aeroports = new Aeroports(scene, pistes);
  const dangers = new SuiviDangers();
  const coucheDangers = new CoucheDangers(scene);
  const radar = new Radar(carte);
  const echelle = new Echelle($('echelle'), (hex) => allerVers(hex));

  /** Position demandée avec le bouton « Aller à ma position ». */
  let moi: { lat: number; lon: number } | null = null;
  let piste: Approche | null = null;
  let prochainePiste = 0;
  let pisteDe: string | undefined;

  /** Vol revu : le direct est caché et en pause pendant ce temps. */
  let relecture: SceneRelecture | null = null;

  // Sélection et suivi
  let perduDepuis = 0;
  let idSuivi = 0;
  const suivre = () => {
    const v = couche.trouver(couche.choisi);
    quitterHublot();
    if (!v || poursuite.hex) poursuite.arreter();
    else {
      poursuite.suivre(v);
      idSuivi = v.avion.id;
    }
    fiche.suivi(poursuite.hex !== null);
  };
  /** Vue du hublot : l'avion doit être suivi, pour avoir son modèle détaillé. */
  const ouvrirHublot = () => {
    const v = couche.trouver(couche.choisi);
    if (!v || !hublot.possible(v)) return;
    if (!poursuite.hex) suivre();
    hublot.ouvrir();
    gestes.bloque = true;
    $('hublot').hidden = false;
    document.body.classList.add('au-hublot');
  };
  const quitterHublot = () => {
    if (!hublot.actif) return;
    hublot.fermer();
    gestes.bloque = false;
    $('hublot').hidden = true;
    document.body.classList.remove('au-hublot');
    const v = couche.trouver(poursuite.hex);
    if (v) poursuite.suivre(v);
    else scene.screenSpaceCameraController.enableInputs = true;
  };
  $('hublot').querySelector<HTMLButtonElement>('[data-a=cote]')!.onclick = () => hublot.changerCote();
  $('hublot').querySelector<HTMLButtonElement>('[data-a=sortir]')!.onclick = quitterHublot;
  const choisir = (hex: string | null) => {
    if (hex === couche.choisi) return;
    quitterRelecture();
    quitterHublot();
    poursuite.arreter();
    fiche.suivi(false);
    couche.choisi = hex;
    montrerChemin(hex);
    couche.trainees.rafraichir();
    perduDepuis = 0;
    piste = null;
    prochainePiste = 0;
    if (hex) {
      montrerPhoto(false);
      montrerAeroport(null);
      fermerEndroit();
      fermerCarnet();
      $('accueil').hidden = true;
    } else fiche.fermer();
    panneaux();
  };
  // Un seul panneau à la fois
  const panneaux = () => document.body.classList.toggle('fiche-ouverte', couche.choisi !== null || !$('photo').hidden || !$('aeroport').hidden || !$('accueil').hidden || !$('endroit').hidden || !$('carnet').hidden || !$('compte').hidden);
  const fermerEndroit = () => {
    endroit.fermer();
    coucheDangers.marquer(null);
    panneaux();
  };
  /** Météo et signalements d'un endroit de la carte, ou rapport d'un pilote. */
  const montrerEndroit = (lat: number, lon: number, position: Cartesian3, rapport: Rapport | null = null) => {
    choisir(null);
    montrerPhoto(false);
    montrerAeroport(null);
    fermerCarnet();
    $('accueil').hidden = true;
    const pres = aeroports.plusPres(lat, lon);
    const nom = !pres ? 'Cet endroit' : pres.d < 6_000 ? pres.a.nom : pres.d < 60_000 ? `Près de ${pres.a.nom}` : `À ${Math.round(pres.d / 1000)} km de ${pres.a.nom}`;
    endroit.ouvrir({ lat, lon, nom }, rapport);
    coucheDangers.marquer(position);
    panneaux();
  };
  const montrerAeroport = (a: Endroit | null) => {
    if (a) {
      choisir(null);
      fermerCarnet();
      fermerEndroit();
      montrerPhoto(false);
      $('accueil').hidden = true;
      aeroport.ouvrir(a);
    } else aeroport.fermer();
    panneaux();
  };
  // Carnet de spotter et compte : les panneaux se chargent au premier usage.
  const carnet = new Carnet(() => {
    panneauCarnet?.dessiner();
    panneauCompte?.dessiner();
    boutonCompte();
    prochaineUi = 0;
  });
  let panneauCarnet: PanneauCarnet | null = null;
  let panneauCompte: PanneauCompte | null = null;
  /** Le bouton du haut dit toujours si on est connecté : silhouette, ou première lettre du courriel. */
  const boutonCompte = () => {
    const b = $('btn-compte');
    const { courriel, panne } = carnet;
    b.dataset.etat = courriel ? (panne ? 'panne' : 'connecte') : 'non';
    b.title = courriel ? `Mon compte : ${courriel}` : 'Créer un compte ou se connecter';
    b.setAttribute('aria-label', b.title);
    b.querySelector('b')!.hidden = !courriel;
    b.querySelector('b')!.textContent = courriel?.[0]?.toUpperCase() ?? '';
    b.querySelector('svg')!.toggleAttribute('hidden', Boolean(courriel));
  };
  const fermerCarnet = () => {
    panneauCarnet?.fermer();
    panneauCompte?.fermer();
  };
  const ouvrirPersonnel = async (quoi: 'carnet' | 'compte', erreur = '') => {
    const actions = {
      fermer: () => {
        fermerCarnet();
        panneaux();
      },
      choisir: (hex: string) => {
        if (!couche.trouver(hex)) return false;
        void allerVers(hex);
        return true;
      },
      carnet: () => void ouvrirPersonnel('carnet'),
      compte: () => void ouvrirPersonnel('compte'),
      dire: (t: string) => dire(t),
    };
    try {
      const [a, b] = await Promise.all([import('./interface/carnet'), import('./interface/compte')]);
      panneauCarnet ??= new a.PanneauCarnet($('carnet'), carnet, actions);
      panneauCompte ??= new b.PanneauCompte($('compte'), carnet, actions);
    } catch (e) {
      console.warn('Carnet illisible', e);
      return dire('Cette page ne s’ouvre pas. Recharge le site.');
    }
    choisir(null);
    montrerPhoto(false);
    montrerAeroport(null);
    fermerEndroit();
    fermerCarnet();
    $('accueil').hidden = true;
    if (quoi === 'carnet') panneauCarnet.ouvrir();
    else panneauCompte.ouvrir(erreur);
    panneaux();
  };
  const ouvrirCarnet = () => ouvrirPersonnel('carnet');
  $('btn-compte').onclick = () => {
    if ($('compte').hidden) return void ouvrirPersonnel('compte');
    fermerCarnet();
    panneaux();
  };
  boutonCompte();
  // Internet revient : ce qui attendait part tout seul.
  addEventListener('online', () => void carnet.synchroniser());
  const montrerPhoto = (ouvert: boolean) => {
    if (ouvert === !$('photo').hidden) return;
    if (ouvert) {
      choisir(null);
      fermerCarnet();
      montrerAeroport(null);
      fermerEndroit();
      $('accueil').hidden = true;
      photo.calculer();
      photo.ouvrir();
      voirPassage();
    } else photo.fermer();
    $('btn-photo').setAttribute('aria-pressed', String(ouvert));
    panneaux();
  };
  const fiche = new Fiche($('fiche'), { fermer: () => choisir(null), suivre, trajet: () => voirTrajet(), hublot: ouvrirHublot, revoir: () => void revoir(),
    carnet: (r, i) => {
      if (carnet.trouver(r.hex)) return void ouvrirCarnet();
      if (!ajouterVu(r, i ?? null)) return;
      if (carnet.courriel) dire('Ajouté à ton carnet.');
      else dire('Ajouté au carnet de cet appareil.', 7000, { nom: 'Créer un compte', faire: () => void ouvrirPersonnel('compte') });
    },
  });
  const aeroport = new PanneauAeroport($('aeroport'), pistes, journal, flotte.decolles, {
    fermer: () => montrerAeroport(null),
    choisir: (hex) => allerVers(hex),
    placer: (l) => {
      montrerPhoto(true);
      photo.fixer(l);
    },
    voir: (a) => scene.camera.flyToBoundingSphere(new BoundingSphere(Cartesian3.fromDegrees(a.lon, a.lat, pistes.autour(a.lat, a.lon, 6_000)[0]?.alt ?? 0), 1), {
      duration: 2, offset: new HeadingPitchRange(0, DROIT, 7_000),
    }),
  });
  const endroit = new PanneauEndroit($('endroit'), dangers, (lat, lon) => {
    const b = meteo.pres(lat, lon);
    return b && resumer(b);
  }, {
    fermer: () => fermerEndroit(),
    meteo: (p) => montrerEndroit(p.lat, p.lon, Cartesian3.fromDegrees(p.lon, p.lat, scene.globe.getHeight(Cartographic.fromDegrees(p.lon, p.lat)) ?? 0)),
  });
  const route = new Route(scene);
  const chemin = new CheminVu(scene);
  /** Dessine tout ce que l'avion a déjà volé, jusqu'au début de sa traînée en direct. */
  const montrerChemin = (hex: string | null) => {
    const v = couche.trouver(hex);
    const r = v?.avion.etat?.releve;
    void chemin.choisir(demo ? null : hex, v && r?.altPressionM != null ? v.hauteur - r.altPressionM : 0, () => {
      const ici = couche.trouver(hex);
      const d = ici && couche.trainees.debut(ici.avion.id);
      const rendu = flotte.horloge.rendu();
      return d && rendu !== null ? { t: rendu - (performance.now() - d.quand), position: d.position } : null;
    });
  };

  const revoir = async () => {
    const v = couche.trouver(couche.choisi);
    const { points } = chemin;
    if (!v || points.length < 10) return;
    let scenes: typeof import('./carte/relecture');
    try {
      scenes = await import('./carte/relecture');
    } catch (e) {
      console.warn('Relecture illisible', e);
      return dire('Le vol ne peut pas être revu. Recharge la page.');
    }
    if (relecture || couche.choisi !== v.avion.hex) return;
    quitterHublot();
    poursuite.arreter();
    fiche.suivi(false);
    boucle.arreter();
    const r = v.avion.etat?.releve;
    relecture = new scenes.SceneRelecture(scene, $('relecture'), { nom: r?.indicatif ?? r?.immatriculation ?? '', choix: v.choix, livree: v.livree, immatriculation: r?.immatriculation }, points, quitterRelecture);
    couche.cachee = true;
    chemin.montrer(false);
    document.body.classList.add('en-relecture');
    poursuite.suivre(relecture.visuel);
  };
  const quitterRelecture = () => {
    if (!relecture) return;
    poursuite.arreter();
    relecture.fermer();
    relecture = null;
    couche.cachee = false;
    perduDepuis = 0;
    document.body.classList.remove('en-relecture');
    if (!document.hidden && (demo || sourceDisponible)) boucle.demarrer();
    const v = couche.trouver(couche.choisi);
    if (v) scene.camera.flyToBoundingSphere(new BoundingSphere(v.position, 1), { duration: 1.6, offset: new HeadingPitchRange(CMath.toRadians(v.cap + 25), CMath.toRadians(-32), 9_000) });
  };

  const reperes = new Reperes(scene);
  const allerVers = (hex: string) => {
    choisir(hex);
    const v = couche.trouver(hex);
    if (!v) return;
    scene.camera.flyToBoundingSphere(new BoundingSphere(v.position, 1), {
      duration: 1.8,
      offset: new HeadingPitchRange(CMath.toRadians(v.cap + 25), CMath.toRadians(-32), 9_000),
    });
  };
  // Montre tous ces points ensemble, à côté du panneau ouvert.
  const cadrer = (points: Cartesian3[]) => {
    const sphere = BoundingSphere.fromPoints(points);
    const r = Math.max(sphere.radius, 2_500);
    const etroit = innerWidth < 700;
    const repere = Transforms.eastNorthUpToFixedFrame(sphere.center);
    const centre = Matrix4.multiplyByPoint(repere, new Cartesian3(etroit ? 0 : -0.45 * r, etroit ? -1.3 * r : 0, 0), new Cartesian3());
    scene.camera.flyToBoundingSphere(new BoundingSphere(centre, 1), {
      duration: 1.6,
      offset: new HeadingPitchRange(0, DROIT, r * (etroit ? 6 : 3.6)),
    });
  };
  // Montre ensemble le photographe et son prochain avion, à côté du panneau.
  const voirPassage = () => {
    const { lieu, prochain } = photo;
    const v = prochain && couche.trouver(prochain.releve.hex);
    if (!lieu || !v) return;
    cadrer([Cartesian3.fromDegrees(lieu.lon, lieu.lat, reperes.altitude(lieu)), v.position]);
  };
  const voirTrajet = () => {
    const v = couche.trouver(couche.choisi);
    const { arrivee } = fiche;
    if (!v || !arrivee) return;
    if (poursuite.hex) suivre();
    cadrer([Cartesian3.fromDegrees(arrivee.lon, arrivee.lat), v.position]);
  };
  brancherRecherche(flotte, allerVers, (l) => {
    choisir(null);
    montrerPhoto(false);
    montrerAeroport(null);
    fermerEndroit();
    allerA(carte, l.lat, l.lon);
  }, () => couche.rares().map((v) => ({ hex: v.avion.hex, nom: v.rare!.nom, indicatif: v.avion.etat?.releve.indicatif ?? '' })));
  const montrerAccueil = (ouvert: boolean) => {
    if (ouvert) {
      choisir(null);
      montrerPhoto(false);
      montrerAeroport(null);
      fermerEndroit();
      fermerCarnet();
      prochaineUi = 0;
    }
    $('accueil').hidden = !ouvert;
    panneaux();
  };
  const accueil = new Accueil($('accueil'), {
    fermer: () => montrerAccueil(false),
    position: () => void maPosition(false),
    photo: () => montrerPhoto(true),
    choisir: (hex) => void allerVers(hex),
    aeroport: () => montrerAeroport(voisin),
    carnet: () => void ouvrirCarnet(),
    viser: () => void viser(),
  });
  /** Grand aéroport le plus proche de l'utilisateur, ou de l'endroit regardé. */
  let voisin: Endroit | null = null;
  $('btn-accueil').onclick = () => montrerAccueil(Boolean($('accueil').hidden));
  const photo = new PanneauPhoto($('photo'), flotte, (l) => reperes.altitude(l), {
    choisir: allerVers,
    voir: voirPassage,
    viser: () => void viser(),
    fermer: () => montrerPhoto(false),
    placer: (actif) => (scene.canvas.style.cursor = actif ? 'crosshair' : ''),
    lieu: (l) => {
      poursuite.arreter();
      if (photo.prochain) return voirPassage();
      const sol = Cartesian3.fromDegrees(l.lon, l.lat, reperes.altitude(l));
      scene.camera.flyToBoundingSphere(new BoundingSphere(sol, 1), { duration: 1.6, offset: new HeadingPitchRange(0, DROIT, 26_000) });
    },
  });
  // Viser le ciel : la carte 3D se repose pendant que la caméra travaille.
  let viseur: Viseur | null = null;
  const ajouterVu = (r: Releve, i: { modele: string | null; compagnie: string | null } | null) => {
    const garde = carnet.ajouter({ hex: r.hex, immatriculation: r.immatriculation, type: r.type, modele: i?.modele ?? null, compagnie: i?.compagnie ?? null, indicatif: r.indicatif });
    if (!garde) dire('Le carnet garde seulement de vrais avions, pas ceux de la démo.');
    return garde;
  };
  const viser = async () => {
    try {
      const { Viseur } = await import('./interface/viseur');
      viseur ??= new Viseur($('viseur'), {
        flotte,
        lieu: () => photo.lieu,
        retenir: (l) => {
          moi = l;
          photo.retenir(l);
        },
        altitude: (l) => reperes.altitude(l),
        // Sans avion pour la donner : le numéro d'une piste est son cap magnétique, arrondi à 10 degrés.
        declinaison: () => {
          const { lieu } = photo;
          const vue = photo.declinaison();
          if (vue !== null || !lieu) return vue ?? 0;
          const l = pistes.autour(lieu.lat, lieu.lon, 80_000).map((a) => ecart(Number.parseInt(a.nom, 10) * 10, a.cap)).filter((x) => Math.abs(x) < 60).sort((a, b) => a - b);
          return l.length ? l[l.length >> 1] : 0;
        },
        bulletin: (l) => meteo.pres(l.lat, l.lon),
        auCarnet: (hex) => carnet.trouver(hex) !== null,
        ajouter: (r) => void ajouterVu(r, null),
        voir: (hex) => {
          fermerViseur();
          void allerVers(hex);
        },
        fermer: () => fermerViseur(),
      });
    } catch (e) {
      console.warn('Viseur illisible', e);
      return dire('Cette page ne s’ouvre pas. Recharge le site.');
    }
    quitterHublot();
    quitterRelecture();
    carte.useDefaultRenderLoop = false;
    viseur.ouvrir(couche.choisi);
  };
  const fermerViseur = () => {
    viseur?.fermer();
    repriseMs = performance.now();
    carte.useDefaultRenderLoop = true;
  };
  $('btn-viser').onclick = () => void viser();
  $('btn-photo').onclick = () => montrerPhoto(Boolean($('photo').hidden));
  $('btn-plus').onclick = () => gestes.zoomer(0.5);
  $('btn-moins').onclick = () => gestes.zoomer(2);

  const souris = new ScreenSpaceEventHandler(scene.canvas);
  souris.setInputAction((e: { position: Cartesian2 }) => {
    if (photo.placement) {
      const rayon = scene.camera.getPickRay(e.position);
      const p = rayon && scene.globe.pick(rayon, scene);
      if (!p) return;
      const c = Cartographic.fromCartesian(p);
      photo.fixer({ lat: CMath.toDegrees(c.latitude), lon: CMath.toDegrees(c.longitude) });
      return;
    }
    if (hublot.actif || relecture) return;
    const hex = couche.viser(e.position.x, e.position.y, MOBILE ? 34 : 24);
    const rapport = hex ? null : coucheDangers.viser(e.position.x, e.position.y);
    if (rapport) return montrerEndroit(rapport.lat, rapport.lon, Cartesian3.fromDegrees(rapport.lon, rapport.lat, (rapport.pieds ?? rapport.haut ?? 0) * 0.3048 + 100), rapport);
    const a = hex ? null : aeroports.viser(e.position.x, e.position.y, MOBILE ? 28 : 18);
    if (a) montrerAeroport(a);
    else if (hex || poursuite.hex) {
      // En suivi, toucher le sol sert à quitter l'avion.
      montrerAeroport(null);
      if (!$('accueil').hidden) montrerAccueil(false);
      choisir(hex);
    } else {
      const rayon = scene.camera.getPickRay(e.position);
      const p = rayon && scene.globe.pick(rayon, scene);
      if (!p) return fermerEndroit();
      const c = Cartographic.fromCartesian(p);
      montrerEndroit(CMath.toDegrees(c.latitude), CMath.toDegrees(c.longitude), p);
    }
  }, ScreenSpaceEventType.LEFT_CLICK);
  if (!MOBILE) {
    let attente = false;
    scene.canvas.addEventListener('pointermove', (e) => {
      if (attente || e.buttons || photo.placement || relecture) return;
      attente = true;
      requestAnimationFrame(() => {
        attente = false;
        scene.canvas.style.cursor = couche.viser(e.offsetX, e.offsetY, 24) || aeroports.viser(e.offsetX, e.offsetY, 18) || coucheDangers.viser(e.offsetX, e.offsetY) ? 'pointer' : '';
      });
    });
  }
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $<HTMLDialogElement>('credits').open) return;
    if (echelle.ouverte) return echelle.basculer(false);
    if (hublot.actif) return quitterHublot();
    if (relecture) return quitterRelecture();
    fermerCarnet();
    montrerAeroport(null);
    fermerEndroit();
    choisir(null);
    montrerPhoto(false);
  });
  let effacer: ReturnType<typeof setTimeout>;
  const dire = (texte: string, dureeMs = 5000, action?: { nom: string; faire: () => void }) => {
    const m = $('message');
    m.querySelector('span')!.textContent = texte;
    const b = m.querySelector('button')!;
    b.hidden = !action;
    b.textContent = action?.nom ?? '';
    b.onclick = () => {
      m.hidden = true;
      action?.faire();
    };
    m.hidden = false;
    clearTimeout(effacer);
    effacer = setTimeout(() => (m.hidden = true), dureeMs);
  };
  // Automatique → l'inverse du moment → automatique.
  $('btn-nuit').onclick = () => {
    eclairage.choix = eclairage.choix === null ? eclairage.nuit <= 0.5 : null;
    dire(eclairage.choix === null ? 'Éclairage automatique : il suit le vrai Soleil.' : eclairage.choix ? 'Vue de nuit. Touche encore pour revenir à l’éclairage réel.' : 'Vue de jour. Touche encore pour revenir à l’éclairage réel.');
  };
  $('btn-dangers').onclick = () => {
    meteoOuverte = !meteoOuverte;
    choisirCouches();
  };
  // Un seul bouton pour la météo de la carte ; la légende choisit pluie, turbulences ou les deux.
  let meteoOuverte = false;
  const couches = { pluie: true, turb: true };
  const choisirCouches = () => {
    coucheDangers.actif = meteoOuverte && couches.turb;
    radar.actif = meteoOuverte && couches.pluie;
    $('btn-dangers').setAttribute('aria-pressed', String(meteoOuverte));
    $('legende').hidden = !meteoOuverte;
    for (const c of ['pluie', 'turb'] as const) {
      $('legende').querySelector(`[data-c=${c}]`)!.setAttribute('aria-pressed', String(couches[c]));
      $('legende').querySelector<HTMLElement>(`[data-l=${c}]`)!.hidden = !couches[c];
    }
    $('legende').querySelector('[data-c=nuages]')!.setAttribute('aria-pressed', String(ciel.actif));
    ecrireLegende();
  };
  for (const c of ['pluie', 'turb'] as const) {
    $('legende').querySelector<HTMLButtonElement>(`[data-c=${c}]`)!.onclick = () => {
      couches[c] = !couches[c];
      choisirCouches();
    };
  }
  $('legende').querySelector<HTMLButtonElement>('[data-c=nuages]')!.onclick = () => {
    ciel.actif = !ciel.actif;
    try {
      localStorage.setItem('plane3d.nuages', ciel.actif ? 'oui' : 'non');
    } catch {
      /* Navigation privée : le choix vaut pour cette visite. */
    }
    dire(ciel.actif ? 'Nuages en 3D affichés quand tu suis un avion.' : 'Nuages en 3D cachés.');
    choisirCouches();
  };
  // Ce que les couleurs veulent dire, et combien de signalements sont affichés.
  const ecrireLegende = () => {
    const el = $('legende');
    if (el.hidden) return;
    const ecrire = (c: string, t: string) => {
      const p = el.querySelector(`[data-l=${c}] p`)!;
      if (p.textContent !== t) p.textContent = t;
    };
    ecrire('pluie', radar.etat === 'erreur' ? 'Radar non disponible, nouvel essai…' : radar.etat === 'attente' ? 'Lecture du radar…' : `Radar de ${heureExacte(radar.quandMs).slice(0, 5)}`);
    const zones = dangers.alertes.filter((a) => SECOUE.includes(a.genre)).length;
    const pilotes = dangers.rapports.filter((r) => r.force).length;
    const texte = dangers.etat === 'erreur' ? 'Signalements non disponibles, nouvel essai…' : dangers.etat === 'attente' ? 'Lecture des signalements…'
      : `${zones} zone${zones > 1 ? 's' : ''} dans le monde · ${pilotes} rapport${pilotes > 1 ? 's' : ''} de pilotes ici`;
    ecrire('turb', texte);
  };
  $('legende').querySelector('[data-l=pluie] ul')!.innerHTML = ([['#54b8e8', 'Faible'], ['#0062a8', 'Modérée'], ['#ffd21f', 'Forte'], ['#e02020', 'Très forte']] as const).map(([c, t]) => `<li style="--teinte:${c}">${t}</li>`).join('');
  $('legende').querySelector('[data-l=turb] ul')!.innerHTML = ([['legere', 'Légère'], ['moderee', 'Modérée'], ['forte', 'Forte'], ['orage', 'Orages']] as const).map(([c, t]) => `<li style="--teinte:${COULEURS[c]}">${t}</li>`).join('');
  // La position sert seulement à placer la caméra : elle reste dans l'appareil.
  $('btn-moi').onclick = () => void maPosition(true);
  let recherche = 0;
  const maPosition = async (bouger: boolean) => {
    const numero = ++recherche;
    accueil.chercher(true);
    dire('Recherche de ta position…', 30_000);
    try {
      const { lat, lon, precisionM } = await trouverPosition();
      // Un nouvel appui a remplacé cette recherche.
      if (numero !== recherche) return;
      moi = { lat, lon };
      // La même position sert à prédire la prochaine photo.
      photo.retenir(moi);
      prochaineUi = 0;
      dire(`${confirmer(precisionM)}${bouger || photo.prochain ? '' : ' Aucun avion ne vient vers toi pour l’instant.'}`);
      if (!bouger) return;
      montrerAccueil(false);
      fermerEndroit();
      quitterHublot();
      poursuite.arreter();
      fiche.suivi(false);
      const sol = Cartesian3.fromDegrees(lon, lat, reperes.altitude(moi));
      scene.camera.flyToBoundingSphere(new BoundingSphere(sol, 1), { duration: 2.2, offset: new HeadingPitchRange(0, DROIT, 14_000) });
    } catch (e) {
      if (numero === recherche) dire((e as Error).message, 10_000);
    } finally {
      if (numero === recherche) accueil.chercher(false);
    }
  };
  const coche = $<HTMLInputElement>('journal-actif');
  coche.checked = bugs.actif;
  coche.onchange = () => bugs.couper(!coche.checked);
  $('btn-credits').onclick = () => $<HTMLDialogElement>('credits').showModal();

  // Données : en direct ou démo
  let demo = false;
  let premierLot = 0;
  let statut: Statut = { etat: 'connexion' };
  let boucle: Interrogation;
  // Les avions chargés sont ceux autour de l'endroit regardé, ou de l'avion choisi.
  let zone = centreZone(ZONE.lat, ZONE.lon);
  const zoneActuelle = () => {
    if (viseur?.actif && photo.lieu) {
      zone = centreZone(photo.lieu.lat, photo.lieu.lon);
      meteo.aller(zone);
      return zone;
    }
    const hex = poursuite.hex ?? (couche.choisi && couche.aLEcran(couche.choisi) ? couche.choisi : null);
    const e = couche.trouver(hex)?.avion.etat;
    const ici = e ?? regarde(carte);
    // Une marge évite de changer sans arrêt au bord de deux zones.
    if (distanceSphere(zone.lat, zone.lon, ici.lat, ici.lon) > 170_000) zone = centreZone(ici.lat, ici.lon);
    meteo.aller(zone);
    return zone;
  };
  // Un avion qui tourne, monte ou se pose demande des positions rapprochées. En ligne droite, la moitié suffit.
  const intervalle = () => {
    if (demo || viseur?.actif) return INTERVALLE_MS;
    const bouge = [...couche.visuels.values()].some((v) => {
      const e = v.avion.etat;
      const pres = v.avion.hex === couche.choisi || v.distance < 40_000;
      if (!e || !pres || v.avion.opacite < 0.1) return false;
      const parti = e.sol > 0.5 ? e.vitesse > 1 : e.alt < 3_000;
      return parti || Math.abs(e.vz) > 1.5 || Math.abs(v.avion.traj.actuel.virage) > 0.25;
    });
    return bouge || !$('photo').hidden ? INTERVALLE_MS : INTERVALLE_CALME_MS;
  };
  const demarrer = (modeDemo: boolean) => {
    boucle?.arreter();
    choisir(null);
    flotte.vider();
    journal.vider();
    couche.vider();
    quitterRelecture();
    demo = modeDemo;
    decor.actif = demo;
    $('demo').hidden = !demo;
    $('avis').hidden = true;
    const b = $('btn-demo');
    b.setAttribute('aria-pressed', String(demo));
    b.textContent = !demo ? 'Démo' : innerWidth <= 700 ? 'Quitter' : 'Quitter la démo';
    const faux = new Demo();
    boucle = new Interrogation(
      demo ? async () => faux.lire() : (signal) => chargerAvions({ ...zoneActuelle(), rayonNM: RAYON_NM }, signal, couche.choisi),
      (lot) => {
        flotte.recevoir(lot);
        if (!premierLot) {
          premierLot = performance.now();
          bugs.noter('mesure', 'ouverture', { pretMs: Math.round(pretMs), avionsMs: Math.round(premierLot), avions: lot.avions.length, demo });
        }
      },
      (s) => (statut = s),
      Date.now,
      intervalle,
    );
    if (!demo && !sourceDisponible) {
      avis('Le direct n’est pas configuré', 'Il manque l’adresse de la fonction Supabase (voir le README). La démo fonctionne sans elle.', true);
      statut = { etat: 'pause' };
      return;
    }
    if (!document.hidden) boucle.demarrer();
  };
  $('btn-demo').onclick = () => demarrer(!demo);
  $('avis').querySelector('button')!.onclick = () => demarrer(true);
  document.addEventListener('visibilitychange', () => {
    if (!demo && !sourceDisponible) return;
    if (document.hidden) boucle.arreter();
    else if (!relecture) boucle.demarrer();
  });

  let brut = false;
  $('meteo').onclick = () => (brut = !brut);
  const ecrireMeteo = () => {
    const v = poursuite.hex ? couche.trouver(poursuite.hex)?.avion.etat : null;
    const ici = v ?? regarde(carte);
    const b = meteo.pres(ici.lat, ici.lon);
    const el = $('meteo');
    el.hidden = !b;
    const texte = b ? (brut ? b.brut : resumer(b)) : '';
    if (el.textContent !== texte) el.textContent = texte;
    document.documentElement.style.setProperty('--bas', `${document.querySelector<HTMLElement>('.credits')!.offsetHeight}px`);
    if ($('resultats').hidden) document.documentElement.style.setProperty('--haut', `${document.querySelector<HTMLElement>('.haut')!.offsetHeight}px`);
  };
  // Un avion rare arrive : on le dit une seule fois par visite, et jamais deux messages collés.
  const annonces = new Set<string>();
  let prochaineAnnonce = performance.now() + 12_000;
  const annoncerRare = (rares: ReturnType<typeof couche.rares>) => {
    const t = performance.now();
    if (demo || t < prochaineAnnonce || hublot.actif || relecture || photo.placement || !$('message').hidden) return;
    const chezMoi = photo.lieu ?? moi;
    const l = rares.filter((v) => !annonces.has(v.avion.hex) && v.avion.etat!.sol < 0.5 && v.avion.hex !== couche.choisi)
      .map((v) => ({ v, d: chezMoi ? distanceSphere(chezMoi.lat, chezMoi.lon, v.avion.etat!.lat, v.avion.etat!.lon) : null }))
      .filter((x) => x.d === null || x.d < 250_000).sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    if (!l.length) return;
    // Ceux qui sont déjà là comptent comme annoncés : seuls les nouveaux font un message ensuite.
    for (const { v } of l) annonces.add(v.avion.hex);
    prochaineAnnonce = t + 90_000;
    const [{ v, d }] = l;
    const { hex } = v.avion;
    const nom = v.avion.etat!.releve.indicatif;
    dire(`★ ${v.rare!.nom}${nom ? ` · ${nom}` : ''}${d === null ? '' : `, à ${Math.round(d / 1000)} km de toi`}`, 12_000, { nom: 'Voir', faire: () => couche.trouver(hex) && allerVers(hex) });
  };
  const ecrireRares = () => {
    const rares = couche.rares();
    annoncerRare(rares);
    const n = rares.length;
    const el = $('rares');
    el.hidden = !n;
    const texte = `★ ${n} avion${n > 1 ? 's rares' : ' rare'} dans la zone`;
    if (el.textContent !== texte) el.textContent = texte;
  };
  // Sur téléphone, l'avion suivi reste au milieu de la partie libre de l'écran, au-dessus de la fiche.
  const cadrerSuivi = () => {
    const f = $(relecture ? 'relecture' : 'fiche');
    const enBas = innerWidth <= 700 && !f.hidden;
    const libre = enBas ? (f.offsetTop + document.querySelector<HTMLElement>('.haut')!.getBoundingClientRect().bottom) / 2 : innerHeight / 2;
    poursuite.monter = 1 - libre / (innerHeight / 2);
  };
  const ecrireStatut = () => {
    const el = $('statut');
    let nb = 0;
    for (const a of flotte.avions.values()) if (a.opacite > 0 && !a.sortant) nb++;
    const avions = `${nb} avion${nb > 1 ? 's' : ''}`;
    let etat: string = statut.etat;
    let texte = 'Connexion…';
    if (statut.etat === 'direct') {
      etat = demo ? 'demo' : 'direct';
      texte = demo ? `Démo · ${avions}` : `En direct · ${avions}`;
    } else if (statut.etat === 'pause') texte = 'En pause';
    else if (statut.etat === 'erreur') {
      const s = Math.max(0, Math.ceil((statut.repriseMs - Date.now()) / 1000));
      texte = `${statut.code === 429 ? 'Trop de demandes' : 'Signal perdu'} · essai dans ${s} s`;
    }
    el.dataset.etat = etat;
    const span = el.querySelector('span')!;
    if (span.textContent !== texte) span.textContent = texte;
  };

  // Boucle principale, juste avant chaque image
  const vitesse = new MesureVitesse();
  const pretMs = performance.now();
  let avant = performance.now();
  let prochaineUi = 0;
  /** Altitude de l'aéroport du bulletin : les nuages sont mesurés à partir de là. */
  let posteSol = '';
  let solPoste = 0;
  scene.preUpdate.addEventListener(() => {
    const t = performance.now();
    const dt = Math.min(0.25, (t - avant) / 1000);
    avant = t;
    gestes.avancer(dt);
    flotte.avancer(dt);
    couche.suivi = poursuite.hex;
    couche.approche = poursuite.hex !== null && !poursuite.pret && !hublot.actif;
    couche.avancer(dt, t);

    vitesse.image(t, () => ({ nettete: Math.round(carte.resolutionScale * 100) / 100, hauteurKm: Math.round(scene.camera.positionCartographic.height / 1000), avions: flotte.avions.size, suivi: poursuite.hex !== null, hublot: hublot.actif, relecture: relecture !== null, radar: radar.actif, nuages: ciel.visible }));
    radar.avancer(t);
    if (relecture) {
      relecture.avancer(dt);
      poursuite.avancer(relecture.visuel, dt);
    }

    const v = relecture ? null : couche.trouver(couche.choisi);
    if (!relecture && couche.choisi && !v) {
      perduDepuis ||= t;
      if (t - perduDepuis > 1500) choisir(null);
    } else perduDepuis = 0;
    if (v && poursuite.hex) {
      if (v.avion.id !== idSuivi) {
        poursuite.suivre(v);
        idSuivi = v.avion.id;
      }
      if (hublot.actif) hublot.avancer(v);
      else poursuite.avancer(v, dt);
    }
    const cam = scene.camera.positionCartographic;
    const attendu = $('photo').hidden ? null : photo.prochain;
    couche.annonce = attendu?.releve.hex ?? null;
    chemin.montrer(!hublot.actif && !relecture);
    route.avancer(couche.choisi ? v : null, fiche.arrivee, piste, t, hublot.actif);
    couche.auHublot = hublot.actif;
    aeroports.avancer(regarde(carte), t, hublot.actif || (poursuite.hex !== null && cam.height < 20_000) || cam.height < 1_500);
    coucheDangers.avancer(dangers, hublot.actif || (poursuite.hex !== null && cam.height < 20_000));
    reperes.suivreAvion((attendu && couche.trouver(attendu.releve.hex)?.position) ?? null, attendu);
    effets.avancer(dt);
    decor.avancer(dt);
    // En suivi, Cesium prépare aussi les cases voisines, juste hors de l'écran.
    scene.globe.preloadSiblings = poursuite.hex !== null;
    devant.avancer(poursuite.hex ? v : null, scene.drawingBufferHeight, t);
    const lieu = poursuite.hex && v?.avion.etat ? v.avion.etat : null;
    // La météo d'aujourd'hui n'est pas celle du vol revu.
    const bulletin = relecture ? null : meteo.pres(lieu?.lat ?? CMath.toDegrees(cam.latitude), lieu?.lon ?? CMath.toDegrees(cam.longitude));
    effets.pluie = bulletin?.pluie ?? 0;
    eclairage.couvert = bulletin?.couvert ?? 0;
    const instant = relecture?.quandMs ?? flotte.horloge.reel();
    if (bulletin && bulletin.aeroport !== posteSol) {
      posteSol = bulletin.aeroport;
      solPoste = pistes.autour(bulletin.lat, bulletin.lon, 8_000)[0]?.alt ?? Math.max(0, scene.globe.getHeight(Cartographic.fromDegrees(bulletin.lon, bulletin.lat)) ?? 0);
    }
    const astre = soleil(instant, CMath.toDegrees(cam.latitude), CMath.toDegrees(cam.longitude));
    // Jour ou nuit choisis au bouton : le Soleil suit ce choix.
    if (eclairage.choix !== null) astre.hauteur = eclairage.choix ? Math.min(-20, astre.hauteur) : Math.max(25, astre.hauteur);
    ciel.avancer(dt, bulletin, solPoste, astre, eclairage.ambiance, hublot.actif || relecture !== null || (poursuite.hex !== null && cam.height < 20_000));
    precipitations.avancer(dt, bulletin, cam.height, eclairage.nuit);
    eclairage.avancer(dt, instant, relecture?.visuel ?? (poursuite.hex ? v : null));
    batiments.nuit = eclairage.ambiance;
    batiments.avancer(scene.camera, lieu ?? regarde(carte), t);
    // Les vrais aéroports allument aussi leurs feux par mauvaise visibilité.
    balises.actif = eclairage.ambiance > 0.3 || (bulletin?.visibiliteKm ?? 99) < 5;
    balises.nuit = eclairage.ambiance > 0.3;
    balises.avancer(scene.camera, t);
    ombres.soleil = (1 - eclairage.ambiance) * (1 - 0.6 * (bulletin?.couvert ?? 0));
    ombres.avancer();
    if (t > prochaineUi) {
      prochaineUi = t + 200;
      relecture?.dessiner();
      ecrireStatut();
      $('btn-nuit').setAttribute('aria-pressed', String(eclairage.choix !== null));
      ecrireMeteo();
      ecrireRares();
      const rendu = flotte.horloge.rendu();
      if (rendu !== null) journal.avancer(flotte.avions.values(), rendu);
      cadrerSuivi();
      photo.calculer();
      photo.dessiner();
      const passage = couche.choisi ? photo.de(couche.choisi) : $('photo').hidden ? null : photo.prochain;
      reperes.montrer(photo.lieu ?? moi, passage);
      if (v?.avion.etat) {
        const etat = v.avion.etat;
        const local = meteo.pres(etat.lat, etat.lon);
        fiche.montrer({ etat, altM: v.altitude, hauteurSolM: v.hauteur - v.solM, passage, maintenant: flotte.horloge.reel(), pressionHpa: local?.pressionHpa ?? null, resteM: route.reste, decolle: flotte.decolles.get(etat.releve.hex) ?? null, vol: journal.de(etat.releve.hex) }, v);
        fiche.hublot(hublot.possible(v));
        fiche.boutons(chemin.points.length >= 10, carnet.trouver(etat.releve.hex) !== null);
        // Une destination qui vient d'arriver a sa piste tout de suite : la ligne ne vise jamais le milieu de l'aéroport.
        if (t > prochainePiste || fiche.arrivee?.code !== pisteDe) {
          prochainePiste = t + (piste ? 4000 : 1000);
          const finale = etat.sol < 0.5 && etat.vz < -0.8 ? pistes.finale(etat.releve, etat.alt) : null;
          const ici = finale && aeroports.proche(finale.lat, finale.lon);
          if (ici) fiche.atterrir({ code: ici.code, ville: ici.nom, lat: ici.lat, lon: ici.lon });
          else if (fiche.sansTrajet && !etat.estime) {
            // Le même calcul que pour la photo : vers quelle piste en service descend-il ?
            const but = prolongerChemin(etat.releve, { alt: etat.alt, virage: v.avion.traj.actuel.virage, pistes })?.piste;
            const a = but && aeroports.proche(but.lat, but.lon);
            if (a) fiche.deviner({ code: a.code, ville: a.nom, lat: a.lat, lon: a.lon });
            else if (etat.vz > 2) fiche.deviner(null);
          }
          const { arrivee } = fiche;
          pisteDe = arrivee?.code;
          const vent = arrivee && meteo.pres(arrivee.lat, arrivee.lon);
          piste = arrivee && pistes.probable(arrivee, etat.releve, etat.alt, flotte.horloge.reel(), vent ? { de: vent.ventDe, kt: vent.ventKt } : null);
        }
        if (hublot.actif) {
          const nom = etat.releve.indicatif ?? '';
          $('hublot').querySelector('.ici')!.textContent = `${nom} · ${Math.round(metresVersPieds(v.altitude) / 100) * 100} pi · ${Math.round(msVersKmh(etat.vitesse))} km/h`;
          $('hublot').style.setProperty('--cabine', String(1 - 0.82 * eclairage.ambiance));
          $('hublot').classList.toggle('sombre', eclairage.ambiance > 0.5);
        }
      }
      if (!$('accueil').hidden) {
        const ici = photo.lieu ?? regarde(carte);
        const reel = flotte.horloge.reel();
        voisin = aeroports.voisin(ici);
        const temps = meteo.pres(ici.lat, ici.lon);
        const [rare] = couche.rares();
        accueil.dessiner({
          maintenant: reel, lieu: photo.lieu, prochain: photo.prochain, suivants: photo.passages.filter((x) => x.quandMs - reel > -3000).slice(1),
          avions: flotte.avions.size, demo, meteo: temps && resumerCourt(temps), rare: rare ? { hex: rare.avion.hex, nom: rare.rare!.nom } : null,
          carnet: carnet.vus.length, aeroport: voisin, arrivees: voisin ? aeroport.prochaines(voisin, couche.visuels.values(), reel) : [],
        });
      }
      const ap = aeroport.aeroport;
      if (ap) aeroport.dessiner(couche.visuels.values(), meteo.pres(ap.lat, ap.lon), flotte.horloge.reel());
      const { point } = endroit;
      dangers.avancer(point ? centreZone(point.lat, point.lon) : zone, coucheDangers.actif || point !== null);
      endroit.dessiner();
      ecrireLegende();
      echelle.dessiner(couche.visuels.values(), couche.choisi);
    }
  });
  // iOS peut reprendre la mémoire vidéo d'un onglet en arrière-plan : on recharge au retour.
  scene.canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    bugs.noter('erreur', 'Contexte WebGL perdu', { cache: document.hidden });
    bugs.vider();
    const recharger = () => !document.hidden && location.reload();
    if (document.hidden) document.addEventListener('visibilitychange', recharger);
    else avis('L’affichage 3D s’est arrêté', 'Ton appareil manquait de mémoire. Recharge la page pour continuer.', false);
  });
  scene.renderError.addEventListener((_, e) => {
    console.error(e);
    boucle.arreter();
    avis('L’affichage 3D s’est arrêté', 'Recharge la page pour continuer.', false);
  });

  const options = new URLSearchParams(location.search);
  if (options.has('fps')) mesurer(scene, () => carte.resolutionScale);
  demarrer(options.has('demo'));
  montrerAccueil(true);
  void photo.actualiser();
  // Retour du courriel « mot de passe oublié ».
  const lienPerime = carnet.revenir();
  if (carnet.retour || lienPerime) void ouvrirPersonnel('compte', lienPerime ?? '');
  void carnet.synchroniser();
  // Garde les modèles et le moteur 3D dans le navigateur pour les prochaines visites.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js?v=${__VERSION_FICHIERS__}`).catch(() => {});
  }
  if (import.meta.env.DEV) Object.assign(window, { plane: { fiche, dangers, coucheDangers, montrerEndroit, route, pistes, aeroports, aeroport, gestes, hublot, echelle, batiments, balises, ombres, meteo, precipitations, ciel, viseur: () => viseur, eclairage, effets, decor, carte, flotte, couche, poursuite, photo, scene, OEIL, choisir, suivre, radar, chemin, revoir, carnet, relecture: () => relecture } });
}

lancer().catch((e) => {
  console.error(e);
  avis('La carte 3D n’a pas pu démarrer', 'Ton navigateur doit prendre en charge WebGL 2. Essaie une version récente de Safari ou de Chrome.', false);
});
