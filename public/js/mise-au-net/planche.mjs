/* Mise au net · composition de la planche à l'échelle
   ─────────────────────────────────────────────────────────────────────────
   Transforme les données déjà récupérées par Altiplan (ctx.D, ctx.terrain)
   en une planche imprimable : 1 unité SVG = 1 millimètre de papier, si bien
   que le dessin est déjà à l'échelle demandée.

   Trois écritures graphiques sur la même emprise :
     · site         — plan de situation lisible (bâti, voirie, eau, végétation, courbes)
     · figure-fond  — bâti noir sur sol blanc
     · nolli        — bâti gris foncé, espaces publics blancs cernés

   Aucune dépendance au DOM : ce module est évalué aussi bien par la page que
   par les tests Node. Il réutilise la géométrie d'Altiplan (geometry.mjs) et
   les courbes de niveau du noyau (exports.mjs + FMEngine.contours) plutôt que
   de les réécrire. */

import {
  toLocal, polygonArea, insideShape, insideRect, insideEmprise,
  clipPolygonToCircle, clipPolygonToSquare, clipPolylineToSquare,
  clipPolygonToRect, clipPolylineToRect
} from '../atelier/geometry.mjs';
import { courbesDeNiveau, grilleTerrain, equidistance, recadrer, coupe as coupeTopo, pasRond } from '../atelier/exports.mjs';
import { arbresDepuisRangées } from '../atelier/osm-data.mjs';
import { soleilDeSite, ombreDeRing, legendeSoleil, vecteurSoleil, SOLEIL_DEFAUT } from './soleil.mjs';
import { modeleDeScene, vueAxon, largeurVue, hauteurVue, hauteurDeReference, altitudeLocale } from './modele3d.mjs';

/* Série A complète : une planche d'atelier va de la feuille A4 au tirage A0,
   et le format ne change que le cadre — le dessin reste à l'échelle. */
export const PAPERS = Object.freeze({
  A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841]
});
/* Échelles courantes, du détail de parcelle (1:100) au plan de situation. */
export const SCALES = Object.freeze([100, 125, 150, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 10000]);
/* Quadrants isométriques : quatre azimuts de travail, choisis au lieu d'être
   devinés. Convention du module : l'azimut se compte depuis l'est. */
export const QUADRANTS = Object.freeze([
  { id: 'NE', fr: 'nord-est', azimut: 45 },
  { id: 'SE', fr: 'sud-est', azimut: 315 },
  { id: 'SO', fr: 'sud-ouest', azimut: 225 },
  { id: 'NO', fr: 'nord-ouest', azimut: 135 }
]);
/* Largeur de couronne d'un arbre, en part de sa hauteur — même convention
   que le maillage d'Altiplan, pour que le plan et la maquette concordent. */
const COURONNE = 0.30;
/* Plafond de sujets dessinés : au-delà, la planche devient illisible et le
   SVG trop lourd pour un tirage A0. */
export const MAX_ARBRES = 4000;
export const MARGIN = 12;
/* Trois planches possibles : le plan, la maquette axonométrique, la coupe. */
export const VUES = Object.freeze({
  plan: { fr: 'Plan', en: 'Plan' },
  axo: { fr: 'Axonométrie', en: 'Axonometric' },
  coupe: { fr: 'Coupe', en: 'Section' }
});
export const STYLES = Object.freeze({
  site: { fr: 'Plan de site', en: 'Site plan' },
  'figure-fond': { fr: 'Figure-fond', en: 'Figure-ground' },
  nolli: { fr: 'Nolli', en: 'Nolli' }
});
export const LAYERS = Object.freeze({
  bati: { fr: 'Bâti', en: 'Buildings' },
  voirie: { fr: 'Voirie', en: 'Streets' },
  eau: { fr: 'Eau', en: 'Water' },
  vegetation: { fr: 'Végétation', en: 'Greenery' },
  courbes: { fr: 'Courbes', en: 'Contours' },
  arbres: { fr: 'Arbres', en: 'Trees' },
  parcelle: { fr: 'Parcelle', en: 'Plot' }
});
/* Largeur de chaussée utilisée seulement quand la donnée n'en porte pas. */
const LARGEURS = Object.freeze({
  motorway: 18, trunk: 16, primary: 13, secondary: 10, tertiary: 8, residential: 6,
  living_street: 5, unclassified: 5.5, service: 3.5, pedestrian: 4, footway: 2,
  path: 1.6, cycleway: 2, steps: 2, track: 3
});

const esc = value => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n1 = v => Math.round(v * 10) / 10;
const pathDe = (pts, ferme) => {
  if (!pts || !pts.length) return '';
  const [x0, y0] = pts[0];
  let d = `M${n1(x0)},${n1(y0)}`;
  for (let i = 1; i < pts.length; i++) d += `L${n1(pts[i][0])},${n1(pts[i][1])}`;
  return d + (ferme ? 'Z' : '');
};

/* ─────────────────────────── emprise et échelle ─────────────────────────── */

/* Diamètre (ou côté) de l'emprise étudiée, en mètres. */
export function tailleEmprise(ctx) {
  const R = Number(ctx?.curR) || 600;
  return 2 * R;
}

/* Forme de l'emprise : cercle (défaut), carré, ou rectangle aux proportions
   du cadre de planche. */
export function formeEmprise(ctx) {
  const f = ctx?.shape;
  return f === 'square' || f === 'rect' ? f : 'circle';
}

/* Demi-dimensions de l'emprise, en mètres. Pour le rectangle, on retient le
   plus grand cadre aux proportions de la planche **inscrit dans la zone
   récupérée** (le disque de rayon R) : sa demi-diagonale vaut R, donc aucun
   point du cadre ne sort des données. Le gain n'est pas la surface mais
   l'échelle : un rectangle qui épouse le papier se dessine deux fois plus
   fin qu'un cercle de même rayon, dont les coins de feuille restent vides. */
export function demiEmprise(ctx, o = {}) {
  const R = Number(ctx?.curR) || 600;
  if (formeEmprise(ctx) !== 'rect') return { hx: R, hy: R };
  const [pw, ph] = formatPapier(o.paper, o.orientation);
  const dispoW = pw - 2 * MARGIN, dispoH = ph - 2 * MARGIN;
  if (!(dispoW > 0) || !(dispoH > 0)) return { hx: R, hy: R };
  const ratio = dispoW / dispoH;
  const norme = Math.hypot(ratio, 1);
  return { hx: R * ratio / norme, hy: R / norme };
}

/* Rotation du plan, en degrés dans le sens horaire (0 = nord en haut), bornée
   à [0, 360). Un plan d'atelier se fait souvent tourner pour aligner une rue
   sur le bord de la feuille. */
export function rotationPlan(o = {}) {
  const v = Number(o.rotation);
  if (!Number.isFinite(v)) return 0;
  return ((v % 360) + 360) % 360;
}

/* Étendue dessinée de l'emprise : [largeur, hauteur] en mètres, **boîte
   englobante après rotation** — sans quoi un plan tourné déborderait de la
   feuille alors que l'échelle « auto » jurerait le contraire. */
export function dimensionsEmprise(ctx, o = {}) {
  const { hx, hy } = demiEmprise(ctx, o);
  /* Un cercle tourne sans changer d'emprise ; un carré ou un rectangle, non :
     ce sont leurs coins qui définissent la boîte englobante. */
  if (formeEmprise(ctx) === 'circle') return [2 * hx, 2 * hy];
  const r = rotationPlan(o) * Math.PI / 180;
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  return [2 * (hx * c + hy * s), 2 * (hx * s + hy * c)];
}

/* Point papier → coordonnées locales du site, inverse exact du cadrage de la
   planche (rotation comprise). La page s'en sert pour dessiner la parcelle et
   tracer l'axe de coupe ; les tests vérifient l'aller-retour. */
