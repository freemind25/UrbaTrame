/* ─────────────────────── plan de situation communal ───────────────────────
   Quand aucune donnée OpenStreetMap n'est chargée — réseau coupé, extraction
   refusée, ou avant tout clic — la planche ne peut ni rester vide ni montrer
   le site précédent : les deux ont été signalés. On dessine donc ce qu'on sait
   vraiment et qui ne demande aucun réseau :

   · le **contour de la commune** (GADM niveau 2 simplifié, non officiel) ;
   · les **localités** du répertoire qui tombent dedans (GeoNames, CC BY 4.0) ;
   · l'**emprise d'étude** à sa taille réelle, et le point choisi.

   Ce n'est pas un fond de site : la planche le dit, à la bonne place. C'est un
   plan de situation, à l'échelle, qui change dès qu'on change de lieu.
   ────────────────────────────────────────────────────────────────────────── */

import { formatPapier, MARGIN } from './planche.mjs';

/* Mètres par degré, au premier ordre : sur une commune (quelques dizaines de
   kilomètres) l'écart avec une projection conique reste sous le millimètre. */
const M_PAR_DEG_LAT = 110540;
export function metresParDegLon(lat) {
  return 111320 * Math.cos(lat * Math.PI / 180);
}

/* Échelles rondes : on ne compose pas à 1 : 37 412. */
const PALIERS = (() => {
  const s = [];
  for (let e = 0; e <= 6; e++) {
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8]) s.push(Math.round(m * 10 ** (e + 3)));
  }
  return s.sort((a, b) => a - b);
})();

/* Un pas rond (1, 2, 5 × 10ⁿ) le plus proche de `cible`, en mètres. */
export function pasRond(cible) {
  const v = Math.max(Number(cible) || 1, 1);
  const e = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map(m => m * e).reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
}

/* La plus petite échelle ronde qui fait tenir bw × bh dans dw × dh millimètres. */
export function echelleSituation(bw, bh, dw, dh, marge = 1.08) {
  if (!(dw > 0) || !(dh > 0)) return 25000;
  const besoin = Math.max(bw / dw, bh / dh) * 1000 * marge;
  return PALIERS.find(p => p >= besoin) || Math.ceil(besoin / 10000) * 10000;
}

/* Le contour communal, les localités et le point ramenés en mètres dans un
   repère tangent au centre de la commune. `null` si le contour manque. */
export function situationDepuis({ commune, lieux = [], lat, lon, rayon = 600, forme = 'circle' } = {}) {
  if (!commune || !Array.isArray(commune.b) || !Array.isArray(commune.r) || !commune.r.length) return null;
  const [minLon, minLat, maxLon, maxLat] = commune.b.map(Number);
  if (![minLon, minLat, maxLon, maxLat].every(Number.isFinite)) return null;
  const lat0 = (minLat + maxLat) / 2, lon0 = (minLon + maxLon) / 2;
  const kx = metresParDegLon(lat0), ky = M_PAR_DEG_LAT;
  const px = lo => (lo - lon0) * kx;
  const py = la => (la - lat0) * ky;

  const anneaux = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const ring of commune.r) {
    if (!Array.isArray(ring) || ring.length < 6) continue;
    const points = [];
    for (let i = 0; i + 1 < ring.length; i += 2) {
      const x = px(ring[i]), y = py(ring[i + 1]);
      points.push([x, y]);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (points.length >= 3) anneaux.push(points);
  }
  if (!anneaux.length) return null;

  const point = Number.isFinite(lat) && Number.isFinite(lon) ? [px(lon), py(lat)] : null;
  const localites = (Array.isArray(lieux) ? lieux : [])
    .filter(l => Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lon)))
    .map(l => ({
      nom: l.nom || '',
      chefLieu: Boolean(l.chefLieu),
      population: Number(l.population) || 0,
      x: px(Number(l.lon)), y: py(Number(l.lat)),
      distanceM: point ? Math.hypot(px(Number(l.lon)) - point[0], py(Number(l.lat)) - point[1]) : null
    }))
    .sort((a, b) => Number(b.chefLieu) - Number(a.chefLieu) || b.population - a.population);

  return {
    nom: commune.n || '', wilaya: commune.w || '', aire: Number(commune.a) || 0,
    anneaux, bbox: { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 },
    point, rayon: Number(rayon) || 600, forme,
    localites
  };
}

