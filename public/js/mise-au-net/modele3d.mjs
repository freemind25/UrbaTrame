/* Mise au net · la maquette et sa vue axonométrique
   ─────────────────────────────────────────────────────────────────────────
   Une seule source pour les trois usages :

     · la vue 3D dessinée sur la planche (axonométrie en SVG, sans WebGL,
       donc sans dépendance ni pilote graphique) ;
     · le maillage exporté en OBJ (Rhino, Blender, SketchUp, ArchiCAD) ;
     · le maillage exporté en STL, et les volumes repris dans l'IFC.

   Le principe est celui d'Altiplan : le sol vient du modèle de terrain
   (grille d'altitudes), le bâti des emprises extrudées jusqu'à leur hauteur.
   Les hauteurs manquantes sont estimées et **signalées comme telles** — une
   maquette n'est pas un levé.

   Aucune dépendance au DOM : la page et les tests Node évaluent ce module. */

import { polygonArea } from '../atelier/geometry.mjs';
import { normale } from '../atelier/exports.mjs';
import { ombreDeRing, vecteurSoleil } from './soleil.mjs';

export const HAUTEUR_DEFAUT = 9;                 // mètres, une R+2 courante
export const AZIMUT_DEFAUT = 45;                 // degrés, convention axonométrique
export const ELEVATION_DEFAUT = 35.264;           // degrés, vraie isométrie
const D2R = Math.PI / 180;

/* Altitude du terrain en un point du repère local (mètres), interpolée
   bilinéairement dans la grille — même convention qu'Altiplan : la ligne 0
   est au nord, la colonne 0 à l'ouest, la grille couvre [-R, R]². */
export function altitudeLocale(grille, x, y, R) {
  if (!grille || !Array.isArray(grille.grid) || !grille.grid.length) return 0;
  const n = grille.n || grille.grid.length;
  if (n < 2) return grille.grid[0][0] || 0;
  const r = Math.max(0, Math.min(n - 1, (R - y) / (2 * R) * (n - 1)));
  const c = Math.max(0, Math.min(n - 1, (x + R) / (2 * R) * (n - 1)));
  const j = Math.min(n - 2, Math.floor(r)), i = Math.min(n - 2, Math.floor(c));
  const fr = r - j, fc = c - i;
  const g = (a, b) => Number(grille.grid[a]?.[b]) || 0;
  return (g(j, i) * (1 - fr) + g(j + 1, i) * fr) * (1 - fc)
    + (g(j, i + 1) * (1 - fr) + g(j + 1, i + 1) * fr) * fc;
}

/* Hauteur retenue pour un bâtiment sans hauteur taguée : la médiane des
   hauteurs connues du site, bornée à [3, 30] m — jamais une valeur inventée
   au hasard, et toujours comptée comme estimée. */
export function hauteurDeReference(bati, demandee) {
  if (Number(demandee) > 0) return Number(demandee);
  const connues = (bati || []).map(b => Number(b.h)).filter(h => h > 0).sort((a, b) => a - b);
  if (!connues.length) return HAUTEUR_DEFAUT;
  const mediane = connues[Math.floor(connues.length / 2)];
  return Math.max(3, Math.min(30, mediane));
}

/* Maillage du relief : un quadrilatère par cellule, échantillonné pour rester
   sous `maxQuads` faces (une grille 48×48 ferait déjà 2 209 quads). */
function maillageTerrain(grille, R, maxQuads = 1600) {
  if (!grille || !Array.isArray(grille.grid) || grille.grid.length < 2) return [];
  const n = grille.n || grille.grid.length;
  const pas = Math.max(1, Math.round((n - 1) / Math.max(1, Math.floor(Math.sqrt(maxQuads)))));
  const sortie = [];
  for (let j = 0; j + pas < n; j += pas) {
    for (let i = 0; i + pas < n; i += pas) {
      const cote = (2 * R) / (n - 1) * pas;
      const x0 = -R + i * (2 * R) / (n - 1), x1 = x0 + cote;
      const y1 = R - j * (2 * R) / (n - 1), y0 = y1 - cote;
      /* la ligne 0 de la grille est au nord, la colonne 0 à l'ouest :
         (x0, y0) est donc au sud-ouest, donc ligne j+pas, colonne i */
      const z = (jj, ii) => Number(grille.grid[jj]?.[ii]) || 0;
      const zSO = z(j + pas, i), zSE = z(j + pas, i + pas);
      const zNE = z(j, i + pas), zNO = z(j, i);
      sortie.push({ pts: [[x0, y0, zSO], [x1, y0, zSE], [x1, y1, zNE]], type: 'sol' });
      sortie.push({ pts: [[x0, y0, zSO], [x1, y1, zNE], [x0, y1, zNO]], type: 'sol' });
    }
  }
  return sortie;
}

