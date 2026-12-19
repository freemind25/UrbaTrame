/* Mise au net · maquette du projet importée (OBJ, GLB)
   ─────────────────────────────────────────────────────────────────────────
   Une maquette faite ailleurs — SketchUp, Rhino, Blender, Revit exporté en
   glTF — doit pouvoir se poser **dans** le site étudié, à la bonne échelle et
   au bon endroit, puis se retrouver sur la planche, dans l'axonométrie et dans
   les exports.

   Trois étapes, séparées et testables :

     1. **lecture** — OBJ (réutilise `parseObjText` d'Altiplan) ou GLB (lecteur
        glTF 2.0 qui suit la hiérarchie des nœuds, les transformations et les
        indices) ;
     2. **recalage** — la maquette est ramenée à son centre, tournée autour de
        l'axe vertical, mise à l'échelle, puis posée sur le terrain ;
     3. **empreinte** — les triangles projetés au sol donnent la silhouette du
        plan (un seul tracé, remplissage « nonzero »).

   Ce que ce module ne fait pas, et le dit : pas d'IFC en entrée (un IFC est un
   modèle BIM complet, pas un maillage), pas de `.3dm` (format propriétaire),
   pas d'échelle déduite d'un géoréférencement — l'échelle est **décidée** par
   l'utilisateur, et la planche écrit laquelle.

   Aucune dépendance au DOM : la page et les tests Node évaluent ce module. */

import { parseObjText, parseGlb, parseDxfText } from '../atelier/local-layers.mjs';

const D2R = Math.PI / 180;
/* Plafond de triangles : au-delà, la planche SVG et le fichier OBJ deviennent
   ingérables dans un navigateur d'atelier. */
export const MAX_TRIANGLES = 120000;

/* ─────────────────────────── lecture OBJ ─────────────────────────── */

/* OBJ → triangles. `parseObjText` (Altiplan) lit les sommets et les faces ; on
   se contente de trianguler en éventail, ce qui suffit pour des maquettes
   exportées en quads (SketchUp, Rhino, Blender). */
export function trianglesOBJ(texte, { fileName = 'maquette.obj' } = {}) {
  const lu = parseObjText(texte, { fileName });
  const triangles = trianglesDeFaces(lu.vertices, lu.faces);
  return { triangles, sommets: lu.vertices.length, faces: lu.faces.length, fileName };
}

/* Triangulation en éventail d'un polygone convexe ou non (les quads des
   exportateurs sont plans et convexes ; on ne prétend pas trianguler un
   polygone concave, ce qui n'existe pas en OBJ exporté par ces outils). */
export function trianglesDeFaces(vertices, faces) {
  const out = [];
  for (const face of faces || []) {
    const idx = face.filter(i => Number.isInteger(i) && i >= 0 && i < vertices.length);
    if (idx.length < 3) continue;
    for (let k = 1; k < idx.length - 1; k++) {
      out.push([vertices[idx[0]], vertices[idx[k]], vertices[idx[k + 1]]]);
    }
    if (out.length > MAX_TRIANGLES) break;
  }
  return out;
}

/* ─────────────────────────── lecture GLB ─────────────────────────── */

/* Extrait le bloc binaire (chunk BIN) d'un GLB déjà validé. */
function blocBinaire(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const total = dv.getUint32(8, true);
  let offset = 12;
  while (offset + 8 <= total) {
    const longueur = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    const debut = offset + 8;
    if (type === 0x004E4942) return u8.subarray(debut, debut + longueur);
    offset = debut + longueur;
  }
  return null;
}

/* Matrice 4×4 colonne par colonne, comme glTF. */
const identite = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiplier(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let l = 0; l < 4; l++) {
      let somme = 0;
      for (let k = 0; k < 4; k++) somme += a[k * 4 + l] * b[c * 4 + k];
      out[c * 4 + l] = somme;
    }
  }
  return out;
}

/* translation · rotation (quaternion) · échelle → matrice 4×4. */
export function matriceDeNoeud(noeud = {}) {
  if (Array.isArray(noeud.matrix) && noeud.matrix.length === 16) return noeud.matrix.map(Number);
  const [tx, ty, tz] = Array.isArray(noeud.translation) ? noeud.translation.map(Number) : [0, 0, 0];
  const [qx, qy, qz, qw] = Array.isArray(noeud.rotation)
    ? noeud.rotation.map(Number) : [0, 0, 0, 1];
  const [sx, sy, sz] = Array.isArray(noeud.scale) ? noeud.scale.map(Number) : [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1
  ];
}

