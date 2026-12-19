/* Mise au net · exports pour la CAO, la 3D et le BIM, et le SIG
   ─────────────────────────────────────────────────────────────────────────
   Quatre écritures, à partir de la même maquette (`modele3d.mjs`) :

     · OBJ  — maillage texte, importé nativement par Rhino, Blender,
              SketchUp, ArchiCAD, Cinema 4D ;
     · STL  — facettes triangulaires, pour l'impression 3D ou le contrôle
              de volume ;
     · IFC  — IFC4 (ISO 10303-21) : un site géoréférencé, un bâtiment, un
              niveau, une « proxy » extrudée par construction. C'est ce que
              lisent Revit, ArchiCAD, Allplan, BIMvision, IfcOpenShell ;
     · GeoJSON — bâti, parcelle et emprise en WGS84, à ouvrir dans QGIS.

   Aucune de ces sorties n'invente de donnée : les hauteurs absentes sont
   celles de la médiane du site, et le fichier le dit dans son en-tête. */

import { objDeScene, stlDeScene, dxfCoupe as dxfCoupeTopo, coupe as coupeTopo } from '../atelier/exports.mjs';
import { polygonArea } from '../atelier/geometry.mjs';

const D2R = Math.PI / 180;
const M_LAT = 111320;

/* La maquette (`modeleDeScene`) a des altitudes absolues et un type par face ;
   `objDeScene`/`stlDeScene` attendent la forme « scène » d'Altiplan. */
export function scenePourExport(modele) {
  /* Les arbres ne passent pas par `faces` : `maillageDeScene` fabrique leurs
     volumes à partir de `arbres`, sinon chaque couronne serait comptée deux
     fois. */
  return {
    terrainRef: 0,                                   // nos Z sont déjà absolus
    maille: (modele.faces || []).filter(f => f.type === 'sol').map(f => ({ pts: f.pts })),
    faces: (modele.faces || [])
      .filter(f => f.type !== 'sol' && f.type !== 'arbre' && f.type !== 'tronc' && f.type !== 'ombre')
      .map(f => ({
        type: f.type === 'toit' ? 'toit' : f.type === 'importe' ? 'importe' : 'mur',
        pts3: f.pts
      })),
    arbres: (modele.arbres || []).map(a => ({ x: a.x, y: a.y, z: a.z, h: a.h, r: a.r }))
  };
}

/**
 * OBJ : un seul fichier, groupes BATI / TOIT / TERRAIN.
 * @returns {{obj:string, sommets:number, faces:number}}
 */
export function objMiseAuNet(ctx, modele, o = {}) {
  const sc = scenePourExport(modele);
  const obj = objDeScene(sc, {
    sol: o.sol !== false,
    arbres: o.arbres !== false,
    mention: o.mention || 'donnees © OpenStreetMap (ODbL) · relief Terrarium · hauteurs estimees pour partie'
  });
  const sommets = (obj.match(/^v /gm) || []).length;
  const faces = (obj.match(/^f /gm) || []).length;
  return { obj, sommets, faces, arbres: o.arbres === false ? 0 : sc.arbres.length };
}

/**
 * STL ASCII : facettes triangulaires, normales calculées.
 * @returns {{stl:string, facettes:number}}
 */
export function stlMiseAuNet(ctx, modele, o = {}) {
  const sc = scenePourExport(modele);
  const stl = stlDeScene(sc, { sol: o.sol !== false, arbres: o.arbres !== false });
  return { stl, facettes: (stl.match(/facet normal/g) || []).length };
}

/* ─────────────────────────── IFC 4 ─────────────────────────── */

/* Base64 propre à l'IFC (22 caractères pour 128 bits). */
const IFC64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/* Identifiant stable : même site + même numéro de bâtiment = même GUID, ce
   qui évite qu'un simple réexport duplique les objets dans Revit. */
export function guidIfc(graine) {
  const texte = String(graine ?? '');
  const octets = new Uint8Array(16);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < texte.length; i++) {
    h1 = (h1 ^ texte.charCodeAt(i)) * 16777619 >>> 0;
    h2 = (h2 + texte.charCodeAt(i) * (i + 7)) >>> 0;
  }
  for (let i = 0; i < 16; i++) {
    h1 = (h1 * 16777619 + h2 + i) >>> 0;
    h2 = (h2 ^ (h1 >>> 13)) >>> 0;
    octets[i] = (h1 >>> (i % 4 * 8)) & 0xff;
  }
  /* 128 bits → 22 caractères : le premier n'en porte que 2 (128 = 2 + 21 × 6),
     d'où un GUID IFC qui commence toujours par 0, 1, 2 ou 3. */
  let bits = '';
  for (const o of octets) bits += o.toString(2).padStart(8, '0');
  let sortie = IFC64[parseInt(bits.slice(0, 2), 2)];
  for (let i = 0; i < 21; i++) {
    sortie += IFC64[parseInt(bits.slice(2 + i * 6, 8 + i * 6), 2)];
  }
  return sortie;
}

