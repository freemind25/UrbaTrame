# Mise au net — la planche à l'échelle

**La Mise au net est une section intégrée à UrbaTrame**, ouverte par le bouton
**« Mise au net »** de la navigation ou directement à `/mise-au-net.html`. Ce
n'est pas une application séparée : elle lit les mêmes données qu'Altiplan
(OpenStreetMap + modèle de terrain) et réutilise sa géométrie et son écriture
DXF.

## À quoi elle sert

Altiplan produit un relevé : plan topographique, coupe, maquette. La Mise au net
produit **le dessin** : une planche à l'échelle du papier, avec une écriture
graphique choisie, un cartouche et une parcelle cotée — ce que l'étudiant
affiche au mur et sur quoi il poursuit son projet.

| Question d'atelier | Réponse dans la Mise au net |
|---|---|
| « Quelle figure fait ce quartier ? » | écriture **figure-fond** : bâti noir sur sol blanc |
| « Où sont les espaces publics ? » | écriture **Nolli** : bâti gris foncé, vides blancs cernés |
| « Que voit-on de la rue, du sol, du relief ? » | écriture **plan de site** : bâti, voirie, eau, végétation, courbes |
| « Quelle surface pour ma parcelle ? » | parcelle dessinée à la main, surface calculée et portée au cartouche |
| « Comment continuer en CAO ? » | DXF R12 en mètres, calques BATI / VOIRIE / EAU / VERT / COURBES / PARCELLE |

## Le parcours

1. **Le site** — « Charger l'exemple · El Khroub » fonctionne **hors ligne**
   (jeu de données embarqué, 1 577 objets OSM et une grille d'altitudes).
   « Récupérer ce site » interroge la route déjà utilisée par Altiplan,
   `POST /api/atelier/extract`, avec le rayon et la forme choisis.
   Si les miroirs OpenStreetMap répondent mal — un 502 est déjà arrivé en essai —
   la page l'écrit et l'exemple local reste utilisable ; rien n'est perdu.
2. **L'écriture** — trois écritures, six couches activables, altitudes sur les
   courbes, format A4/A3, orientation, échelle.
3. **La parcelle** — « Dessiner sur la planche », quatre clics et plus : la
   surface s'affiche en m² et suit dans le cartouche comme dans le DXF.
4. **Le cartouche** — titre, lieu, auteur, groupe.
5. **Exporter** — DXF (CAO), SVG, PNG 300 dpi, impression / PDF.

## L'échelle

La planche est composée **en millimètres de papier** : 1 unité SVG = 1 mm, donc
le dessin est déjà à l'échelle demandée et le fichier imprimé est juste.

- **« auto »** retient la plus précise des échelles courantes (200, 250, 500,
  750, 1 000, 1 250, 1 500, 2 000, 2 500, 3 000, 4 000, 5 000, 10 000) qui
  contient toute l'emprise. Pour 1 200 m sur un A3 paysage : **1 : 5 000**.
- Une échelle imposée peut ne couvrir qu'une partie du site : la page l'écrit
  alors noir sur blanc (« cadrage partiel : 198 × 137 m dessinés sur une
  emprise de 1 200 m ») et le cartouche porte l'échelle réellement utilisée.

## Ce qui est réutilisé, et ce qui est nouveau

| Élément | Origine |
|---|---|
| géométrie (projection locale, découpe à l'emprise) | `public/js/atelier/geometry.mjs` |
| courbes de niveau (marching squares) | `public/js/atelier/engine.js` + `courbesDeNiveau` d'`exports.mjs` |
| entités du plan et écriture DXF R12 | `public/js/atelier/exports.mjs` (`entitesTopo`, `dxf`) |
| normalisation OSM | `public/js/atelier/osm-data.mjs` |
| **composition de la planche** (mm papier, 3 écritures) | `public/js/mise-au-net/planche.mjs` — nouveau |
| **parcelle cotée** | `planche.mjs` + `export-dxf.mjs` — nouveau |
| **échelle papier automatique** | `planche.mjs` — nouveau |

La coupe et la maquette 3D ne sont **pas** dupliquées : elles restent dans
l'Atelier topographique.

## Fichiers

- `public/mise-au-net.html`, `public/mise-au-net.css` — la page ;
- `public/js/mise-au-net/planche.mjs` — composition (aucun accès au DOM, testable en Node) ;
- `public/js/mise-au-net/export-dxf.mjs` — DXF de la planche ;
- `public/js/mise-au-net/page.mjs` — câblage de l'interface ;
- `test/mise-au-net.test.mjs` — 14 tests hors ligne.

```bash
node --test test/mise-au-net.test.mjs
```

## Limites, écrites sur la planche

- Les fonds sont **non officiels** : OpenStreetMap (ODbL) et un modèle de
  terrain ; le cartouche le rappelle.
- **La parcelle dessinée n'a aucune valeur juridique** : elle ne remplace ni un
  extrait cadastral ni un levé de géomètre. UrbaTrame ne crée pas de limite
  foncière.
- Les **hauteurs** ne sont renseignées que pour une partie du bâti (140 des
  1 036 bâtiments de l'exemple) : les volumes restent indicatifs.
- Le relief est un **modèle**, pas un levé ; l'équidistance des courbes est
  calculée sur l'amplitude et affichée.

## Déploiement

En local, `POST /api/atelier/extract` interroge les miroirs OpenStreetMap. Sur un
déploiement où l'authentification étudiante est active (`FM_STUDENT_AUTH=required`),
la même route répond `503 STUDENT_AUTH_UNAVAILABLE` sans session : la page le dit
en clair et propose l'exemple local plutôt qu'un code d'erreur brut. L'exemple et
la composition de la planche fonctionnent, eux, sans aucun appel réseau.
