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

0. **À l'ouverture**, la planche est déjà composée : l'exemple local d'El Khroub
   (1 577 objets OpenStreetMap, aucun réseau) sert de planche de démonstration, et
   le bandeau le dit. Une page qui s'ouvre sur « Chargez un site, puis composez la
   planche » ne montre pas ce qu'elle sait faire — et, en production, un visiteur
   sans session étudiante n'aurait jamais rien vu d'autre (voir *Déploiement*).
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

- **Formats** : toute la série A, **A4 · A3 · A2 · A1 · A0**, en paysage ou en
  portrait. Le format ne change que le cadre : un A0 ne redessine pas plus, il
  dessine plus fin (même emprise, échelle plus précise).
- **« auto »** retient la plus précise des échelles courantes (100, 125, 150,
  200, 250, 500, 750, 1 000, 1 250, 1 500, 2 000, 2 500, 3 000, 4 000, 5 000,
  10 000) qui contient toute l'emprise. Pour 1 200 m sur un A3 paysage :
  **1 : 5 000** ; la même emprise en **emprise rectangulaire** passe à
  **1 : 2 500**, parce que le cadre épouse alors le papier au lieu d'y laisser
  des coins vides.
- Une échelle imposée peut ne couvrir qu'une partie du site : la page l'écrit
  alors noir sur blanc (« cadrage partiel : 198 × 137 m dessinés sur une
  emprise de 1 200 m ») et le cartouche porte l'échelle réellement utilisée.
- En **coupe**, l'exagération verticale vaut ×3 par défaut — une plaine de
  40 m de dénivelé serait illisible autrement — et c'est écrit sur la planche
  (« exagération verticale ×3 : les hauteurs sont étirées, les longueurs non »).
  Elle est réglable (×1 à ×5) et automatiquement réduite si elle ne tient pas
  dans la feuille.

## La zone d'étude

Chercher une localité ne suffisait pas : le rayon et la forme de l'emprise
n'étaient lus **qu'une seule fois**, au moment de la récupération. Les changer
ensuite ne modifiait rien sur la planche — le réglage semblait mort — et si la
récupération échouait (réseau, `401`, `503`), il ne restait **aucune zone
d'étude** : ni cadre, ni échelle, ni rien à dessiner.

Trois choses ont changé.

**1. Le périmètre est un réglage vivant.** Cinq zones nommées — *Îlot* (300 m),
*Quartier* (600 m), *Secteur* (1 200 m), *Site élargi* (2 000 m), *Grande
emprise* (3 000 m) — ou un rayon libre de **150 à 1 500 m**, avec trois formes
(circulaire, carrée, rectangle aux proportions de la planche). Un changement de
rayon ou de forme recompose la planche **sans nouvelle requête**, tant que la
zone tient dans les données déjà chargées.

**2. La zone dessinée ne dépasse jamais la zone couverte.** Le module retient
le **rayon réellement chargé**. Demander plus large ne fabrique pas un cadre
vide présenté comme documenté : la planche reste à l'emprise couverte, le
message dit où s'arrêtent les données (« les données chargées s'arrêtent à
600 m ») et le bouton *Récupérer ce site* passe en avant. Le résumé affiché sous
les champs — diamètre ou côtés, surface en hectares, échelle papier — sort des
**mêmes fonctions que la planche** (`dimensionsEmprise`, `MARGIN`, `SCALES`) :
le chiffre annoncé et le dessin ne peuvent pas diverger, et un test le vérifie
sur cinq combinaisons de format et de forme. Quand même la plus grande échelle
courante (1 : 10 000) ne cadre pas la zone, c'est écrit : « format
insuffisant : à 1 : 10 000 la planche ne montre que 3 960 × 2 730 m —
agrandissez le format ou réduisez la zone ».

**3. Une emprise sans données reste une emprise.** Si le service refuse ou que
le réseau manque, la zone demandée est **posée quand même** : latitude,
longitude, rayon et forme deviennent un site sans objets. Le cadre, l'échelle,
le cartouche, la parcelle traçable, la maquette importée, le DXF, le PDF et
l'IFC fonctionnent ; seul le fond est vide, et le panneau l'écrit en toutes
lettres (« aucune donnée OpenStreetMap : fond vide, cadre et exports actifs »).
Un bouton **Emprise seule** permet de partir de là volontairement.

Sur la carte du pays, le repère marque le **centre** ; il ne peut pas montrer
l'échelle (1 200 m tiendraient dans un dixième de pixel à cette échelle de
carte), et la note le dit. La zone se lit sur la planche.

