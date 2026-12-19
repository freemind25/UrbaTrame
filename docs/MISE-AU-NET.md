# Mise au net — la planche à l'échelle

**La Mise au net est une section intégrée à UrbaTrame**, ouverte par le bouton
**« Mise au net »** de la navigation ou directement à `/mise-au-net.html`. Ce
n'est pas une application séparée : elle lit les mêmes données qu'Altiplan
(OpenStreetMap + modèle de terrain) et réutilise sa géométrie, ses courbes de
niveau et son écriture DXF.

## À quoi elle sert

Altiplan produit un relevé : plan topographique, coupe, maquette. La Mise au net
produit **le dessin** : une planche à l'échelle du papier, avec une écriture
graphique choisie, un cartouche, une parcelle cotée — puis les fichiers que
réclament la CAO, la 3D, le BIM et le SIG.

| Question d'atelier | Réponse dans la Mise au net |
|---|---|
| « Où est mon site ? » | recherche de localité (8 334 lieux), carte cliquable d'Algérie, coordonnées, ou géolocalisation |
| « Quelle figure fait ce quartier ? » | écriture **figure-fond** : bâti noir sur sol blanc |
| « Où sont les espaces publics ? » | écriture **Nolli** : bâti gris foncé, vides blancs cernés |
| « Quel volume fait ce tissu ? » | vue **axonométrie** : bâti extrudé sur le modèle de terrain |
| « Que coupe cette rue ? » | vue **coupe A–B** : profil du terrain, bâti traversé, cotes |
| « Quelle surface pour ma parcelle ? » | tracée à la planche **ou importée d'un GeoJSON**, surface calculée |
| « Comment continuer ailleurs ? » | DXF, SVG, PNG 300 dpi, **OBJ, STL, IFC 4, GeoJSON**, projet `.json` |

## Le parcours

1. **Le lieu** — trois entrées, dans l'ordre qu'on veut :
   - **recherche de localité** : `/data/communes-dz.json` (GeoNames, 8 334 lieux,
     wilaya et population) ; la recherche ignore accents, casse et apostrophes
     (« bejaia » trouve Béjaïa, « el khroub » trouve El Khroub, Constantine) ;
   - **carte d'Algérie** cliquable (`/data/carte-algerie.json`, contour
     geoBoundaries) : le clic donne latitude et longitude, et le nom de la
     localité la plus proche est proposé ;
   - **coordonnées** saisies, ou bouton « Ma position » (géolocalisation du
     navigateur, avec accord explicite).
   Les deux fichiers sont **locaux** : choisir un lieu ne dépend d'aucun service.
   « Récupérer ce site » appelle ensuite `POST /api/atelier/extract`
   (rayon, forme) ; « Exemple · El Khroub » charge les 1 577 objets embarqués
   et fonctionne **hors ligne**.
