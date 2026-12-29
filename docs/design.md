# Plane-3D : design approuvé (version 1)

**But :** voir en 3D, en direct et sans saccade, les avions d'Amérique du Nord et des Antilles.

| Sujet | Décision | Écarté |
|---|---|---|
| Images | EOxCloudless 2025 (CC BY-NC-SA 4.0, sans clé) | Esri : abonnement exigé selon le résumé de ses conditions |
| Photos du sol | Québec, inventaire écoforestier 2018 et 2025, 20 cm (CC BY 4.0) ; plus nettes qu'Esri à YUL, Boucherville, YQB et au Massif | `Imagerie_Continue` : réservée au personnel gouvernemental selon une page de l'IGO. GéoMont 2023 : même précision, ne couvre ni YUL ni Boucherville |
| Relief | Mapterhorn, puis AWS Terrain Tiles en secours | Cesium ion : compte requis. `Relief_1m_Continu` : image ombrée, pas des altitudes |
| Avions | adsb.fi v3, isolé dans `src/donnees/source.ts` | |
| Mouvement | Retard de 5 s, courbe de Hermite, puis prolongation et fondu | Afficher la dernière position : saccades |
| Mise en ligne | Supabase Edge Function, cache et verrou dans Postgres | Cache en mémoire : pas partagé entre les visiteurs |

**Repère vertical :** le relief est mesuré depuis le niveau de la mer, mais l'altitude GPS des avions
l'est depuis l'ellipsoïde WGS84. L'écart (le « géoïde ») est d'environ -32 m à Montréal.
On le retire des avions, sinon ils s'enfoncent dans le sol.

**Ajouté ensuite :** modèles par type avec animations, nuit et projecteur.

**Pas encore fait :** vues cockpit et hublot, nuages, régions selon la carte.
