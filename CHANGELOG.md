# Journal des versions

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) ;
versionnage [SemVer](https://semver.org/lang/fr/).

## [Non publié]

### Corrigé — « Mise au net » : la planche suit la localité choisie (plan de situation)

Signalé tel quel : « le plan affiché est figé et l'affichage d'une nouvelle localité n'est pas possible ». Exact, et c'était la conséquence directe du correctif précédent : garder la planche à l'écran plutôt que la vider la laissait **figée sur la commune précédente** dès que la récupération échouait (et, en production, elle échoue sans session étudiante).

Ni vide, ni figée : quand aucune donnée OpenStreetMap n'est chargée, la planche compose désormais un **plan de situation** — le contour de la commune du point (GADM simplifié, non officiel), ses localités (GeoNames, CC BY 4.0) et l'emprise à sa taille réelle. Il change à chaque changement de lieu, sans une seule requête.

- Nouveau module `public/js/mise-au-net/situation.mjs` : projection métrique locale, échelle ronde ajustée au format, placement des noms avec évitement, barre d'échelle, cartouche qui dit ce que le dessin **n'est pas**.
- Choisir une **localité** (recherche) ou un **quartier** (pastille de la commune) relance la récupération ; en cas d'échec, la planche devient le plan de situation de la **nouvelle** commune, jamais celle d'avant.
- Axonométrie, coupe et « comparer les trois écritures » disent qu'ils n'ont rien à montrer sans fond, au lieu d'ouvrir des cadres blancs.

Mesures au navigateur (extraction forcée en échec, 503 puis 401) : El Khroub → **1 : 150 000**, 260,8 km², 6 localités ; Constantine → **1 : 100 000**, 182,9 km², 14 localités ; Béjaïa → **1 : 60 000**, 118,2 km², 12 localités ; emprise 1 200 m reportée à l'échelle (rayon 6 mm au 1 : 100 000) ; exports SVG / PDF / DXF actifs sur la planche de situation (8 ko / 13 ko / 3,6 ko) ; 0 erreur JS. Suite **1 202/1 202** (8 tests neufs dans `test/situation-commune.test.mjs`).

### Corrigé — « Mise au net » : la planche n'est plus vide

Signalé tel quel : « le plan affiché est vide ». Deux causes, distinctes.

1. **À l'ouverture**, la planche n'était pas composée : le grand cadre affichait « Chargez un site, puis composez la planche ». Rien n'était dessiné avant un clic — et si la récupération échouait, il ne restait qu'un cadre vide. Désormais la page **s'ouvre sur une planche composée** à partir de l'exemple local (El Khroub, 1 577 objets OpenStreetMap, aucun réseau sollicité) et le dit : « Planche de démonstration · exemple local El Khroub · … ».
2. **En production, l'extraction OSM répond 401** (`STUDENT_AUTH_REQUIRED`) à un visiteur sans session étudiante : `/api/atelier/extract` est protégé par la connexion. « Récupérer ce site » échouait donc et la page retombait sur une emprise sans données — un plan vide.

Correction : un échec de récupération **ne vide plus la planche**. La planche en place reste affichée, avec le motif exact (« planche conservée · récupération impossible (…) · la planche affichée reste « … » — ce ne sont pas les données du point demandé »). Le cadre vide ne sert plus que de dernier recours, quand il n'y a vraiment rien à montrer.

Mesuré au navigateur : ouverture → 1 376 nœuds SVG dans la planche, 13 groupes de bâti, message de démonstration ; échec d'extraction simulé (503) → planche **inchangée** (1 376 nœuds, même plan) au lieu d'un cadre vide ; 0 erreur JS.

### Corrigé — « Mise au net » : la carte suit la commune qu'on choisit

Défaut introduit puis trouvé en vérifiant la livraison « la commune d'abord » : en passant d'une ville à une autre (recherche, coordonnées), le bandeau annonçait bien la nouvelle commune mais **la carte restait cadrée sur la précédente** — le repère sortait du cadre sans que rien ne le dise.

- Cause : deux appels de cadrage se croisent dès qu'un point change (`majChampsSite` sans recadrage, puis `choisirLieu` avec). Le second trouvait le jeton du premier et cadrait sur l'**ancienne** commune.
- Correction : un verrou (`cadrageEnCours` / `cadrerApres`) et une règle simple — **changer de commune recadre**, même sans demande explicite ; garder la commune ne bouge pas la vue (un clic sur la carte ne fait pas sauter le cadre).
- Mesuré au navigateur : El Khroub `viewBox` `325.8 50.4 6.1 7.3` → Constantine `325.9 49.9 5.7 5.1` → retour El Khroub `325.8 50.4 6.1 7.3`, bandeau et quartiers suivant à chaque fois ; 0 erreur JS.

### Corrigé — « Mise au net » : la commune d'abord, le quartier ensuite

Le défaut était un défaut d'**ordre** : on choisissait un point, la page posait un cercle de 600 m autour, et la ville n'apparaissait jamais. Impossible de situer l'étude dans un quartier.

- **La commune** : dès qu'un point est choisi (recherche, clic sur la carte, coordonnées, position), la page retrouve la commune qui le contient et **cadre la carte sur son contour**. Le bandeau donne nom, wilaya, surface, rayon d'ordre de grandeur et la source (« contour GADM simplifié, non officiel »). Point hors de tout contour → c'est dit ; à moins de 30 km, la commune la plus proche est proposée **en l'annonçant comme telle**.
- **Le quartier** : les localités du répertoire GeoNames **comprises dans le contour** sont proposées en pastilles (nom, population ou « localité »), positionnées sur la carte. Un clic pose le point du site dessus ; on peut aussi cliquer ailleurs dans le contour. La note précise que ce sont des localités connues, **pas un découpage administratif de quartiers**.
- **Deux vues de carte** : « Voir la commune » et « Vue du pays ». Au chargement, la carte ouvre sur la commune — c'est le « périmètre global de la ville » qui manquait. Le décor (pastilles de chefs-lieux, anneau de zone, épaisseur des traits) suit le cadrage, sinon les repères du pays devenaient des disques géants à l'échelle communale.
- **Données** : `public/data/communes-dz-limites.json` — **1 504 communes**, contours GADM 4.1 niveau 2 simplifiés (Douglas-Peucker 0,0006°), **1,26 Mo**, reconstruit par `tools/build-communes-limites.mjs` (CC BY 4.0, contour non officiel, jamais exporté comme cadastre). Noms recollés (« ElKhroub » → « El Khroub »).
- **Ce que le contour n'est pas** : l'emprise chargée. Les données OSM s'arrêtent à 3 000 m de diamètre, une commune en fait 15 km — le contour cadre la vue, la zone d'étude reste un disque, un carré ou un rectangle dessiné dedans.
- **15 tests de plus** (`test/cadrage-commune.test.mjs`) : géométrie (point dans l'anneau, aires, distances), fichier livré (1 504 communes, El Khroub à 260,76 km²), localités retenues toutes dans le contour et aucune hors commune, cadrage. Suite à **1 194 tests**.
- **Défaut trouvé en vérifiant** : la couche de contour de la carte portait `id="man-map-commune"`, le même que le bouton « Voir la commune » — `querySelector` renvoyait le tracé et le bouton devenait introuvable. Renommé `man-map-contour`.
- Mesuré au navigateur : carte cadrée au chargement sur El Khroub (260,8 km², `viewBox` `325.8 50.4 6.1 7.3` contre `0 0 420 470` pour le pays), **6 localités** proposées, clic sur « Douar Kassandji » → point en 36,2072 / 6,5997, 0 erreur JS.

### Ajouté — « Mise au net » : formats A2, A1 et A0 (voir et imprimer), lot ZIP, géodonnées

Trois manques de la planche, corrigés et mesurés.

- **Imprimer au format, pas en A3.** La feuille de style portait `@page{size:A3 landscape}` en dur : imprimer un A1 ou un A0 sortait sur du A3 et l'échelle du cartouche devenait fausse sur le papier. `impression.mjs` réécrit maintenant la règle `@page` **au format choisi** avant `window.print()`, pose la feuille en millimètres réels et annule la marge par défaut du navigateur — sans quoi la planche débordait d'une page. Mesuré au navigateur (`page.pdf(prefer_css_page_size)`) : **A4 → 1 page 297 × 209,9 mm · A1 → 1 page 841 × 594,1 mm · A0 → 1 page 1 188,9 × 841 mm**.
- **Voir les grands formats.** La planche s'affichait toujours à la largeur du panneau : un A0 réduit à 19 % rendait le cartouche illisible. Barre de **zoom** (`−`, `Ajuster`, `+`) avec la mention « affiché à N % de la taille réelle » et défilement du panneau ; le zoom ne change ni le SVG ni les exports, donc l'échelle du fichier reste 1 : N. Mesuré : A1 → 30 % ajusté, 220 % au maximum utile ; **A0 → 100 % en sept clics**, plan lisible au trait.
- **Lot complet (ZIP)** : un seul fichier qui contient les **trois vues** en SVG (plan, axonométrie, coupe), le **PDF vectoriel**, les **deux DXF**, les **géodonnées découpées** et un `LISEZ-MOI.txt` (format, échelles par vue, sources, réserves : parcelle sans valeur juridique, hauteurs en partie estimées, attribution ODbL). Réutilise l'écrivain ZIP existant (sans compression) ; archive lue par `unzip`, Finder, PowerShell et Python `zipfile`.
- **SVG nommé pour Illustrator** : le SVG unitaire était déjà propre (attributs de présentation, aucune feuille de style, aucun filtre, pas de police incorporée) — c'est maintenant écrit et vérifié, et le bouton le dit.
- **Géodonnées « cadastre et maps »** : deux exports séparés — `GeoJSON cadastre` (la seule parcelle saisie, avec `valide_juridiquement: false`) et `GeoJSON fond de plan` (voirie avec largeur appliquée, classe et nom, eau, végétation, arbres, courbes de niveau), ce qui est **dessiné**, ni plus ni moins, en WGS84. Le fichier « complet » reste disponible à côté.
- **Défaut trouvé en vérifiant, et corrigé** : les géodonnées du lot portaient leur contenu sous `texte` au lieu de `data` et **disparaissaient du ZIP sans un mot**, tout en restant annoncées dans le LISEZ-MOI. `construireLot` refuse désormais une entrée sans données (`LOT_ENTREE_INVALIDE`) au lieu de la filtrer en silence ; deux tests couvrent ce cas.
- **13 tests de plus** (`test/mise-au-net-lot.test.mjs`) : les cinq formats dans les deux sens, annulation de la marge d'impression, absence de `@page` en dur, nommage des fichiers, contenu et signature du ZIP, refus des entrées invalides et des lots trop lourds, texte du LISEZ-MOI, découpage des géodonnées, attributs et bornes WGS84 du fond. Suite complète à **1 179 tests**.
- Vérifié au navigateur : lot de **11 fichiers / 3,6 Mo** relu avec Python `zipfile` (intégrité OK), PDF A1 de l'axonométrie (841 × 594 mm, 13 223 tracés), 0 erreur JS.

### Sécurité — politique de sécurité du contenu (CSP) posée et mesurée

Traite le constat **UT-SEC-04** de l'audit du 18/10/2026 (« en-têtes de sécurité de navigateur incomplets »), en bloquant dès le premier déploiement : la politique a été mesurée avant d'être posée (inventaire statique, puis console de chaque page), pas seulement proposée.

- **Une seule source**, `server/security-headers.mjs`, appliquée par le serveur Node (`server/http.mjs`, fichiers statiques **et** réponses JSON) et recopiée dans le bloc `headers` de `vercel.json` ; **6 tests** (`test/security-headers.test.mjs`) comparent les deux textes caractère par caractère et vérifient que les garde-fous n'ont pas été retirés.
- **`script-src 'self'` sans `'unsafe-inline'` ni `'unsafe-eval'`** : c'est possible parce que les 10 pages ne contiennent **aucun** `<script>` en ligne, aucun `on*=`, aucun `eval`, et que les trois scripts créés à l'exécution sont same-origin. `'wasm-unsafe-eval'` reste, pour SQLite/WASM (`vendor/sql.js`) et Terrio — vérifié : `SELECT 42` passe, et aucune permission d'exécution JS n'est accordée.
- **`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'self'`**, plus `nosniff`, `Referrer-Policy`, `Permissions-Policy` (caméra, micro, paiement, USB, série, HID coupés) et `X-Frame-Options`. HSTS sur Vercel seulement.
- **Aperçus Vercel préservés** : `https://vercel.live` est autorisé pour les scripts, les connexions et les cadres — sans quoi l'outil de commentaires des aperçus disparaît. Réserve honnête : cet outil ne s'injecte que dans une session identifiée Vercel ; la mesure Playwright anonyme ne l'a donc pas vu s'exécuter, elle a seulement vérifié qu'il n'est pas bloqué.
- **Mesures** : 10 pages chargées sous CSP bloquante → **0 violation, 0 requête échouée**, sur le serveur local **et sur l'aperçu Vercel** (en-têtes servis par Vercel, parcours Mise au net complet : DXF, calage, PDF A3 de 1 345 tracés, 0 `pageerror`) ; sonde active → script same-origin chargé, WASM `ok 42`, Worker créé, tuile OSM autorisée, **image vers un hôte non autorisé bloquée**, `fetch` same-origin et `fetch(blob:)` OK. Deux réglages ajoutés **après** mesure : `blob:`/`data:` dans `connect-src` (la relecture d'un export échouait) et `vercel.live`.
- Ce que la politique ne fait pas est écrit : `connect-src` laisse passer `https:`/`wss:` parce que l'atelier S5 accepte un endpoint LLM saisi par l'utilisateur et que les miroirs Overpass changent sans redéploiement. Détail et tableau des mesures dans `docs/SECURITE-CSP.md`.

### Ajouté — « Mise au net » : DXF et glTF texte en entrée, calage dans la parcelle

- **DXF en entrée.** Deux écritures seulement portent de la 3D dans un DXF, et ce sont elles qui entrent : les **`3DFACE`** (le maillage tel qu'exporté par SketchUp, AutoCAD ou ArchiCAD, altitude comprise) et les **contours fermés** — polylignes `LWPOLYLINE`/`POLYLINE` — **extrudés** sur une hauteur indiquée dans le panneau, parce qu'un DXF de plan ne porte aucune hauteur de bâtiment. Le reste (lignes ouvertes, points, textes) ne fait pas une maquette : c'est compté et annoncé, jamais extrudé au hasard. `parseDxfText` a été **étendu sans être réécrit** : il conserve l'altitude (code 38 d'une polyligne, code 30 d'un sommet) et lit les `3DFACE`, qu'il jetait.
- **glTF texte (`.gltf`) à tampons embarqués** — l'écriture « Embedded » de Blender et des convertisseurs en ligne. Le cœur glTF (document + bloc binaire) est partagé avec le GLB (`trianglesDeDocument`), donc un `.gltf` et un `.glb` du même modèle donnent exactement les mêmes triangles. Un `.gltf` qui renvoie à des `.bin` externes est refusé avec le conseil d'exporter en `.glb`.
- **Caler dans la parcelle** : un bouton calcule une échelle, une rotation et un centre pour que la maquette **tienne dans la parcelle dessinée ou importée** (marge 6 %), son plus grand côté suivant le plus long côté de la parcelle. Ce sont des **propositions écrites dans les champs**, donc corrigeables — la planche continue d'écrire l'échelle retenue. Sans parcelle, le bouton le dit au lieu de deviner.
- **12 tests de plus** (`test/mise-au-net.test.mjs` : 149) : lecture d'une `3DFACE` à quatre coins dont le dernier répète le troisième, altitude d'une polyligne, extrusion, entités sans volume, DXF sans volume refusé, `.gltf` embedded et `.gltf` externe refusé, équivalence `.gltf`/`.glb`, axe de parcelle, calage (marge, parcelle allongée nord-sud, maquette en portrait, cas impossibles). Suite complète à **1 160 tests**.
- Vérifié au navigateur : `vol.gltf` → 12 triangles, 40 × 24 × 12 m ; `ilot.dxf` → 1 face 3D + 1 contour extrudé à 9 m, 70 × 20 × 9 m ; parcelle GeoJSON de 120 × 90 m → **calage à 105,6 × 30,2 m, rotation 0°**, maquette dessinée dans la parcelle et reprise dans le PDF (1 345 tracés) ; 0 erreur JS.

### Corrigé — « Mise au net » : la zone d'étude se choisit (et existe même sans réseau)

Signalé en usage : après une recherche de localité, impossible de choisir le périmètre étudié. Deux causes, toutes deux réelles.

- **Le rayon n'était lu qu'une fois**, au moment de la récupération : `#man-radius` n'avait aucun écouteur. Le changer ensuite ne modifiait ni la planche, ni l'échelle, ni les exports — le réglage semblait mort. Le périmètre est désormais un réglage **vivant** : cinq zones nommées (*Îlot* 300 m, *Quartier* 600 m, *Secteur* 1 200 m, *Site élargi* 2 000 m, *Grande emprise* 3 000 m), un rayon libre de 150 à 1 500 m, trois formes, et une recomposition immédiate **sans nouvelle requête** tant que la zone tient dans les données déjà chargées.
- **Un échec de récupération ne laissait aucune zone d'étude.** Désormais l'emprise demandée est posée quand même (lat, lon, rayon, forme) : cadre, échelle, cartouche, parcelle, maquette importée, DXF, PDF et IFC fonctionnent, seul le fond est vide — et c'est écrit. Un bouton **Emprise seule** permet de partir de là volontairement.
- **La zone dessinée ne peut pas dépasser la zone couverte** : au-delà du rayon réellement chargé, la planche reste à l'emprise documentée, le message dit où s'arrêtent les données et le bouton *Récupérer ce site* passe en avant. Le résumé sous les champs (diamètre ou côtés, surface en ha, échelle papier) sort des **mêmes fonctions que la planche**, et un test le vérifie sur cinq combinaisons ; le cadrage partiel (zone de 3 km sur A3 à 1 : 10 000) est annoncé au lieu d'être subi.
- **Carte du pays** : un anneau marque le centre, et la note précise qu'à cette échelle le périmètre ne peut pas y être représenté — la zone se lit sur la planche.
- Nouveau module `public/js/mise-au-net/perimetre.mjs` ; **axes corrigés au passage** : l'axonométrie d'une emprise vide tombait au 1 : 100 (elle reprend l'échelle du plan), et les espaces insécables de `toLocaleString` sont normalisées dans les libellés de zone.
- **11 tests de plus** (`test/mise-au-net.test.mjs` : 137), suite complète à **1 148 tests** ; vérifié au navigateur : rayon 600 → 300 recompose la planche en 1 : 2 500, *Grande emprise* refuse de mentir sur la couverture, recherche « Béjaïa » en échec `502` donne une emprise utilisable.

### Ajouté — « Mise au net » : maquette importée et PDF vectoriel à l'échelle

- **Import d'une maquette du projet (OBJ, GLB) et recalage.** Un maillage fait dans SketchUp, Rhino, Blender ou exporté de Revit en glTF se pose **dans** le site. L'échelle est **décidée**, jamais devinée : soit « 1 unité du fichier = X m », soit une **hauteur visée** en mètres (l'échelle est alors calculée sur la hauteur du modèle) — c'est cette dernière qui gagne quand les deux sont remplies. S'y ajoutent l'altitude de la base, la rotation autour de la verticale, le centre et un décalage fin. Le recalage ramène le modèle à son centre, le tourne, le met à l'échelle, puis le pose : dans cet ordre, pour qu'une rotation ne déplace pas la base. Nouveau module `public/js/mise-au-net/maquette-importee.mjs` (lecture OBJ par `parseObjText`, lecteur glTF 2.0 qui suit la hiérarchie des nœuds et les accessors indexés, mesures, recalage, empreinte, contrôle de vraisemblance — plafond 120 000 triangles).
- **Ce que la maquette devient** : silhouette remplie au **plan** (un seul tracé « nonzero », entrée dans la légende), triangles teintés en **axonométrie**, ligne « `ilot.obj · 1 unité = 1 m · base 619 m · 24 triangles` » au **cartouche** (l'échelle décidée est écrite sur la planche), contour par triangle au calque **`MAQUETTE`** du DXF, groupe `IMPORTE` dans l'OBJ, facettes dans le STL, **`IFCTRIANGULATEDFACESET`** dans l'IFC 4 (sommets dédoublonnés, une seule `IFCBUILDINGELEMENTPROXY`), entité `maquette_importee` en `MultiPolygon` dans le GeoJSON. Le projet `.json` enregistre **la décision** (nom, empreinte, unité, hauteur visée, altitude, rotation, décalages), pas le maillage ; au réimport du même fichier, les réglages se réappliquent et le panneau répond « maquette reconnue ».
- **PDF vectoriel à l'échelle**, en plus de l'impression navigateur : le bouton **PDF vectoriel (1 : N)** réécrit la planche SVG (déjà dessinée en millimètres papier) en opérateurs PDF, 1 unité = 1 mm = 72/25,4 pt. Une page au format exact (A4 → A0, portrait ou paysage), tracés et textes vectoriels, hachures en motifs PDF, accents en WinAnsi, aucune dépendance externe. Nouveau module `public/js/mise-au-net/pdf.mjs`, qui refuse de dessiner ce qu'il ne comprend pas : les éléments hors du sous-ensemble émis par la planche sont **listés dans le message d'export**. Mesures : plan A2 → 1 331 tracés, 16 textes, 707 Ko ; axonométrie → 13 223 tracés ; coupe → 37 textes.
- **Défaut corrigé au passage** : `parseGlb` et `glb-writer.mjs` écrivaient et attendaient `0x20544C46` comme magie d'en-tête — les octets `FLT `, et non `glTF`. Les GLB de ce dépôt étaient illisibles par Blender, three.js ou tout autre lecteur, et aucun GLB standard ne pouvait entrer. L'écriture utilise désormais la valeur du standard (`0x46546C67`), la lecture **accepte les deux**.
- Documentation `docs/MISE-AU-NET.md` (sections « La maquette du projet, importée » et « Le PDF vectoriel à l'échelle », tableau des exports, limites) ; **35 tests de plus** dans `test/mise-au-net.test.mjs` (125), suite complète à **1 136 tests**, `check-syntax` sur 257 fichiers.

### Ajouté — « Mise au net » : ce que la planche ne savait pas encore faire

Relevé comparatif avec **Mapsta** (https://mapsta.app/), navigation réelle dans
l'éditeur ; seuls les manques qui ont un sens en Algérie ont été repris.

- **Série A complète** : A4, A3, **A2, A1, A0**, en paysage comme en portrait. Le format ne change que le cadre — le dessin reste à l'échelle, et une planche plus grande dessine plus fin.
- **Échelles de parcelle** : **1 : 100**, 1 : 125, 1 : 150 et 1 : 200 rejoignent la liste (jusqu'ici 200 minimum).
- **Emprise rectangulaire** : en plus du cercle et du carré, un rectangle aux proportions du cadre de planche, inscrit dans le rayon récupéré. El Khroub en A3 passe de 1 : 5 000 à **1 : 2 500** sans nouvelle donnée. Nouvelles fonctions `insideRect`, `clipSegmentToRect`, `clipPolylineToRect`, `clipPolygonToRect` dans `geometry.mjs` (les fonctions « Square » y délèguent) ; `entitesTopo` d'`exports.mjs` accepte `shape: 'rect'` avec `hx`/`hy`, donc le DXF suit la même emprise.
- **Couche arbres** : sujets `natural=tree` et rangées échantillonnées tous les 7 m, plafond 4 000. Dessinés sur le plan (couronne + tronc, rayon borné 0,55–4,5 mm), extrudés en axonométrie, écrits au calque `ARBRES` du DXF (un POINT par sujet) et dans les groupes `ARBRES`/`ARBRE_TRONC` de l'OBJ et du STL. La demande d'extraction inclut désormais `trees` — sans cela la couche était vide par construction. Sur El Khroub la réponse reste **0 arbre** : OpenStreetMap n'en tague presque aucun en Algérie, et le panneau l'écrit ; contrôle sur un extrait réel du Jardin du Luxembourg : 840 arbres tagués → 1 535 sujets, 1 583 couronnes, 7 675 faces.
- **Équidistance des courbes imposée** : 1, 2, 5 ou 10 m, ou automatique — la valeur retenue est affichée.
- **Quadrants isométriques** NE / SE / SO / NO d'un clic, et **orbite à la souris** dans l'axonométrie (azimut à l'horizontale, hauteur de vue à la verticale) : le dessin pivote pendant le geste, la planche est recomposée au relâchement.
- **Panneau « Le site »** : latitude/longitude du centre et **altitude au centre** (interpolée dans la grille de terrain), nombre d'arbres.
- **Réimport d'un extrait brut** : la réponse de `POST /api/atelier/extract` (`{ lat, lon, radius, elements, terrain }`) est maintenant reconnue par l'import, en plus de l'écriture `{ site: … }`. Avant ce correctif, l'extrait qu'on venait de récupérer n'était pas réimportable.
- **Correctifs d'affichage** : `[hidden]` l'emporte désormais sur les règles de grille (les outils de l'axonométrie restaient visibles en vue plan) ; le calque `EMPRISE` est réellement écrit dans le DXF.
- Documentation `docs/MISE-AU-NET.md` (formes d'emprise, arbres, quadrants, limites) ; **73 tests hors ligne** dans `test/mise-au-net.test.mjs`, suite complète à **1 084 tests**.

### Ajouté — « Mise au net » : le soleil, les ombres, la rotation du plan

- **Soleil calculé**, pas un curseur : latitude du site + date + heure solaire, via `sunPosition()` d'`archi-rue.mjs` (aucun second moteur solaire). Par défaut 21 juin 10 h : à El Khroub **azimut 108°, hauteur 61°** ; le 21 décembre à 9 h, **137° / 17°** et des ombres quatre fois plus longues. Un forçage manuel reste possible et la planche écrit alors « soleil imposé ».
- **Ombres portées sur le plan** : un quadrilatère par arête, de l'arête haute à son ombre, plus l'emprise au sol — le tout dans **un seul tracé** à remplissage « nonzero » (les recouvrements fusionnent au lieu de s'assombrir), découpé à l'emprise, longueur `h / tan(hauteur)`. **Ombres sur l'axonométrie** aussi, posées sur le sol de chaque bâtiment, avec un éclairage des façades qui suit la direction du soleil (hauteur d'éclairage plancher à 30° pour rester lisible).
- Les faces d'ombre ne sortent **jamais** dans l'OBJ, le STL ni l'IFC.
- **Rotation du plan** (0–359°, sens horaire) : la rose des vents tourne avec le plan, l'échelle « auto » tient compte de la boîte englobante tournée (invariante pour un cercle), et le clic sur la planche (parcelle, axe de coupe) passe par l'inverse exact (`pointPapierVersLocal()`, testé en aller-retour). Le DXF, lui, reste au nord.
- Fichier projet : `rotation` et `soleil` (date, heure, azimut/hauteur imposés) sont écrits et relus.
- Nouveau module `public/js/mise-au-net/soleil.mjs` (jour de l'année, position, décalage et longueur d'ombre, vecteur d'éclairage, légende) ; **17 tests** de plus, `test/mise-au-net.test.mjs` passe à **90**, suite complète à **1 101 tests**.
- Limites écrites : sol supposé horizontal au pied de chaque bâtiment ; arbres et relief ne font pas d'ombre aux bâtiments.

### Reste à faire, dit franchement

- **IFC en entrée** et **Rhino `.3dm`** : hors de portée ou sans lecteur (voir `docs/MISE-AU-NET.md`). Un **maillage polyface DXF** (POLYLINE 64) et les **blocs** DXF ne sont pas encore lus.
- **Géoréférencement d'une maquette importée** : l'échelle et la position sont décidées par l'utilisateur ; rien ne les déduit d'un fichier.
- **Cadastre, orthophoto** : sans donnée disponible en Algérie (voir `docs/MISE-AU-NET.md`).

### Ajouté — « Mise au net » : la planche à l'échelle

- Nouvelle page `/mise-au-net.html`, reliée depuis la navigation de toutes les pages sous le nom **Mise au net** (et depuis Altiplan, dont elle prolonge le relevé). Elle ne refait ni la coupe ni la maquette 3D, qui restent dans l’Atelier topographique.
- Trois écritures graphiques sur la même emprise : **plan de site** (bâti, voirie, eau, végétation, courbes), **figure-fond** (bâti noir sur sol blanc), **Nolli** (bâti gris foncé, espaces publics blancs cernés), avec nord, échelle graphique, légende et cartouche.
- Composition **en millimètres de papier** (1 unité SVG = 1 mm) : A4 ou A3, paysage ou portrait, échelle « auto » — la plus précise des échelles courantes qui contient toute l’emprise — ou échelle imposée, avec mention explicite du cadrage partiel au cartouche et à l’écran.
- Parcelle dessinée à la main ; sa surface est calculée, portée au cartouche et reprise en étiquette dans le DXF.
- Exports : DXF R12 en mètres (calques BATI, VOIRIE, EAU, VERT, COURBES, PARCELLE), SVG, PNG 300 dpi calculé sur la largeur réelle de la planche, impression.
- Réutilisation assumée : `geometry.mjs` (projection locale, découpe à l’emprise), `engine.js` + `courbesDeNiveau` (courbes), `entitesTopo`/`dxf` d’`exports.mjs` (CAO), `osm-data.mjs` (normalisation OSM). Aucun second moteur de rendu ni second export DXF.
- L’exemple d’El Khroub fonctionne **hors ligne** ; « Récupérer ce site » interroge la route existante `POST /api/atelier/extract`. Un échec des miroirs Overpass est affiché tel quel et laisse l’exemple utilisable.
- **Choix du lieu sans réseau** : recherche parmi 8 334 localités d’Algérie (`public/data/communes-dz.json`, GeoNames CC BY 4.0 — nom, wilaya, population), insensible aux accents et aux apostrophes ; carte d’Algérie cliquable (`public/data/carte-algerie.json`, geoBoundaries CC BY 4.0) qui donne latitude, longitude et le nom de la localité la plus proche ; bouton « Ma position » (géolocalisation, accord du navigateur).
- **Import** : GeoJSON (le plus grand polygone devient la parcelle, un point ou une ligne devient le centre ; l’anneau fermé est rouvert), projet Mise au net (`.json`), extrait Altiplan (`{ site, elements, terrain }`, donc relief compris, sans réseau).
- **Vue axonométrie 3D** : bâti extrudé sur le modèle de terrain, projection axonométrique (azimut et hauteur réglables), ombrage par orientation, tri du peintre avec le sol trié à part, rose des vents orientée, planche à l’échelle avec cartouche. Les hauteurs absentes prennent la médiane du site et sont comptées comme estimées.
- **Vue coupe A–B** : profil du terrain, bâti traversé, cotes de distance et d’altitude, mini-plan de repérage, exagération verticale ×3 par défaut (réglable ×1 à ×5, réduite si elle ne tient pas dans la feuille) et **écrite sur la planche**. L’axe se trace sur le plan en deux clics.
- **Nouveaux exports** : OBJ (Rhino, Blender, SketchUp, ArchiCAD), STL, **IFC 4** (site géoréférencé, `IFCBUILDINGELEMENTPROXY` extrudée par bâtiment, unités SI, GUID stables), GeoJSON en WGS84 (bâti, parcelle, emprise), DXF de coupe, projet `.json`. L’IFC de l’exemple passe le validateur IfcOpenShell 0.9.0 **sans message** et ses géométries se reconstruisent.
- Documentation `docs/MISE-AU-NET.md` (vues, exports, limites) ; **46 tests hors ligne** (`test/mise-au-net.test.mjs`), suite complète à 1 057 tests.

### Ajouté — « Analyse architecturale » : un espace propre pour la rue

- Nouvelle page `/atelier-archi.html`, reliée depuis la navigation de toutes les pages sous le nom **Analyse architecturale**. Elle descend à l’échelle de la rue, là où l’analyse de site s’arrête au quartier.
- Relevé `rue.json` : lieu, orientation, largeur entre façades, bandes de sol, façade par façade (niveaux, rez-de-chaussée, hauteurs), gens et mobilier. Saisie au formulaire, import/export du fichier, conservation locale dans le navigateur.
- Moteur de calcul `public/js/archi-rue.mjs` : `normalizeSurvey`, `computeMetrics` (H/L, ciel vu de l’axe, parts d’usage), `sunPosition` (déclinaison et équation du temps), `litWidth`, `daylightStudy` (durées d’ensoleillement du sol), `demainScenario` (fosses d’arbres et passage libre jamais sous 1,80 m), `surveyWarnings`.
- Six planches SVG calculées en code et une planche A3, en 1080 × 1920 : plan des usages, profil en travers, front bâti déroulé, axonométrie à 30°, étude d’ombre aux solstices, avant/après. Téléchargement SVG et PNG 2160 × 3840, impression A3 pour le PDF.
- Chaque planche affiche ses hypothèses : hauteurs déduites marquées « ? », étages de 3,0 m annoncés, orientation non mesurée signalée, profondeur d’îlot déclarée forfaitaire. Aucune ressource externe, aucun générateur d’images, aucune donnée envoyée.
- Documentation `docs/ANALYSE-ARCHITECTURALE.md` : inventaire du dossier source, décisions d’intégration, ce qui n’est pas repris et pourquoi.
- 30 tests dédiés (863 au total), contrôle de syntaxe 202 fichiers sans échec.

### Ajouté — rotation et pause automatique des miroirs Overpass publics

- Rotation immédiate vers un autre miroir en cas de `429`, quota épuisé, surcharge `5xx`, délai dépassé, erreur réseau ou `remark` d'erreur; prise en compte de `Retry-After` et des en-têtes de quota disponibles.
- Pause temporaire par URL après erreur afin de ne pas retenter sans cesse le miroir occupé ou limité. Réponse `200` avec quota restant à zéro conservée pour l'analyse en cours, puis miroir évité aux requêtes suivantes.
- Si tous les miroirs sont en pause, aucun appel externe n'est relancé; les routes Overpass renvoient `Retry-After` et `retryAfter` quand le délai de reprise est connu.
- Même politique de rotation dans le relais serveur et l'essai gratuit exécuté directement par le navigateur. Le navigateur ne reçoit que les cinq miroirs publics. Le relais peut ajouter NextGIS et Overpass.ch seulement si leurs clés sont renseignées dans les variables serveur; aucun fournisseur payant ni basculement vers une offre payante n'est activé automatiquement.
- Les erreurs de syntaxe sont arrêtées sans consommer une requête sur chaque miroir; une réponse vide n'est pas présentée comme certaine si des miroirs sont indisponibles ou en pause.
- Le relais autorise jusqu'à 25 s par miroir, correspondant au délai demandé par la requête Overpass, et répartit équitablement le budget Vercel de 45 s entre les miroirs restants. Les échecs rapides laissent davantage de temps aux sources lentes; une réponse antérieure obtenue en 14,8 s peut désormais être reçue si le budget restant le permet, au lieu d'être systématiquement coupée à 8 s. Un test hors ligne vérifie ce cas.
- Tests hors ligne dédiés aux réponses `429`, aux quotas épuisés, aux réponses partielles `remark`, au basculement navigateur/serveur et à l'absence de répétition quand tous les miroirs sont en pause.

### Corrigé — diagnostic de disponibilité de l'authentification étudiante

- Sonde `SELECT 1` bornée (4 s ; cache de 15 s sur succès, 3 s sur échec) avant chaque route qui touche la base : une base injoignable est désormais détectée avant toute tentative d'envoi, réponse `503` avec `Retry-After` et journal `UT_AUTH_DB_UNAVAILABLE` limité à l'étape et au code (jamais l'URL, l'identifiant ni une adresse).
- Diagnostic intégré à `GET /api/status` : test SQL réel (`SELECT 1`) au lieu de la simple présence des variables. L'étape (`dns`, `tcp`, `tls`, `auth`, …) et le code d'échec ne sont exposés qu'en aperçu (`VERCEL_ENV=preview`, champ `auth.db`), la réponse restant minimale en production. Aucune fonction serverless supplémentaire : la limite de douze de l'offre Hobby est respectée.
- Classification des échecs sans SQLSTATE : la chaîne de causes (`cause`, 4 niveaux) est parcourue et un vocabulaire fermé dérivé du message remplace le `UNKNOWN` opaque — `SASL_PASSWORD_MISSING` (mot de passe absent de `FM_AUTH_DATABASE_URL`), `SASL_CHANNEL_BINDING`, `SASL_MECHANISM`, `SASL_SIGNATURE`, `SASL_ERROR`, `AUTH_FAILED`, `CONNECTION_TERMINATED`, `CLIENT_ERROR`, `TLS_ERROR` — le repli final devenant `UNKNOWN_<classe>` (ex. `UNKNOWN_TYPEERROR`). Le message brut n'est jamais renvoyé ni journalisé.
- Documentation du piège des variables Vercel liées à une branche : elles écrasent la variable d'aperçon du même nom sans effet sur les déploiements existants, ce qui peut rendre un aperçu inopérant alors qu'un autre branche fonctionne.
- Correction du conflit `ssl`/`sslmode` : un `sslmode=` déjà présent dans `FM_AUTH_DATABASE_URL` n'est plus superposé à un objet `ssl` contradictoire (brianc/node-postgres#3355), et `enableChannelBinding` reste conditionné à `pg` ≥ 8.14.
- 18 tests dédiés ; 658/660 au total sur Windows/Node 25, les 2 échecs résiduels de `licence-ui.test.mjs` étant préexistants (chemin de travail et bits de permissions 0600) et sans rapport avec l'authentification.

### Ajouté — couche OpenBuildingMap dans UrbaTrame

- Analyse facultative d’occupation bâtie, séparée des groupes OSM/Overpass : tuiles vectorielles publiques, rendu cartographique catégorisé, catégories inconnues explicites et synthèse de la part classée.
- Aperçu local du zoom et du nombre estimé de tuiles; aucune prédiction du nombre d’objets ou de la taille téléchargée.
- Attribution OBM/GFZ et OpenStreetMap dans les cartes et exports, référence ODbL 1.0 et limites documentées. La part classée n’est pas un taux de complétude; les empreintes ne sont pas des parcelles et l’absence de données renvoyées ne prouve pas l’absence de bâtiments.
- **453 tests hors ligne** et contrôle de syntaxe sans erreur.

### Ajouté — atelier topographique Altiplan intégré à UrbaTrame

- L’atelier est une section d’UrbaTrame, accessible depuis « Atelier topo ».
- Sélection de site et couches OSM, exports DXF/SVG/PNG, coupe, modèle OBJ/STL, UTM, aperçu 3D et ombres réglables.
- Routes `/api/atelier/*` sans compte ni quota ; les informations de contact OSM sont filtrées.
- Commande `npm run atelier:exporter` pour produire ensemble les dix livrables.
- **359 tests hors ligne** et contrôle de syntaxe sans erreur.

## [0.1.1] — 2026-10-12

Exports pour la CAO, et le rapport de rétro-ingénierie qui les a motivés.

### Ajouté — exports CAO

- **Panneau « Exports CAO »** (bouton du panneau de droite) : trois onglets —
  plan topographique DXF, coupe, modèle 3D — avec aperçu avant téléchargement,
  choix des calques, de l'équidistance, de la hauteur par défaut du bâti, du
  repère (local ou **UTM WGS 84**) et de l'axe de coupe (clic sur l'aperçu).
- **Plan topographique DXF** (`public/js/exports.mjs`) : **R12/AC1009** (la
  version la plus largement lue), mètres, huit calques — `COURBES` (altitude de
  la courbe en Z), `BATI` (**hauteur du bâtiment en Z**, emprises fermées, cours
  intérieures en anneaux), `VOIRIE`, `EAU`, `VERT`, `POI`, `EMPRISE`, `TEXTE`
  (cartouche : site, altitudes, équidistance, repère, sources). Les tracés sont
  **recadrés à l'emprise** (un tracé qui sort du site est coupé à la limite), les
  noms de POI sont facultatifs et translittérés (la R12 se lit en ANSI).
- **Coupe topographique** : deux points sur l'aperçu, profil échantillonné
  (161 points par kilomètre), altitude interpolée dans la grille, bâti traversé
  détecté par changement de signe de l'écart perpendiculaire de ses murs ;
  sortie SVG (profil coté) ou DXF (`TERRAIN`, `BATI`, `AXE`, `TEXTE`).
- **Modèle 3D** OBJ et STL : maillage du relief et bâti, groupes
  `TERRAIN`/`BATI`/`TOIT`, sommets en mètres, **altitudes vraies** (l'altitude de
  référence du relief est ajoutée), triangulation à normales unitaires.
- **`tools/exporter.mjs`** : les mêmes fichiers en ligne de commande, hors
  navigateur (`--quoi`, `--avec`, `--equi`, `--hauteur`, `--geolocate`,
  `--coupe`, `--sans-sol`).
- La scène 3D expose désormais sa géométrie : `pts3` (sommets en mètres locaux)
  sur chaque face, `terrainRef` (altitude du zéro local) et `grille` — c'est ce
  que lisent les exports.
- **51 tests** (281 hors ligne) : projection UTM comparée à des valeurs de
  référence, structure du DXF relue par un lecteur minimal (sections, tables,
  entités, `EOF`, polylignes, textes), recadrage à l'emprise, équidistance,
  fermeture des anneaux et cours intérieures, cohérence du profil (longueur,
  échantillonnage, bornes d'altitude, extrémités), bâti traversé, maillage,
  triangulation et normales du STL.

### Ajouté — rapport

- **`docs/reverse-topoexport.md`** : ce que fait le service TopoExport
  (cartes vectorielles, modèles 3D, coupes), son architecture, ses jeux de
  données et leur sélection, la forme de son `POST /compute`, ses formats et sa
  grille de prix — relevé sans compte, sur des ressources publiques. Ce qui en a
  été retenu est dans les exports ci-dessus ; ce qui a été écarté (DWG, RVT, SKP,
  IFC, LoD2, arbres « IA », comptes et quotas) est expliqué dans
  **`docs/EXPORTS.md`**.

### Notes

- Les exports sont produits par le moteur du projet, sans aucune dépendance :
  DXF, OBJ et STL sont du texte, écrit ici.
- Les fichiers ont été relus par des bibliothèques tierces (ezdxf 1.4.4,
  trimesh 5.1.1) en plus des tests : aucune erreur d'audit, aucune facette
  dégénérée.

## [0.1.0] — 2026-10-11

Première version utilisable : le moteur de plan, les 35 analyses et le parcours
de licence fonctionnent de bout en bout.

- **Fonctions Vercel durcies** : le corps déjà analysé par la plateforme
  (`req.body`) est pris en charge dans `readBody()`, le runtime partagé sort de
  `api/` (tout fichier de ce dossier est déployé comme une fonction), et le
  budget Overpass passe à 45 s sous Vercel — la fonction étant coupée à 60 s —
  pour répondre `MAP_SOURCE_UNAVAILABLE` au lieu d'expirer.

### Ajouté — vue 3D

- **Analyse « Volumes 3D »** : bâtiments extrudés, ombres portées selon l'heure
  du site, exportable en SVG/PNG comme les autres analyses.
- **Vue interactive** (bouton `3D` sur la fiche, ou `?vue3d=1`) : rotation,
  inclinaison, zoom à la molette, curseur d'heure, fiche d'un bâtiment au clic,
  fond de carte OpenStreetMap optionnel, export PNG et SVG.
- **Moteur maison** (`public/js/vue3d.js`, aucune dépendance) : position du
  soleil (éphéméride abrégée), caméra perspective avec découpage du plan proche,
  murs et toits triés par profondeur, ombres, désignation au clic, sortie SVG et
  canvas. Fonctions relevées sur osmbuildings.org (rapport dans
  `docs/reverse-osmbuildings.md`, mode d'emploi dans `docs/VUE3D.md`).
- **Deux sources de bâtiments** : Overpass via une requête composée par le
  serveur (nouvelle action `buildings`, même modèle de sûreté que `begin`) et,
  en option, les tuiles d'osmbuildings.org — toutes pourvues d'une hauteur.
- 42 tests supplémentaires (217 au total, hors ligne) : course du soleil dans
  les deux hémisphères, géométrie de la caméra (centre, cardinaux, plan proche),
  tri des faces, ombres (longueur, côté, absence la nuit), désignation au clic,
  lecture des deux formats, requête de bâtiments.

### Ajouté — la 3D tient compte du relief et des cours

- **Les volumes se posent sur le terrain** : l'altimétrie du projet (tuiles
  Terrarium, action `terrain`, jusqu'ici réservée aux analyses « relief »,
  « courbes de niveau » et « exposition ») est appliquée à la vue 3D. La grille
  est maillée en quadrilatères ombrés par la pente, prolongée au-delà de son
  emprise pour que le sol ne s'arrête pas net au bord du cadre ; voirie, eau et
  ombres suivent la pente. Le zéro du dessin est l'altitude du centre du site —
  sans ce recalage, un site à 630 m placerait toute la scène 630 m au-dessus de
  la caméra. Case *Relief* dans la vue interactive (acquise par défaut, une
  requête au premier affichage), amplitude annoncée dans la note de la planche
  (`sol 589–665 m`). `DEPS.volumes` demande désormais `buildings` **et**
  `terrain`.
- **Cours intérieures évidées** : les membres `inner` des relations OSM
  deviennent des **trous** du toit (chemin unique, remplissage « pair-impair »),
  rattachés à l'emprise qui les contient ; les murs de la cour sont dessinés avec
  la bonne orientation. Le centre qui décide du côté extérieur d'un mur est
  maintenant le centre de gravité de la surface (formule des lacets) : la
  moyenne des sommets se décalait vers le point de fermeture répété et pouvait
  tomber hors d'un anneau concave.
- **Tri par bâtiment** : les faces sont groupées par bâtiment, les groupes
  rangés du plus lointain au plus proche. Un toit lointain ne passe plus devant
  le mur d'un voisin proche, et le clic rend le bâtiment le plus proche sous le
  curseur.
- 13 tests supplémentaires (230 au total, hors ligne) : repère local du relief,
  débord du maillage et altitude du bord, assise du bâti sur la pente, indice de
  relief dans la note, taille de la cour à l'écran, toit évité, murs de cour,
  rattachement d'une cour à la bonne emprise, tri groupé, désignation du plus
  proche, rendu sur canvas.

### Ajouté

- **Période d'essai ouverte** (`FM_ACCESS=open`, le défaut) : toutes les
  analyses sont accessibles à tout le monde, sans licence, sans filigrane et
  sans quota. Le serveur annonce son mode dans `/api/status` (`access`) et le
  client s'y adapte seul — catalogue déverrouillé, badge « LIBRE », panneau
  « Tarifs » remplacé par une note d'accès libre, échec du serveur jamais
  bloquant (repli sur les miroirs publics dans le navigateur).
  `FM_ACCESS=licence` rétablit exactement le régime précédent (4 gratuites,
  Pro/Max sur code, quota, filigrane) : une variable, aucun code à changer.
  Voir `docs/ACCES.md`.

### Modifié

- **Repli entre miroirs Overpass** : la source cartographique publique tombe
  régulièrement (`504`). Quatre miroirs sont désormais essayés dans l'ordre
  (au lieu de deux), le dernier à avoir répondu passe en tête, le budget est
  partagé entre les essais pour rendre la main avant la coupure de 60 s de
  Vercel, et chaque échec est journalisé avec le miroir, l'erreur et la durée.
  Liste remplaçable par `FM_OVERPASS_ENDPOINTS` ; banc dédié hors ligne
  (`test/overpass.test.mjs`, 7 cas : 504, serveur muet, `remark` d'erreur,
  format de requête, repli du navigateur).

- **Exemple de carte 404 en ligne** : `.vercelignore` portait un motif `data`
  sans barre oblique initiale, qui excluait aussi `public/data/` du
  déploiement — donc le fichier d'exemple (`/data/sample-elkhroub.json`
  renvoyait 404). Tous les motifs sont désormais ancrés à la racine, vérifiés
  avec `git check-ignore`, et deux tests interdisent le retour du défaut.

### Corrigé

- **`vercel.json` refusé au build** (`Error: Function Runtimes must have a valid
  version`) : le champ `functions.runtime` n'accepte pas `nodejs22.x` — il
  attend un paquet de runtime communautaire (`@vercel/node@…`) et se laisse vide
  pour du Node.js. La version de Node vient de `engines.node` dans
  `package.json`. Le fichier est désormais validé contre le schéma officiel de
  Vercel, et le piège est documenté dans docs/VERCEL.md.

### Ajouté

- **Moteur de rendu** — 35 analyses rendues en SVG 240 × 268 (`wrap()`), six
  palettes, cartouche, rosace, légende adaptative, filigrane en mode essai.
- **Planificateur partagé** (`public/js/plan-2d.mjs`) — graphe de
  dépendances, plafonds de rayon, sélecteurs OverpassQL, fusion des lots ;
  utilisé par le navigateur et par le serveur.
- **Serveur** — `POST /analysis/2d` (check, begin, query, end, activate,
  terrain, climate), `POST /` (géocodage, parrainage), `GET /api/status`,
  fichiers statiques de `public/`.
- **Licences** — titres signés Ed25519 liés à l'identifiant d'appareil,
  vérifiés dans le navigateur par `crypto.subtle`, quatre codes de
  démonstration, clé privée conservée dans `data/keys.json` (0600).
- **Quota** — une génération en vol par IP, puis temps de refroidissement de
  20 s, avec `429` et en-tête `Retry-After`.
- **Sources** — Overpass (deux miroirs), Nominatim, NASA POWER (5 séries sur
  3 ans), tuiles d'altitude Terrarium (zoom 14/13/12) avec décodeur PNG écrit
  à la main.
- **Interface** — quatre panneaux, catalogue groupé par palier, mini-carte,
  exports SVG/PNG, impression de planche A3, interface FR/EN, paramètres
  d'URL (`lang`, `free`, `sample`, `q`, `upgrade`).
- **Exemple embarqué** — El Khroub 600 m (élément OSM, relief, climat) :
  l'application fonctionne sans réseau.
- **Outils** — `tools/capture-sample.mjs` (recapture l'exemple depuis les
  sources réelles), `tools/render-svg.mjs` (rendu hors navigateur),
  `tools/check-syntax.mjs`, `tools/run-tests.mjs`.
- **Bancs d’essai** — 135 tests hors ligne (139 avec `test:net`) : rendu des 35 analyses et de leurs palettes,
  planificateur, licences, API HTTP, décodeur PNG, projection Mercator.

### Corrigé

Dix défauts trouvés pendant la mise au point — détail dans
[docs/JOURNAL-DEV.md](docs/JOURNAL-DEV.md) :

- les données d'un lot écrasaient celles du lot précédent à la normalisation ;
- le lot « points » partait avec une requête vide quand une analyse dépendait
  des POI sans avoir de sélecteurs propres ;
- une réponse Overpass vide mais accompagnée d'un `remark` d'erreur passait
  pour un résultat ;
- `terrain` et `climate` étaient appelés avec un identifiant d'appareil fictif
  et refusés par le serveur ;
- le cumul de précipitations était triplé (totaux journaliers sommés sur 3 ans) ;
- légendes qui se chevauchaient, rose des orientations difforme, trame
  altimétrique hors cadre, thème solaire illisible, bouton de restauration
  inopérant.

### Ajouté

- **Déploiement serverless** — trois fonctions dans `api/` (analyse, état,
  utilitaires), un `vercel.json` (dossier de sortie `public`, réécriture de
  `/analysis/2d`) et un mode de session **sans état** :
  le jeton renvoyé à l'activation est le titre signé, que le serveur revérifie
  avec sa clé publique. Permet de faire tourner l'application sans disque ni
  base, avec deux limites documentées (pas de révocation, quota par instance).
- `server/runtime.mjs` : un seul endroit décide où vit l'état (`node` ou
  `vercel`), partagé par le serveur et les fonctions.
- `FM_SIGNING_KEY` (clé de signature par variable d'environnement) et
  `FM_CODES` (catalogue de licences en JSON).
- `npm run genere-cle` : génère la paire de clés, l'écrit ou l'affiche pour la
  coller dans une variable d'environnement.
- 18 tests supplémentaires (153 hors ligne, 157 avec les sources réelles) :
  sessions sans état, jeton falsifié ou expiré, fonctions serverless appelées
  directement, en-têtes CORS, méthodes refusées.
- `docs/VERCEL.md` : ce qui fonctionne en ligne, ce qui change, mise en place,
  vérifications et chemin pour lever les limites.

### Modifié

- **Nom du projet : Freemap.** Le filigrane des cartes d'essai, les noms de
  fichiers exportés (`freemap-<analyse>.svg`), les identifiants internes
  (`FMEngine`, `FMCatalog`, `FMRender`), les préfixes de stockage local (`fm_`)
  et les variables d'environnement (`FM_DATA_DIR`, `FM_PUBLIC_DIR`, `FM_HOST`,
  `FM_NET`) suivent ce nom. Le module partagé `mtn-2d-plan.mjs` devient
  `public/js/plan-2d.mjs`.
- La signature envoyée à OpenStreetMap porte désormais l'adresse du dépôt et
  une adresse de contact.
- Fichier `LICENSE` ramené au texte MIT seul (GitHub n'identifiait pas la
  licence à cause du paragraphe ajouté à la fin) ; la note sur les licences des
  données est déplacée dans `NOTICE`.

### Notes

- 9 analyses sur 44 restent déclarées au catalogue sans rendu (`impl:false`,
  badge « v0.2 ») : planches composées, vent, réseau radial.
- L'enregistrement des licences vit en mémoire : un redémarrage invalide les
  jetons de session (les titres signés, eux, restent valables).

[0.1.1]: https://github.com/freemind25/UrbaTrame/releases/tag/v0.1.1
[0.1.0]: https://github.com/freemind25/UrbaTrame/releases/tag/v0.1.0
