/* En-têtes de sécurité du site — une seule source, deux usages.
   `server/http.mjs` les pose sur chaque réponse statique (serveur local et
   serveur Node autonome) ; `vercel.json` porte les mêmes valeurs pour le
   déploiement. `test/security-headers.test.mjs` vérifie que les deux textes
   sont identiques : recopier la politique à la main est acceptable, la laisser
   diverger ne l'est pas.

   La politique est écrite à partir de ce que le dépôt charge réellement
   (inventaire fait par greps sur `public/` et vérifié à la console par
   et vérifié à la console, page par page — mesures consignées dans
   `docs/SECURITE-CSP.md`) :

   - **scripts** : aucun `<script>` en ligne dans les dix pages, aucun
     `on*=` dans le HTML, aucun `eval` ni `new Function` dans le code du
     projet — d'où `'self'` seul, sans `'unsafe-inline'` ni `'unsafe-eval'`.
     `'wasm-unsafe-eval'` est nécessaire à SQLite/WASM (`vendor/sql.js`) et à
     Terrio ; c'est une permission d'instancier un binaire WebAssembly, pas
     d'exécuter du JavaScript arbitraire. `https://vercel.live` sert l'outil de
     commentaires des aperçus Vercel, qui injecte son script dans la page.
   - **styles** : `'unsafe-inline'` reste nécessaire — les pages et une bonne
     part du rendu (planche, SVG) posent des attributs `style=`. Le risque
     d'un style injecté est visuel, pas exécutif.
   - **images** : `data:` et `blob:` pour les exports PNG et les aperçus
     locaux, plus les fonds raster ouverts réellement appelés (OSM, Esri,
     OpenTopoMap, GADM, titiler OpenGeoHub, tuiles vectorielles OBM).
   - **connexions** : `blob:` et `data:` en plus (l'application relit ses
     propres exports et aperçus par `fetch`), et `https:`/`wss:` restent ouverts. C'est une décision,
     pas un oubli : l'atelier S5 accepte un **endpoint LLM saisi par
     l'utilisateur** (et un routeur local en `http://localhost:*)`, et les
     miroirs Overpass changent sans redéploiement. La contrainte du lot porte
     donc sur ce qui exécute du code (scripts, objets, `<base>`, cadrage), pas
     sur la liste des serveurs de données.
*/
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://vercel.live",
  "style-src 'self' 'unsafe-inline'",
  'img-src \'self\' data: blob: https://tile.openstreetmap.org https://*.tile.openstreetmap.org '
    + 'https://server.arcgisonline.com https://tile.opentopomap.org https://gadm.org '
    + 'https://titiler.opengeohub.org https://vectortiles.openbuildingmap.org',
  "font-src 'self' data:",
  "connect-src 'self' https: wss: http://localhost:* blob: data:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'self' https://vercel.live",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

/* En-têtes posés à l'identique par les deux serveurs. HSTS n'est pas ici : il
   n'a de sens qu'en HTTPS, donc il est déclaré seulement dans `vercel.json`. */
export const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: CSP },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'geolocation=(self), camera=(), microphone=(), payment=(), usb=(), serial=(), hid=()'
  },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' }
];

/* Déclaré dans `vercel.json` seulement (voir plus haut). */
export const HSTS = 'max-age=31536000; includeSubDomains';

export const securityHeaders = () => Object.fromEntries(SECURITY_HEADERS.map(h => [h.key, h.value]));