const appliquer = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
];

/* Lit les `count` premiers vecteurs d'un accessor VEC3 / SCALAR. */
function lireAccessor(doc, bin, index) {
  const accessor = doc.accessors?.[index];
  if (!accessor) return null;
  const vue = doc.bufferViews?.[accessor.bufferView ?? -1];
  if (!vue) return null;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const base = (vue.byteOffset || 0) + (accessor.byteOffset || 0);
  const composantes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type] || 1;
  const taille = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType] || 4;
  const pas = vue.byteStride || composantes * taille;
  const lire = offset => {
    switch (accessor.componentType) {
      case 5120: return dv.getInt8(offset);
      case 5121: return dv.getUint8(offset);
      case 5122: return dv.getInt16(offset, true);
      case 5123: return dv.getUint16(offset, true);
      case 5125: return dv.getUint32(offset, true);
      default: return dv.getFloat32(offset, true);
    }
  };
  const valeurs = [];
  for (let i = 0; i < accessor.count; i++) {
    const offset = base + i * pas;
    if (offset + taille * composantes > bin.length) break;
    const tuple = [];
    for (let c = 0; c < composantes; c++) tuple.push(lire(offset + c * taille));
    valeurs.push(composantes === 1 ? tuple[0] : tuple);
  }
  return valeurs;
}

/**
 * GLB (glTF 2.0 binaire) → triangles, transformations des nœuds comprises.
 * Les primitives non indexées sont lues par groupes de trois sommets.
 * @returns {{triangles:Array, sommets:number, primitives:number, fileName:string}}
 */
export function trianglesGLB(u8, { fileName = 'maquette.glb' } = {}) {
  const valide = parseGlb(u8);                       // valide l'entête, donne le JSON
  const bin = blocBinaire(u8);
  if (!bin) throw new Error('GLB sans bloc binaire');
  return trianglesDeDocument(valide.json, bin, { fileName });
}

/**
 * glTF 2.0 **texte** (`.gltf`) dont les tampons sont embarqués en `data:` URI —
 * l'écriture que produisent Blender (« glTF Embedded »), three.js et la
 * plupart des convertisseurs en ligne. Un `.gltf` qui renvoie à des fichiers
 * `.bin` externes n'est pas lisible ici : c'est dit, et la sortie est `.glb`.
 */
export function trianglesGLTF(texte, { fileName = 'maquette.gltf' } = {}) {
  let doc;
  try { doc = typeof texte === 'string' ? JSON.parse(texte) : texte; } catch { throw new Error('glTF illisible (JSON)'); }
  if (!doc || typeof doc !== 'object') throw new Error('glTF illisible (JSON)');
  const buffer = doc.buffers?.[0];
  if (!buffer) throw new Error('glTF sans tampon');
  const uri = String(buffer.uri || '');
  if (!uri.startsWith('data:')) {
    throw new Error('glTF à fichiers .bin externes : exportez-le en .glb (binaire) ou en glTF « embedded »');
  }
  const virgule = uri.indexOf(',');
  const entete = uri.slice(0, virgule);
  const donnees = uri.slice(virgule + 1);
  let u8;
  if (/;base64/i.test(entete)) {
    if (typeof atob === 'function') {
      const binaire = atob(donnees);
      u8 = new Uint8Array(binaire.length);
      for (let i = 0; i < binaire.length; i++) u8[i] = binaire.charCodeAt(i);
    } else {
      u8 = new Uint8Array(Buffer.from(donnees, 'base64'));
    }
  } else {
    const texteBrut = decodeURIComponent(donnees);
    u8 = new Uint8Array(texteBrut.length);
    for (let i = 0; i < texteBrut.length; i++) u8[i] = texteBrut.charCodeAt(i);
  }
  return trianglesDeDocument(doc, u8, { fileName });
}