const reel = v => {
  const s = (Math.round(Number(v) * 1000) / 1000).toFixed(3).replace(/0+$/, '');
  return s.endsWith('.') ? `${s}0` : s;
};
const chaine = v => `'${String(v ?? '').replace(/'/g, '').replace(/[\r\n]/g, ' ').slice(0, 250)}'`;

/* Degrés décimaux → (degrés, minutes, secondes) entiers, signe porté par le
   premier — c'est la forme IfcCompoundPlaneAngleMeasure. */
export function angleCompose(valeur) {
  const v = Number(valeur) || 0;
  const signe = v < 0 ? -1 : 1;
  const a = Math.abs(v);
  const deg = Math.floor(a);
  const min = Math.floor((a - deg) * 60);
  const sec = Math.round(((a - deg) * 60 - min) * 60);
  return [signe * deg, min, sec];
}

/**
 * IFC4 : site géoréférencé + un bâtiment par construction, extrudés.
 * @param {object} ctx contexte Altiplan
 * @param {object} modele sortie de modeleDeScene
 * @param {object} o { titre, auteur }
 * @returns {{ifc:string, entites:number, constructions:number}}
 */
export function ifcMiseAuNet(ctx, modele, o = {}) {
  const lat = Number(ctx?.sLat) || 0;
  const lon = Number(ctx?.sLng) || 0;
  const titre = o.titre || `Mise au net - ${ctx?.siteName || 'site'}`;
  const date = new Date().toISOString().replace(/\.\d+Z$/, '');
  const lignes = [];
  let n = 0;
  /* Chaque entité est écrite « #n=CODE(a,b,c); » — les arguments sont passés
     séparément pour qu'il n'y ait jamais de parenthèse en trop. */
  const E = (code, ...args) => { const i = ++n; lignes.push(`#${i}=${code}(${args.join(',')});`); return `#${i}`; };

  const entete = [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
    `FILE_NAME(${chaine(`${titre}.ifc`)},'${date}',(${chaine(o.auteur || 'UrbaTrame')}),`
      + `(${chaine('UrbaTrame')}),'UrbaTrame - Mise au net','UrbaTrame','');`,
    "FILE_SCHEMA(('IFC4'));",
    'ENDSEC;',
    'DATA;'
  ];
  lignes.push(...entete);

  const origine = E('IFCCARTESIANPOINT', '(0.,0.,0.)');
  const axeZ = E('IFCDIRECTION', '(0.,0.,1.)');
  const axeX = E('IFCDIRECTION', '(1.,0.,0.)');
  const repere = E('IFCAXIS2PLACEMENT3D', origine, axeZ, axeX);
  const contexte = E('IFCGEOMETRICREPRESENTATIONCONTEXT', '$', chaine('Model'), '3', '1.E-05', repere, '$');
  const metre = E('IFCSIUNIT', '*', '.LENGTHUNIT.', '$', '.METRE.');
  const unites = E('IFCUNITASSIGNMENT', `(${metre})`);
  const projet = E('IFCPROJECT',
    chaine(guidIfc(`${titre}|projet`)), '$', chaine(titre), '$', '$', '$', '$', `(${contexte})`, unites);

  const poseSite = E('IFCLOCALPLACEMENT', '$', repere);
  const [latD, latM, latS] = angleCompose(lat);
  const [lonD, lonM, lonS] = angleCompose(lon);
  const zRef = Math.round(Number(modele?.stats?.zMin) || 0);
  const site = E('IFCSITE',
    chaine(guidIfc(`${titre}|site`)), '$', chaine('Site'), '$', '$', poseSite, '$', '$', '.ELEMENT.',
    `(${latD},${latM},${latS})`, `(${lonD},${lonM},${lonS})`, reel(zRef), '$', '$');
  const poseBatiment = E('IFCLOCALPLACEMENT', poseSite, repere);
  const batiment = E('IFCBUILDING',
    chaine(guidIfc(`${titre}|batiment`)), '$', chaine('Batiments'), '$', '$', poseBatiment, '$', '$',
    '.ELEMENT.', '$', '$', '$');
  const poseNiveau = E('IFCLOCALPLACEMENT', poseBatiment, repere);
  const niveau = E('IFCBUILDINGSTOREY',
    chaine(guidIfc(`${titre}|niveau`)), '$', chaine('Niveau 0'), '$', '$', poseNiveau, '$', '$',
    '.ELEMENT.', '0.');
  E('IFCRELAGGREGATES', chaine(guidIfc(`${titre}|agg1`)), '$', '$', '$', site, `(${batiment})`);
  E('IFCRELAGGREGATES', chaine(guidIfc(`${titre}|agg2`)), '$', '$', '$', batiment, `(${niveau})`);

  /* un objet par construction : profil fermé extrudé sur sa hauteur */
  const objets = [];
  for (const b of modele?.batiments || []) {
    const ring = b.ring || [];
    if (ring.length < 3) continue;
    const pts = ring.map(([x, y]) => E('IFCCARTESIANPOINT', `(${reel(x)},${reel(y)})`));
    const polyligne = E('IFCPOLYLINE', `(${[...pts, pts[0]].join(',')})`);
    const profil = E('IFCARBITRARYCLOSEDPROFILEDEF', '.AREA.', '$', polyligne);
    /* le profil est dessiné à plat ; son altitude est portée par le repère */
    const pointBase = E('IFCCARTESIANPOINT', `(0.,0.,${reel((b.z0 || 0) - zRef)})`);
    const pose = E('IFCAXIS2PLACEMENT3D', pointBase, axeZ, axeX);
    const solide = E('IFCEXTRUDEDAREASOLID', profil, pose, axeZ, reel(b.h));
    const forme = E('IFCSHAPEREPRESENTATION', contexte, chaine('Body'), chaine('SweptSolid'), `(${solide})`);
    const definition = E('IFCPRODUCTDEFINITIONSHAPE', '$', '$', `(${forme})`);
    const placement = E('IFCLOCALPLACEMENT', poseNiveau, repere);
    objets.push(E('IFCBUILDINGELEMENTPROXY',
      chaine(guidIfc(`${titre}|batiment|${b.index}`)), '$', chaine(`Construction ${b.index + 1}`),
      '$', chaine(b.etiquette || 'batiment'), placement, definition, '$', '$'));
  }
  /* Maquette importée : un seul objet tessellé (IfcTriangulatedFaceSet), qui
     est exactement ce qu'elle est — un maillage, pas un modèle paramétrique.
     Les triangles sont numérotés à part pour ne pas gonfler le fichier avec
     des sommets dupliqués. */
  const trianglesImportes = (modele?.faces || []).filter(f => f.type === 'importe').slice(0, 60000);
  let maillage = null;
  if (trianglesImportes.length) {
    const index = new Map();
    const sommets = [];
    const faces = [];
    for (const face of trianglesImportes) {
      const tri = face.pts.map(p => {
        const cle = `${p[0].toFixed(3)}|${p[1].toFixed(3)}|${p[2].toFixed(3)}`;
        if (!index.has(cle)) {
          index.set(cle, sommets.length + 1);                       // IFC compte à partir de 1
          /* `IfcCartesianPointList3D` porte des **triplets de réels**, pas des
             références à des `IfcCartesianPoint` : la liste est écrite en
             clair, et c'est ce que le validateur IFC attend. */
          sommets.push(`(${reel(p[0])},${reel(p[1])},${reel(p[2] - zRef)})`);
        }
        return index.get(cle);
      });
      faces.push(`(${tri.join(',')})`);
    }
    const liste = E('IFCCARTESIANPOINTLIST3D', `(${sommets.join(',')})`);
    const surface = E('IFCTRIANGULATEDFACESET', liste, '$', '.T.', `(${faces.join(',')})`, '$');
    const forme = E('IFCSHAPEREPRESENTATION', contexte, chaine('Body'), chaine('Tessellation'), `(${surface})`);
    const definition = E('IFCPRODUCTDEFINITIONSHAPE', '$', '$', `(${forme})`);
    const placement = E('IFCLOCALPLACEMENT', poseNiveau, repere);
    maillage = E('IFCBUILDINGELEMENTPROXY',
      chaine(guidIfc(`${titre}|maquette-importee`)), '$', chaine('Maquette importée'),
      '$', chaine('maillage importe'), placement, definition, '$', '$');
    objets.push(maillage);
  }

  if (objets.length) {
    E('IFCRELCONTAINEDINSPATIALSTRUCTURE',
      chaine(guidIfc(`${titre}|contenu`)), '$', '$', '$', `(${objets.join(',')})`, niveau);
  }

  lignes.push('ENDSEC;', 'END-ISO-10303-21;', '');
  return {
    ifc: lignes.join('\n'), entites: n,
    constructions: objets.length,
    trianglesImportes: trianglesImportes.length,
    maillage: Boolean(maillage)
  };
}