export function pointPapierVersLocal(point, { k, cx, cy, vx = 0, vy = 0, rotation = 0 } = {}) {
  const r = rotation * Math.PI / 180;
  const dxs = (Number(point?.x) - cx) / k;                 // mm papier → mètres
  const dys = (cy - Number(point?.y)) / k;
  const cos = Math.cos(r), sin = Math.sin(r);
  /* rotation horaire du contenu ⇒ rotation antihoraire pour revenir au nord */
  return [vx + dxs * cos - dys * sin, vy + dxs * sin + dys * cos];
}

/* Plus petite échelle (la plus précise) dont la planche contient toute l'emprise. */
export function echelleAjustee(ctx, o = {}) {
  const [pw, ph] = formatPapier(o.paper, o.orientation);
  const dispoW = pw - 2 * MARGIN, dispoH = ph - 2 * MARGIN;
  const [ex, ey] = dimensionsEmprise(ctx, o);
  const besoin = Math.max(1000 * ex / dispoW, 1000 * ey / dispoH);
  return SCALES.find(s => s >= besoin) || SCALES[SCALES.length - 1];
}

export function formatPapier(paper = 'A3', orientation = 'paysage') {
  const [w, h] = PAPERS[paper] || PAPERS.A3;
  return String(orientation).startsWith('portrait') ? [h, w] : [w, h];
}

/* Altitude du terrain au centre du site, lue dans la grille — la même
   interpolation que la maquette. `null` quand aucun relief n'est chargé. */
export function altitudeCentre(ctx) {
  const T = grilleTerrain(ctx);
  if (!T) return null;
  const R = Number(T.rayon) || Number(ctx?.curR) || 600;
  const z = altitudeLocale({ grid: T.grid, n: T.n }, 0, 0, R);
  return Number.isFinite(z) ? z : null;
}

/* ─────────────────────────── scène en mètres ─────────────────────────── */

/* Arbres de l'emprise : les points tagués d'OpenStreetMap, plus un sujet tous
   les 7 m le long des rangées (allées, plantations) — même règle qu'Altiplan.
   La planche, la maquette et le DXF passent par ici, donc ils comptent
   exactement les mêmes sujets ; hors emprise, rien n'est retenu. */
export function arbresDansEmprise(ctx, o = {}) {
  const R = Number(ctx?.curR) || 600;
  const forme = formeEmprise(ctx);
  const { hx, hy } = demiEmprise(ctx, o);
  const origine = { lat: Number(ctx?.sLat) || 0, lon: Number(ctx?.sLng) || 0 };
  const D = ctx?.D || {};
  const sujets = [
    ...(D.trees || []).map(t => ({ lat: t.lat, lon: t.lon, h: t.h, espece: t.espece || '', nom: t.nom || '' })),
    ...arbresDepuisRangées(D.treeRows || [], { limite: MAX_ARBRES })
  ];
  const arbres = [];
  for (const t of sujets) {
    if (arbres.length >= MAX_ARBRES) break;
    const lat = Number(t.lat), lon = Number(t.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const [x, y] = toLocal([lat, lon], origine);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!insideEmprise(x, y, R, forme, hx, hy)) continue;
    const h = Number(t.h) > 0 ? Math.min(40, Number(t.h)) : 6;
    arbres.push({ x, y, h, r: Math.max(1, h * COURONNE), espece: t.espece || '', nom: t.nom || '' });
  }
  return arbres;
}

/* Ramène bâti, voirie, eau, végétation et courbes dans le repère local
   (x est, y nord, mètres), découpés à l'emprise — même règle qu'Altiplan. */
export function scene(ctx, o = {}) {
  const R = Number(ctx?.curR) || 600;
  const forme = formeEmprise(ctx);
  const { hx, hy } = demiEmprise(ctx, o);
  const origine = { lat: Number(ctx?.sLat) || 0, lon: Number(ctx?.sLng) || 0 };
  const D = ctx?.D || {};
  const dans = (x, y) => insideEmprise(x, y, R, forme, hx, hy);
  const coupePoly = pts => (forme === 'rect' ? clipPolygonToRect(pts, hx, hy)
    : forme === 'square' ? clipPolygonToSquare(pts, R) : clipPolygonToCircle(pts, R));
  const coupeLigne = pts => (forme === 'rect' ? clipPolylineToRect(pts, hx, hy)
    : forme === 'square' ? clipPolylineToSquare(pts, R) : recadrer(pts, R));
  const local = g => (Array.isArray(g) ? g : [])
    .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map(([lat, lon]) => toLocal([lat, lon], origine));

  const garde = nom => !o.couches || o.couches[nom] !== false;

  const bati = [];
  if (garde('bati')) {
    for (const b of D.build || []) {
      const pts = local(b.g);
      if (pts.length < 3) continue;
      const anneau = coupePoly(pts);
      if (!anneau || anneau.length < 3) continue;
      bati.push({ ring: anneau, h: Number(b.h) > 0 ? Number(b.h) : 0, t: b.t || '', nom: b.nom || '' });
    }
  }

  const voirie = [];
  if (garde('voirie')) {
    for (const r of D.roads || []) {
      const pts = local(r.g);
      if (pts.length < 2) continue;
      const largeur = Number(r.width) > 0 ? Number(r.width) : (LARGEURS[r.h] || 4);
      for (const morceau of coupeLigne(pts)) {
        if (morceau && morceau.length >= 2) {
          voirie.push({ pts: morceau, largeur, kind: r.h || '', nom: r.n || '' });
        }
      }
    }
  }

  const eaux = [], verts = [];
  for (const g of D.green || []) {
    const pts = local(g.g);
    if (pts.length < 3) continue;
    const anneau = coupePoly(pts);
    if (!anneau || anneau.length < 3) continue;
    const cible = g.k === 'w' ? eaux : verts;
    if (g.k === 'w' && !garde('eau')) continue;
    if (g.k !== 'w' && !garde('vegetation')) continue;
    cible.push({ ring: anneau, area: polygonArea(anneau), k: g.k });
  }

  const arbres = garde('arbres') ? arbresDansEmprise(ctx, o) : [];

  let courbes = [];
  let altitudes = { min: null, max: null, equi: 0 };
  if (garde('courbes')) {
    const T = grilleTerrain(ctx);
    if (T) {
      altitudes = { min: T.min, max: T.max, equi: equidistance(T.range, o.equidistance) };
      for (const c of courbesDeNiveau(T, altitudes.equi, globalThis.FMEngine)) {
        for (const morceau of coupeLigne(c.pts)) {
          if (morceau && morceau.length > 1) courbes.push({ pts: morceau, z: c.niveau });
        }
      }
    }
  }

  /* Emprise : cercle, carré ou rectangle, tracée en pointillés — ce qui est
     dessiné au-delà n'a pas été étudié. */
  const contour = [];
  const pas = Math.PI / 64;
  if (forme === 'circle') {
    for (let a = 0; a < 2 * Math.PI - 1e-9; a += pas) contour.push([Math.cos(a) * R, Math.sin(a) * R]);
  } else if (forme === 'rect') {
    contour.push([-hx, hy], [hx, hy], [hx, -hy], [-hx, -hy]);
  } else {
    contour.push([-R, R], [R, R], [R, -R], [-R, -R]);
  }

  return { bati, voirie, eaux, verts, arbres, courbes, altitudes, emprise: { forme, R, hx, hy, contour }, dans };
}

/* ─────────────────────────── statistiques ─────────────────────────── */

export function statistiques(scene_, parcelle = []) {
  const bati = scene_.bati || [];
  const surfaces = bati.reduce((s, b) => s + Math.abs(polygonArea(b.ring)), 0);
  const hauteurs = bati.filter(b => b.h > 0).map(b => b.h).sort((a, b) => a - b);
  const voiries = (scene_.voirie || []).reduce((s, v) => s + longueur(v.pts), 0);
  return {
    batiments: bati.length,
    empriseBatie: surfaces,
    hauteurs: hauteurs.length,
    hauteurMediane: hauteurs.length ? hauteurs[Math.floor(hauteurs.length / 2)] : null,
    voirie: voiries,
    arbres: (scene_.arbres || []).length,
    altitudes: scene_.altitudes,
    parcelle: parcelle.length >= 3 ? Math.abs(polygonArea(parcelle)) : null
  };
}

function longueur(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return total;
}