/* Le cœur commun GLB / glTF : un document glTF + son bloc binaire. */
export function trianglesDeDocument(doc, bin, { fileName = 'maquette' } = {}) {
  const triangles = [];
  let sommets = 0, primitives = 0;

  /* Une primitive → triangles, après application de la matrice du nœud. */
  const ajouterPrimitive = (primitive, matrice) => {
    if (primitive?.mode !== undefined && primitive.mode !== 4) return;     // TRIANGLES seulement
    const positions = lireAccessor(doc, bin, primitive?.attributes?.POSITION);
    if (!positions || positions.length < 3) return;
    primitives++;
    sommets += positions.length;
    const monde = positions.map(p => appliquer(matrice, p));
    const indices = Number.isInteger(primitive.indices)
      ? lireAccessor(doc, bin, primitive.indices) : null;
    if (indices && indices.length >= 3) {
      for (let k = 0; k + 2 < indices.length; k += 3) {
        const a = monde[indices[k]], b = monde[indices[k + 1]], c = monde[indices[k + 2]];
        if (a && b && c) triangles.push([a, b, c]);
      }
    } else {
      for (let k = 0; k + 2 < monde.length; k += 3) triangles.push([monde[k], monde[k + 1], monde[k + 2]]);
    }
  };

  const visiterNoeud = (index, parent, profondeur = 0) => {
    if (profondeur > 32) return;
    const noeud = doc.nodes?.[index];
    if (!noeud) return;
    const matrice = multiplier(parent, matriceDeNoeud(noeud));
    if (Number.isInteger(noeud.mesh)) {
      for (const primitive of doc.meshes?.[noeud.mesh]?.primitives || []) ajouterPrimitive(primitive, matrice);
    }
    for (const enfant of noeud.children || []) visiterNoeud(enfant, matrice, profondeur + 1);
  };

  /* Racines : celles de la scène par défaut, sinon les nœuds sans parent. */
  let racines = [];
  for (const scene of doc.scenes || []) racines.push(...(scene.nodes || []));
  if (!racines.length) {
    const enfants = new Set();
    for (const noeud of doc.nodes || []) for (const enfant of noeud.children || []) enfants.add(enfant);
    racines = (doc.nodes || []).map((_, i) => i).filter(i => !enfants.has(i));
  }
  for (const racine of racines) visiterNoeud(racine, identite());
  /* GLB sans nœud ni scène (rare, mais vu dans des exports d'outils en ligne) */
  if (!triangles.length) {
    for (const maillage of doc.meshes || []) {
      for (const primitive of maillage.primitives || []) ajouterPrimitive(primitive, identite());
    }
  }
  if (triangles.length > MAX_TRIANGLES) triangles.length = MAX_TRIANGLES;
  return { triangles, sommets, primitives, fileName };
}

/* ─────────────────────────── lecture DXF ─────────────────────────── */

/**
 * DXF → triangles. Deux écritures seulement, celles qui portent réellement de
 * la 3D dans un DXF :
 *
 *   · **3DFACE** — le maillage tel qu'il a été exporté (SketchUp, AutoCAD,
 *     ArchiCAD) : trois ou quatre coins, chacun avec son altitude ;
 *   · **polylignes fermées** — des contours au sol ; ils sont **extrudés** sur
 *     une hauteur que l'utilisateur décide (un DXF de plan ne porte aucune
 *     hauteur de bâtiment).
 *
 * Le reste (lignes ouvertes, points, textes) ne fait pas une maquette : c'est
 * compté et annoncé, jamais extrudé au hasard.
 *
 * @param {string} texte DXF ASCII
 * @param {object} [o] { hauteur = 3 (m), fileName }
 * @returns {{triangles:Array, faces3d:number, polylignes:number, ignorees:number,
 *            hauteur:number, fileName:string}}
 */
export function trianglesDXF(texte, { hauteur = 3, fileName = 'maquette.dxf' } = {}) {
  const lu = parseDxfText(texte, { fileName });
  const h = Number(hauteur) > 0 ? Number(hauteur) : 3;
  const triangles = [];
  let faces3d = 0, polylignes = 0, ignorees = 0;

  const pousser = pts => {
    if (pts.length < 3) return;
    for (let k = 1; k < pts.length - 1; k++) triangles.push([pts[0], pts[k], pts[k + 1]]);
  };

  for (const entite of lu.entities || []) {
    if (entite.kind === 'face3d') {
      const pts = (entite.pts3 || []).filter(p => p.every(Number.isFinite));
      if (pts.length >= 3) { pousser(pts); faces3d++; }
      else ignorees++;
      continue;
    }
    if (entite.kind === 'poly') {
      const z = Number(entite.z) || 0;
      const pts = (entite.pts || []).filter(p => Array.isArray(p) && p.length >= 2);
      if (pts.length < 3) { ignorees++; continue; }
      const bas = pts.map(([x, y]) => [x, y, z]);
      const haut = pts.map(([x, y]) => [x, y, z + h]);
      pousser(haut);                                   // toiture
      for (let i = 0; i < pts.length; i++) {
        const j = (i + 1) % pts.length;
        triangles.push([bas[i], bas[j], haut[j]]);
        triangles.push([bas[i], haut[j], haut[i]]);
      }
      polylignes++;
      continue;
    }
    ignorees++;
  }
  if (triangles.length > MAX_TRIANGLES) triangles.length = MAX_TRIANGLES;
  return { triangles, faces3d, polylignes, ignorees, hauteur: h, fileName };
}