2. **Importer** — trois formats reconnus à partir du même bouton :
   - **GeoJSON** (WGS84 ou déjà en mètres) : le plus grand polygone devient la
     parcelle, un point ou une ligne devient le centre ; l'anneau fermé est
     rouvert pour que la surface soit juste ;
   - **projet Mise au net** (`.json` écrit par la page) : site, réglages, axe,
     parcelle ;
   - **extrait Altiplan** (`{ site, elements, terrain }`, exactement ce que
     renvoie la route d'extraction) : les données entrent dans la page, relief
     compris, donc **sans réseau**.
3. **La vue** — trois planches possibles sur les mêmes données : **plan**,
   **axonométrie 3D**, **coupe A–B**. L'axe de coupe se trace sur le plan
   (deux clics) ou reste l'axe par défaut ouest–est ; l'axe est rappelé par un
   mini-plan de repérage sur la coupe.
4. **L'écriture** — trois écritures, six couches activables, altitudes sur les
   courbes, format A4/A3, orientation, échelle.
5. **La parcelle** — « Dessiner sur la planche » ou import ; surface en m² au
   cartouche et dans le DXF.
6. **Le cartouche** — titre, lieu, auteur, groupe.
7. **Exporter** — voir le tableau ci-dessous.

## L'échelle

La planche est composée **en millimètres de papier** : 1 unité SVG = 1 mm, donc
le dessin est déjà à l'échelle demandée et le fichier imprimé est juste.

- **« auto »** retient la plus précise des échelles courantes (200, 250, 500,
  750, 1 000, 1 250, 1 500, 2 000, 2 500, 3 000, 4 000, 5 000, 10 000) qui
  contient toute l'emprise. Pour 1 200 m sur un A3 paysage : **1 : 5 000**.
- Une échelle imposée peut ne couvrir qu'une partie du site : la page l'écrit
  alors noir sur blanc (« cadrage partiel : 198 × 137 m dessinés sur une
  emprise de 1 200 m ») et le cartouche porte l'échelle réellement utilisée.
- En **coupe**, l'exagération verticale vaut ×3 par défaut — une plaine de
  40 m de dénivelé serait illisible autrement — et c'est écrit sur la planche
  (« exagération verticale ×3 : les hauteurs sont étirées, les longueurs non »).
  Elle est réglable (×1 à ×5) et automatiquement réduite si elle ne tient pas
  dans la feuille.

## Les vues

| Vue | Ce qui est dessiné | Comment c'est calculé |
|---|---|---|
| Plan | bâti, voirie, eau, végétation, courbes, parcelle, trait de coupe | composition de `planche.mjs` en mm papier |
| Axonométrie | sol maillé + bâti extrudé, ombré selon l'orientation | `modele3d.mjs` : extrusion des emprises, projection en axonométrie (azimut 45°, hauteur 35,264°), tri du peintre, sol trié à part |
| Coupe | profil du terrain, bâti traversé, cotes de distance et d'altitude, repérage | `coupe()` d'`exports.mjs` (profil échantillonné, test de traversée), mise en page à l'échelle dans `planche.mjs` |

Les hauteurs manquantes prennent **la médiane des hauteurs connues du site**
(bornée à 3–30 m, 9 m s'il n'y en a aucune) et sont comptées comme estimées :
la planche écrit « 140/1036 hauteurs renseignées · les autres prises à 15,5 m ».

## Les exports

| Format | Contenu | À ouvrir dans |
|---|---|---|
| **DXF R12** | planche en mètres, calques BATI / VOIRIE / EAU / VERT / COURBES / PARCELLE | AutoCAD, QCAD, ArchiCAD, Illustrator |
| **DXF de coupe** | profil TERRAIN, bâti BATI, axe AXE, altitudes en TEXTE | idem |
| **SVG** | planche vectorielle en mm | Illustrator, Inkscape, Affinity |
| **PNG** | 300 dpi sur la largeur de la planche (4 961 × 3 510 px pour un A3) | partout |
| **OBJ** | maillage texte, groupes BATI / TOIT / TERRAIN, altitudes absolues en mètres | **Rhino**, Blender, SketchUp, Cinema 4D, ArchiCAD |
| **STL** | facettes triangulaires, normales calculées | impression 3D, contrôle de volume |
| **IFC 4** | `IFCPROJECT` / `IFCSITE` géoréférencé / `IFCBUILDING` / `IFCBUILDINGSTOREY`, une `IFCBUILDINGELEMENTPROXY` extrudée par bâtiment, unités SI | Revit, ArchiCAD, Allplan, BIMvision, IfcOpenShell |
| **GeoJSON** | bâti (hauteur, altitude, surface), parcelle, emprise, en WGS84 | QGIS, ArcGIS, cadastre |
| **Projet `.json`** | site, réglages, axe, parcelle | la Mise au net elle-même (import) |

**Rhino** : il n'existe pas de format `.3dm` documenté en écriture ; Rhino
importe nativement l'OBJ (et le STL, et l'IFC), ce qui couvre maquette, rendu et
échange BIM. C'est cette voie qui est proposée plutôt qu'un faux `.3dm`.

**Vérifications faites** (pas seulement « ça devrait marcher ») :

- l'IFC de l'exemple (1 036 constructions, 756 Ko) **passe le validateur
  IfcOpenShell 0.9.0 sans un seul message** ; 60 géométries sur 60 ont pu être
  reconstruites, site géoréférencé à 36°15′51″ N / 6°41′49″ E ;
- l'OBJ a 28 075 sommets et 6 831 faces, **tous les indices de face dans les
  bornes** ; le STL compte 14 413 facettes avec `solid`/`endsolid` ;
- le GeoJSON se relit comme JSON et toutes ses coordonnées sont dans les bornes
  WGS84 ; la surface de la parcelle d'essai vaut 49 200 m², valeur calculée à
  la main ;
- le DXF garde `$INSUNITS = 6` (mètres) et ses calques.

## Ce qui est réutilisé, et ce qui est nouveau