/* ─────────────────────────── composition de la planche ─────────────────────────── */

/**
 * Compose la planche.
 * @param {object} ctx   contexte Altiplan : {sLat, sLng, curR, siteName, shape, D, terrain}
 * @param {object} o     options de la planche
 * @returns {{svg:string, scale:number, auto:boolean, emprise:number[], couvre:boolean, stats:object}}
 */
export function renderPlanche(ctx, o = {}) {
  if (o.vue === 'axo') return renderAxo(ctx, o);
  if (o.vue === 'coupe') return renderCoupe(ctx, o);
  const style = STYLES[o.style] ? o.style : 'site';
  const [pw, ph] = formatPapier(o.paper, o.orientation);
  const dw = pw - 2 * MARGIN, dh = ph - 2 * MARGIN;
  const auto = o.scale === undefined || o.scale === null || o.scale === 'auto';
  const scale = auto ? echelleAjustee(ctx, o) : Number(o.scale) || 1000;
  const k = 1000 / scale;                                  // mm par mètre
  const parcelle = Array.isArray(o.parcelle) ? o.parcelle.filter(p => Array.isArray(p) && p.length >= 2) : [];
  const scene_ = scene(ctx, o);

  /* Cadrage : la parcelle si elle existe, sinon le centre du site. */
  let vx = 0, vy = 0;
  if (parcelle.length) {
    vx = parcelle.reduce((s, p) => s + p[0], 0) / parcelle.length;
    vy = parcelle.reduce((s, p) => s + p[1], 0) / parcelle.length;
  }
  const cx = MARGIN + dw / 2, cy = MARGIN + dh / 2;
  const rotation = rotationPlan(o);
  const rad = rotation * Math.PI / 180;
  const cosR = Math.cos(rad), sinR = Math.sin(rad);
  /* Rotation horaire du contenu autour du point de vue : P() est le seul
     passage mètres → millimètres du plan, rotation comprise. */
  const P = pts => pts.map(([x, y]) => {
    const dx = x - vx, dy = y - vy;
    return [cx + (dx * cosR + dy * sinR) * k, cy - (-dx * sinR + dy * cosR) * k];
  });

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}mm" height="${ph}mm" `
    + `viewBox="0 0 ${pw} ${ph}" font-family="Helvetica, Arial, sans-serif" class="man-planche">`);
  out.push('<defs>');
  out.push('<pattern id="man-hatch-vert" width="2" height="2" patternTransform="rotate(45)" '
    + 'patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="2" stroke="#8AA08F" stroke-width="0.3"/></pattern>');
  out.push('<pattern id="man-hatch-eau" width="3" height="3" patternTransform="rotate(45)" '
    + 'patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="3" stroke="#9DB9C6" stroke-width="0.25"/></pattern>');
  out.push(`<clipPath id="man-cadre"><rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}"/></clipPath>`);
  out.push('</defs>');
  out.push(`<rect x="0" y="0" width="${pw}" height="${ph}" fill="#FFFFFF"/>`);
  out.push('<g clip-path="url(#man-cadre)">');

  /* Soleil : calculé sur la latitude du site, la date et l'heure solaire —
     sauf forçage manuel, et c'est alors écrit sur la planche. */
  const soleil = o.ombres === false || o.couches?.ombres === false ? null : soleilDeSite(ctx, o);

  /* ── couches, dans l'ordre de lecture d'un plan ── */
  if (style === 'site') {
    if (soleil) out.push(...coucheOmbres(scene_, P, soleil, o));
    out.push(...coucheVerts(scene_, P));
    out.push(...coucheEaux(scene_, P));
    out.push(...coucheVoirie(scene_, P, k, '#AEA795', '#FBFAF7'));
    out.push(...coucheCourbes(scene_, P, o));
    out.push(...coucheArbres(scene_, P, k));
    out.push(...coucheBati(scene_, P, '#D9D4CA', '#2B2A26', 0.22));
    out.push(...coucheMaquetteImportee(o, P));
    if (o.equipements) out.push(...coucheEquipements(ctx, P));
  } else if (style === 'figure-fond') {
    out.push(...coucheVoirie(scene_, P, k, '#17150F', '#FFFFFF'));
    out.push(...coucheBati(scene_, P, '#17150F', 'none', 0));
  } else {
    out.push(...coucheVoirie(scene_, P, k, '#17150F', '#FFFFFF'));
    out.push(...coucheBati(scene_, P, '#3A3A38', '#17150F', 0.12));
  }

  /* Emprise étudiée : en pointillés, jamais confondue avec une limite légale. */
  out.push('<g id="man-emprise">');
  out.push(`<path d="${pathDe(P(scene_.emprise.contour), true)}" fill="none" stroke="#6B6660" `
    + 'stroke-width="0.28" stroke-dasharray="3 2" opacity="0.75"/>');
  out.push('</g>');

  if (parcelle.length) out.push(...coucheParcelle(P(parcelle), k));
  /* Trait de coupe : il n'est un repère que si l'étudiant l'a tracé. */
  if (Array.isArray(o.axe) && o.axe.length === 2) out.push(...coucheAxe(P(o.axe), k));

  out.push('</g>');

  /* ── habillage ── */
  out.push(`<rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}" fill="none" `
    + 'stroke="#17150F" stroke-width="0.35"/>');
  out.push(...flecheNord(pw, ph, rotation));
  out.push(...echelleGraphique(k, ph, scale));
  if (soleil) out.push(...noteSoleil(ph, soleil));
  if (o.legende !== false && style === 'site') out.push(...legende(ph, o, scene_, parcelle.length >= 3));
  if (o.cartouche !== false) {
    out.push(...cartouche({ pw, ph, scale, auto, paper: o.paper || 'A3',
      orientation: o.orientation || 'paysage',
      extW: dw / k, extH: dh / k, ctx, o, style, stats: statistiques(scene_, parcelle) }));
  }
  out.push('</svg>');

  const [tailleW, tailleH] = dimensionsEmprise(ctx, o);
  return {
    svg: out.join(''),
    scale,
    auto,
    forme: scene_.emprise.forme,
    emprise: [n1(dw / k), n1(dh / k)],
    empriseEtudiee: [n1(tailleW), n1(tailleH)],
    couvre: dw / k >= tailleW * 0.999 && dh / k >= tailleH * 0.999,
    stats: statistiques(scene_, parcelle),
    style
  };
}

/* ─────────────────────────── couches ─────────────────────────── */

function coucheVerts(scene_, P) {
  const s = ['<g id="man-vegetation">'];
  for (const v of scene_.verts || []) {
    const d = pathDe(P(v.ring), true);
    if (d) s.push(`<path d="${d}" fill="url(#man-hatch-vert)" stroke="#7EA075" stroke-width="0.18" opacity="0.9"/>`);
  }
  if (s.length === 1) return [];
  s.push('</g>');
  return s;
}

function coucheEaux(scene_, P) {
  const s = ['<g id="man-eau">'];
  for (const w of scene_.eaux || []) {
    const d = pathDe(P(w.ring), true);
    if (d) s.push(`<path d="${d}" fill="#CFE0E8" stroke="#7C9AAA" stroke-width="0.25"/>`);
  }
  if (s.length === 1) return [];
  s.push('</g>');
  return s;
}

function coucheVoirie(scene_, P, k, bord, fond) {
  const s = ['<g id="man-voirie">'];
  for (const v of scene_.voirie || []) {
    const d = pathDe(P(v.pts), false);
    if (!d) continue;
    const larg = Math.max(0.25, v.largeur * k);
    s.push(`<path d="${d}" fill="none" stroke="${bord}" stroke-width="${larg.toFixed(2)}" `
      + 'stroke-linecap="round" stroke-linejoin="round"/>');
    if (fond !== 'none') {
      s.push(`<path d="${d}" fill="none" stroke="${fond}" stroke-width="${Math.max(0.15, larg * 0.7).toFixed(2)}" `
        + 'stroke-linecap="round" stroke-linejoin="round"/>');
    }
  }
  if (s.length === 1) return [];
  s.push('</g>');
  return s;
}