Module `public/js/mise-au-net/perimetre.mjs` (bornes, résumé, échelle de zone,
rayon dessinable, phrases d'état) — 11 tests, dont la cohérence avec
`echelleAjustee` de la planche et le cas de l'emprise vide (plan, axonométrie,
coupe, DXF, PDF).

## L'emprise : cercle, carré, rectangle

Trois formes, réglables à l'étape 1 :

| Forme | Ce qu'elle montre | Quand la choisir |
|---|---|---|
| **circulaire** | le disque de rayon R autour du site | plan de situation, lecture isotrope |
| **carrée** | le carré inscrit | comparer deux quartiers sur la même surface |
| **rectangulaire** | le plus grand cadre aux proportions de la planche, **inscrit dans le disque de rayon R** | planche d'atelier : le papier est entièrement utilisé, l'échelle gagne un cran (1 : 2 500 au lieu de 1 : 5 000 pour El Khroub en A3) |

Le rectangle ne dépasse jamais les données récupérées : sa demi-diagonale vaut
R, donc ses angles touchent le cercle sans en sortir. Il est découpé dans les
mêmes fonctions que le carré (`clipPolygonToRect`, `clipPolylineToRect`,
`insideRect` de `geometry.mjs`, sur lesquelles les fonctions « Square »
délèguent), et le DXF suit la même emprise que la planche.

## Le soleil et les ombres

La couche **ombres portées** ne part pas d'un curseur posé au hasard : la
position du soleil est **calculée** à partir de la latitude du site, de la
**date** et de l'**heure solaire**, avec `sunPosition()` d'`archi-rue.mjs` —
la fonction qui sert déjà à l'analyse architecturale de la rue. Aucun second
moteur solaire dans le dépôt.

- Par défaut : **21 juin, 10 h solaires**. À El Khroub (36,26° N) cela donne
  **azimut 108°, hauteur 61°** ; le 21 décembre à 9 h, **azimut 137°,
  hauteur 17°** — et des ombres quatre fois plus longues.
- **Forçage** possible (azimut et hauteur saisis) : la planche écrit alors
  « soleil imposé » et rappelle que la position ne correspond plus à la date
  et à l'heure.
- Sur le **plan** : un quadrilatère par arête de bâtiment, de l'arête haute à
  son ombre au sol, plus l'emprise au sol. Tout est écrit dans **un seul
  tracé** à remplissage « nonzero » : les ombres qui se recouvrent (une rue
  bordée de deux immeubles, une cour intérieure) fusionnent au lieu de
  s'assombrir l'une sur l'autre — et le SVG reste léger, un élément au lieu de
  plusieurs milliers. Longueur d'ombre : `h / tan(hauteur du soleil)`.
- Les ombres sont **découpées à l'emprise** étudiée, comme le reste : rien
  n'est dessiné au-delà de la zone récupérée.
- En **axonométrie** : les ombres sont posées sur le sol de chaque bâtiment et
  l'éclairage des façades suit la direction du soleil. Une nuance assumée :
  l'éclairage garde la direction du soleil mais **jamais sous 30° de hauteur**,
  sinon un soleil rasant noie toute la maquette dans une teinte uniformément
  sombre ; les ombres, elles, gardent la vraie hauteur.
- Les faces d'ombre ne sont **jamais exportées comme volumes** : ni dans l'OBJ,
  ni dans le STL, ni dans l'IFC.

## La rotation du plan

Un champ **rotation (0–359°, sens horaire)** fait tourner le dessin pour
aligner une rue sur le bord de la feuille. Trois conséquences, toutes traitées :

- la **rose des vents tourne avec le plan** — sinon un plan orienté à 30°
  annoncerait le nord au mauvais endroit ;
- l'échelle « auto » tient compte de la **boîte englobante après rotation** :
  un carré ou un rectangle tourné occupe plus de papier, un cercle non (il est
  invariant) ;
- le **clic sur la planche** (parcelle, axe de coupe) passe par la même
  transformation inverse, exportée sous le nom `pointPapierVersLocal()` et
  vérifiée par un test d'aller-retour.

Le **DXF reste au nord** : c'est un fichier de CAO en mètres, pas une image de
la planche ; la rotation est une décision de mise en page.

## Les arbres

La couche **arbres** vient d'OpenStreetMap : les sujets tagués
(`natural=tree`, avec leur hauteur quand elle est renseignée) et, le long des
rangées (`natural=tree_row`), un sujet tous les 7 m — la règle d'Altiplan, pour
que la planche, la maquette et les exports comptent **les mêmes sujets**.
Plafond : 4 000 sujets dessinés.

Les arbres apparaissent :