| Élément | Origine |
|---|---|
| géométrie (projection locale, découpe à l'emprise) | `public/js/atelier/geometry.mjs` |
| courbes de niveau (marching squares) | `public/js/atelier/engine.js` + `courbesDeNiveau` d'`exports.mjs` |
| entités du plan et écriture DXF R12 | `public/js/atelier/exports.mjs` (`entitesTopo`, `dxf`) |
| coupe topographique (profil, bâti traversé) | `public/js/atelier/exports.mjs` (`coupe`, `dxfCoupe`) |
| maillage OBJ / STL | `public/js/atelier/exports.mjs` (`objDeScene`, `stlDeScene`) |
| normalisation OSM | `public/js/atelier/osm-data.mjs` |
| **composition de la planche** (mm papier, 3 écritures, 3 vues) | `public/js/mise-au-net/planche.mjs` — nouveau |
| **maquette 3D et vue axonométrique** | `public/js/mise-au-net/modele3d.mjs` — nouveau |
| **exports OBJ / STL / IFC 4 / GeoJSON** | `public/js/mise-au-net/export-cao.mjs` — nouveau |
| **répertoire de localités, carte, import** | `public/js/mise-au-net/site.mjs` — nouveau |
| **parcelle cotée, échelle papier automatique** | `planche.mjs` + `export-dxf.mjs` — nouveau |

Aucune de ces briques ne redessine ce qui existait : la coupe vient de la même
fonction que celle d'Altiplan, le DXF de la même écriture, les courbes du même
noyau.

## Fichiers

- `public/mise-au-net.html`, `public/mise-au-net.css` — la page ;
- `public/js/mise-au-net/planche.mjs` — plan, axonométrie, coupe (aucun accès au DOM, testable en Node) ;
- `public/js/mise-au-net/modele3d.mjs` — maquette et projection axonométrique ;
- `public/js/mise-au-net/export-cao.mjs` — OBJ, STL, IFC 4, GeoJSON, DXF de coupe ;
- `public/js/mise-au-net/export-dxf.mjs` — DXF de la planche ;
- `public/js/mise-au-net/site.mjs` — localités, carte, lecture des fichiers ;
- `public/js/mise-au-net/page.mjs` — câblage de l'interface ;
- `public/data/communes-dz.json` (374 Ko), `public/data/carte-algerie.json` (15 Ko) — ressources locales ;
- `test/mise-au-net.test.mjs` — 46 tests hors ligne (planche, vues, maquette, exports, import).

```bash
node --test test/mise-au-net.test.mjs
npm test          # suite complète : 1 057 tests
```

## Limites, écrites sur la planche

- Les fonds sont **non officiels** : OpenStreetMap (ODbL) et un modèle de
  terrain ; le cartouche le rappelle. Les noms de lieux viennent de GeoNames
  (CC BY 4.0), le contour de geoBoundaries (CC BY 4.0) — aucune de ces sources
  n'est un référentiel administratif.
- **La parcelle dessinée ou importée n'a aucune valeur juridique** : elle ne
  remplace ni un extrait cadastral ni un levé de géomètre. UrbaTrame ne crée pas
  de limite foncière.
- Les **hauteurs** ne sont renseignées que pour une partie du bâti (140 des
  1 036 bâtiments de l'exemple) : les volumes, la maquette et l'IFC restent
  indicatifs, et chaque hauteur estimée est signalée dans le fichier
  (`hauteur_estimee: true` en GeoJSON, mention dans l'en-tête de l'OBJ).
- Le relief est un **modèle 30 m**, pas un levé ; l'équidistance des courbes est
  calculée sur l'amplitude et affichée.
- L'**IFC** exporte des volumes simples (`IFCBUILDINGELEMENTPROXY` extrudées) :
  c'est un échange de volumes, pas un modèle BIM avec murs, dalles et pièces.
- L'**axonométrie** est un dessin vectoriel calculé côté navigateur : mille
  bâtiments donnent un SVG d'environ 700 Ko, ce qui reste fluide à l'écran mais
  pèse sur une impression directe ; le PNG est alors plus léger.

## Déploiement

En local, `POST /api/atelier/extract` interroge les miroirs OpenStreetMap. Sur un
déploiement où l'authentification étudiante est active :

- **sans session** : `401 STUDENT_AUTH_REQUIRED` (l'aperçu, lui, a renvoyé
  `503 STUDENT_AUTH_UNAVAILABLE` : ses variables d'environnement ne sont pas
  celles de la production) ;
- **avec une session étudiante valide** (code reçu par courriel, cookie
  `HttpOnly` sur la même origine) : la route s'exécute normalement.

La page traduit ces codes en français plutôt que d'afficher « HTTP 401 », et
rappelle que l'exemple local reste utilisable. En ligne, garder un rayon de
**400 à 600 m** : une extraction de 600 m a pris 27 s en local et la fonction
Vercel est plafonnée à 60 s (`vercel.json`). Le choix du lieu, l'import, les
trois vues et tous les exports fonctionnent, eux, **sans aucun appel réseau**.