function coucheCourbes(scene_, P, o) {
  const s = ['<g id="man-courbes">'];
  const equi = scene_.altitudes.equi || 5;
  for (const c of scene_.courbes || []) {
    const d = pathDe(P(c.pts), false);
    if (!d) continue;
    const majeure = Math.abs(c.z % (equi * 5)) < 1e-6;
    s.push(`<path d="${d}" fill="none" stroke="${majeure ? '#B08D57' : '#D8C9A8'}" `
      + `stroke-width="${majeure ? 0.34 : 0.16}"/>`);
    if (o.etiquettesCourbes && majeure) {
      const p = P(c.pts)[Math.floor(c.pts.length / 2)];
      s.push(`<text x="${n1(p[0] + 0.8)}" y="${n1(p[1] - 0.5)}" font-size="1.9" fill="#9A7B4F" `
        + `stroke="#FFFFFF" stroke-width="0.7" paint-order="stroke">${Math.round(c.z)}</text>`);
    }
  }
  if (s.length === 1) return [];
  s.push('</g>');
  return s;
}

/* Maquette importée : sa silhouette au sol, obtenue en remplissant d'un seul
   trait tous les triangles projetés (règle « nonzero »). C'est l'empreinte du
   modèle sans calcul d'union de polygones — même astuce que les ombres. */
function coucheMaquetteImportee(o, P) {
  const triangles = Array.isArray(o.importee) ? o.importee : [];
  if (!triangles.length) return [];
  let d = '';
  for (const triangle of triangles) {
    const pts = P(triangle.map(([x, y]) => [x, y]));
    if (pts.length < 3) continue;
    d += `M${pts.map(([x, y]) => `${n1(x)},${n1(y)}`).join('L')}Z`;
  }
  if (!d) return [];
  return [
    '<g id="man-maquette">',
    `<path d="${d}" fill="#8FA6B8" fill-opacity="0.55" fill-rule="nonzero" stroke="#4E6579" stroke-width="0.18"/>`,
    '</g>'
  ];
}

/* Arbres : une couronne à l'échelle de la hauteur, un tronc au centre. Le
   rayon est borné en millimètres pour qu'un sujet reste lisible au 1:5 000
   comme au 1:200 — sans devenir une tache au 1:100. */
function coucheArbres(scene_, P, k) {
  const arbres = scene_.arbres || [];
  if (!arbres.length) return [];
  const s = ['<g id="man-arbres">'];
  for (const a of arbres) {
    const [px, py] = P([[a.x, a.y]])[0];
    const rayon = Math.max(0.55, Math.min(4.5, a.r * k));
    s.push(`<circle cx="${n1(px)}" cy="${n1(py)}" r="${n1(rayon)}" fill="#DCEBD6" `
      + `fill-opacity="0.85" stroke="#4F7F4F" stroke-width="${rayon > 1.6 ? 0.16 : 0.12}"/>`);
    if (rayon >= 1.4) s.push(`<circle cx="${n1(px)}" cy="${n1(py)}" r="${n1(Math.max(0.18, rayon * 0.22))}" fill="#4F7F4F"/>`);
  }
  s.push('</g>');
  return s;
}

function coucheBati(scene_, P, remplissage, trait, epaisseur) {
  const s = ['<g id="man-bati">'];
  for (const b of scene_.bati || []) {
    const d = pathDe(P(b.ring), true);
    if (!d) continue;
    const styleTrait = trait === 'none' ? '' : ` stroke="${trait}" stroke-width="${epaisseur}"`;
    s.push(`<path d="${d}" fill="${remplissage}"${styleTrait}/>`);
  }
  if (s.length === 1) return [];
  s.push('</g>');
  return s;
}

function coucheEquipements(ctx, P) {
  const s = ['<g id="man-equipements">'];
  const origine = { lat: Number(ctx.sLat) || 0, lon: Number(ctx.sLng) || 0 };
  for (const p of (ctx.D?.pois || []).slice(0, 60)) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    const [x, y] = toLocal([p.lat, p.lon], origine);
    const [px, py] = P([[x, y]])[0];
    s.push(`<circle cx="${n1(px)}" cy="${n1(py)}" r="0.9" fill="#B8573A"/>`);
    if (p.nom) s.push(`<text x="${n1(px + 1.6)}" y="${n1(py + 0.8)}" font-size="1.7" fill="#6B4A38">`
      + `${esc(String(p.nom).slice(0, 24))}</text>`);
  }
  if (s.length === 1) return [];
  s.push('</g>');
  return s;
}

function coucheParcelle(ptsPapier, k) {
  const aire = Math.abs(polygonArea(ptsPapier.map(([x, y]) => [x / k, -y / k])));
  const cxP = ptsPapier.reduce((s, p) => s + p[0], 0) / ptsPapier.length;
  const cyP = ptsPapier.reduce((s, p) => s + p[1], 0) / ptsPapier.length;
  const s = ['<g id="man-parcelle">'];
  s.push(`<path d="${pathDe(ptsPapier, true)}" fill="#B8573A" fill-opacity="0.10" stroke="#B8573A" stroke-width="0.7"/>`);
  for (const [x, y] of ptsPapier) s.push(`<circle cx="${n1(x)}" cy="${n1(y)}" r="0.8" fill="#B8573A"/>`);
  s.push(`<rect x="${n1(cxP - 15)}" y="${n1(cyP - 3)}" width="30" height="5" fill="#FFFFFF" `
    + 'fill-opacity="0.88" stroke="#B8573A" stroke-width="0.25"/>');
  s.push(`<text x="${n1(cxP)}" y="${n1(cyP + 0.7)}" font-size="2.4" fill="#8E3F27" text-anchor="middle">`
    + `${arrondi(aire)} m²</text>`);
  s.push('</g>');
  return s;
}

const arrondi = v => Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/* ─────────────────────────── habillage ─────────────────────────── */

/* Rose des vents : elle tourne avec le plan, sinon un plan orienté à 30°
   annoncerait le nord au mauvais endroit — pire qu'une absence de rose. */
function flecheNord(pw, ph, rotation = 0) {
  const x = pw - MARGIN - 12, y = MARGIN + 12;
  const tourne = Number(rotation) ? ` transform="rotate(${n1(rotation)} ${x} ${y})"` : '';
  return [
    `<g id="man-nord"${tourne}>`,
    `<circle cx="${x}" cy="${y}" r="7" fill="#FFFFFF" fill-opacity="0.92" stroke="#17150F" stroke-width="0.25"/>`,
    `<path d="M${x},${y - 5.4} L${x + 2.4},${y + 3.6} L${x},${y + 1.8} L${x - 2.4},${y + 3.6} Z" fill="#17150F"/>`,
    `<text x="${x}" y="${y - 7.6}" font-size="2.6" text-anchor="middle" fill="#17150F">N</text>`,
    '</g>'
  ];
}

/* Ombres portées : **un seul tracé**, remplissage « nonzero ». Les
   quadrilatères d'ombre se recouvrent (une rue bordée de deux immeubles, une
   cour intérieure) ; dans un même tracé, le recouvrement fusionne au lieu de
   s'assombrir, et le SVG reste léger — un élément au lieu de plusieurs
   milliers. */
function coucheOmbres(scene_, P, soleil, o = {}) {
  const bati = scene_.bati || [];
  if (!bati.length) return [];
  const forme = scene_.emprise.forme;
  const { hx, hy } = scene_.emprise;
  const R = scene_.emprise.R;
  const reparer = ring => (forme === 'rect' ? clipPolygonToRect(ring, hx, hy)
    : forme === 'square' ? clipPolygonToSquare(ring, R) : clipPolygonToCircle(ring, R));
  const hauteurDefaut = hauteurDeReference(bati, o.hauteurBati);
  let d = '';
  let anneaux = 0;
  for (const b of bati) {
    const h = Number(b.h) > 0 ? Number(b.h) : hauteurDefaut;
    for (const ring of ombreDeRing(b.ring, h, soleil)) {
      const coupe = reparer(ring);
      if (!coupe || coupe.length < 3) continue;
      const pts = P(coupe);
      d += `M${pts.map(([x, y]) => `${n1(x)},${n1(y)}`).join('L')}Z`;
      anneaux++;
    }
  }
  if (!d) return [];
  return [
    `<g id="man-ombres" fill="#33322E" fill-opacity="0.22" fill-rule="nonzero"><path d="${d}"/></g>`
  ];
}