- sur le **plan** (couronne à l'échelle de la hauteur, tronc au centre, rayon
  borné entre 0,55 et 4,5 mm pour rester lisible du 1 : 5 000 au 1 : 100),
  dans la légende ;
- dans l'**axonométrie** (tronc et couronne coniques posés sur le terrain) ;
- dans le **DXF** (calque `ARBRES`, un POINT par sujet — et non une polyligne
  par rangée, sinon le nombre de sujets différerait du dessin) ;
- dans l'**OBJ** et le **STL** (groupes `ARBRES` et `ARBRE_TRONC`).

**Ce que la donnée dit, et ne dit pas** : OpenStreetMap en Algérie ne contient
presque aucun arbre tagué. Sur le site d'exemple d'El Khroub, la réponse est
**0 arbre** — la couche existe, la donnée manque, et le panneau l'écrit
(« aucun arbre tagué ici »). Ce n'est pas un défaut de code : c'est le même
constat que pour le cadastre. Preuve de bon fonctionnement : un extrait réel
du Jardin du Luxembourg (Paris, 840 arbres tagués) donne 1 535 sujets avec les
rangées, 1 583 couronnes sur la planche, 7 675 faces de couronne en
axonométrie et `g ARBRES` dans l'OBJ.

## La maquette du projet, importée

Une maquette faite ailleurs — SketchUp, Rhino, Blender, un Revit exporté en
glTF — se pose **dans** le site : bouton *Importer le fichier* avec un `.obj`
ou un `.glb`, ou le bloc **Maquette du projet** de l'étape 2.

**L'échelle est décidée, jamais devinée.** Un maillage n'a pas d'unité : le même
fichier peut être en mètres, en millimètres ou en pieds. La page ne cherche donc
pas à la déduire ; elle propose deux façons de la fixer, et écrit le résultat
sur la planche :

| Champ | Effet |
|---|---|
| **1 unité du fichier = X m** | facteur d'échelle absolu (`0,001` pour un export en mm) |
| **hauteur visée (m)** | l'échelle est calculée pour que la hauteur du modèle atteigne cette valeur — le seul repère comparable à un bâtiment réel |
| **altitude de la base** | la base du maillage se pose sur cette altitude (celle du centre du site par défaut) |
| **rotation** | degrés, sens horaire, autour de la verticale |
| **centre X / Y, décalage X / Y** | position dans le repère local du site (centre du site à 0, 0) |

Quand les deux premiers champs sont remplis, **la hauteur visée gagne** : c'est
le choix explicite, et la planche écrit lequel des deux a servi
(`1 unité = 1 m` ou `1 unité = 0,5 m · hauteur visée 12 m`).

Le recalage s'applique en trois temps, dans `maquette-importee.mjs` : le modèle
est **ramené à son centre**, **tourné**, **mis à l'échelle**, puis **posé** sur
l'altitude — dans cet ordre, ce qui évite qu'une rotation déplace la base.
La rotation du plan (voir plus haut) s'ajoute ensuite par-dessus, comme pour
toutes les autres couches : la maquette n'a pas de nord à elle.

**Lecture des fichiers.** Quatre écritures entrent, toutes ramenées à des
triangles :

