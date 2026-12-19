/* Géodonnées de la planche, découpées par usage — ce que la planche dessine,
   rangé comme un SIG l'attend.

   Pourquoi découper : le GeoJSON complet (un seul fichier) est pratique pour
   ouvrir vite l'ensemble dans QGIS, mais il mélange ce qui n'a pas le même
   statut — une **parcelle** dessinée à la main (aucune valeur juridique), des
   **bâtiments** OSM (hauteur parfois estimée), l'**emprise** étudiée, et le
   **fond** (voirie, eau, végétation, arbres, courbes). Un chargé d'études qui
   verse le fond dans une base ne veut pas y voir entrer « cadastre ».

   Rien n'est inventé : chaque objet porte sa source et, quand elle existe,
   l'information qui permet de juger (hauteur estimée, largeur de voie
   appliquée, altitude de courbe).
*/
import { geoDe } from './export-cao.mjs';

const ar5 = v => Math.round(v * 1e5) / 1e5;
const F = (geometry, properties) => ({ type: 'Feature', geometry, properties });
const fc = (nom, features, note) => ({
  type: 'FeatureCollection', name: nom, features,
  ...(note ? { note } : {})
});

/* ─────────────── découpage du GeoJSON déjà produit par la planche ─────────────── */

/**
 * Sépare le FeatureCollection de la planche par nature d'objet.
 * @param {string|object} geojson texte ou objet renvoyé par `geojsonMiseAuNet`
 * @returns {{cadastre:object, bati:object, emprise:object, maquette:object|null}}
 */
export function decouperGeodata(geojson) {
  const doc = typeof geojson === 'string' ? JSON.parse(geojson) : geojson;
  const features = Array.isArray(doc?.features) ? doc.features : [];
  const par = type => features.filter(f => f?.properties?.type === type);
  const bati = par('batiment'), parcelle = par('parcelle');
  const emprise = par('emprise'), maquette = par('maquette_importee');
  return {
    cadastre: fc('parcelle dessinée (aucune valeur juridique)', parcelle,
      'Contour saisi ou importé par l’utilisateur. Ce n’est pas un extrait cadastral.'),
    bati: fc('bâti — OpenStreetMap (ODbL)', bati,
      'Emprises approximatives, hauteurs OSM ou estimées ; la propriété hauteur_estimee le dit.'),
    emprise: fc('emprise étudiée', emprise,
      'Limite de l’étude (disque, carré ou rectangle), pas une limite administrative.'),
    maquette: maquette.length ? fc('maquette importée (triangles projetés)', maquette,
      'Triangles du maillage projetés au sol, non unifiés en emprises.') : null
  };
}

/* ─────────────────────────── fond de plan (« maps ») ─────────────────────────── */

/**
 * Le fond cartographique dessiné sur la planche, en WGS84 : voirie, eau,
 * végétation, arbres, courbes de niveau. Les géométries viennent de la scène
 * déjà découpée à l'emprise — donc le fichier couvre exactement ce qui est
 * dessiné, ni plus ni moins.
 *
 * @param {object} ctx contexte du site (centre, rayon, forme)
 * @param {object} scène résultat de `scene(ctx, options)`
 * @returns {object} FeatureCollection
 */
export function fondGeo(ctx, scène) {
  const features = [];
  const ligne = (pts, z = null) => {
    const c = pts.map(p => geoDe(ctx, p).map(ar5));
    if (c.length < 2) return null;
    return F({ type: 'LineString', coordinates: c }, z === null ? {} : { altitude_m: z });
  };

  for (const v of scène?.voirie || []) {
    const g = ligne(v.pts);
    if (!g) continue;
    g.properties = {
      type: 'voirie',
      largeur_m: Math.round((Number(v.largeur) || 0) * 10) / 10,
      classe: v.kind || '',
      nom: v.nom || '',
      source: 'OpenStreetMap (ODbL)'
    };
    features.push(g);
  }
  for (const e of scène?.eaux || []) {
    const anneau = e.ring.map(p => geoDe(ctx, p).map(ar5));
    if (anneau.length < 3) continue;
    features.push(F({ type: 'Polygon', coordinates: [[...anneau, anneau[0]]] },
      { type: 'eau', source: 'OpenStreetMap (ODbL)' }));
  }
  for (const v of scène?.verts || []) {
    const anneau = v.ring.map(p => geoDe(ctx, p).map(ar5));
    if (anneau.length < 3) continue;
    features.push(F({ type: 'Polygon', coordinates: [[...anneau, anneau[0]]] },
      { type: 'vegetation', nature: v.k || '', source: 'OpenStreetMap (ODbL)' }));
  }
  for (const a of scène?.arbres || []) {
    const [x, y] = Array.isArray(a) ? a : [a.x, a.y];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const [lon, lat] = geoDe(ctx, [x, y]).map(ar5);
    features.push(F({ type: 'Point', coordinates: [lon, lat] },
      { type: 'arbre', source: 'OpenStreetMap (ODbL)', nature: 'point d’arbre, pas un houppier' }));
  }
  for (const c of scène?.courbes || []) {
    const g = ligne(c.pts, c.z);
    if (!g) continue;
    g.properties.type = 'courbe_de_niveau';
    g.properties.source = 'modèle de terrain (Terrarium) — non officiel';
    features.push(g);
  }
  return fc('fond de plan — voirie, eau, végétation, arbres, courbes', features,
    'Fond OpenStreetMap (ODbL) et relief Terrarium ; couverture variable, données non officielles.');
}

/* ─────────────────────────── assemblage ─────────────────────────── */

/**
 * Les fichiers de géodonnées du lot : `{ name, texte }` prêts pour le ZIP.
 * `maquette.geojson` n'apparaît que si une maquette est posée, et `fond.geojson`
 * que si le fond porte au moins un objet — un fichier vide n'apprend rien.
 *
 * @param {{geojson:string, fond?:object}} o
 */
export function fichiersGeodata({ geojson, fond }) {
  const d = decouperGeodata(geojson);
  const fichiers = [];
  const ajouter = (nom, collection) => {
    if (!collection || !collection.features.length) return;
    fichiers.push({ name: `geodata/${nom}.geojson`, texte: JSON.stringify(collection, null, 1) });
  };
  ajouter('cadastre', d.cadastre);
  ajouter('bati', d.bati);
  ajouter('emprise', d.emprise);
  ajouter('maquette', d.maquette);
  ajouter('fond', fond);
  return fichiers;
}