/* Ce que l'utilisateur a décidé pour sa maquette importée, en clair. Cette
   phrase est écrite sur la planche : sans elle, personne ne saurait si les
   volumes importés sont à l'échelle ou posés au hasard. */
export function descriptionMaquette(m) {
  if (!m || typeof m !== 'object') return '';
  const nom = String(m.nom || 'maquette').slice(0, 40);
  const echelle = Number(m.echelle) || 1;
  const facteur = echelle === 1 ? '1 unité = 1 m'
    : `1 unité = ${(Math.round(echelle * 1000) / 1000).toLocaleString('fr-FR')} m`;
  const morceaux = [nom, facteur];
  if (Number(m.hauteurCible) > 0) morceaux.push(`hauteur visée ${m.hauteurCible} m`);
  morceaux.push(`base ${Math.round(Number(m.altitude) || 0)} m`);
  const rotation = Number(m.rotation) || 0;
  if (rotation) morceaux.push(`rotation ${n1(rotation)}°`);
  if (Number(m.triangles) > 0) {
    /* espace insécable étroite → espace simple : le PDF est écrit en Latin-1,
       et un texte de planche n'a pas besoin de typographie fine */
    morceaux.push(`${Math.round(m.triangles).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} triangles`);
  }
  return morceaux.join(' · ');
}

/* La phrase du soleil, sous l'échelle graphique : elle dit d'où il vient. */
function noteSoleil(ph, soleil) {
  const x = MARGIN + 4, y = ph - MARGIN - 1.6;
  return [
    '<g id="man-soleil">',
    `<text x="${x}" y="${y}" font-size="1.9" fill="#5B5750">${esc(legendeSoleil(soleil))}</text>`,
    '</g>'
  ];
}

function echelleGraphique(k, ph, scale) {
  const vise = 60;                                        // mm visés
  const metres = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]
    .reduce((meilleur, v) => (Math.abs(v - vise / k) < Math.abs(meilleur - vise / k) ? v : meilleur), 1);
  const lg = metres * k, x0 = MARGIN + 4, y0 = ph - MARGIN - 8;
  return [
    '<g id="man-echelle">',
    `<rect x="${n1(x0)}" y="${n1(y0)}" width="${n1(lg / 2)}" height="2.2" fill="#17150F"/>`,
    `<rect x="${n1(x0 + lg / 2)}" y="${n1(y0)}" width="${n1(lg / 2)}" height="2.2" fill="#FFFFFF" `
    + 'stroke="#17150F" stroke-width="0.2"/>',
    `<text x="${n1(x0)}" y="${n1(y0 - 1.4)}" font-size="2.1" fill="#17150F">0</text>`,
    `<text x="${n1(x0 + lg)}" y="${n1(y0 - 1.4)}" font-size="2.1" fill="#17150F" text-anchor="middle">${metres} m</text>`,
    `<text x="${n1(x0)}" y="${n1(y0 + 5.2)}" font-size="2.8" fill="#17150F">1 : ${scale}</text>`,
    '</g>'
  ];
}

function legende(ph, o, scene_, avecParcelle) {
  const items = [];
  if (o.couches?.bati !== false) items.push(['bâti', '#D9D4CA', '#2B2A26']);
  if (o.couches?.voirie !== false) items.push(['voirie', '#B8B1A2', '#B8B1A2']);
  if (o.couches?.vegetation !== false && scene_.verts.length) items.push(['végétation', '#B8D9A8', '#7EA075']);
  if (o.couches?.eau !== false && scene_.eaux.length) items.push(['eau', '#CFE0E8', '#7C9AAA']);
  if (o.couches?.courbes !== false && scene_.courbes.length) items.push(['courbes', '#D8C9A8', '#B08D57']);
  if (o.couches?.arbres !== false && (scene_.arbres || []).length) items.push(['arbres', '#DCEBD6', '#4F7F4F']);
  if (Array.isArray(o.importee) && o.importee.length) items.push(['maquette importée', '#8FA6B8', '#4E6579']);
  if (o.couches?.ombres !== false) items.push(['ombres', '#33322E', '#33322E']);
  if (avecParcelle) items.push(['parcelle', '#EFD9D1', '#B8573A']);
  if (!items.length) return [];
  const n = items.length, x = MARGIN + 4, y = ph - MARGIN - 12 - n * 4.4;
  const s = ['<g id="man-legende">'];
  s.push(`<rect x="${n1(x - 1.5)}" y="${n1(y - 2.2)}" width="34" height="${n1(n * 4.4 + 2.4)}" `
    + 'fill="#FFFFFF" fill-opacity="0.85" stroke="#DED8CC" stroke-width="0.15"/>');
  items.forEach(([label, fond, trait], i) => {
    const yy = y + i * 4.4;
    s.push(`<rect x="${n1(x)}" y="${n1(yy)}" width="3.2" height="2.4" fill="${fond}" `
      + `stroke="${trait}" stroke-width="0.18"/>`);
    s.push(`<text x="${n1(x + 4.6)}" y="${n1(yy + 2)}" font-size="2.1" fill="#3A3A38">${label}</text>`);
  });
  s.push('</g>');
  return s;
}

function cartouche(p) {
  const { pw, ph, scale, auto, paper, orientation, extW, extH, ctx, o, style, stats } = p;
  const maquette = descriptionMaquette(o.maquette);
  const cw = 122, ch = maquette ? 41 : 36;
  const x0 = pw - MARGIN - cw, y0 = ph - MARGIN - ch;
  const lat = Number(ctx?.sLat) || 0, lon = Number(ctx?.sLng) || 0;
  const titre = o.titre || 'Mise au net';
  const lieu = o.lieu || ctx?.siteName || '';
  const auteur = [o.auteur, o.groupe].filter(Boolean).join(' · ');
  const s = ['<g id="man-cartouche">'];
  s.push(`<rect x="${x0}" y="${y0}" width="${cw}" height="${ch}" fill="#FFFFFF" stroke="#17150F" stroke-width="0.4"/>`);
  s.push(`<rect x="${x0}" y="${y0}" width="${cw}" height="9" fill="#17150F"/>`);
  s.push(`<text x="${x0 + 3}" y="${y0 + 5.5}" font-size="3.2" fill="#FFFFFF" letter-spacing="0.3">`
    + `URBATRAME · MISE AU NET · ${esc(STYLES[style].fr).toUpperCase()}</text>`);
  s.push(`<text x="${x0 + 3}" y="${y0 + 15}" font-size="3.6" fill="#17150F">${esc(String(titre).slice(0, 52))}</text>`);
  s.push(`<text x="${x0 + 3}" y="${y0 + 19.8}" font-size="2.3" fill="#5B5750">${esc(String(lieu).slice(0, 70))}</text>`);
  s.push(`<line x1="${x0}" y1="${y0 + 22}" x2="${x0 + cw}" y2="${y0 + 22}" stroke="#C9C4BA" stroke-width="0.25"/>`);
  s.push(`<text x="${x0 + 3}" y="${y0 + 25.6}" font-size="2.2" fill="#5B5750">`
    + `1 : ${scale}${auto ? ' (auto)' : ''} · ${paper} ${orientation} · emprise ${Math.round(extW)} × ${Math.round(extH)} m</text>`);
  s.push(`<text x="${x0 + 3}" y="${y0 + 29}" font-size="2.2" fill="#5B5750">`
    + `${lat.toFixed(5)} N · ${lon.toFixed(5)} E`
    + (stats.altitudes.min !== null ? ` · ${Math.round(stats.altitudes.min)}–${Math.round(stats.altitudes.max)} m` : '')
    + '</text>');
  if (maquette) {
    s.push(`<text x="${x0 + 3}" y="${y0 + 34.4}" font-size="1.9" fill="#4E6579">`
      + `${esc(maquette.slice(0, 92))}</text>`);
  }
  s.push(`<text x="${x0 + 3}" y="${y0 + ch - 2.4}" font-size="2.2" fill="#17150F">${esc(auteur.slice(0, 56))}</text>`);
  s.push(`<text x="${x0 + cw - 3}" y="${y0 + 33}" font-size="1.9" fill="#8A857C" text-anchor="end">`
    + 'fonds non officiels</text>');
  s.push('</g>');
  return s;
}


