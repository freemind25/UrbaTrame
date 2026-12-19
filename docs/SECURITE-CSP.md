# Politique de sécurité du contenu (CSP)

État : **posée et vérifiée** sur les dix pages du site, serveur local et
déploiement Vercel. Elle applique le constat **UT-SEC-04** de
`AUDIT-URBATRAME-2026-10-18.md` (« en-têtes de sécurité de navigateur
incomplets »), avec une différence assumée sur la méthode : l'audit proposait
une phase `Content-Security-Policy-Report-Only`, puis un passage en bloquant.
La politique a été **mesurée d'abord** (inventaire par greps, puis console de
chaque page), ce qui a permis de la poser directement en **bloquant** — aucun
rapport n'aurait rien appris de plus.

## Où elle est écrite

Une seule source : **`server/security-headers.mjs`** (constante `CSP`).

| Usage | Application |
|---|---|
| Serveur Node (local et autonome) | `server/http.mjs` pose les en-têtes sur les fichiers statiques **et** les réponses JSON |
| Déploiement Vercel | bloc `headers` de `vercel.json`, recopié à la main (Vercel ne lit pas de module ES) |

Cette recopie est le point faible : `test/security-headers.test.mjs` (6 tests)
compare **caractère par caractère** la politique de `vercel.json` à celle du
module, et vérifie que les garde-fous n'ont pas été retirés au détour d'un
« ça bloque, ajoute une exception ».

## La politique

```
default-src 'self';
script-src 'self' 'wasm-unsafe-eval' https://vercel.live;
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org
        https://server.arcgisonline.com https://tile.opentopomap.org https://gadm.org
        https://titiler.opengeohub.org https://vectortiles.openbuildingmap.org;
font-src 'self' data:;
connect-src 'self' https: wss: http://localhost:* blob: data:;
worker-src 'self' blob:; child-src 'self' blob:; frame-src 'self' https://vercel.live;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'
```

En-têtes joints : `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`,
`Permissions-Policy` (géolocalisation pour le site seul, caméra/micro/paiement/
USB/série/HID coupés), `X-Frame-Options: SAMEORIGIN` — et, **sur Vercel
uniquement**, `Strict-Transport-Security: max-age=31536000; includeSubDomains`
(il n'a de sens qu'en HTTPS).

## Ce qui a été mesuré, page par page

**Inventaire statique** (greps sur `public/`) :

| Constat | Mesure |
|---|---|
| `<script>` en ligne dans les pages | **0** sur les 10 pages |
| gestionnaires `on*=` dans le HTML | **0** |
| `eval(` / `new Function(` dans le code du projet | **0** |
| scripts créés à l'exécution | 3, tous en **same-origin** (`/vendor/sql.js/sql-wasm-browser.js`, `/js/vue3d.js`) |
| `new Worker` | 1, module same-origin (`polygon-overlay-worker.mjs`) |
| images fournies par l'utilisateur | toujours par `blob:` ou `data:` (photo d'atelier, aperçus, exports) |
| polices externes | **0** (aucun `@font-face`, aucun `fonts.googleapis`) |
| `<style>` en ligne et attributs `style=` | présents partout → `style-src 'unsafe-inline'` **nécessaire** |

**Vérification à la console** (Playwright, Chromium, serveur local, CSP
bloquante) : les 10 pages chargées puis attendues 6 s —
**0 violation CSP, 0 requête échouée** sur chacune.

**Sonde active** sur `mise-au-net.html` (les cas que le chargement passif ne
couvre pas) :

| Épreuve | Résultat |
|---|---|
| script classique same-origin (chemin SQLite) | `chargé` |
| instantiation WASM sql.js + `SELECT 42` | `ok 42` → `'wasm-unsafe-eval'` suffit, pas besoin de `'unsafe-eval'` |
| `new Worker(..., {type:'module'})` same-origin | `créé` |
| tuile `https://tile.openstreetmap.org/…` | `chargée` |
| image vers un hôte non autorisé (`exemple.invalid`) | **`BLOQUÉE`** — la politique fait son travail |
| `fetch('/mise-au-net.html')` | `ok` |
| `fetch(blob:…)` (relecture d'un export) | `ok` après ajout de `blob:` à `connect-src` |

Deux réglages ont été **ajoutés après mesure**, et non par précaution :
`blob:` et `data:` dans `connect-src` (sans quoi relire son propre export par
`fetch` échoue — vérifié : « Connecting to `blob:…` violates… »), et
`https://vercel.live` pour l'outil de commentaires des aperçus Vercel, qui
injecte son script et son iframe dans la page.

**Vérification sur l'aperçu Vercel** (déploiement de la branche
`feat/mise-au-net-lot4-dxf-gltf-calage`, en-têtes servis par Vercel) :

| Épreuve | Résultat |
|---|---|
| en-têtes présents | `content-security-policy`, `permissions-policy`, `referrer-policy`, `strict-transport-security`, `x-frame-options` |
| 10 pages chargées puis attendues 6 s | **0 violation CSP, 0 requête échouée** |
| parcours Mise au net sous CSP | glTF texte → 12 triangles · DXF → 1 face 3D + 1 contour extrudé à 9 m · calage dans la parcelle → 105,6 × 30,2 m · **PDF A3 écrit (1 345 tracés, 23 textes)** · 0 `pageerror` |
| outil de commentaires Vercel | **autorisé mais non observé** : le script `vercel.live` n'est injecté que pour une session identifiée Vercel, ce que n'est pas une session Playwright anonyme. La permission est là pour l'usage réel ; elle n'a pas pu être exercée ici. |

## Ce qu'elle ne fait pas, et pourquoi c'est écrit

- **`connect-src` laisse passer `https:` et `wss:`.** C'est une décision : l'atelier
  S5 accepte un **endpoint LLM saisi par l'utilisateur** (et un routeur local en
  `http://localhost:*`), et les miroirs Overpass changent sans redéploiement. Une
  liste fermée casserait une fonction documentée ; la contrainte réelle porte sur
  ce qui **exécute du code** (scripts, objets, `<base>`, cadrage).
- **`style-src 'unsafe-inline'`** : la planche et les SVG posent des attributs
  `style=` par centaines. Le risque d'un style injecté est visuel, pas exécutif.
- **Le réseau du bac à sable est fermé**, donc la tuile OSM a été vérifiée
  *autorisée* par la politique mais pas *servie* par le réseau ; le chargement
  réel des tuiles reste à confirmer sur le déploiement.
- Une CSP ne protège pas d'un script **même origine** : elle ferme l'injection en
  ligne, les objets embarqués, le détournement de `<base>` et le cadrage — ce que
  l'audit visait.

## Vérifier après un changement

```bash
node --test test/security-headers.test.mjs   # cohérence module ↔ vercel.json + garde-fous
curl -sI http://127.0.0.1:4173/mise-au-net.html | grep -i content-security
```

Et, à la console du navigateur, page par page : toute ligne
« Refused to … » signale une ressource à autoriser **ou** un code à corriger.
