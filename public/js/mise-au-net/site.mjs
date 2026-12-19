/* Mise au net · choisir le lieu, importer un dessin
   ─────────────────────────────────────────────────────────────────────────
   Trois façons de fixer le site sans dépendre d'un service en ligne :

     · le répertoire des localités (`/data/communes-dz.json`, GeoNames) avec
       recherche insensible aux accents — on tape « bejaia », on obtient Béjaïa ;
     · la carte d'Algérie (`/data/carte-algerie.json`, geoBoundaries) où un
       clic donne latitude et longitude ;
     · les coordonnées saisies à la main, comme avant.

   Et deux façons d'entrer un dessin déjà fait :

     · un GeoJSON (parcelle relevée sur QGIS, extrait de cadastre, contour
       dessiné dans Google Earth) — converti en mètres locaux ;
     · un projet UrbaTrame (.json) ou un extrait Altiplan, pour reprendre un
       travail commencé ailleurs.

   Ce module ne touche pas au DOM : la page l'appelle, les tests Node aussi. */

import { toLocal } from '../atelier/geometry.mjs';

export const D2R = Math.PI / 180;
export const M_LAT = 111320;

/* Accents, apostrophes et majuscules ne doivent pas empêcher de trouver un
   lieu : « ain temouchent » doit sortir Aïn Témouchent. */