/* ─────────────────────────── trait de coupe sur le plan ─────────────────────────── */

function coucheAxe(ptsPapier, k) {
  const [a, b] = ptsPapier;
  if (!a || !b) return [];
  const s = ['<g id="man-axe">'];
  s.push(`<line x1="${n1(a[0])}" y1="${n1(a[1])}" x2="${n1(b[0])}" y2="${n1(b[1])}" `
    + 'stroke="#B8573A" stroke-width="0.7" stroke-dasharray="6 2 1 2"/>');
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
  for (const [p, lettre] of [[a, 'A'], [b, 'B']]) {
    s.push(`<circle cx="${n1(p[0])}" cy="${n1(p[1])}" r="3.2" fill="#FFFFFF" stroke="#B8573A" stroke-width="0.35"/>`);
    s.push(`<text x="${n1(p[0])}" y="${n1(p[1] + 1.2)}" font-size="3.4" text-anchor="middle" fill="#B8573A" `
      + `font-family="Helvetica, Arial, sans-serif">${lettre}</text>`);
    /* petite flèche vers l'extérieur : elle rappelle le sens de regard */
    const dx = Math.cos(angle * Math.PI / 180), dy = Math.sin(angle * Math.PI / 180);
    const sens = lettre === 'A' ? -1 : 1;
    s.push(`<line x1="${n1(p[0] + sens * dx * 4.2)}" y1="${n1(p[1] + sens * dy * 4.2)}" `
      + `x2="${n1(p[0] + sens * dx * 9)}" y2="${n1(p[1] + sens * dy * 9)}" stroke="#B8573A" stroke-width="0.3"/>`);
  }
  s.push(`<text x="${n1((a[0] + b[0]) / 2 + 2)}" y="${n1((a[1] + b[1]) / 2 - 1.6)}" font-size="2.1" fill="#8E3F27">`
    + `coupe A–B · ${Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / k)} m</text>`);
  s.push('</g>');
  return s;
}

/* ─────────────────────────── vue axonométrique ─────────────────────────── */

/* Teinte finale d'une face : la couleur de base est éclaircie ou assombrie
   selon l'orientation reçue de la lumière (0 = à l'ombre, 1 = face au jour). */
function teinte(base, lum) {
  const [h, s0, l0] = base;
  const l = Math.max(6, Math.min(96, l0 * (0.45 + 0.85 * lum)));
  return `hsl(${h} ${s0}% ${Math.round(l)}%)`;
}
const TEINTES = Object.freeze({
  sol: [42, 24, 84], mur: [40, 12, 72], toit: [34, 14, 58],
  arbre: [108, 22, 52], tronc: [28, 18, 42],
  ombre: [40, 6, 22],
  importe: [205, 18, 52]
});

/**
 * Planche « maquette » : axonométrie du bâti extrudé sur le modèle de terrain.
 * @param {object} ctx contexte Altiplan
 * @param {object} o   mêmes options que la planche + { azimut, elevation, hauteurBati }
 */
export function renderAxo(ctx, o = {}) {
  const [pw, ph] = formatPapier(o.paper, o.orientation);
  const dw = pw - 2 * MARGIN, dh = ph - 2 * MARGIN;
  const sc = scene(ctx, o);
  const soleil = o.ombres === false || o.couches?.ombres === false ? null : soleilDeSite(ctx, o);
  const modele = modeleDeScene(sc, ctx, { ...o, soleil });
  /* L'éclairage garde la direction du soleil, mais jamais sous 30° de
     hauteur : un soleil rasant (17° en décembre à 9 h) noie la maquette dans
     une teinte uniformément sombre et l'étude de volumes devient illisible.
     Les **ombres**, elles, gardent la vraie hauteur du soleil. */
  const eclairage = soleil
    ? vecteurSoleil({ azimut: soleil.azimut, hauteur: Math.max(30, soleil.hauteur) })
    : null;
  const vue = vueAxon(modele, { ...o, soleilVecteur: eclairage });
  const largeur = largeurVue(vue), hauteur = hauteurVue(vue);
  const auto = o.scale === undefined || o.scale === null || o.scale === 'auto';
  /* Une emprise sans données (maquette pas encore importée, fond absent) n'a
     aucun volume à cadrer : sans ce garde-fou, l'échelle « auto » tombait au
     1 : 100 sur une feuille vide. On retombe alors sur l'échelle du plan, qui
     parle de l'emprise, pas du vide. */
  const besoin = Math.max(1000 * largeur / Math.max(1, dw - 10), 1000 * hauteur / Math.max(1, dh - 34));
  const scaleVide = vue.faces.length ? null : echelleAjustee(ctx, o);
  const scale = !auto ? Number(o.scale) || 1000
    : scaleVide || SCALES.find(s => s >= besoin) || SCALES[SCALES.length - 1];
  const k = 1000 / scale;
  const cx = MARGIN + dw / 2, cy = MARGIN + 14 + (dh - 20) / 2;
  const mx = (vue.bbox.x0 + vue.bbox.x1) / 2, my = (vue.bbox.y0 + vue.bbox.y1) / 2;
  const X = x => cx + (x - mx) * k;
  const Y = y => cy - (y - my) * k;

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}mm" height="${ph}mm" `
    + `viewBox="0 0 ${pw} ${ph}" font-family="Helvetica, Arial, sans-serif" class="man-planche">`);
  out.push('<defs>');
  out.push(`<clipPath id="man-cadre"><rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}"/></clipPath>`);
  out.push('</defs>');
  out.push(`<rect x="0" y="0" width="${pw}" height="${ph}" fill="#FFFFFF"/>`);
  out.push(`<rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}" fill="#FCFBF7"/>`);
  out.push('<g clip-path="url(#man-cadre)">');
  out.push('<g id="man-axon" stroke="#8A8478" stroke-width="0.1" stroke-linejoin="round">');
  out.push('<g stroke-width="0.08">');
  for (const f of vue.faces) {
    const d = pathDe(f.pts.map(([x, y]) => [X(x), Y(y)]), true);
    if (!d) continue;
    /* une ombre n'est pas une surface : pas de trait, un aplat translucide */
    if (f.type === 'ombre') {
      out.push(`<path d="${d}" fill="#33322E" fill-opacity="0.22" stroke="none"/>`);
      continue;
    }
    const base = TEINTES[f.type] || TEINTES.mur;
    /* le sol garde un trait très clair : on lit ainsi le maillage du relief
       sans que le quadrillage mange le bâti */
    const trait = f.type === 'sol' ? '#C6BEAE' : '#8A8478';
    out.push(`<path d="${d}" fill="${teinte(base, f.lum)}" stroke="${trait}"/>`);
  }
  out.push('</g>');
  out.push('</g>');
  out.push('</g>');

  out.push(`<rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}" fill="none" `
    + 'stroke="#17150F" stroke-width="0.35"/>');

  /* rose des vents orientée : en axonométrie, le nord n'est plus en haut */
  out.push(...roseOriente(pw, o));
  out.push(...echelleGraphique(k, ph, scale));
  if (soleil) out.push(...noteSoleil(ph, soleil));

  /* ce que la maquette ne dit pas */
  const s = modele.stats;
  const note = [
    s.estimees
      ? `${s.batiments - s.estimees}/${s.batiments} hauteurs renseignées · les autres prises à ${n1(s.hauteurReference)} m (médiane du site)`
      : `${s.batiments} hauteurs renseignées · aucune valeur estimée`,
    'volumes indicatifs : modèle de terrain 30 m, emprises OpenStreetMap',
    'maquette de travail — ne remplace ni un levé ni un relevé de géomètre'
  ];
  if (soleil) note.push(legendeSoleil(soleil) + ' · ombres posées sur un sol horizontal');
  /* Une maquette importée n'est pas un volume estimé : on le dit à part, avec
     l'échelle que l'utilisateur a décidée. */
  if (s.importes) {
    note.push(`maquette importée : ${descriptionMaquette(o.maquette) || 'échelle décidée par l’utilisateur'}`);
  }
  out.push(...noteBas(note, ph));

  if (o.cartouche !== false) {
    out.push(...cartouche({ pw, ph, scale, auto, paper: o.paper || 'A3',
      orientation: o.orientation || 'paysage',
      extW: dw / k, extH: dh / k, ctx, o: { ...o, titre: o.titre || 'Axonométrie' }, style: 'site',
      stats: statistiques(sc, Array.isArray(o.parcelle) ? o.parcelle : []) }));
  }
  out.push('</svg>');

  return {
    svg: out.join(''),
    scale, auto, vue: 'axo',
    emprise: [n1(dw / k), n1(dh / k)],
    couvre: true,
    stats: { ...statistiques(sc, Array.isArray(o.parcelle) ? o.parcelle : []), ...s },
    maquette: s
  };
}