const n = v => (Math.round(v * 10) / 10).toString();
const fr = (v, o) => String(Number(v).toLocaleString('fr-FR', o));

/* Le contour, en millimètres de papier. */
function chemin(anneaux, K, cx, cy) {
  return anneaux.map(pts => pts.map(([x, y], i) =>
    `${i ? 'L' : 'M'}${n(cx + x * K)},${n(cy - y * K)}`).join('') + 'Z').join('');
}

/* Posé sur la planche : cadre, contour, localités, emprise, nord, échelle,
   cartouche. Même contrat de retour que `renderPlanche` (scale, auto, emprise…)
   pour que le zoom, le statut et les exports continuent de fonctionner. */
export function renderSituation(situation, o = {}) {
  const [pw, ph] = formatPapier(o.paper || 'A3', o.orientation || 'paysage');
  const dw = pw - 2 * MARGIN, dh = ph - 2 * MARGIN;
  const { bbox } = situation;
  const echelle = o.echelleSituation || echelleSituation(bbox.w, bbox.h, dw, dh);
  /* 1 : N signifie 1 mm de papier pour N mm de terrain : N/1000 mètres. D'où
     K = 1000 / N millimètres par mètre — la même convention que `planche.mjs`. */
  const K = 1000 / echelle;                    // mm de papier par mètre de terrain
  const cx = MARGIN + dw / 2, cy = MARGIN + dh / 2;
  const mx = (bbox.x0 + bbox.x1) / 2, my = (bbox.y0 + bbox.y1) / 2;
  const X = x => cx + (x - mx) * K;
  const Y = y => cy - (y - my) * K;

  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pw}mm" height="${ph}mm" `
    + `viewBox="0 0 ${pw} ${ph}" font-family="Helvetica, Arial, sans-serif" class="man-planche">`);
  out.push('<defs>');
  out.push('<pattern id="man-hatch-commune" width="3" height="3" patternTransform="rotate(45)" '
    + 'patternUnits="userSpaceOnUse"><line x1="0" y1="0" x2="0" y2="3" stroke="#B9C4BB" stroke-width="0.22"/></pattern>');
  out.push(`<clipPath id="man-cadre-sit"><rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}"/></clipPath>`);
  out.push('</defs>');
  out.push(`<rect x="0" y="0" width="${pw}" height="${ph}" fill="#FFFFFF"/>`);
  out.push('<g clip-path="url(#man-cadre-sit)">');

  /* Le contour communal : rempli d'un gris très clair, hachuré, bordé. */
  const d = chemin(situation.anneaux, K, cx, cy);
  out.push(`<path d="${d}" fill="#F1EEE7" stroke="none"/>`);
  out.push(`<path d="${d}" fill="url(#man-hatch-commune)" stroke="none" opacity="0.75"/>`);
  out.push(`<path d="${d}" fill="none" stroke="#8A3E28" stroke-width="0.45"/>`);

  /* Les localités connues, à leur place. Les noms sont posés au large du point,
     en quatre essais, et **abandonnés** quand aucun ne tient : un empilement de
     noms illisible vaut moins que le point seul. Le cartouche et le bloc
     d'échelle réservent leur place d'avance. */
  const occupes = [
    { x: MARGIN + dw - 120, y: MARGIN + dh - 36, w: 122, h: 36 },   // cartouche
    { x: MARGIN, y: MARGIN + dh - 22, w: 60, h: 22 }                // échelle
  ];
  const essais = (x, y, w, h) => [
    { x: x + 1.8, y: y - h * 0.34, anchor: 'start' },
    { x: x - 1.8 - w, y: y - h * 0.34, anchor: 'start' },
    { x: x - w / 2, y: y - 2.4, anchor: 'start' },
    { x: x - w / 2, y: y + 3.4, anchor: 'start' }
  ];
  const libre = b => b.x >= MARGIN + 1 && b.x + b.w <= MARGIN + dw - 1
    && b.y >= MARGIN + 1 && b.y + b.h <= MARGIN + dh - 1
    && !occupes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
  /* Le point étudié est le sujet de la planche : sa légende réserve sa place
     avant les localités, qui s'écarteront de lui. */
  let legendeSite = null;
  if (situation.point) {
    const x = X(situation.point[0]), y = Y(situation.point[1]);
    const w = 14, h = 2.5;
    const place = [{ x: x + 1.8, y: y - 3.4 }, { x: x + 1.8, y: y + 1.4 }, { x: x - 1.8 - w, y: y - 3.4 }]
      .map(e => ({ ...e, w, h })).find(e => libre(e));
    if (place) { occupes.push(place); legendeSite = place; }
  }

  for (const l of situation.localites) {
    const x = X(l.x), y = Y(l.y);
    if (x < MARGIN + 2 || x > MARGIN + dw - 2 || y < MARGIN + 2 || y > MARGIN + dh - 2) continue;
    const r = l.chefLieu ? 0.9 : 0.6;
    out.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${l.chefLieu ? '#2B2A26' : '#6B6660'}"/>`);
    const texte = l.nom.length > 26 ? l.nom.slice(0, 25) + '…' : l.nom;
    const taille = l.chefLieu ? 2.1 : 2;
    const w = texte.length * taille * 0.5 + 0.8, h = taille * 1.1;
    const place = essais(x, y, w, h).map(e => ({ ...e, w, h })).find(libre);
    if (!place) continue;
    occupes.push(place);
    out.push(`<text x="${n(place.x)}" y="${n(place.y + h * 0.8)}" font-size="${taille}" `
      + `fill="${l.chefLieu ? '#17150F' : '#4A463F'}" ${l.chefLieu ? 'font-weight="600"' : ''}>`
      + `${echapper(texte)}</text>`);
  }

  /* L'emprise d'étude, à sa taille réelle : au 1 : 100 000, un rayon de 600 m
     fait 6 mm — visible, et c'est bien la vraie dimension. */
  if (situation.point) {
    const x = X(situation.point[0]), y = Y(situation.point[1]);
    const rayonMm = situation.rayon * K;
    out.push('<g id="man-emprise-sit">');
    if (situation.forme === 'circle') {
      out.push(`<circle cx="${n(x)}" cy="${n(y)}" r="${n(Math.max(rayonMm, 1.2))}" fill="none" `
        + 'stroke="#B8573A" stroke-width="0.4" stroke-dasharray="2.4 1.6"/>');
    } else {
      const demi = rayonMm * (situation.forme === 'rect' ? 0.8 : 1);
      out.push(`<rect x="${n(x - demi)}" y="${n(y - demi)}" width="${n(2 * demi)}" height="${n(2 * demi)}" `
        + 'fill="none" stroke="#B8573A" stroke-width="0.4" stroke-dasharray="2.4 1.6"/>');
    }
    out.push(`<circle cx="${n(x)}" cy="${n(y)}" r="0.8" fill="#B8573A" stroke="#FFFFFF" stroke-width="0.25"/>`);
    if (legendeSite) {
      out.push(`<text x="${n(legendeSite.x)}" y="${n(legendeSite.y + 2.1)}" font-size="2.1" `
        + 'fill="#8A3E28" font-weight="600">site étudié</text>');
    }
    out.push('</g>');
  }

  /* Quelques repères de lecture : un cadre tous les 5 km, en pointillé léger. */
  out.push('<g opacity="0.35">');
  const maille = 5000;
  for (let x = Math.ceil(bbox.x0 / maille) * maille; x < bbox.x1; x += maille) {
    out.push(`<line x1="${n(X(x))}" y1="${MARGIN}" x2="${n(X(x))}" y2="${MARGIN + dh}" `
      + 'stroke="#C9C4B9" stroke-width="0.15" stroke-dasharray="1 3"/>');
  }
  for (let y = Math.ceil(bbox.y0 / maille) * maille; y < bbox.y1; y += maille) {
    out.push(`<line x1="${MARGIN}" y1="${n(Y(y))}" x2="${MARGIN + dw}" y2="${n(Y(y))}" `
      + 'stroke="#C9C4B9" stroke-width="0.15" stroke-dasharray="1 3"/>');
  }
  out.push('</g>');
  out.push('</g>');

  /* Habillage. */
  out.push(`<rect x="${MARGIN}" y="${MARGIN}" width="${dw}" height="${dh}" fill="none" `
    + 'stroke="#17150F" stroke-width="0.35"/>');
  out.push('<g transform="translate(' + n(pw - MARGIN - 10) + ',' + n(MARGIN + 4) + ')">'
    + '<circle r="4.6" fill="#FFFFFF" stroke="#17150F" stroke-width="0.3"/>'
    + '<path d="M0,-3.4 L1.5,1.6 L0,0.7 L-1.5,1.6 Z" fill="#17150F"/>'
    + '<text x="0" y="-4.9" font-size="2.4" text-anchor="middle" fill="#17150F">N</text></g>');

  /* Échelle graphique : deux segments d'un pas rond, pour une barre de 30 à
     50 mm quel que soit le format. */
  const pas = pasRond(22 / K);
  const barre = pas * K;
  const xb = MARGIN + 6, yb = MARGIN + dh - 10;
  out.push('<g>');
  const etiq = v => (v >= 1000 ? `${fr(v / 1000)} km` : `${fr(v)} m`);
  out.push(`<line x1="${n(xb)}" y1="${n(yb)}" x2="${n(xb + 2 * barre)}" y2="${n(yb)}" stroke="#17150F" stroke-width="0.4"/>`);
  out.push(`<rect x="${n(xb)}" y="${n(yb - 0.9)}" width="${n(barre)}" height="0.9" fill="#17150F"/>`);
  for (const t of [0, 1, 2]) {
    out.push(`<text x="${n(xb + t * barre)}" y="${n(yb + 4)}" font-size="2.2" `
      + `text-anchor="${t === 0 ? 'start' : t === 2 ? 'end' : 'middle'}" fill="#17150F">`
      + `${etiq(t * pas)}</text>`);
  }
  out.push(`<text x="${n(xb)}" y="${n(yb + 8.6)}" font-size="2.4" fill="#17150F">1 : ${fr(echelle)}</text>`);
  out.push('</g>');

  /* Cartouche : il dit d'où vient le dessin, et ce qu'il n'est pas. */
  const cw = 118, ch = 34, cx0 = MARGIN + dw - cw, cy0 = MARGIN + dh - ch;
  out.push(`<rect x="${n(cx0)}" y="${n(cy0)}" width="${cw}" height="${ch}" fill="#FFFFFF" `
    + 'stroke="#17150F" stroke-width="0.35"/>');
  out.push(`<rect x="${n(cx0)}" y="${n(cy0)}" width="${cw}" height="6.6" fill="#17150F"/>`);
  out.push(`<text x="${n(cx0 + 2.4)}" y="${n(cy0 + 4.6)}" font-size="2.5" fill="#FFFFFF" `
    + 'letter-spacing="0.35">URBATRAME · MISE AU NET · PLAN DE SITUATION</text>');
  const lignes = [
    [situation.nom || 'Commune', situation.wilaya ? `wilaya de ${situation.wilaya}` : ''],
    [situation.aire ? `${fr(situation.aire, { maximumFractionDigits: 1 })} km²` : '',
      situation.point ? `${fr(o.lat, { maximumFractionDigits: 4 })}, ${fr(o.lon, { maximumFractionDigits: 4 })}` : ''],
    [`1 : ${fr(echelle)} · ${o.paper || 'A3'} ${o.orientation || 'paysage'}`,
      `emprise ${Math.round(2 * situation.rayon)} m`]
  ];
  lignes.forEach(([g, d], i) => {
    const y = cy0 + 12 + i * 6.4;
    out.push(`<text x="${n(cx0 + 2.4)}" y="${n(y)}" font-size="2.9" fill="#17150F">${echapper(g)}</text>`);
    if (d) out.push(`<text x="${n(cx0 + cw - 2.4)}" y="${n(y)}" font-size="2.3" text-anchor="end" `
      + `fill="#6B6660">${echapper(d)}</text>`);
  });
  out.push(`<text x="${n(cx0 + 2.4)}" y="${n(cy0 + ch - 2.2)}" font-size="1.9" fill="#6B6660">`
    + 'contour GADM simplifié, non officiel · localités GeoNames (CC BY 4.0) · aucune donnée OpenStreetMap chargée</text>');

  out.push('</svg>');

  return {
    svg: out.join(''),
    vue: 'plan',
    situation: true,
    scale: echelle,
    auto: true,
    style: 'situation',
    forme: situation.forme,
    emprise: [n(dw / K), n(dh / K)],
    empriseEtudiee: [Math.round(2 * situation.rayon), Math.round(2 * situation.rayon)],
    couvre: dw / K >= situation.rayon * 2,
    stats: { batiments: 0, arbres: 0, routes: 0, situation: true },
    cercle: []
  };
}

function echapper(v) {
  return String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