export function sansAccent(valeur) {
  return String(valeur ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'`ʻʼ]/g, ' ')
    .replace(/[-_/.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* Score d'un lieu pour une requête : 0 = à écarter.
   100 nom identique · 80 nom commençant par la requête · 60 un mot qui
   commence par la requête · 40 nom contenant la requête · 20 wilaya seule. */
function scoreLieu(entree, requete) {
  const [nom, wilaya] = entree;
  const n = sansAccent(nom), w = sansAccent(wilaya);
  if (!requete) return 0;
  if (n === requete) return 100;
  if (n.startsWith(requete)) return 80;
  if (n.split(' ').some(mot => mot.startsWith(requete))) return 60;
  if (n.includes(requete)) return 40;
  if (w.startsWith(requete)) return 20;
  return 0;
}

/**
 * Cherche des localités dans le répertoire.
 * @param {Array} lieux  entrées [nom, wilaya, lat, lon, population?, chefLieu?]
 * @param {string} requete texte saisi
 * @param {number} limite nombre de résultats
 * @returns {Array<{nom,wilaya,lat,lon,population,chefLieu}>}
 */
export function chercherLieux(lieux, requete, limite = 10) {
  const q = sansAccent(requete);
  if (q.length < 2) return [];
  const out = [];
  for (const e of Array.isArray(lieux) ? lieux : []) {
    if (!Array.isArray(e) || e.length < 4) continue;
    const score = scoreLieu(e, q);
    if (!score) continue;
    const population = Number(e[4]) || 0;
    out.push({
      nom: e[0], wilaya: e[1] || '', lat: Number(e[2]), lon: Number(e[3]),
      population, chefLieu: e[5] === 1,
      /* Un chef-lieu ou une ville peuplée passe devant un hameau homonyme. */
      rang: score * 1000 + Math.min(999, Math.log10(population + 1) * 120) + (e[5] === 1 ? 150 : 0)
    });
  }
  out.sort((a, b) => b.rang - a.rang || a.nom.localeCompare(b.nom, 'fr'));
  return out.slice(0, Math.max(1, limite));
}

/* Localité la plus proche d'un point — sert de nom provisoire après un clic
   sur la carte, pour que le cartouche ne reste pas muet. */
export function plusProche(lieux, lat, lon) {
  let meilleur = null, dmin = Infinity;
  const cos = Math.cos((Number(lat) || 0) * D2R);
  for (const e of Array.isArray(lieux) ? lieux : []) {
    if (!Array.isArray(e) || e.length < 4) continue;
    const dy = (Number(e[2]) - lat) * M_LAT;
    const dx = (Number(e[3]) - lon) * M_LAT * cos;
    const d = Math.hypot(dx, dy);
    if (d < dmin) { dmin = d; meilleur = e; }
  }
  return meilleur
    ? { nom: meilleur[0], wilaya: meilleur[1] || '', lat: Number(meilleur[2]), lon: Number(meilleur[3]), distance: dmin }
    : null;
}

/* ─────────────────────── carte d'Algérie : clic → coordonnées ─────────────────────── */

/* La carte est une projection équirectangulaire simple, resserrée en longitude
   par le cosinus d'une latitude moyenne — assez juste pour situer une ville,
   pas pour lever un plan. */
export function projeterSurCarte(carte, lat, lon) {
  if (!carte) return null;
  const cos = Number(carte.cos) || Math.cos(28 * D2R);
  return [
    Number(carte.ox) + (lon * cos - Number(carte.lonMin)) * Number(carte.sx),
    Number(carte.oy) + (Number(carte.latMax) - lat) * Number(carte.sy)
  ];
}

export function inverserSurCarte(carte, x, y) {
  if (!carte) return null;
  const cos = Number(carte.cos) || Math.cos(28 * D2R);
  const lon = (Number(carte.lonMin) + (x - Number(carte.ox)) / Number(carte.sx)) / cos;
  const lat = Number(carte.latMax) - (y - Number(carte.oy)) / Number(carte.sy);
  return { lat: arrondi(lat, 4), lon: arrondi(lon, 4) };
}

const arrondi = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

/* ─────────────────────── import : GeoJSON ─────────────────────── */

const estNombre = v => typeof v === 'number' && Number.isFinite(v);

function anneauxDe(geometrie) {
  if (!geometrie || typeof geometrie !== 'object') return { polygones: [], points: [], lignes: [] };
  const polygones = [], points = [], lignes = [];
  const ajoute = (type, coordonnees) => {
    if (type === 'Polygon') polygones.push(coordonnees?.[0] || []);
    else if (type === 'MultiPolygon') for (const p of coordonnees || []) polygones.push(p?.[0] || []);
    else if (type === 'Point') points.push(coordonnees);
    else if (type === 'MultiPoint') points.push(...(coordonnees || []));
    else if (type === 'LineString') lignes.push(coordonnees);
  };
  ajoute(geometrie.type, geometrie.coordinates);
  return { polygones, points, lignes };
}

/* Un GeoJSON de terrain est en WGS84 (degrés). Un GeoJSON déjà projeté en
   mètres a des valeurs bien plus grandes : on le reconnaît à l'étendue. */
export function estEnDegres(points) {
  const valides = (points || []).filter(p => Array.isArray(p) && estNombre(p[0]) && estNombre(p[1]));
  if (!valides.length) return true;
  return valides.every(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90);
}

/**
 * Lit un GeoJSON et en tire soit une parcelle (le plus grand polygone), soit
 * un centre (moyenne des points, ou centre du polygone).
 * @param {string} texte contenu du fichier
 * @param {{lat:number, lon:number}} origine  centre du site courant
 * @returns {{ok:boolean, erreur?:string, parcelle?:number[][], centre?:{lat:number,lon:number},
 *            aire?:number, distance?:number, avertissements?:string[], elements?:number}}
 */
export function lireGeoJSON(texte, origine) {
  let data;
  try { data = JSON.parse(texte); } catch { return { ok: false, erreur: 'JSON illisible' }; }
  if (!data || typeof data !== 'object') return { ok: false, erreur: 'JSON vide' };

  const features = data.type === 'FeatureCollection' ? (data.features || [])
    : data.type === 'Feature' ? [data]
      : data.type ? [{ type: 'Feature', geometry: data }] : [];
  if (!features.length) return { ok: false, erreur: 'aucun objet géographique dans ce fichier' };

  const polygones = [], points = [], lignes = [];
  for (const f of features) {
    const r = anneauxDe(f?.geometry);
    polygones.push(...r.polygones); points.push(...r.points); lignes.push(...r.lignes);
  }
  const tout = [...polygones.flat(), ...points, ...lignes];
  if (!tout.length) return { ok: false, erreur: 'géométries sans coordonnées' };

  const degres = estEnDegres(tout);
  const avertissements = [];
  const o = origine && estNombre(origine.lat) && estNombre(origine.lon) ? origine : null;
  const enLocal = ([lon, lat]) => (degres ? toLocal([lat, lon], o) : [lon, lat]);

  /* Le plus grand polygone = la parcelle ; les autres sont comptés. */
  let parcelle = [], aire = 0, centre = null, autres = 0;
  if (polygones.length) {
    const propre = polygones
      .map(anneau => (anneau || []).filter(p => Array.isArray(p) && estNombre(p[0]) && estNombre(p[1])))
      /* un anneau GeoJSON se referme sur son premier point : on l'enlève, sinon
         la parcelle compte un sommet en double et sa surface est fausse */
      .map(anneau => (anneau.length > 3
        && Math.hypot(anneau[0][0] - anneau[anneau.length - 1][0], anneau[0][1] - anneau[anneau.length - 1][1]) < 1e-9)
        ? anneau.slice(0, -1) : anneau)
      .filter(anneau => anneau.length >= 3)
      .map(anneau => ({ anneau, aire: aireDe(anneau) }))
      .sort((a, b) => b.aire - a.aire);
    if (!propre.length) return { ok: false, erreur: 'polygones dégénérés (moins de 3 points)' };
    const principal = propre[0];
    parcelle = principal.anneau.map(enLocal);
    aire = aireDe(parcelle);
    autres = propre.length - 1;
    const cx = principal.anneau.reduce((s, p) => s + p[0], 0) / principal.anneau.length;
    const cy = principal.anneau.reduce((s, p) => s + p[1], 0) / principal.anneau.length;
    centre = degres ? { lat: cy, lon: cx } : { lat: null, lon: null };
    if (autres) avertissements.push(`${autres} autre(s) polygone(s) ignoré(s) — seul le plus grand est retenu`);
  } else if (points.length) {
    const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
    const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
    centre = degres ? { lat: cy, lon: cx } : { lat: null, lon: null };
    avertissements.push(`${points.length} point(s) importé(s) comme centre`);
  } else {
    const cx = lignes[0].reduce((s, p) => s + p[0], 0) / lignes[0].length;
    const cy = lignes[0].reduce((s, p) => s + p[1], 0) / lignes[0].length;
    centre = degres ? { lat: cy, lon: cx } : { lat: null, lon: null };
    avertissements.push('ligne(s) importée(s) comme centre');
  }

  /* Écart au site courant : au-delà de quelques kilomètres, la parcelle
     sortirait de la planche sans qu'on comprenne pourquoi. */
  let distance = null;
  if (centre && estNombre(centre.lat) && o) {
    const [dx, dy] = toLocal([centre.lat, centre.lon], o);
    distance = Math.hypot(dx, dy);
    if (distance > 2000) avertissements.push(`le dessin est à ${Math.round(distance / 1000)} km du site : recentrez le site dessus`);
  }

  return { ok: true, parcelle, centre, aire, distance, degres, avertissements, elements: tout.length };
}

function aireDe(anneau) {
  let twice = 0;
  for (let i = 0; i < anneau.length; i++) {
    const a = anneau[i], b = anneau[(i + 1) % anneau.length];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2;
}

/* ─────────────────────── import/export : projet ─────────────────────── */

/* Forme d'emprise reconnue à la relecture d'un fichier : cercle, carré ou
   rectangle. Une valeur inconnue retombe sur le cercle, jamais sur un
   rectangle dont les proportions dépendraient du papier courant. */
export function formeSauvee(valeur) {
  return valeur === 'square' || valeur === 'rect' ? valeur : 'circle';
}

export const FORMAT_PROJET = 'urbatrame-mise-au-net';
export const VERSION_PROJET = 1;

export function ecrireProjet({ site, options, parcelle }) {
  return JSON.stringify({
    format: FORMAT_PROJET,
    version: VERSION_PROJET,
    date: new Date().toISOString(),
    site: {
      lat: Number(site?.lat) || 0, lon: Number(site?.lon) || 0,
      rayon: Number(site?.radius) || 600,
      forme: formeSauvee(site?.shape),
      nom: String(site?.name || '')
    },
    options: {
      vue: options?.vue || 'plan',
      style: options?.style || 'site',
      papier: options?.paper || 'A3',
      orientation: options?.orientation || 'paysage',
      echelle: options?.scale ?? 'auto',
      couches: options?.couches || {},
      equidistance: Number(options?.equidistance) || 0,
      rotation: Number(options?.rotation) || 0,
      soleil: options?.soleil && typeof options.soleil === 'object'
        ? {
          date: String(options.soleil.date || ''),
          heure: Number(options.soleil.heure) || 0,
          /* null = « calculé » : on ne le confond pas avec 0°, qui est un
             cap valable (soleil au nord, rare mais réel). */
          azimut: options.soleil.azimut === '' || options.soleil.azimut === null
            || options.soleil.azimut === undefined ? null : Number(options.soleil.azimut),
          hauteur: options.soleil.hauteur === '' || options.soleil.hauteur === null
            || options.soleil.hauteur === undefined ? null : Number(options.soleil.hauteur)
        }
        : null,
      titre: options?.titre || '', lieu: options?.lieu || '',
      auteur: options?.auteur || '', groupe: options?.groupe || '',
      axe: Array.isArray(options?.axe) ? options.axe : [],
      /* Maquette importée (OBJ/GLB) : on enregistre **la décision**, pas le
         maillage. Tutor3D de 8 Mo dans un projet JSON serait ingérable, et la
         géométrie reste dans le fichier d'origine. Au réimport du même
         fichier (même empreinte), ces réglages se réappliquent tels quels. */
      maquette: options?.maquette && typeof options.maquette === 'object'
        ? {
          nom: String(options.maquette.nom || ''),
          empreinte: String(options.maquette.empreinte || ''),
          triangles: Number(options.maquette.triangles) || 0,
          unite: Number(options.maquette.unite) || 1,
          hauteurCible: Number(options.maquette.hauteurCible) || 0,
          altitude: Number(options.maquette.altitude) || 0,
          rotation: Number(options.maquette.rotation) || 0,
          decalage: [Number(options.maquette.decalage?.[0]) || 0, Number(options.maquette.decalage?.[1]) || 0],
          centre: [Number(options.maquette.centre?.[0]) || 0, Number(options.maquette.centre?.[1]) || 0],
          echelle: Number(options.maquette.echelle) || 1
        }
        : null
    },
    parcelle: (parcelle || []).map(([x, y]) => [arrondi(x, 1), arrondi(y, 1)])
  }, null, 2);
}

export function lireProjet(texte) {
  let d;
  try { d = JSON.parse(texte); } catch { return { ok: false, erreur: 'JSON illisible' }; }
  if (!d || d.format !== FORMAT_PROJET) return { ok: false, erreur: 'ce fichier n’est pas un projet Mise au net' };
  if (Number(d.version) > VERSION_PROJET) return { ok: false, erreur: `projet d’une version plus récente (${d.version})` };
  const s = d.site || {};
  if (!estNombre(Number(s.lat)) || !estNombre(Number(s.lon))) return { ok: false, erreur: 'coordonnées absentes du projet' };
  return {
    ok: true,
    site: {
      lat: Number(s.lat), lon: Number(s.lon), radius: Number(s.rayon) || 600,
      shape: formeSauvee(s.forme), name: String(s.nom || 'Projet importé')
    },
    options: d.options || {},
    maquette: d.options?.maquette && typeof d.options.maquette === 'object'
      ? d.options.maquette : null,
    parcelle: (Array.isArray(d.parcelle) ? d.parcelle : [])
      .filter(p => Array.isArray(p) && estNombre(p[0]) && estNombre(p[1]))
  };
}

/* Extrait Altiplan ou exemple embarqué. Deux écritures sont acceptées, parce
   que les deux circulent :
     · { site: { lat, lon, R, name }, elements, terrain } — exemple embarqué,
       fichier exporté par Altiplan ;
     · { lat, lon, radius, elements, terrain } — **la réponse brute de
       /api/atelier/extract**, telle qu'on l'obtient en l'enregistrant depuis
       les outils du navigateur. Sans cette seconde forme, l'extrait qu'on
       venait de récupérer n'était pas réimportable. */
export function lireExtrait(texte) {
  let d;
  try { d = JSON.parse(texte); } catch { return { ok: false, erreur: 'JSON illisible' }; }
  const s = d?.site && typeof d.site === 'object' ? d.site : null;
  const lat = s ? Number(s.lat) : Number(d?.lat);
  const lon = s ? Number(s.lon) : Number(d?.lon);
  if (!estNombre(lat) || !estNombre(lon)) {
    if (d?.format === FORMAT_PROJET) return lireProjet(texte);
    return { ok: false, erreur: 'ni extrait Altiplan ni projet Mise au net' };
  }
  const elements = Array.isArray(d.elements) ? d.elements : [];
  if (!elements.length) return { ok: false, erreur: 'extrait sans éléments' };
  const rayon = s ? (s.R ?? s.rayon ?? s.radius) : d.radius;
  return {
    ok: true,
    site: {
      lat, lon,
      radius: Number(rayon) || 600,
      shape: formeSauvee(s ? s.shape : d.shape),
      name: String((s ? s.name : d.name) || 'Extrait importé')
    },
    elements,
    terrain: d.terrain || null,
    avertissements: d.terrain ? [] : ['extrait sans relief : les courbes et les coupes seront vides']
  };
}