function roseOriente(pw, o) {
  const x = pw - MARGIN - 12, y = MARGIN + 12;
  const a = (Number(o.azimut) || 45) * Math.PI / 180;
  const e = (Number(o.elevation) || 35.264) * Math.PI / 180;
  /* direction du nord projetée à l'écran */
  const dx = Math.cos(a), dy = -Math.sin(a) * Math.sin(e);
  const L = Math.hypot(dx, dy) || 1;
  const ux = dx / L * 6, uy = dy / L * 6;
  return [
    '<g id="man-nord">',
    `<circle cx="${x}" cy="${y}" r="7.6" fill="#FFFFFF" fill-opacity="0.92" stroke="#17150F" stroke-width="0.25"/>`,
    `<line x1="${n1(x - ux)}" y1="${n1(y - uy)}" x2="${n1(x + ux)}" y2="${n1(y + uy)}" stroke="#17150F" stroke-width="0.5"/>`,
    `<path d="M${n1(x + ux)},${n1(y + uy)} l${n1(-uy * 0.4 - ux * 0.25)},${n1(ux * 0.4 - uy * 0.25)} l${n1(-uy * -0.4 - ux * 0.25)},${n1(ux * -0.4 - uy * 0.25)} Z" fill="#17150F"/>`,
    `<text x="${n1(x + ux * 1.9)}" y="${n1(y + uy * 1.9 + 1)}" font-size="2.6" text-anchor="middle" fill="#17150F">N</text>`,
    '</g>'
  ];
}

function noteBas(lignes, ph) {
  const x = MARGIN + 4;
  const y = ph - MARGIN - 16 - lignes.length * 3.2;
  const s = ['<g id="man-note">'];
  lignes.forEach((texte, i) => {
    s.push(`<text x="${x}" y="${n1(y + i * 3.2)}" font-size="2.1" fill="#5B5750">${esc(texte)}</text>`);
  });
  s.push('</g>');
  return s;
}

/* ─────────────────────────── coupe ─────────────────────────── */

/* Axe par défaut : la plus grande longueur qui tient dans l'emprise, d'ouest
   en est, passant par le centre — ou par le milieu de la parcelle si elle
   existe, pour que la coupe montre le terrain étudié. */
export function axeParDefaut(ctx, parcelle = []) {
  const R = Number(ctx?.curR) || 600;
  let cy = 0;
  if (parcelle.length >= 3) cy = parcelle.reduce((s, p) => s + p[1], 0) / parcelle.length;
  const demi = Math.min(R * 0.98, R);
  return [[-demi, cy], [demi, cy]];
}

/* Rayon local (mètres) → [lat, lon] : l'inverse de `toLocal`. */
export function localVersGeo(ctx, [x, y]) {
  const lat = (Number(ctx?.sLat) || 0) + y / 111320;
  const lon = (Number(ctx?.sLng) || 0) + x / (111320 * Math.cos((Number(ctx?.sLat) || 0) * Math.PI / 180));
  return [lat, lon];
}

/**
 * Planche « coupe » : profil du terrain et bâti traversé, dessinés à l'échelle.
 * @param {object} ctx contexte Altiplan
 * @param {object} o   { axe:[[x,y],[x,y]] en mètres locaux, exagération, hauteurBati }
 */
