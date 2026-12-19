/* Cadrage communal : du pays à la commune, de la commune au quartier.

   Le défaut corrigé ici est un défaut d'**ordre** : la page demandait un point
   (recherche, clic sur la carte, coordonnées) puis posait un cercle de 600 m
   autour, sans jamais montrer la ville. On ne pouvait donc pas « commencer par
   le périmètre global de la commune » avant de choisir un quartier.

   Ces fonctions sont pures : un jeu de contours (GADM niveau 2, simplifié,
   `public/data/communes-dz-limites.json`) et un point en entrée, une commune et
   une liste de quartiers en sortie. Aucune ne dessine : le dessin reste dans
   `page.mjs`.
*/

const D2R = Math.PI / 180;
const R_TERRE = 6371008.8;

/** Distance en mètres entre deux points WGS84 (grand cercle). */
export function distanceM(aLat, aLon, bLat, bLon) {
  const dLat = (bLat - aLat) * D2R;
  const dLon = (bLon - aLon) * D2R;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(aLat * D2R) * Math.cos(bLat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R_TERRE * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Aire approchée d'un anneau aplati [lon, lat, lon, lat…] (m²). */
export function aireAnneau(plat) {
  const n = plat.length / 2;
  if (n < 3) return 0;
  let lat0 = 0;
  for (let i = 0; i < n; i++) lat0 += plat[i * 2 + 1];
  lat0 /= n;
  const kx = D2R * R_TERRE * Math.cos(lat0 * D2R), ky = D2R * R_TERRE;
  let s = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += (plat[i * 2] * kx) * (plat[j * 2 + 1] * ky) - (plat[j * 2] * kx) * (plat[i * 2 + 1] * ky);
  }
  return Math.abs(s / 2);
}

/** Le point est-il dans l'anneau aplati ? (lancer de rayon, cas limite inclus) */
export function pointDansAnneau(lon, lat, plat) {
  const n = plat.length / 2;
  if (n < 3) return false;
  let dedans = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = plat[i * 2], yi = plat[i * 2 + 1];
    const xj = plat[j * 2], yj = plat[j * 2 + 1];
    if ((yi > lat) !== (yj > lat)
      && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}

const dansBoite = (lon, lat, b, marge = 0) =>
  lon >= b[0] - marge && lon <= b[2] + marge && lat >= b[1] - marge && lat <= b[3] + marge;

/** Centre approché d'une commune : barycentre des bbox des anneaux (suffisant
 *  pour trier des quartiers et pour retomber sur la commune la plus proche). */
export function centreCommune(commune) {
  const b = commune?.b;
  if (!b) return null;
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

/**
 * La commune qui contient le point. À défaut (point en mer, en dehors du jeu de
 * contours, ou sur une limite mal saisie), la commune la plus proche dont le
 * contour est à moins de `portee` kilomètres — et on le dit (`exact: false`).
 *
 * @param {Array} communes liste `{n, w, a, b, r}`
 * @param {number} lat
 * @param {number} lon
 * @param {{portee?:number}} [o] portée du repli, en km (défaut 30)
 * @returns {{commune:object, exact:boolean, distanceKm:number}|null}
 */
export function communeDe(communes, lat, lon, { portee = 30 } = {}) {
  if (!Array.isArray(communes) || !communes.length) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const candidats = communes.filter(c => c?.b && dansBoite(lon, lat, c.b));
  for (const c of candidats) {
    for (const ring of c.r || []) {
      if (pointDansAnneau(lon, lat, ring)) return { commune: c, exact: true, distanceKm: 0 };
    }
  }
  let meilleur = null;
  for (const c of communes) {
    if (!c?.b) continue;
    /* on mesure au bbox : borne supérieure de la vraie distance, suffisante
       pour choisir, et annoncée comme telle */
    const dLon = Math.max(c.b[0] - lon, 0, lon - c.b[2]);
    const dLat = Math.max(c.b[1] - lat, 0, lat - c.b[3]);
    const d = distanceM(lat, lon, lat + dLat, lon + dLon);
    if (!meilleur || d < meilleur.d) meilleur = { commune: c, d };
  }
  if (!meilleur || meilleur.d > portee * 1000) return null;
  return { commune: meilleur.commune, exact: false, distanceKm: meilleur.d / 1000 };
}

/**
 * Les quartiers candidats dans une commune : les localités du répertoire
 * GeoNames qui tombent **dans** son contour. C'est ce qu'on peut affirmer sans
 * réseau — « localités connues dans la commune », pas « quartiers officiels ».
 *
 * @param {Array} lieux entrées `[nom, wilaya, lat, lon, population?, chefLieu?]`
 * @param {object} commune
 * @param {{limite?:number, exclure?:number}} [o] `exclure` : distance (m) en
 *        dessous de laquelle une localité est considérée comme le chef-lieu
 *        déjà choisi et n'est pas proposée comme quartier
 */
export function quartiersDansCommune(lieux, commune, { limite = 24, exclure = 0 } = {}) {
  if (!commune?.b || !Array.isArray(lieux)) return [];
  const out = [];
  for (const l of lieux) {
    if (!Array.isArray(l) || l.length < 4) continue;
    const [, , lat, lon] = l;
    if (!dansBoite(lon, lat, commune.b)) continue;
    let dedans = false;
    for (const ring of commune.r || []) {
      if (pointDansAnneau(lon, lat, ring)) { dedans = true; break; }
    }
    if (!dedans) continue;
    const centre = centreCommune(commune);
    const d = distanceM(lat, lon, centre[1], centre[0]);
    if (exclure && d < exclure) continue;
    out.push({ nom: l[0], wilaya: l[1], lat, lon, population: Number(l[4]) || 0, chefLieu: l[5] === 1, distanceM: d });
  }
  out.sort((a, b) => b.population - a.population || a.nom.localeCompare(b.nom, 'fr'));
  return out.slice(0, limite);
}

/**
 * Fenêtre (viewBox SVG) qui contient un contour, avec marge. Sert à « cadrer la
 * commune » sur la carte : c'est ce qui manquait pour voir la ville entière.
 * @param {object} carte projection de la carte (`projeterSurCarte`)
 * @param {Array<Array<number>>} anneaux anneaux aplatis
 * @param {(carte:object, lat:number, lon:number)=>[number,number]} projeter
 */
export function cadrageCommune(carte, anneaux, projeter, marge = 0.12) {
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
  for (const ring of anneaux || []) {
    for (let i = 0; i < ring.length; i += 2) {
      const [x, y] = projeter(carte, ring[i + 1], ring[i]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < xMin) xMin = x;
      if (y < yMin) yMin = y;
      if (x > xMax) xMax = x;
      if (y > yMax) yMax = y;
    }
  }
  if (!Number.isFinite(xMin)) return null;
  const l = Math.max(1, xMax - xMin), h = Math.max(1, yMax - yMin);
  const mx = l * marge, my = h * marge;
  return { x: xMin - mx, y: yMin - my, w: l + 2 * mx, h: h + 2 * my };
}

/** Rayon (m) qui contient une commune : sert à dire ce que la zone d'étude ne
 *  peut pas couvrir, plutôt qu'à laisser croire qu'elle la couvre. */
export function rayonDeCommune(commune) {
  const b = commune?.b;
  if (!b) return null;
  const demi = Math.max(
    distanceM((b[1] + b[3]) / 2, b[0], (b[1] + b[3]) / 2, b[2]) / 2,
    distanceM(b[1], (b[0] + b[2]) / 2, b[3], (b[0] + b[2]) / 2) / 2
  );
  return Math.round(demi);
}