/* ─────────────────────────── mesures et recalage ─────────────────────────── */

/* Boîte englobante et dimensions d'une maquette (mètres du fichier source). */
export function mesurerMaquette(triangles) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const triangle of triangles || []) {
    for (const [x, y, z] of triangle) {
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return {
    min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    largeur: maxX - minX, profondeur: maxY - minY, hauteur: maxZ - minZ,
    centre: [(minX + maxX) / 2, (minY + maxY) / 2],
    triangles: (triangles || []).length
  };
}

/**
 * Recalage : la maquette est centrée, tournée autour de l'axe vertical, mise à
 * l'échelle, puis posée sur le site.
 *
 * @param {Array} triangles   triangles en coordonnées du fichier
 * @param {object} o
 *   · centre      [x, y] où poser le centre de la maquette (mètres locaux du site)
 *   · altitude    altitude du sol au point de pose (m) — la base de la maquette s'y pose
 *   · echelle     facteur appliqué aux dimensions du fichier (1 = tel quel)
 *   · rotationDeg rotation autour de l'axe vertical, en degrés (sens horaire)
 *   · decalage    [dx, dy] ajustement fin en mètres
 *   · hauteurCible hauteur visée (m) : si fournie, l'échelle est calculée pour
 *                 que la hauteur totale du modèle atteigne cette valeur (c'est
 *                 le seul repère qu'on puisse comparer à un bâtiment réel)
 * @returns {{triangles:Array, stats:object, echelle:number}}
 */
export function recalerMaquette(triangles, o = {}) {
  const mesures = mesurerMaquette(triangles);
  if (!mesures) return { triangles: [], stats: null, echelle: 1 };
  const echelleDemandee = Number(o.echelle);
  const hauteurCible = Number(o.hauteurCible);
  const echelle = hauteurCible > 0 && mesures.hauteur > 0
    ? hauteurCible / mesures.hauteur
    : (Number.isFinite(echelleDemandee) && echelleDemandee > 0 ? echelleDemandee : 1);
  const rotation = (Number(o.rotationDeg) || 0) * D2R;
  const cos = Math.cos(rotation), sin = Math.sin(rotation);
  const [cx, cy] = Array.isArray(o.centre) ? o.centre : [0, 0];
  const [dx, dy] = Array.isArray(o.decalage) ? o.decalage : [0, 0];
  const altitude = Number(o.altitude) || 0;
  const base = mesures.min[2];
  const sortie = (triangles || []).map(triangle => triangle.map(([x, y, z]) => {
    const lx = (x - mesures.centre[0]) * echelle;
    const ly = (y - mesures.centre[1]) * echelle;
    /* rotation horaire vue du dessus : x vers l'est, y vers le nord */
    return [cx + dx + lx * cos + ly * sin, cy + dy - lx * sin + ly * cos, altitude + (z - base) * echelle];
  }));
  const stats = mesurerMaquette(sortie);
  return { triangles: sortie, stats, echelle };
}

/* Emprise au sol (silhouette) : les triangles projetés. Le plan les remplit
   dans un seul tracé (règle « nonzero »), ce qui donne l'empreinte du modèle
   sans avoir à calculer une union de polygones. */
export function empreinteMaquette(triangles) {
  const out = [];
  for (const triangle of triangles || []) {
    const pts = triangle.map(([x, y]) => [x, y]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (pts.length === 3) out.push(pts);
  }
  return out;
}

/* Contrôle de vraisemblance : une maquette de 3 m ou de 3 km posée sans
   réglage est presque toujours une erreur d'unités. On le dit, sans bloquer. */
export function avertissementEchelle(stats, { empriseM = 1200 } = {}) {
  if (!stats) return null;
  const plusGrand = Math.max(stats.largeur, stats.profondeur);
  if (plusGrand > empriseM * 3) return 'maquette très grande pour cette emprise : vérifiez l’échelle (mm ? cm ?)';
  if (plusGrand < 2) return 'maquette minuscule (moins de 2 m) : vérifiez l’unité du fichier (cm, mm ?)';
  if (stats.hauteur > 300) return 'hauteur supérieure à 300 m : vérifiez l’axe vertical (Y vers le haut ?)';
  return null;
}

/* ─────────────────────── calage dans la parcelle ─────────────────────── */

/* Angle (degrés, sens trigonométrique, depuis l'est) du plus long côté d'un
   anneau : c'est l'axe naturel d'une parcelle, et le repère auquel on aligne
   une maquette. */
export function axeDeParcelle(parcelle) {
  const pts = (parcelle || []).filter(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite));
  if (pts.length < 3) return null;
  let meilleur = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const longueur = Math.hypot(dx, dy);
    if (!meilleur || longueur > meilleur.longueur) {
      meilleur = { longueur, angle: Math.atan2(dy, dx) * 180 / Math.PI };
    }
  }
  return meilleur && meilleur.longueur > 0 ? meilleur.angle : null;
}