/* ─────────────────────────── GeoJSON ─────────────────────────── */

/* Mètres locaux → [lon, lat] WGS84 (RFC 7946 impose cet ordre). */
export function geoDe(ctx, [x, y]) {
  const lat0 = Number(ctx?.sLat) || 0, lon0 = Number(ctx?.sLng) || 0;
  return [lon0 + x / (M_LAT * Math.cos(lat0 * D2R)), lat0 + y / M_LAT];
}
const ar5 = v => Math.round(v * 1e5) / 1e5;

/**
 * GeoJSON des objets de la planche : un polygone par bâtiment, la parcelle,
 * et l'emprise étudiée. Tout est en WGS84, donc directement dans QGIS.
 * @returns {{geojson:string, objets:number}}
 */
export function geojsonMiseAuNet(ctx, modele, o = {}) {
  const features = [];
  const hauteurs = new Map((modele?.batiments || []).map(b => [b.index, b]));
  for (const face of (modele?.faces || [])) {
    if (face.type !== 'toit') continue;
    const b = hauteurs.get(face.id);
    const anneau = face.pts.map(p => geoDe(ctx, p).map(ar5));
    if (anneau.length < 3) continue;
    anneau.push(anneau[0]);
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [anneau] },
      properties: {
        type: 'batiment', hauteur_m: b ? Math.round(b.h * 10) / 10 : null,
        hauteur_estimee: b ? Boolean(b.estimee) : null,
        altitude_sol_m: b ? Math.round(b.z0) : null,
        surface_m2: b ? Math.round(b.aire) : null,
        etiquette: b?.etiquette || ''
      }
    });
  }
  /* Maquette importée : ses triangles projetés, en un MultiPolygon. Ce n'est
     pas une union — c'est le maillage tel quel, et les propriétés le disent. */
  const importes = (modele?.faces || []).filter(f => f.type === 'importe');
  if (importes.length) {
    const triangles = importes
      .slice(0, 20000)
      .map(f => f.pts.map(p => geoDe(ctx, p).map(ar5)))
      .filter(anneau => anneau.length >= 3);
    if (triangles.length) {
      features.push({
        type: 'Feature',
        geometry: { type: 'MultiPolygon', coordinates: triangles.map(a => [[...a, a[0]]]) },
        properties: {
          type: 'maquette_importee',
          triangles: importes.length,
          geometrie: 'triangles projetés au sol, non unifiés',
          echelle: o.maquette ? Number(o.maquette.echelle) || 1 : null,
          altitude_base_m: o.maquette ? Math.round(Number(o.maquette.altitude) || 0) : null
        }
      });
    }
  }
  const parcelle = (o.parcelle || []).filter(p => Array.isArray(p) && p.length >= 2);
  if (parcelle.length >= 3) {
    const anneau = parcelle.map(p => geoDe(ctx, p).map(ar5));
    anneau.push(anneau[0]);
    features.push({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [anneau] },
      properties: { type: 'parcelle', surface_m2: Math.round(Math.abs(polygonArea(parcelle))), valide_juridiquement: false }
    });
  }
  const R = Number(ctx?.curR) || 600;
  const emprise = [];
  for (let a = 0; a < 360; a += 6) {
    const t = a * D2R;
    emprise.push(geoDe(ctx, [Math.cos(t) * R, Math.sin(t) * R]).map(ar5));
  }
  emprise.push(emprise[0]);
  features.push({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [emprise] },
    properties: { type: 'emprise', rayon_m: R, source: 'OpenStreetMap (ODbL) + relief Terrarium' }
  });

  const geojson = JSON.stringify({
    type: 'FeatureCollection',
    name: `Mise au net — ${ctx?.siteName || 'site'}`,
    features
  }, null, 1);
  return { geojson, objets: features.length };
}

/* DXF de la coupe : terrain en polyligne, bâti traversé en rectangles. */
export function dxfCoupeMiseAuNet(ctx, o = {}) {
  const axe = o.axe;
  const a = localVersGeo(ctx, axe[0]);
  const b = localVersGeo(ctx, axe[1]);
  const C = coupeTopo(ctx, a, b, { hauteurBati: o.hauteurBati });
  return {
    dxf: dxfCoupeTopo(C, { titre: o.titre || `UrbaTrame - Mise au net - ${ctx?.siteName || ''}` }),
    longueur: C.longueur, batiments: C.bati.length, zMin: C.zMin, zMax: C.zMax
  };
}

function localVersGeo(ctx, [x, y]) {
  const lat0 = Number(ctx?.sLat) || 0, lon0 = Number(ctx?.sLng) || 0;
  return [lat0 + y / M_LAT, lon0 + x / (M_LAT * Math.cos(lat0 * D2R))];
}
