import '@fontsource/b612/latin-400.css';
import '@fontsource/b612/latin-700.css';
import '@fontsource/b612-mono/latin-400.css';
import '@fontsource/b612-mono/latin-700.css';
import './style.css';
import { BoundingSphere, type Cartesian2, Cartesian3, Cartographic, HeadingPitchRange, Math as CMath, Matrix4, Transforms, ScreenSpaceEventHandler, ScreenSpaceEventType } from 'cesium';
import { RAYON_NM, centreZone } from '../supabase/functions/avions/logique';
import { ZONE } from './config';
import { CoucheAvions } from './carte/avions';
import { MOBILE, allerA, creerCarte, recentrer, regarde, surveillerQualite, zoomer } from './carte/carte';
import { chargerGeoide } from './carte/geoide';
import { Decor } from './carte/decor';
import { Eclairage } from './carte/eclairage';
import { Effets } from './carte/effets';
import { Precipitations } from './carte/precipitations';
import { PhotosDevant } from './carte/photos-devant';
import { Reperes } from './carte/reperes';
import { Balises } from './carte/balises';
import { Batiments } from './carte/batiments';
import { Ombres } from './carte/ombres';
import { Route } from './carte/route';
import { Poursuite } from './carte/poursuite';
import { Demo } from './donnees/demo';
import { SuiviMeteo, resumer } from './donnees/meteo';
import { Interrogation, type Statut } from './donnees/interrogation';
import { distanceSphere } from './donnees/infos';
import { chargerAvions, sourceDisponible } from './donnees/source';
import { Echelle } from './interface/echelle';
import { Fiche } from './interface/fiche';
import { PanneauPhoto } from './interface/photo';
import { mesurer } from './interface/mesure';
import { brancherRecherche } from './interface/recherche';
import { Flotte } from './mouvement/flotte';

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
  const couche = new CoucheAvions(scene, flotte);
  const poursuite = new Poursuite(scene);
  surveillerQualite(carte, () => poursuite.hex !== null);
  const eclairage = new Eclairage(carte, couche);
  const effets = new Effets(scene, couche);
  const decor = new Decor(scene);
  const devant = new PhotosDevant();
  const precipitations = new Precipitations(scene);
  const batiments = new Batiments(scene);
  const balises = new Balises(scene, batiments);
  const ombres = new Ombres(scene, couche);
  const meteo = new SuiviMeteo();
  const echelle = new Echelle($<HTMLCanvasElement>('echelle'));

  // Sélection et suivi
  let perduDepuis = 0;
  let idSuivi = 0;
  const suivre = () => {
    const v = couche.trouver(couche.choisi);
    if (!v || poursuite.hex) poursuite.arreter();
    else {
      poursuite.suivre(v);
      idSuivi = v.avion.id;
    }
    fiche.suivi(poursuite.hex !== null);
  };
  const choisir = (hex: string | null) => {
    if (hex === couche.choisi) return;
    poursuite.arreter();
    fiche.suivi(false);
    couche.choisi = hex;
    couche.trainees.rafraichir();
    perduDepuis = 0;
    if (hex) montrerPhoto(false);
    else fiche.fermer();
    panneaux();
  };
  // Un seul panneau à la fois
  const panneaux = () => document.body.classList.toggle('fiche-ouverte', couche.choisi !== null || !$('photo').hidden);
  const montrerPhoto = (ouvert: boolean) => {
    if (ouvert === !$('photo').hidden) return;
    if (ouvert) {
      choisir(null);
      photo.calculer();
      photo.ouvrir();
      voirPassage();
    } else photo.fermer();
    $('btn-photo').setAttribute('aria-pressed', String(ouvert));
    panneaux();
  };
  const fiche = new Fiche($('fiche'), { fermer: () => choisir(null), suivre, trajet: () => voirTrajet() });
  const route = new Route(scene);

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
      offset: new HeadingPitchRange(0, CMath.toRadians(r > 400_000 ? -75 : -55), r * (etroit ? 6 : 3.6)),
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
    allerA(carte, l.lat, l.lon);
  }, () => couche.rares().map((v) => ({ hex: v.avion.hex, nom: v.rare!.nom, indicatif: v.avion.etat?.releve.indicatif ?? '' })));
  const photo = new PanneauPhoto($('photo'), flotte, (l) => reperes.altitude(l), {
    choisir: allerVers,
    voir: voirPassage,
    fermer: () => montrerPhoto(false),
    placer: (actif) => (scene.canvas.style.cursor = actif ? 'crosshair' : ''),
    lieu: (l) => {
      poursuite.arreter();
      if (photo.prochain) return voirPassage();
      const sol = Cartesian3.fromDegrees(l.lon, l.lat, reperes.altitude(l));
      scene.camera.flyToBoundingSphere(new BoundingSphere(sol, 1), { duration: 1.6, offset: new HeadingPitchRange(0, CMath.toRadians(-48), 26_000) });
    },
  });
  $('btn-photo').onclick = () => montrerPhoto(Boolean($('photo').hidden));
  $('btn-plus').onclick = () => zoomer(carte, 0.5, poursuite.hex !== null);
  $('btn-moins').onclick = () => zoomer(carte, 2, poursuite.hex !== null);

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
    choisir(couche.viser(e.position.x, e.position.y, MOBILE ? 34 : 24));
  }, ScreenSpaceEventType.LEFT_CLICK);
  if (!MOBILE) {
    let attente = false;
    scene.canvas.addEventListener('pointermove', (e) => {
      if (attente || e.buttons || photo.placement) return;
      attente = true;
      requestAnimationFrame(() => {
        attente = false;
        scene.canvas.style.cursor = couche.viser(e.offsetX, e.offsetY, 24) ? 'pointer' : '';
      });
    });
  }
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $<HTMLDialogElement>('credits').open) return;
    choisir(null);
    montrerPhoto(false);
  });
  $('btn-centre').onclick = () => {
    poursuite.arreter();
    fiche.suivi(false);
    recentrer(carte);
  };
  $('btn-nuit').onclick = () => (eclairage.choix = eclairage.nuit <= 0.5);
  $('btn-credits').onclick = () => $<HTMLDialogElement>('credits').showModal();

  // Données : en direct ou démo
  let demo = false;
  let statut: Statut = { etat: 'connexion' };
  let boucle: Interrogation;
  // Les avions chargés sont ceux autour de l'endroit regardé, ou de l'avion choisi.
  let zone = centreZone(ZONE.lat, ZONE.lon);
  const zoneActuelle = () => {
    const hex = poursuite.hex ?? (couche.choisi && couche.aLEcran(couche.choisi) ? couche.choisi : null);
    const e = couche.trouver(hex)?.avion.etat;
    const ici = e ?? regarde(carte);
    // Une marge évite de changer sans arrêt au bord de deux zones.
    if (distanceSphere(zone.lat, zone.lon, ici.lat, ici.lon) > 170_000) zone = centreZone(ici.lat, ici.lon);
    meteo.aller(zone);
    return zone;
  };
  const demarrer = (modeDemo: boolean) => {
    boucle?.arreter();
    choisir(null);
    flotte.vider();
    couche.vider();
    demo = modeDemo;
    decor.actif = demo;
    $('demo').hidden = !demo;
    $('avis').hidden = true;
    const b = $('btn-demo');
    b.setAttribute('aria-pressed', String(demo));
    b.textContent = !demo ? 'Démo' : innerWidth <= 700 ? 'Quitter' : 'Quitter la démo';
    const faux = new Demo();
    boucle = new Interrogation(
      demo ? async () => faux.lire() : (signal) => chargerAvions({ ...zoneActuelle(), rayonNM: RAYON_NM }, signal),
      (lot) => flotte.recevoir(lot),
      (s) => (statut = s),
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
    else boucle.demarrer();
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
    if ($('resultats').hidden) document.documentElement.style.setProperty('--haut', `${document.querySelector<HTMLElement>('.haut')!.offsetHeight}px`);
  };
  const ecrireRares = () => {
    const n = couche.rares().length;
    const el = $('rares');
    el.hidden = !n;
    const texte = `★ ${n} avion${n > 1 ? 's rares' : ' rare'} dans la zone`;
    if (el.textContent !== texte) el.textContent = texte;
  };
  // Sur téléphone, l'avion suivi reste au milieu de la partie libre de l'écran, au-dessus de la fiche.
  const cadrerSuivi = () => {
    const f = $('fiche');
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
  let avant = performance.now();
  let prochaineUi = 0;
  scene.preUpdate.addEventListener(() => {
    const t = performance.now();
    const dt = Math.min(0.25, (t - avant) / 1000);
    avant = t;
    flotte.avancer(dt);
    couche.suivi = poursuite.hex;
    couche.avancer(dt, t);

    const v = couche.trouver(couche.choisi);
    if (couche.choisi && !v) {
      perduDepuis ||= t;
      if (t - perduDepuis > 1500) choisir(null);
    } else perduDepuis = 0;
    if (v && poursuite.hex) {
      if (v.avion.id !== idSuivi) {
        poursuite.suivre(v);
        idSuivi = v.avion.id;
      }
      poursuite.avancer(v, dt);
    }
    const attendu = $('photo').hidden ? null : photo.prochain;
    couche.annonce = attendu?.releve.hex ?? null;
    route.avancer(couche.choisi ? v : null, fiche.arrivee, t);
    reperes.suivreAvion((attendu && couche.trouver(attendu.releve.hex)?.position) ?? null, attendu);
    effets.avancer(dt);
    decor.avancer(dt);
    // En suivi, Cesium prépare aussi les cases voisines, juste hors de l'écran.
    scene.globe.preloadSiblings = poursuite.hex !== null;
    devant.avancer(poursuite.hex ? v : null, scene.drawingBufferHeight, t);
    const lieu = poursuite.hex && v?.avion.etat ? v.avion.etat : null;
    const cam = scene.camera.positionCartographic;
    const bulletin = meteo.pres(lieu?.lat ?? CMath.toDegrees(cam.latitude), lieu?.lon ?? CMath.toDegrees(cam.longitude));
    effets.pluie = bulletin?.pluie ?? 0;
    eclairage.couvert = bulletin?.couvert ?? 0;
    precipitations.avancer(dt, bulletin, cam.height, eclairage.nuit);
    eclairage.avancer(dt, flotte.horloge.reel(), poursuite.hex ? v : null);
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
      ecrireStatut();
      $('btn-nuit').setAttribute('aria-pressed', String(eclairage.nuit > 0.5));
      ecrireMeteo();
      ecrireRares();
      cadrerSuivi();
      photo.calculer();
      photo.dessiner();
      const passage = couche.choisi ? photo.de(couche.choisi) : $('photo').hidden ? null : photo.prochain;
      reperes.montrer(photo.lieu, passage);
      if (v?.avion.etat) fiche.montrer(v.avion.etat.releve, v.altitude, passage, flotte.horloge.reel(), v.avion.etat.visible, v);
      echelle.dessiner(couche.visuels.values(), couche.choisi);
    }
  });
  // iOS peut reprendre la mémoire vidéo d'un onglet en arrière-plan : on recharge au retour.
  scene.canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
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
  // Garde les modèles et le moteur 3D dans le navigateur pour les prochaines visites.
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js?v=${__VERSION_FICHIERS__}`).catch(() => {});
  }
  if (import.meta.env.DEV) Object.assign(window, { plane: { fiche, route, batiments, balises, ombres, meteo, precipitations, eclairage, effets, decor, carte, flotte, couche, poursuite, photo, scene, choisir, suivre } });
}

lancer().catch((e) => {
  console.error(e);
  avis('La carte 3D n’a pas pu démarrer', 'Ton navigateur doit prendre en charge WebGL 2. Essaie une version récente de Safari ou de Chrome.', false);
});
