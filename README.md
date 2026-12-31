# Plane-3D

Les avions du monde entier, en direct et en 3D.

## Lancer le site

Il faut [Node.js](https://nodejs.org) 22.12 ou plus récent.

```bash
npm install
npm run dev
```

Ouvre ensuite <http://localhost:5173>. Pour la démo sans données réelles : <http://localhost:5173/?demo>.

| Commande | Effet |
|---|---|
| `npm run dev` | Lance le site sur ton ordinateur |
| `npm test` | Vérifie l'interpolation, les unités, le passage de 359° à 0° et le proxy |
| `npm run build` | Prépare la version finale dans `dist/` |
| `npm run dev -- --host` | Permet d'ouvrir le site sur ton iPhone (même Wi-Fi) |

Ajoute `?fps` à l'adresse pour voir la fluidité : `http://localhost:5173/?demo&fps`.

## Où changer quoi

| Pour changer... | Fichier |
|---|---|
| Le point de départ, le retard | `src/config.ts` |
| Les villes de la recherche | `src/donnees/lieux.ts` |
| Les icônes vues de loin | `src/carte/icones.ts` |
| La ligne vers la destination | `src/carte/route.ts` |
| Le modèle 3D de chaque type d'avion | `src/carte/modeles.ts` |
| Les couleurs des compagnies | `src/carte/livrees.ts` |
| La liste des avions rares | `src/donnees/rares.ts` |
| Train, volets, phares, moteurs | `src/mouvement/phases.ts` |
| Les bâtiments 3D | `src/carte/batiments.ts` (affichage), `src/carte/batir.ts` (formes) |
| Les lumières de piste | `src/carte/balises.ts` |
| Les ombres au sol | `src/carte/ombres.ts` |
| La nuit et le projecteur | `src/carte/eclairage.ts` |
| La météo, la pluie et la neige | `src/donnees/meteo.ts`, `src/carte/precipitations.ts` |
| La source des données | `src/donnees/source.ts` |
| Le mouvement | `src/mouvement/trajectoire.ts` |
| Les photos du sol, le relief | `src/carte/photos-quebec.ts`, `src/carte/photos-usa.ts`, `src/carte/photos-europe.ts`, `src/carte/relief.ts` |
| La prédiction « Prochaine photo » | `src/mouvement/passages.ts` |
| Les pistes, la finale, l'atterrissage | `src/mouvement/pistes.ts`, `src/mouvement/trajectoire.ts` |
| Les turbulences et les signalements | `src/carte/dangers.ts`, `src/donnees/dangers.ts`, `supabase/functions/avions/dangers.ts` |
| La météo d'un endroit touché | `src/donnees/ciel.ts`, `src/interface/endroit.ts` |
| Le zoom et les gestes | `src/carte/gestes.ts` |
| La vue du hublot | `src/carte/hublot.ts` |
| Le radar de pluie | `src/carte/radar.ts` |
| Le vol revu en 3D | `src/mouvement/relecture.ts`, `src/carte/relecture.ts` |
| Le carnet et son compte | `src/donnees/carnet.ts`, `src/interface/carnet.ts`, `src/interface/compte.ts` |
| Les nuages en 3D et le coucher de soleil | `src/carte/ciel.ts` |
| Viser le ciel avec la caméra | `src/mouvement/viser.ts`, `src/interface/viseur.ts` |
| La piste en service, où se placer | `src/mouvement/service.ts` |
| Le journal de bugs | `src/donnees/bugs.ts` |
| L'accueil, le tableau d'un aéroport | `src/interface/accueil.ts`, `src/interface/aeroport.ts` |
| La netteté selon l'appareil | `Nettete` dans `src/carte/carte.ts` |
| L'apparence | `src/style.css`, `src/carte/couleurs.ts` |

## Les modèles 3D

88 avions dans `public/models/leger` (près) et `public/models/detaille` (avion suivi), plus les véhicules et effets dans `public/models/sol`.
De loin, tous les avions sont des icônes. Chaque modèle est téléchargé seulement quand il faut l'afficher.

Pour ajouter ou remplacer des modèles :

1. Mets les originaux dans un dossier, avec les sous-dossiers `avions-glb-leger`, `avions-glb` et `sol-et-effets`.
2. `node scripts/optimiser-modeles.mjs CE_DOSSIER` : compresse les fichiers et leurs images (WebP), et regroupe les pièces : environ 80 à dessiner par avion au lieu de 135. L'immatriculation inventée est effacée des images : le site écrit la vraie.
3. `npm run catalogue` : note les dimensions et les animations **présentes** dans chaque fichier.
4. Ajoute le code du type (ex. `A20N`) dans `src/carte/modeles.ts`, et augmente `EDITION` : sinon les navigateurs gardent les anciens fichiers.
5. `node scripts/creer-peinture.mjs` puis `node scripts/creer-ombres.mjs`.

Le nom de la compagnie, ses couleurs et l'immatriculation sont peints par le site (`src/carte/peinture.ts`, `src/carte/livrees.ts`), sans les logos.

Le train, les volets, les phares et les freins ne sont **pas transmis** par les avions. Le site les déduit de la hauteur et de la vitesse (`src/mouvement/phases.ts`).

## Mettre en ligne

Le site est en ligne sur **https://plane-3d.pages.dev** (Cloudflare Pages). Supabase héberge le **proxy** : un petit relais entre le site et adsb.fi (complété par adsb.lol),
qui garde les réponses en cache pour que tous les visiteurs partagent les mêmes requêtes.

### 1. Supabase

Crée un projet sur [supabase.com](https://supabase.com), puis :

```bash
npx supabase login
npx supabase link --project-ref TON_PROJET
npx supabase db push
npx supabase secrets set ORIGINES_PERMISES=https://TON_PROJET.pages.dev
npx supabase functions deploy avions
```

`ORIGINES_PERMISES` est l'adresse du site **sans** `/` à la fin, et sans le nom du dépôt sur GitHub Pages.
Pour en mettre plusieurs, sépare-les par une virgule.

La fonction lit la clé secrète nommée `default` du projet. Si elle répond « Erreur interne »,
vérifie que cette clé existe dans **Settings > API Keys**.

### 2. Cloudflare Pages

```bash
VITE_PROXY_AVIONS=https://TON_PROJET.supabase.co/functions/v1/avions npm run build
npx wrangler pages deploy dist --project-name plane-3d --branch gh-pages
```

Le projet n'est pas relié à GitHub : une nouvelle version est en ligne seulement quand on envoie `dist`.

### Autre choix : GitHub Pages

1. Dans le dépôt : **Settings > Pages > Source > GitHub Actions**.
2. Dans **Settings > Secrets and variables > Actions > Variables**, ajoute `VITE_PROXY_AVIONS` avec la valeur
   `https://TON_PROJET.supabase.co/functions/v1/avions`. Cette adresse est publique, ce n'est pas un secret.
3. Dans **Actions > Mettre en ligne sur GitHub Pages**, clique sur **Run workflow**.

Rien n'est publié automatiquement : c'est toujours toi qui lances la mise en ligne.
Le bouton **Run workflow** apparaît quand ce fichier est sur la branche principale.

**À surveiller :** un onglet ouvert fait de 900 à 1 800 demandes à l'heure à Supabase (moitié moins quand les avions regardés volent droit).
Vérifie la limite de ton forfait avant de partager le site à beaucoup de monde.

Le point de départ est dans `src/config.ts`. Après un changement dans `supabase/functions/avions`, redéploie la fonction.

## Limites connues

- Les photos à 20 cm couvrent le Grand Montréal, une partie de la Montérégie et de l'Estrie, Québec et Charlevoix. Ailleurs au Québec, l'image satellite a une précision d'environ 10 mètres.
- « Prochaine photo » suit le virage en cours et devine la piste d'arrivée d'après les avions précédents. Marge respectée 9 fois sur 10 sur de vrais vols, en ligne droite : ±3 s à 30 s d'avance, ±6 s à 1 minute, ±15 s à 2 minutes. Plus loin, ou en virage, le site écrit « trop tôt ».
- Quand le signal disparaît juste avant l'atterrissage, la fin (descente, toucher, freinage) est estimée et la fiche l'écrit.
- Les heures de décollage et d'atterrissage sont observées : le site connaît seulement celles vues pendant que la page est ouverte. Aucune source gratuite ne donne l'horaire officiel. L'heure d'arrivée prévue est un calcul.
- Un avion au sol se voit seulement si une antenne bénévole est tout près de l'aéroport. Montréal en a très peu.
- Les turbulences montrées sont **signalées** : alertes SIGMET (monde), G-AIRMET (États-Unis) et rapports de pilotes des 3 dernières heures (surtout Amérique du Nord). Un endroit sans couleur n'est pas forcément calme.
- La météo au toucher demande la prévision à Open-Meteo directement depuis l'appareil. Limite gratuite : 10 000 demandes par jour et par adresse Internet. Avec un VPN, l'adresse est partagée et la limite peut être atteinte : le site montre alors la mesure de l'aéroport le plus proche.
- Les retards d'aéroports viennent de la FAA : États-Unis seulement.
- Les trajets viennent de bases publiques qui se trompent parfois : ils sont « probables ».
- Le vrai départ d'un avion est lu dans sa trace des dernières 24 heures (FlyItalyADSB, puis adsb.lol si le décollage n'y est pas). La destination vient des bases, ou du dernier vol du même numéro vu par le site ; elle manque parfois.
- Le vol, le propriétaire et la photo sont demandés à adsbdb et adsb.lol seulement quand tu touches un avion. Ta position reste dans ton appareil.
- Les avions sont affichés avec 5 secondes de retard, pour un mouvement fluide.
- La nuit suit le vrai Soleil, mais le sol s'assombrit seulement quand on s'approche ou qu'on suit un avion. Un seul avion à la fois éclaire le sol.
- Les traînées blanches et la fumée des pneus sont simulées. Les véhicules au sol existent seulement dans la démo.
- Les couleurs des compagnies sont simplifiées et sans logo. Un avion peint d'une façon spéciale garde les couleurs habituelles, et une compagnie absente de la liste garde celles du modèle.
- « Avion rare » vient d'une liste fixe de types d'avions, pas d'une mesure.
- Après l'ajout d'un modèle 3D, lancer `node scripts/creer-peinture.mjs` pour pouvoir le peindre.
- Les petits avions à hélice et les hélicoptères n'ont pas de modèle 3D : ils restent en icône.
- La météo vient des bulletins METAR, publiés chaque heure ou quand le temps change. Sans le proxy Supabase, seul le bulletin de Montréal-Trudeau est lu, avec environ une heure de retard. La pluie et la neige s'affichent seulement sous les nuages.
- Une seule zone est chargée à la fois : 250 milles nautiques (463 km) autour de l'endroit regardé ou de l'avion choisi. Tous les visiteurs partagent la limite d'adsb.fi : s'ils regardent des régions différentes, les mises à jour ralentissent.
- Les photos précises couvrent le sud du Québec, les États-Unis, la France, l'Espagne, les Pays-Bas et la Suisse. Ailleurs, le sol vient du satellite (10 m par pixel).
- La destination vient de bases publiques de trajets : elle est probable, pas certaine.
- Les bâtiments viennent d'OpenStreetMap : ceux que personne n'a dessinés manquent. Leurs fenêtres et leurs couleurs sont inventées.
- Les pistes sont aux vraies positions, mais le détail de leurs lumières (rampe d'approche, PAPI) est un modèle type.
- Sur téléphone, l'image passe à 30 par seconde après 3 secondes sans toucher l'écran, sauf quand on suit un avion : la batterie dure plus longtemps.
- La piste en service est déduite des avions vus, sinon du vent. L'endroit proposé pour la photo est un calcul : vérifie qu'il est public et permis.
- Le vol revu passe par les points reçus ; entre deux points, le mouvement est calculé.
- Le compte du carnet est facultatif. Il est partagé avec le jeu Wordle-fr (même projet Supabase). Chacun ne lit que son carnet.
- « Mot de passe oublié » envoie un courriel par Supabase. Son service gratuit écrit **seulement aux membres de l'équipe du projet**, quelques fois par heure : pour les autres comptes, il faut brancher un service de courriel (Authentication > Emails > SMTP). Pour que le lien revienne ici et non à Wordle-fr, ajouter l'adresse du site dans Authentication > URL Configuration > Redirect URLs.
- Les nuages en 3D viennent du bulletin de l'aéroport le plus proche : hauteur de la base et part du ciel couverte. Leur forme, leur épaisseur et leur place exacte sont inventées. Ils s'affichent quand on suit un avion ou qu'on regarde l'horizon, jamais d'en haut ni pendant un vol revu. Ils se coupent dans la légende météo.
- « Viser le ciel » place les noms avec la boussole de l'appareil, qui se trompe souvent de 5 à 15 degrés, surtout près du métal. Glisser le doigt corrige. Le champ de vision de la caméra est supposé (62 degrés) : vers les bords, un nom peut être un peu décalé. L'image et la position ne quittent pas l'appareil.
- Le journal de bugs envoie les pannes et la fluidité à Supabase, sans position, sans courriel et sans compte. Effacé après 14 jours. Il se coupe dans « Tous les crédits ».
- Ne pas utiliser pour la navigation.

## Crédits et conditions

- **Avions :** [adsb.fi](https://adsb.fi), usage personnel et non commercial seulement. Complété par [FlyItalyADSB](https://flyitalyadsb.com) (CC BY-SA 4.0 ; clé gratuite dans le secret Supabase `FLYITALYADSB_API_KEY`, 30 demandes par minute et 300 000 par mois), ou par [adsb.lol](https://adsb.lol) (ODbL 1.0) quand elle ne répond pas.
- **Images :** EOxCloudless <https://cloudless.eox.at> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025), CC BY-NC-SA 4.0.
- **Photos aériennes :** [ministère des Ressources naturelles et des Forêts](https://www.donneesquebec.ca/recherche/dataset/imagerie-orthorectifiee-du-quebec), CC BY 4.0 ; États-Unis : USDA/USGS ; France : © IGN (Licence Ouverte 2.0) ; Pays-Bas : Beeldmateriaal.nl, PDOK (CC BY 4.0) ; Suisse : © swisstopo ; Espagne : PNOA (CC BY 4.0 scne.es).
- **Photos d'avions :** [planespotters.net](https://www.planespotters.net), © photographe nommé sur chaque image.
- **Turbulences :** SIGMET, G-AIRMET et PIREP de [aviationweather.gov](https://aviationweather.gov) (NOAA).
- **Pluie :** [Weather data by RainViewer](https://www.rainviewer.com/).
- **Météo d'un endroit :** [Weather data by Open-Meteo.com](https://open-meteo.com/) (CC BY 4.0, usage non commercial).
- **Retards :** [FAA](https://nasstatus.faa.gov).
- **Trajets et avions :** [Virtual Radar Server](https://github.com/vradarserver/standing-data) (CC0) et [adsbdb](https://www.adsbdb.com).
- **Météo :** bulletins METAR publiés par [aviationweather.gov](https://aviationweather.gov) et [weather.gov](https://www.weather.gov) (NOAA).
- **Bâtiments et voies de circulation :** [OpenFreeMap](https://openfreemap.org) [© OpenMapTiles](https://www.openmaptiles.org/) Data from [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL).
- **Pistes :** [OurAirports](https://ourairports.com/data/) (domaine public). Pour les mettre à jour : `node scripts/creer-pistes.mjs DOSSIER`, avec `airports.csv` et `runways.csv`.
- **Relief :** [© Mapterhorn](https://mapterhorn.com/attribution), et en secours [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) sur AWS. La liste complète est dans le site, sous « Tous les crédits ».
- **Outils :** [CesiumJS](https://cesium.com/platform/cesiumjs/) (Apache 2.0), polices Sora, Figtree et B612 (OFL), géoïde EGM96 par [egm96-universal](https://github.com/nicolas-van/egm96-universal) (MIT).