/**
 * Calage automatique : la maquette est mise à l'échelle pour tenir **dans la
 * parcelle dessinée**, tournée pour que son plus grand côté suive le plus long
 * côté de la parcelle, et centrée sur la parcelle. Ce sont des réglages, pas
 * une vérité : ils atterrissent dans les champs, où l'utilisateur peut les
 * corriger, et la planche écrit ce qui a servi.
 *
 * @returns {{centre:number[], echelle:number, rotation:number,
 *            largeur:number, profondeur:number, parcelleLargeur:number,
 *            parcelleProfondeur:number}|null}
 */
export function calerSurParcelle(triangles, parcelle, { marge = 0.06, aligner = true } = {}) {
  const mesures = mesurerMaquette(triangles);
  const pts = (parcelle || []).filter(p => Array.isArray(p) && p.length >= 2 && p.every(Number.isFinite));
  if (!mesures || pts.length < 3) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const parcelleLargeur = maxX - minX, parcelleProfondeur = maxY - minY;
  if (!(parcelleLargeur > 0) || !(parcelleProfondeur > 0)) return null;
  const taux = Math.max(0, Math.min(0.45, Number(marge)));
  const utileW = parcelleLargeur * (1 - 2 * taux);
  const utileH = parcelleProfondeur * (1 - 2 * taux);

  /* Rotation : le plus grand côté de la maquette suit le plus long côté de la
     parcelle. `recalerMaquette` tourne **dans le sens horaire** ; l'angle d'un
     côté se lit dans le sens trigonométrique, d'où les signes. */
  let rotation = 0;
  if (aligner) {
    const angle = axeDeParcelle(pts);
    if (angle !== null) {
      const modelePortrait = mesures.profondeur > mesures.largeur;
      rotation = modelePortrait ? 90 - angle : -angle;
    }
  }
  /* Emprise de la maquette **après** rotation (boîte d'une boîte tournée), puis
     échelle : c'est l'ordre qui garantit qu'elle tient vraiment dans la parcelle. */
  const r = rotation * Math.PI / 180;
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const largeurTournee = mesures.largeur * c + mesures.profondeur * s;
  const profondeurTournee = mesures.largeur * s + mesures.profondeur * c;
  const echelle = Math.min(
    largeurTournee > 0 ? utileW / largeurTournee : Infinity,
    profondeurTournee > 0 ? utileH / profondeurTournee : Infinity
  );
  /* Rotation ramenée dans [0, 360) : la valeur affichée dans le champ doit se
     lire d'un coup d'œil, sans signe négatif à interpréter. */
  const rotationAffichee = ((rotation % 360) + 360) % 360;
  return {
    centre: [(minX + maxX) / 2, (minY + maxY) / 2],
    /* quatre décimales : au-delà, le champ n'affiche plus qu'un bruit de
       calcul (1,5085714285714285) sans gagner un millimètre sur le terrain */
    echelle: Number.isFinite(echelle) && echelle > 0 ? Math.round(echelle * 1e4) / 1e4 : 1,
    rotation: rotationAffichee,
    largeur: largeurTournee,
    profondeur: profondeurTournee,
    parcelleLargeur, parcelleProfondeur
  };
}