export function renderCoupe(ctx, o = {}) {
  const [pw, ph] = formatPapier(o.paper, o.orientation);
  const dw = pw - 2 * MARGIN, dh = ph - 2 * MARGIN;
  const axe = Array.isArray(o.axe) && o.axe.length === 2 && o.axe.every(p => Array.isArray(p))
    ? o.axe : axeParDefaut(ctx, o.parcelle);
  const C = coupeTopo(ctx, localVersGeo(ctx, axe[0]), localVersGeo(ctx, axe[1]), { hauteurBati: o.hauteurBati });
  const L = Math.max(10, C.longueur);

  const auto = o.scale === undefined || o.scale === null || o.scale === 'auto';
  const dispoX = dw - 26, dispoY = dh - 58;              // marges pour les cotes et le titre
  const besoin = 1000 * L / dispoX;
  const scale = auto ? (SCALES.find(s => s >= besoin) || SCALES[SCALES.length - 1]) : Number(o.scale) || 1000;
  const k = 1000 / scale;
  const zMin = Math.floor(C.zMin - 2);
  const zMaxBati = Math.max(C.zMax, ...C.bati.map(b => Math.min(b.z0, b.z1) + b.h));
  const zMax = Math.ceil(zMaxBati + 2);
  const zoneHaut = MARGIN + 10, zoneBas = ph - MARGIN - 30;

  /* Sur un site de plaine, une coupe à échelle unique tient dans l'épaisseur
     d'un trait : on étire le vertical — ×3 par défaut, et jamais au-delà de
     la place disponible. C'est écrit sur la planche. */
  let exag = Number(o.exageration) > 0 ? Number(o.exageration) : 3;
  const place = Math.max(20, zoneBas - zoneHaut);
  const exagMax = place / Math.max(1, (zMax - zMin) * k);
  if (exag > exagMax) exag = Math.max(1, Math.floor(exagMax * 10) / 10);
  const kv = k * exag;
  const hauteurMm = (zMax - zMin) * kv;

  /* Composition : le bloc (titre en haut, cotes en bas) est centré dans la
     zone utile, sinon la coupe se tasse dans un coin de la feuille. */
  const ySol = (zoneHaut + zoneBas) / 2 + hauteurMm / 2;
  const x0 = MARGIN + 18 + Math.max(0, (dw - 26 - L * k) / 2);
  const X = d => x0 + d * k;
  const Y = z => ySol - (z - zMin) * kv;

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}mm" height="${ph}mm" `
    + `viewBox="0 0 ${pw} ${ph}" font-family="Helvetica, Arial, sans-serif" class="man-planche">`);
  out.push('<defs>');
  out.push('<pattern id="man-hatch-sol" width="2.4" height="2.4" patternTransform="rotate(45)" '
    + 'patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="2.4" stroke="#C9BCA4" stroke-width="0.28"/></pattern>');
  out.push(`<clipPath id="man-cadre"><rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}"/></clipPath>`);
  out.push('</defs>');
  out.push(`<rect x="0" y="0" width="${pw}" height="${ph}" fill="#FFFFFF"/>`);
  out.push('<g clip-path="url(#man-cadre)">');

  /* grille d'altitudes */
  const pasZ = Math.max(1, Math.round(pasRond((zMax - zMin) / 6)));
  out.push('<g id="man-altitudes">');
  for (let z = Math.ceil(zMin / pasZ) * pasZ; z <= zMax; z += pasZ) {
    out.push(`<line x1="${n1(x0 - 4)}" y1="${n1(Y(z))}" x2="${n1(x0 + L * k + 4)}" y2="${n1(Y(z))}" `
      + 'stroke="#E3DCCB" stroke-width="0.15"/>');
    out.push(`<text x="${n1(x0 - 6)}" y="${n1(Y(z) + 1)}" font-size="2.1" text-anchor="end" fill="#8A8272">${Math.round(z)}</text>`);
  }
  out.push('</g>');

  /* profil du terrain, rempli jusqu'au bas du cadre */
  const profil = C.pts.map(q => `${n1(X(q.d))},${n1(Y(q.z))}`).join('L');
  out.push('<g id="man-terrain">');
  out.push(`<path d="M${n1(X(0))},${n1(Y(zMin))}L${profil}L${n1(X(L))},${n1(Y(zMin))}Z" `
    + 'fill="#F1EADA" stroke="none"/>');
  out.push(`<path d="M${profil}" fill="none" stroke="#6B5A44" stroke-width="0.55" stroke-linejoin="round"/>`);
  out.push(`<rect x="${n1(X(0))}" y="${n1(Y(zMin))}" width="${n1(L * k)}" height="${n1((C.zMin - zMin) * kv)}" `
    + 'fill="url(#man-hatch-sol)" stroke="#C9BCA4" stroke-width="0.15"/>');
  out.push('</g>');

  /* bâti traversé */
  out.push('<g id="man-bati">');
  for (const b of C.bati) {
    const z0 = Math.min(b.z0, b.z1);
    const x = X(b.d0), w = Math.max(0.35, X(b.d1) - X(b.d0));
    const y = Y(z0 + b.h), h = Math.max(0.5, Y(z0) - Y(z0 + b.h));
    out.push(`<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}" fill="#2E2C28" fill-opacity="0.88"/>`);
    if (h > 7 && w > 7) {
      out.push(`<text x="${n1(x + w / 2)}" y="${n1(y + Math.min(h - 1.2, 3.4))}" font-size="1.9" `
        + `text-anchor="middle" fill="#FDFCF9">${n1(b.h)}</text>`);
    }
  }
  out.push('</g>');

  /* cotes de distance le long du sol */
  const pasD = Math.max(1, Math.round(pasRond(L / 8)));
  out.push('<g id="man-distances">');
  out.push(`<line x1="${n1(X(0))}" y1="${n1(Y(zMin) + 3)}" x2="${n1(X(L))}" y2="${n1(Y(zMin) + 3)}" `
    + 'stroke="#8A8272" stroke-width="0.2"/>');
  for (let d = 0; d <= L + 1e-6; d += pasD) {
    out.push(`<line x1="${n1(X(d))}" y1="${n1(Y(zMin) + 1.6)}" x2="${n1(X(d))}" y2="${n1(Y(zMin) + 4.4)}" `
      + 'stroke="#8A8272" stroke-width="0.2"/>');
    out.push(`<text x="${n1(X(d))}" y="${n1(Y(zMin) + 7.6)}" font-size="2" text-anchor="middle" fill="#8A8272">${Math.round(d)}</text>`);
  }
  out.push('</g>');

  /* extrémités A et B */
  out.push(`<circle cx="${n1(X(0))}" cy="${n1(Y(C.pts[0].z))}" r="1.3" fill="#B8573A"/>`);
  out.push(`<circle cx="${n1(X(L))}" cy="${n1(Y(C.pts[C.pts.length - 1].z))}" r="1.3" fill="#B8573A"/>`);
  out.push(`<text x="${n1(X(0))}" y="${n1(Y(C.pts[0].z) - 3)}" font-size="2.6" text-anchor="middle" fill="#B8573A">A</text>`);
  out.push(`<text x="${n1(X(L))}" y="${n1(Y(C.pts[C.pts.length - 1].z) - 3)}" font-size="2.6" text-anchor="middle" fill="#B8573A">B</text>`);

  out.push('</g>');
  out.push(`<rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}" fill="none" stroke="#17150F" stroke-width="0.35"/>`);

  /* titre de coupe + ce qu'elle ne dit pas */
  out.push(`<text x="${n1(x0 - 14)}" y="${MARGIN + 6}" font-size="3.6" fill="#17150F">`
    + `Coupe A–B · ${Math.round(L)} m · altitude ${C.zMin.toFixed(1)} – ${C.zMax.toFixed(1)} m · `
    + `${C.bati.length} bâtiment(s) traversé(s)</text>`);
  out.push(...echelleGraphique(k, ph, scale));
  out.push(...noteBas([
    exag > 1 ? `exagération verticale ×${n1(exag)} : les hauteurs sont étirées, les longueurs non` : 'échelle unique en long et en haut',
    'bâti : hauteurs taguées quand elles existent, sinon médiane du site — coupe indicative',
    'relief : modèle de terrain 30 m, non officiel'
  ], ph));
  out.push(...locateurCoupe(ctx, axe, pw, ph, o));
  if (o.cartouche !== false) {
    out.push(...cartouche({ pw, ph, scale, auto, paper: o.paper || 'A3',
      orientation: o.orientation || 'paysage', extW: L, extH: zMax - zMin, ctx,
      o: { ...o, titre: o.titre || `Coupe A–B` }, style: 'site',
      stats: statistiques({ bati: [], voirie: [], courbes: [], altitudes: { min: C.zMin, max: C.zMax, equi: 0 } }, []) }));
  }
  out.push('</svg>');

  return {
    svg: out.join(''), scale, auto, vue: 'coupe',
    longueur: L, exageration: exag,
    emprise: [n1(L), n1(zMax - zMin)],
    couvre: true,
    stats: {
      batiments: C.bati.length,
      empriseBatie: 0, hauteurs: C.bati.length, hauteurMediane: null, voirie: 0,
      altitudes: { min: C.zMin, max: C.zMax, equi: pasZ },
      parcelle: null,
      coupe: { longueur: L, zMin: C.zMin, zMax: C.zMax, bati: C.bati.length }
    }
  };
}

/* Mini-plan de repérage : où passe la coupe, dans l'emprise. */
function locateurCoupe(ctx, axe, pw, ph, o) {
  const cote = 30;                                   // mm
  const x0 = pw - MARGIN - 34 - cote, y0 = MARGIN + 8;
  const R = Number(ctx?.curR) || 600;
  const k = cote / (2.2 * R);
  const X = x => x0 + cote / 2 + x * k;
  const Y = y => y0 + cote / 2 - y * k;
  const s = ['<g id="man-locateur">'];
  s.push(`<rect x="${x0}" y="${y0}" width="${cote}" height="${cote}" fill="#FFFFFF" fill-opacity="0.9" `
    + 'stroke="#C9C4BA" stroke-width="0.2"/>');
  if (ctx?.shape === 'square') {
    s.push(`<rect x="${n1(X(-R))}" y="${n1(Y(R))}" width="${n1(2 * R * k)}" height="${n1(2 * R * k)}" `
      + 'fill="none" stroke="#6B6660" stroke-width="0.25" stroke-dasharray="2 1.4"/>');
  } else {
    s.push(`<circle cx="${n1(X(0))}" cy="${n1(Y(0))}" r="${n1(R * k)}" fill="none" `
      + 'stroke="#6B6660" stroke-width="0.25" stroke-dasharray="2 1.4"/>');
  }
  s.push(`<line x1="${n1(X(axe[0][0]))}" y1="${n1(Y(axe[0][1]))}" x2="${n1(X(axe[1][0]))}" y2="${n1(Y(axe[1][1]))}" `
    + 'stroke="#B8573A" stroke-width="0.5"/>');
  s.push(`<text x="${n1(X(axe[0][0]))}" y="${n1(Y(axe[0][1]) + 2.6)}" font-size="2.4" text-anchor="middle" fill="#B8573A">A</text>`);
  s.push(`<text x="${n1(X(axe[1][0]))}" y="${n1(Y(axe[1][1]) + 2.6)}" font-size="2.4" text-anchor="middle" fill="#B8573A">B</text>`);
  s.push(`<text x="${x0 + 1.6}" y="${y0 + cote + 4}" font-size="2" fill="#8A8272">repérage · emprise ${Math.round(2 * R)} m</text>`);
  s.push('</g>');
  return s;
}
