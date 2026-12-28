# Plane-3D : design approuvé (version 1)

**But :** voir en 3D, en direct et sans saccade, les avions à 100 NM de Montréal.

| Sujet | Décision | Écarté |
|---|---|---|
| Images | EOxCloudless 2025 (CC BY-NC-SA 4.0, sans clé) | Esri : abonnement exigé selon le résumé de ses conditions |
| Relief | AWS Terrain Tiles, format Terrarium | Cesium ion : compte requis |
| Avions | adsb.fi v3, isolé dans `src/donnees/source.ts` | |
| Mouvement | Retard de 5 s, courbe de Hermite, puis prolongation et fondu | Afficher la dernière position : saccades |
| Mise en ligne | Supabase Edge Function, cache et verrou dans Postgres | Cache en mémoire : pas partagé entre les visiteurs |

**Repère vertical :** le relief est mesuré depuis le niveau de la mer, mais l'altitude GPS des avions
l'est depuis l'ellipsoïde WGS84. L'écart (le « géoïde ») est d'environ -32 m à Montréal.
On le retire des avions, sinon ils s'enfoncent dans le sol.

**Hors version 1 :** cockpit, jour/nuit, nuages, modèles par type, régions selon la carte.