| Entrée | Ce qu'on lit | Ce qu'on ne lit pas |
|---|---|---|
| **OBJ** | sommets et faces, quads triangulés en éventail | points, lignes, matériaux, textures |
| **GLB** | glTF 2.0 binaire, **hiérarchie des nœuds** (matrices, quaternions, échelles), accessors indexés | animations, squelettes, matériaux |
| **glTF texte** (`.gltf`) | même chose, tampons **embarqués en `data:` URI** (l'écriture « Embedded » de Blender) | `.gltf` qui renvoie à des `.bin` externes → exporter en `.glb` |
| **DXF** | **3DFACE** telles quelles, et **contours fermés** extrudés sur la hauteur indiquée (un DXF de plan ne porte aucune hauteur de bâtiment) | lignes ouvertes, points, textes, blocs |

L'OBJ et le GLB passent par les lecteurs d'Altiplan (`parseObjText`, `parseGlb`),
complété pour le GLB par un lecteur qui **suit la hiérarchie des nœuds** — le
lecteur d'Altiplan ne lit que le premier maillage, sans transformation, ce qui
suffit pour un aperçu mais pas pour un recalage. `parseDxfText` a été étendu
**sans le réécrire** : il conserve désormais l'altitude (code 38 d'une
polyligne, code 30 d'un sommet) et lit les `3DFACE`, qu'il ignorait. Les
primitives qui ne sont pas des triangles sont ignorées. Plafond :
**120 000 triangles**.

**Caler dans la parcelle.** Un bouton propose une échelle, une rotation et un
centre calculés pour que la maquette **tienne dans la parcelle dessinée**
(marge de 6 %), son plus grand côté suivant le plus long côté de la parcelle.
Ce sont des propositions : elles atterrissent dans les champs, où elles se
corrigent, et la planche écrit ce qui a servi. Sans parcelle, le bouton le dit
au lieu de deviner.

**Ce que la maquette devient** — elle est une couche du projet, pas un dessin
collé :

- **plan** : sa silhouette au sol, en un seul tracé rempli (règle « nonzero »,
  la même astuce que les ombres), remplissage bleu-gris, entrée « maquette
  importée » dans la légende ;
- **axonométrie** : ses triangles, teintés à part (`TEINTES.importe`), avec une
  note de bas de planche qui redit l'échelle décidée ;
- **cartouche** : une ligne `ilot.obj · 1 unité = 1 m · base 619 m · 24 triangles` ;
- **DXF** : un contour par triangle sur le calque `MAQUETTE` ;
- **OBJ** : groupe `IMPORTE` ; **STL** : ses facettes ; **IFC 4** : une seule
  `IFCBUILDINGELEMENTPROXY` portant une `IFCTRIANGULATEDFACESET` (sommets
  dédoublonnés) — c'est ce qu'est un maillage, pas une extrusion ;
- **GeoJSON** : une entité `maquette_importee` en `MultiPolygon`, dont les
  propriétés précisent « triangles projetés au sol, non unifiés » ;
- **projet `.json`** : la **décision**, pas le maillage — nom, empreinte
  (nom + nombre de triangles + dimensions), unité, hauteur visée, altitude,
  rotation, décalages. Au réimport du **même fichier**, les réglages se
  réappliquent et le panneau dit « maquette reconnue ».

**Le défaut trouvé au passage, et corrigé** : `parseGlb` et `glb-writer.mjs`
utilisaient `0x20544C46` comme magie d'en-tête — les octets `FLT `, et non
`glTF`. Les fichiers produits par ce dépôt étaient donc relus ici mais
**refusés par Blender, three.js et tout autre lecteur glTF**, et aucun GLB
standard n'entrait. L'écriture utilise désormais `0x46546C67` (la valeur du
standard) et la lecture **accepte les deux**, pour ne pas abandonner les
fichiers déjà exportés.

## Les vues

| Vue | Ce qui est dessiné | Comment c'est calculé |
|---|---|---|
| Plan | bâti, voirie, eau, végétation, arbres, courbes, **ombres portées**, parcelle, trait de coupe | composition de `planche.mjs` en mm papier, rotation comprise |
| Axonométrie | sol maillé + bâti extrudé + arbres, ombrés selon l'orientation | `modele3d.mjs` : extrusion des emprises, projection en axonométrie (azimut 45°, hauteur 35,264°), tri du peintre, sol trié à part |
| Coupe | profil du terrain, bâti traversé, cotes de distance et d'altitude, repérage | `coupe()` d'`exports.mjs` (profil échantillonné, test de traversée), mise en page à l'échelle dans `planche.mjs` |

**Quatre quadrants isométriques** (NE 45°, SE 315°, SO 225°, NO 135°) donnent
le point de vue d'un clic ; l'azimut et la hauteur restent saisissables au
clavier, et **glisser dans le dessin** fait tourner la maquette (l'horizontale
change l'azimut, la verticale la hauteur de vue). Pendant le geste, le dessin
pivote à l'écran sans recomposer la planche — mille volumes extrudés coûtent
environ 1,5 s — puis la planche est recalculée au relâchement.

**Équidistance des courbes** : automatique (environ dix courbes sur
l'amplitude, arrondie à 1, 2, 5 ou 10 m) ou imposée à 1, 2, 5 ou 10 m ; la
valeur retenue est écrite dans les statistiques et sur le cartouche.

Les hauteurs manquantes prennent **la médiane des hauteurs connues du site**
(bornée à 3–30 m, 9 m s'il n'y en a aucune) et sont comptées comme estimées :
la planche écrit « 140/1036 hauteurs renseignées · les autres prises à 15,5 m ».

## Le PDF vectoriel à l'échelle

Le bouton **PDF vectoriel (1 : N)** n'imprime pas la page : il **réécrit la
planche en PDF**. `planche.mjs` dessine déjà en millimètres papier (`width`
= `594mm`, `viewBox` 594 × 420) ; `pdf.mjs` relit ce SVG et le traduit en
opérateurs PDF, 1 unité = 1 mm = 72/25,4 pt. Un A2 sort donc à **594 × 420 mm
exacts** dans Acrobat, et non à la taille de la fenêtre du navigateur.

- **vectoriel** : chemins (`m`, `l`, `c` pour les cercles, `re` pour les
  rectangles), textes en Helvetica Base-14 (WinAnsi, donc les accents
  français), motifs de hachures en *tiling patterns* PDF. Aucune image, aucun
  raster, aucune bibliothèque externe.
- **un seul fichier, une seule page**, au format choisi (A4 → A0, portrait ou
  paysage), rotation du plan comprise.
- **ce qui est refusé plutôt que dessiné de travers** : le traducteur ne prend
  que le sous-ensemble SVG que la planche émet (path M/L/Z, circle, rect, text,
  `g` avec `rotate`/`translate`/`scale`, `clip-path`, `pattern`). Tout élément
  inconnu est compté et **listé dans le message d'export** — jamais ignoré en
  silence.
- **ce qu'il n'est pas** : ni une impression navigateur (« Imprimer / PDF »,
  qui dépend du pilote et du zoom), ni un PDF avec polices incorporées (les
  Base-14 sont supposées présentes dans le lecteur — elles le sont partout), ni
  un PDF/X prêt pour l'imprimeur.

Mesures relevées sur l'exemple d'El Khroub : plan A2 paysage → 594 × 420 mm,
1 331 tracés, 16 textes, 707 Ko ; axonométrie A2 → 13 223 tracés, 1,6 Mo ;
coupe A3 → 42 tracés, 37 textes, 14 Ko.

## La commune, puis le quartier

L'ordre de la page était faux : on choisissait un point, la page posait un
cercle de 600 m autour, et **la ville n'apparaissait jamais**. Impossible, donc,
de situer l'étude dans un quartier — le seul cadre était un disque de 1 200 m
posé sur un chef-lieu.

La sélection se fait maintenant en deux temps, et le premier est la commune :

1. **La commune** — dès qu'un point est choisi (recherche, clic sur la carte,
   coordonnées, position), la page retrouve **la commune qui contient ce point**
   et la carte se cadre sur son contour. Le bandeau donne son nom, sa wilaya, sa
   surface, un rayon d'ordre de grandeur et la source : *contour GADM simplifié,
   non officiel*. Si le point tombe hors de tout contour (au large, par exemple),
   la page le dit au lieu de deviner ; à moins de 30 km elle propose la commune
   la plus proche, en l'annonçant comme telle.
2. **Le quartier** — les **localités du répertoire GeoNames qui tombent dans le
   contour** sont proposées en pastilles (nom, population ou « localité »), avec
   leur position sur la carte. Un clic pose le point du site dessus ; on peut
   aussi cliquer n'importe où dans le contour. Ce sont des localités connues, pas
   un découpage administratif de quartiers : la note sous la liste le dit.

Ce que le contour communal **n'est pas** : l'emprise chargée. Les données OSM
s'arrêtent à 3 000 m de diamètre (plafond du service), une commune en fait 15 km.
Le contour cadre la vue et sert de repère ; la zone d'étude reste un disque, un
carré ou un rectangle dessiné dedans, avec ses 150 à 1 500 m de rayon.

**Données.** `public/data/communes-dz-limites.json` — 1 504 communes, contours
GADM 4.1 niveau 2 simplifiés (Douglas-Peucker, 0,0006°), 1,26 Mo, reconstruit par
`tools/build-communes-limites.mjs` à partir du GeoJSON publié par GADM. Licence
CC BY 4.0, **contour non officiel** : il ne vaut pas limite administrative et
n'est jamais exporté comme cadastre.

**Mesures** (navigateur, serveur local) : au chargement, la carte s'ouvre cadrée
sur la commune du point courant — El Khroub, Constantine, **260,8 km²**,
`viewBox` `325.8 50.4 6.1 7.3` au lieu du pays `0 0 420 470` ; **6 localités**
proposées dans le contour (El Khroub 90,1 k hab., puis Douar Kassandji, Douar
Sidi Ben Merouach, Guettar el Aich, Lambleche, Platriere) ; un clic sur « Douar
Kassandji » pose le point en 36,2072 / 6,5997 et la zone reprend sa taille de
quartier ; « Vue du pays » revient à `0 0 420 470`, « Voir la commune » recadre ;
0 erreur JS. Côté Node : `test/cadrage-commune.test.mjs` (15 tests) vérifie la
géométrie, le fichier livré (1 504 communes, El Khroub à 260,76 km²), les
localités retenues (toutes dans le contour, aucune hors commune) et le cadrage.

## Le plan de situation (quand rien n'est chargé)

Sans données OpenStreetMap — réseau coupé, extraction refusée, ou avant tout
chargement — la planche ne reste ni vide ni figée : elle compose un **plan de
situation** de la commune du point choisi.

Ce qu'il montre, et qui ne demande aucune requête :

- le **contour de la commune** (`/data/communes-dz-limites.json`, GADM niveau 2
  simplifié, **non officiel**) ;
- les **localités** du répertoire GeoNames qui tombent dedans, chacune à sa place,
  avec son nom quand il tient (les noms se décalent, et s'effacent plutôt que de
  s'empiler) ;
- l'**emprise d'étude à sa taille réelle** et le point choisi.

L'échelle est ronde et ajustée au format : sur A3 paysage, El Khroub sort au
**1 : 150 000** (260,8 km², 6 localités), Constantine au **1 : 100 000**
(182,9 km², 14 localités), Béjaïa au **1 : 60 000** (118,2 km², 12 localités).
Au 1 : 100 000, une emprise de 1 200 m fait 12 mm : elle reste lisible et garde
sa vraie dimension. Le cartouche écrit la provenance — « contour GADM simplifié,
non officiel · localités GeoNames (CC BY 4.0) · aucune donnée OpenStreetMap
chargée ».

Changer de lieu **change la planche** : la recherche de localité et les pastilles
de quartiers relancent la récupération, et retombent sur le plan de situation de
la nouvelle commune si elle échoue. Les vues axonométrie et coupe, elles, n'ont
rien à montrer sans fond et le disent, comme la comparaison des trois écritures.


## Les formats : composer, voir, imprimer

La série A est complète — **A4, A3, A2, A1, A0**, paysage ou portrait — et le
format n'est pas qu'une taille de fichier : il décide de l'échelle que la
planche peut tenir (`1 : 10 000` en A4, `1 : 1 500` en A0 sur l'exemple d'El
Khroub), du nombre de tracés, et de ce qui reste lisible.

**Ce qui a été corrigé ici.** Trois manques mesurés, pas supposés :

| Défaut constaté | Correction |
|---|---|
| la feuille de style portait `@page{size:A3 landscape}` **en dur** : imprimer un A1 ou un A0 sortait sur du A3, et l'échelle du cartouche devenait fausse sur le papier | `impression.mjs` réécrit la règle `@page` **au format choisi** juste avant `window.print()`, pose la feuille en millimètres réels, et annule la marge par défaut du navigateur (sans quoi la planche débordait d'une page : **deux pages** au lieu d'une) |
| la planche s'affichait toujours à la largeur du panneau : un A0 réduit à 19 % de sa taille réelle rendait le cartouche illisible (2,5 mm ≈ 2 px) | barre de **zoom** (`−`, `Ajuster`, `+`), avec la mention « affiché à N % de la taille réelle » et défilement du panneau. Le zoom ne touche ni au SVG ni aux exports : l'échelle du fichier reste 1 : N |
| la vue axonométrique en grand format n'avait aucun moyen d'être inspectée sans exporter | idem : le zoom s'applique aux trois vues |

Mesures faites au navigateur (Chromium, `page.pdf(prefer_css_page_size)` — donc
la règle `@page` réellement appliquée, pas une intention) :

| Format | Règle écrite | PDF d'impression obtenu |
|---|---|---|
| A4 paysage | `@page{size:297mm 210mm;margin:0}` | **1 page, 297,0 × 209,9 mm** |
| A1 paysage | `@page{size:841mm 594mm;margin:0}` | **1 page, 841,0 × 594,1 mm** |
| A0 paysage | `@page{size:1189mm 841mm;margin:0}` | **1 page, 1 188,9 × 841,0 mm** |

Et pour la visualisation : A1 → « affiché à 30 % » ajusté, 220 % après six
clics ; A0 → 19 % ajusté, **100 % à sept clics** — le plan y est lu au trait
près (capture `preuves-man4/32-visu-A0-centre.png`).

Le PDF vectoriel (`PDF vectoriel (1 : N)`) reste distinct de l'impression : le
premier est écrit par le programme au format exact, la seconde passe par le
pilote du navigateur — et c'est désormais **au bon format**, mais toujours avec
les polices du système.

## Les exports

| Format | Contenu | À ouvrir dans |
|---|---|---|
| **DXF R12** | planche en mètres, calques BATI / VOIRIE / EAU / VERT / COURBES / EMPRISE / ARBRES / PARCELLE / **MAQUETTE** — **au nord**, sans rotation de mise en page | AutoCAD, QCAD, ArchiCAD, Illustrator |
| **DXF de coupe** | profil TERRAIN, bâti BATI, axe AXE, altitudes en TEXTE | idem |
| **PDF vectoriel** | planche entière, **une page au format exact** (A4 → A0), tracés et textes vectoriels, échelle 1 : N réelle | Acrobat, Illustrator, Inkscape, viewers | 
| **SVG** (unitaire) | planche vectorielle en mm, **attributs de présentation sans feuille de style ni filtre**, police Helvetica/Arial | Illustrator, Inkscape, Affinity |
| **Lot complet (ZIP)** | les **trois vues** en SVG + le PDF vectoriel + les deux DXF + les géodonnées découpées + un `LISEZ-MOI.txt` — archive sans compression, lisible par `unzip`, Finder, PowerShell, Python | archivage, transmission, impression |
| **PNG** | 300 dpi sur la largeur de la planche (4 961 × 3 510 px pour un A3) | partout |
| **OBJ** | maillage texte, groupes BATI / TOIT / TERRAIN / ARBRES / ARBRE_TRONC / **IMPORTE**, altitudes absolues en mètres | **Rhino**, Blender, SketchUp, Cinema 4D, ArchiCAD |
| **STL** | facettes triangulaires, normales calculées | impression 3D, contrôle de volume |
| **IFC 4** | `IFCPROJECT` / `IFCSITE` géoréférencé / `IFCBUILDING` / `IFCBUILDINGSTOREY`, une `IFCBUILDINGELEMENTPROXY` extrudée par bâtiment — plus, si une maquette est importée, une `IFCBUILDINGELEMENTPROXY` tessellée (`IFCTRIANGULATEDFACESET`), unités SI | Revit, ArchiCAD, Allplan, BIMvision, IfcOpenShell |
| **GeoJSON complet** | bâti (hauteur, altitude, surface), parcelle, emprise, maquette importée, en WGS84 | QGIS, ArcGIS |
| **GeoJSON cadastre** | la seule parcelle saisie, avec `valide_juridiquement: false` | versement, avec la réserve qui va avec |
| **GeoJSON fond de plan** | voirie (largeur appliquée, classe, nom), eau, végétation, arbres, courbes de niveau — ce qui est **dessiné**, ni plus ni moins | QGIS, fond de plan |
| **Projet `.json`** | site, réglages, axe, parcelle, **réglages de la maquette importée** (décision d'échelle, pas le maillage) | la Mise au net elle-même (import) |

**Rhino** : il n'existe pas de format `.3dm` documenté en écriture ; Rhino
importe nativement l'OBJ (et le STL, et l'IFC), ce qui couvre maquette, rendu et
échange BIM. C'est cette voie qui est proposée plutôt qu'un faux `.3dm`.

**Vérifications faites** (pas seulement « ça devrait marcher ») :

- l'IFC de l'exemple (1 036 constructions, 756 Ko) **passe le validateur
  IfcOpenShell 0.9.0 sans un seul message** ; 60 géométries sur 60 ont pu être
  reconstruites, site géoréférencé à 36°15′51″ N / 6°41′49″ E ;
- l'IFC **avec la maquette importée** (1 037 constructions dont une proxy
  tessellée, 757 Ko) passe lui aussi le validateur avec **0 message**, et
  **1 037 géométries sur 1 037** sont reconstruites ; la liste de points contient
  des triplets de réels (et non des références `IfcCartesianPoint`, que le
  validateur refusait) ;
- le **PDF** A2 de la planche se relit avec `pypdf` (1 page, MediaBox
  1 683,78 × 1 190,55 pt = **594 × 420 mm**), sa table xref est cohérente objet
  par objet, et son rendu `pdfium` montre le plan, les ombres et la maquette
  sans perte par rapport au SVG ;
- l'OBJ a 28 075 sommets et 6 831 faces, **tous les indices de face dans les
  bornes** ; le STL compte 14 413 facettes avec `solid`/`endsolid` ;
- le GeoJSON se relit comme JSON et toutes ses coordonnées sont dans les bornes
  WGS84 ; la surface de la parcelle d'essai vaut 49 200 m², valeur calculée à
  la main ;
- le DXF garde `$INSUNITS = 6` (mètres) et ses calques ;
- le **lot ZIP** de l'exemple (A2, avec une parcelle importée) se relit avec
  Python `zipfile` : **11 entrées, intégrité vérifiée**, 3 SVG (`plan`,
  `axonometrie`, `coupe`), 1 PDF (594 × 420 mm, 1 343 tracés), 2 DXF, 4 GeoJSON
  (`cadastre` 1 objet, `bati` 1 036, `emprise` 1, `fond` 147) et un
  `LISEZ-MOI.txt` ; 3,6 Mo, archive **sans compression** ;
- les géodonnées du fond se relisent comme JSON, toutes coordonnées dans les
  bornes WGS84, et chaque objet porte sa source (`ODbL` ou `Terrarium`).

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
| lecture OBJ et GLB (sommets, faces) | `public/js/atelier/local-layers.mjs` (`parseObjText`, `parseGlb`) |
| **recalage et empreinte d'une maquette importée** | `public/js/mise-au-net/maquette-importee.mjs` — nouveau |
| **traduction de la planche en PDF vectoriel** | `public/js/mise-au-net/pdf.mjs` — nouveau |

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
- `public/js/mise-au-net/perimetre.mjs` — la zone d'étude : bornes, résumé chiffré, échelle, rayon dessinable ;
- `public/js/mise-au-net/maquette-importee.mjs` — lecture OBJ / GLB / glTF texte / DXF, recalage, calage dans la parcelle, empreinte d'une maquette importée ;
- `public/js/mise-au-net/impression.mjs` — règle `@page` calculée au format choisi (A4 → A0) et feuille posée en millimètres réels au moment d'imprimer ;
- `public/js/mise-au-net/lot.mjs` — le lot d'export : ZIP (trois vues, PDF, DXF, géodonnées) et `LISEZ-MOI.txt` ; refuse une entrée sans données au lieu de la faire disparaître ;
- `public/js/mise-au-net/geodata.mjs` — géodonnées découpées par nature : cadastre (parcelle), bâti, emprise, maquette, et fond de plan (voirie, eau, végétation, arbres, courbes) ;
- `public/js/mise-au-net/pdf.mjs` — traduction de la planche SVG en PDF vectoriel à l'échelle ;
- `public/js/mise-au-net/page.mjs` — câblage de l'interface ;
- `public/data/communes-dz.json` (374 Ko), `public/data/carte-algerie.json` (15 Ko) — ressources locales ;
- `test/mise-au-net.test.mjs` — 149 tests hors ligne (planche, vues, maquette, exports, import, maquette importée, PDF).
- `test/mise-au-net-lot.test.mjs` — 13 tests (formats d'impression, lot ZIP, géodonnées découpées).

```bash
node --test test/mise-au-net.test.mjs
npm test          # suite complète : 1 179 tests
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
- Les **arbres** sont des points OSM : leur hauteur est rarement renseignée
  (6 m par défaut), leur couronne est déduite de la hauteur, et un arbre isolé
  n'est pas un relevé d'inventaire. En Algérie, OpenStreetMap n'en tague
  presque aucun : la couche est vide là où la donnée l'est, et le panneau le dit.
- Les **ombres** supposent un **sol horizontal** au pied de chaque bâtiment et
  une hauteur unique par construction : sur un terrain en pente, une ombre
  portée est un peu trop courte en aval, un peu trop longue en amont. Elles
  restent une étude d'ensoleillement indicative, pas un calcul d'ombres de
  masques (arbres et relief ne font pas d'ombre aux bâtiments).
- **Une maquette importée n'est pas géoréférencée** : son échelle et sa position
  sont celles que l'utilisateur a décidées, et la planche écrit lesquelles. Rien
  ne la cale sur une parcelle réelle. Les entrées **IFC et `.3dm` ne sont pas
  acceptées** (un IFC est un modèle BIM, pas un maillage) ; le glTF **texte**
  (`.gltf`) non plus — il faut un `.glb`. Un maillage importé reste un maillage :
  ni pièces, ni murs, ni matériaux.
- Une **emprise sans données** est une emprise : elle donne un cadre et une
  échelle justes, pas un plan. Le panneau et la planche le disent ; aucun export
  ne présente un fond vide comme un relevé.
- Le **PDF** est du PDF 1.4 avec les polices Base-14 (Helvetica) et l'encodage
  Latin-1 : tout le français passe, mais ni les alphabets non latins ni une
  police de la charte du projet. Ce n'est pas un PDF/X pour imprimeur.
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
rappelle que l'exemple local reste utilisable. Un échec de récupération **ne vide
pas la planche** : celle qui est à l'écran y reste, avec le motif exact et la
mention que ce ne sont pas les données du point demandé ; le cadre vide ne sert
plus que de dernier recours, quand il n'y a vraiment rien à montrer. En ligne, garder un rayon de
**400 à 600 m** : une extraction de 600 m a pris 27 s en local et la fonction
Vercel est plafonnée à 60 s (`vercel.json`). Le choix du lieu, l'import, les
trois vues et tous les exports fonctionnent, eux, **sans aucun appel réseau**.