/**
 * Construit la maquette à partir de la scène de planche (`scene()` de
 * `planche.mjs`) : relief, bâti extrudé.
 * @param {object} sc  { bati:[{ring,h}], emprise:{R}, ... }
 * @param {object} ctx contexte Altiplan (pour la grille de terrain)
 * @param {object} o   { hauteurBati, sol (bool), maxQuads }
 */
export function modeleDeScene(sc, ctx, o = {}) {
  const R = Number(sc?.emprise?.R) || Number(ctx?.curR) || 600;
  const grille = grilleDe(ctx);
  const ref = grille ? Number(grille.min) : 0;
  const hauteurRef = hauteurDeReference(sc?.bati, o.hauteurBati);
  const faces = [];
  const batiments = [];

  if (o.sol !== false) faces.push(...maillageTerrain(grille, R, o.maxQuads));

  let estimees = 0;
  const hauteurs = [];
  (sc?.bati || []).forEach((b, index) => {
    const ring = (b.ring || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (ring.length < 3) return;
    const tag = Number(b.h) > 0 ? Number(b.h) : 0;
    const h = tag || hauteurRef;
    if (!tag) estimees++;
    hauteurs.push(h);
    /* Le pied est posé au point bas de l'emprise : un bâtiment ne flotte pas
       sur un terrain en pente, il s'y enfonce un peu. */
    const zs = ring.map(([x, y]) => altitudeLocale(grille, x, y, R));
    const z0 = Math.min(...zs);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b2 = ring[(i + 1) % ring.length];
      if (Math.hypot(b2[0] - a[0], b2[1] - a[1]) < 0.05) continue;
      faces.push({
        type: 'mur', id: index,
        pts: [[a[0], a[1], z0], [b2[0], b2[1], z0], [b2[0], b2[1], z0 + h], [a[0], a[1], z0 + h]]
      });
    }
    faces.push({ type: 'toit', id: index, pts: ring.map(([x, y]) => [x, y, z0 + h]) });
    batiments.push({
      index, ring, h, estimee: !tag, z0,
      aire: Math.abs(polygonArea(ring)),
      nom: b.nom || '', etiquette: b.t || ''
    });
  });

  /* Maquette du projet importée (OBJ, GLB) : elle n'est ni un bâtiment OSM ni
     un volume estimé — elle arrive déjà en triangles, posée par l'utilisateur,
     et reste identifiée comme telle dans les stats et dans les exports. */
  let importes = 0;
  for (const triangle of o.importee || []) {
    if (!Array.isArray(triangle) || triangle.length < 3) continue;
    const pts = triangle.map(p => [Number(p[0]), Number(p[1]), Number(p[2])]);
    if (!pts.every(p => p.every(Number.isFinite))) continue;
    faces.push({ type: 'importe', id: -1, pts });
    importes++;
  }

  /* Arbres : un tronc et une couronne conique par sujet, posés sur le
     terrain. Ils restent des volumes indicatifs — un arbre OSM est un point
     géolocalisé, pas un relevé dendrométrique. */
  const arbres = [];
  if (o.arbres !== false) {
    (sc?.arbres || []).forEach((t, index) => {
      const x = Number(t.x), y = Number(t.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const h = Math.max(2, Math.min(35, Number(t.h) || 6));
      const r = Math.max(1, Math.min(8, Number(t.r) || h * 0.22));
      const z0 = altitudeLocale(grille, x, y, R);
      const sides = o.detailArbres === 'fin' ? 7 : 5;
      const trunkH = Math.min(2.2, h * 0.24), trunkR = Math.max(0.18, r * 0.12);
      const anneau = (rayon, z) => Array.from({ length: sides }, (_, k) => {
        const a = 2 * Math.PI * k / sides;
        return [x + Math.cos(a) * rayon, y + Math.sin(a) * rayon, z0 + z];
      });
      const base = anneau(trunkR, 0), haut = anneau(trunkR * 0.76, trunkH);
      const couronne = anneau(r, trunkH * 0.72), pointe = [x, y, z0 + h];
      for (let k = 0; k < sides; k++) {
        const n = (k + 1) % sides;
        faces.push({ type: 'tronc', id: index, pts: [base[k], base[n], haut[n], haut[k]] });
        faces.push({ type: 'arbre', id: index, pts: [couronne[k], couronne[n], pointe] });
      }
      arbres.push({ x, y, z: z0, h, r, espece: t.espece || '' });
    });
  }

  /* Ombres portées, posées sur le sol de chaque bâtiment (z0 + 3 cm pour ne
     pas clignoter avec le maillage du terrain). Une ombre reste une ombre :
     elle sera écrite en face de type `ombre`, jamais exportée comme volume. */
  let ombres = 0;
  if (o.soleil && o.ombres !== false) {
    for (const b of batiments) {
      for (const ring of ombreDeRing(b.ring, b.h, o.soleil)) {
        if (ring.length < 3) continue;
        faces.push({ type: 'ombre', id: b.index, pts: ring.map(([x, y]) => [x, y, b.z0 + 0.03]) });
        ombres++;
      }
    }
  }

  const altitudes = faces.filter(f => f.type === 'sol').flatMap(f => f.pts.map(p => p[2]));
  return {
    faces, batiments, arbres, terrainRef: ref, R,
    hauteurReference: hauteurRef,
    stats: {
      batiments: batiments.length,
      arbres: arbres.length,
      importes,
      ombres,
      estimees,
      hauteurReference: hauteurRef,
      hauteurMax: hauteurs.length ? Math.max(...hauteurs) : 0,
      zMin: altitudes.length ? Math.min(...altitudes) : ref,
      zMax: altitudes.length ? Math.max(...altitudes) : ref,
      quadsSol: faces.filter(f => f.type === 'sol').length
    }
  };
}

function grilleDe(ctx) {
  const t = ctx?.terrain;
  if (!t || !Array.isArray(t.grid) || !t.grid.length) return null;
  let min = Infinity, max = -Infinity;
  for (const r of t.grid) for (const v of r) { if (v < min) min = v; if (v > max) max = v; }
  return { grid: t.grid, n: t.grid.length, min, max, rayon: Number(t.radius) || Number(ctx?.curR) || 600 };
}

/* ─────────────────────── axonométrie ─────────────────────── */

/**
 * Projette la maquette en axonométrie et trie les faces de l'arrière vers
 * l'avant (algorithme du peintre). Renvoie des polygones 2D en mètres.
 * @param {object} modele sortie de modeleDeScene
 * @param {{azimut?:number, elevation?:number}} o
 * @returns {{faces:Array<{pts:number[][], type:string, lum:number, profondeur:number}>,
 *            bbox:{x0:number,y0:number,x1:number,y1:number}}}
 */
export function vueAxon(modele, o = {}) {
  const a = (Number(o.azimut) || AZIMUT_DEFAUT) * D2R;
  const e = (Number(o.elevation) || ELEVATION_DEFAUT) * D2R;
  /* repère écran : u vers la droite, v vers le haut, w vers l'observateur */
  const u = [-Math.sin(a), Math.cos(a), 0];
  const v = [-Math.cos(a) * Math.sin(e), -Math.sin(a) * Math.sin(e), Math.cos(e)];
  const w = [Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)];
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  /* Lumière : le soleil de la planche quand il est fourni (il éclaire alors
     les façades du bon côté), sinon une lumière de dessin au-dessus et à
     gauche de l'observateur. */
  const L = o.soleilVecteur && o.soleilVecteur.every(Number.isFinite)
    ? o.soleilVecteur : [-0.42, 0.36, 0.83];
  const LN = Math.hypot(...L) || 1;

  const faces = [];
  for (const f of modele?.faces || []) {
    if (!f.pts || f.pts.length < 3) continue;
    const pts = f.pts.map(p => [dot(p, u), dot(p, v)]);
    if (!pts.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) continue;
    const n = f.pts.length >= 3 ? normale(f.pts[0], f.pts[1], f.pts[2]) : [0, 0, 1];
    const eclaire = Math.max(0, (n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / LN);
    let profondeur = 0;
    for (const p of f.pts) profondeur += dot(p, w);
    faces.push({
      pts, type: f.type || 'mur', id: f.id,
      /* face vue de dos : on l'assombrit au lieu de l'effacer, sinon les murs
         d'une cour intérieure disparaissent */
      lum: Math.round((0.34 + 0.66 * eclaire) * 100) / 100,
      profondeur: profondeur / f.pts.length
    });
  }
  /* Le sol est un fond, pas un voile : trié à part et toujours dessiné avant
     le bâti. Sans cela, les grands triangles du relief passent devant les
     toits et la maquette paraît vide. */
  const sols = faces.filter(f => f.type === 'sol').sort((p, q) => p.profondeur - q.profondeur);
  const ombres = faces.filter(f => f.type === 'ombre').sort((p, q) => p.profondeur - q.profondeur);
  const volumes = faces.filter(f => f.type !== 'sol' && f.type !== 'ombre')
    .sort((p, q) => p.profondeur - q.profondeur);
  faces.length = 0;
  faces.push(...sols, ...ombres, ...volumes);

  const xs = faces.flatMap(f => f.pts.map(p => p[0]));
  const ys = faces.flatMap(f => f.pts.map(p => p[1]));
  return {
    faces,
    bbox: xs.length
      ? { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
      : { x0: 0, y0: 0, x1: 1, y1: 1 }
  };
}

/* Étendue horizontale de la vue, en mètres — sert à choisir l'échelle. */
export function largeurVue(vue) {
  const b = vue?.bbox || { x0: 0, y0: 0, x1: 1, y1: 1 };
  return Math.max(1, b.x1 - b.x0);
}

export function hauteurVue(vue) {
  const b = vue?.bbox || { x0: 0, y0: 0, x1: 1, y1: 1 };
  return Math.max(1, b.y1 - b.y0);
}
