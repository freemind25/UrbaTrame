/* Mise au net · page
   ─────────────────────────────────────────────────────────────────────────
   Relie les réglages de la page au composeur (`planche.mjs`) et aux exports.

   Données : l'exemple embarqué d'El Khroub (`/data/atelier-elkhroub.json`,
   hors ligne) ou la route déjà utilisée par Altiplan (`POST /api/atelier/extract`).
   Aucune donnée n'est envoyée : la recherche de site et le rendu se font avec
   ce qu'Altiplan a déjà récupéré. */

import { normaliser } from '../atelier/osm-data.mjs';
import { renderPlanche, STYLES, MARGIN, formatPapier } from './planche.mjs';
import { dxfMiseAuNet } from './export-dxf.mjs';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const SAMPLE_URL = '/data/atelier-elkhroub.json';

/* Réponses d'erreur connues de /api/atelier/extract, dites en clair. */
const MESSAGES_API = {
  STUDENT_AUTH_UNAVAILABLE:
    'la session étudiante n’est pas disponible sur ce déploiement — ouvrez la Mise au net '
    + 'depuis l’Atelier topo une fois connecté, ou continuez avec l’exemple local',
  ORIGIN_NOT_ALLOWED: 'cette adresse n’est pas autorisée à interroger le service',
  RELIEF_UNAVAILABLE: 'le relief est momentanément indisponible (courbes absentes)',
  TOO_MANY_REQUESTS: 'trop de demandes en peu de temps — réessayez dans un instant',
  RATE_LIMITED: 'trop de demandes en peu de temps — réessayez dans un instant'
};
const SAMPLE = { lat: 36.2642, lon: 6.6969, radius: 600, shape: 'circle', name: 'El Khroub, Constantine' };

const etat = {
  ctx: null,               // contexte Altiplan {sLat, sLng, curR, siteName, shape, D, terrain}
  style: 'site',
  couches: { bati: true, voirie: true, eau: true, vegetation: true, courbes: true, equipements: false },
  etiquettes: false,
  parcelle: [],
  dessin: false,
  dernier: null,
  charger: false
};

/* ─────────────────────────── utilitaires ─────────────────────────── */

let minuteur = null;
function toast(message) {
  const t = $('#man-toast');
  t.textContent = message;
  t.classList.add('on');
  clearTimeout(minuteur);
  minuteur = setTimeout(() => t.classList.remove('on'), 2600);
}
const statut = message => { $('#man-status').textContent = message; };
const etatSite = message => { $('#man-site-state').textContent = message; };
const etatExport = message => { $('#man-export-state').textContent = message; };

function telecharger(contenu, nom, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type: `${type};charset=utf-8` }));
  const lien = document.createElement('a');
  lien.href = url; lien.download = nom;
  document.body.append(lien); lien.click(); lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* SVG → PNG par le navigateur (même méthode que le panneau d'exports d'Altiplan).
   Le facteur est calculé pour viser 300 dpi sur la largeur réelle de la planche :
   une planche A3 fait 420 mm, soit 16,5 pouces. */
function versPNG(svg, nom, dpi = 300) {
  const largeurMm = Number((svg.match(/width="([\d.]+)mm"/) || [])[1]) || 420;
  const facteur = Math.max(1, Math.round((largeurMm / 25.4) * dpi)) / 1000;
  return new Promise((ok, ko) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const k = Math.max(1, ((largeurMm / 25.4) * dpi) / img.width);
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      const g = c.getContext('2d');
      g.fillStyle = '#FFFFFF';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => {
        const url = URL.createObjectURL(b);
        const lien = document.createElement('a');
        lien.href = url; lien.download = nom;
        document.body.append(lien); lien.click(); lien.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        ok();
      }, 'image/png');
    };
    img.onerror = () => ko(new Error('conversion PNG impossible'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}

const nomFichier = (quoi, ext) => {
  const site = (etat.ctx?.siteName || 'urbatrame').split(',')[0].trim()
    .replace(/[^\wÀ-ÿ -]/g, '').replace(/\s+/g, '-').toLowerCase();
  return `urbatrame-mise-au-net-${site}-${quoi}.${ext}`;
};

/* ─────────────────────────── données ─────────────────────────── */

function contexteDepuis({ lat, lon, radius, shape, name, elements, terrain }) {
  return {
    sLat: lat, sLng: lon, curR: radius,
    siteName: name || 'Emprise personnalisée',
    shape: shape === 'square' ? 'square' : 'circle',
    D: normaliser(elements || []),
    terrain: terrain || null,
    lang: 'fr'
  };
}

async function chargerExemple() {
  try {
    etatSite('Chargement de l’exemple local…');
    const r = await fetch(SAMPLE_URL, { cache: 'force-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const demo = await r.json();
    etat.ctx = contexteDepuis({
      lat: demo.site.lat, lon: demo.site.lon, radius: demo.site.R,
      shape: 'circle', name: demo.site.name, elements: demo.elements, terrain: demo.terrain
    });
    $('#man-lat').value = demo.site.lat; $('#man-lon').value = demo.site.lon;
    $('#man-radius').value = demo.site.R;
    $('#man-place').value = (demo.site.name || '').split('(')[0].trim();
    etat.parcelle = [];
    majParcelle();
    const n = etat.ctx.D.raw?.length || 0;
    etatSite(`Exemple local · ${n.toLocaleString('fr-FR')} objets OpenStreetMap · aucun réseau sollicité`);
    activerExports(true);
    afficher();
    toast('Exemple chargé');
  } catch (error) {
    etatSite(`Exemple indisponible : ${error.message}`);
    toast('Exemple indisponible');
  }
}

async function chargerSite() {
  if (etat.charger) return;
  const lat = Number($('#man-lat').value), lon = Number($('#man-lon').value);
  const radius = Math.max(150, Math.min(1500, Number($('#man-radius').value) || 600));
  const shape = $('#man-shape').value === 'square' ? 'square' : 'circle';
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) { etatSite('Coordonnées invalides.'); return; }
  etat.charger = true;
  etatSite('Interrogation des services cartographiques…');
  try {
    const r = await fetch('/api/atelier/extract', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat, lon, radius, include: ['buildings', 'roads', 'landuse', 'water', 'parcels'], terrain: true, terrainN: 24
      })
    });
    if (!r.ok) {
      /* Les routes d'Altiplan répondent avec un code d'erreur lisible : on le
         traduit plutôt que d'afficher « HTTP 503 » à l'étudiant. */
      let code = '';
      try { code = (await r.json())?.error || ''; } catch { /* corps non JSON */ }
      throw new Error(MESSAGES_API[code] || `HTTP ${r.status}${code ? ' ' + code : ''}`);
    }
    const donnees = await r.json();
    etat.ctx = contexteDepuis({ lat, lon, radius, shape, name: 'Emprise personnalisée',
      elements: donnees.elements, terrain: donnees.terrain });
    etat.parcelle = [];
    majParcelle();
    etatSite(`${(donnees.elements || []).length.toLocaleString('fr-FR')} objets reçus`
      + (donnees.warnings?.includes('RELIEF_UNAVAILABLE') ? ' · relief indisponible (courbes absentes)' : ''));
    activerExports(true);
    afficher();
  } catch (error) {
    etatSite(`Récupération impossible (${error.message}). L’exemple local reste utilisable hors ligne.`);
    toast('Site indisponible — utilisez l’exemple');
  } finally {
    etat.charger = false;
  }
}

/* ─────────────────────────── rendu ─────────────────────────── */

function options() {
  const scale = $('#man-scale').value;
  return {
    style: etat.style,
    paper: $('#man-paper').value,
    orientation: $('#man-ori').value,
    scale: scale === 'auto' ? 'auto' : Number(scale),
    couches: etat.couches,
    equipements: etat.couches.equipements,
    etiquettesCourbes: etat.etiquettes,
    parcelle: etat.parcelle,
    titre: $('#man-title').value,
    lieu: $('#man-place').value,
    auteur: $('#man-author').value,
    groupe: $('#man-group').value
  };
}

function afficher() {
  if (!etat.ctx) return;
  let r;
  try {
    r = renderPlanche(etat.ctx, options());
  } catch (error) {
    statut(`Composition impossible : ${error.message}`);
    return;
  }
  etat.dernier = r;
  const boite = $('#man-sheet');
  boite.hidden = false;
  boite.innerHTML = r.svg;
  masquerComparaison();
  lierClics();
  statut(`1 : ${r.scale}${r.auto ? ' (auto)' : ''} · `
    + (r.couvre
      ? `toute l’emprise (${Math.round(2 * etat.ctx.curR)} m) tient dans la planche`
      : `cadrage partiel : ${Math.round(r.emprise[0])} × ${Math.round(r.emprise[1])} m dessinés `
        + `sur une emprise de ${Math.round(2 * etat.ctx.curR)} m`));
  majStats(r.stats);
}

function majStats(s) {
  const lignes = [
    ['bâtiments', s.batiments.toLocaleString('fr-FR')],
    ['emprise bâtie', `${(s.empriseBatie / 10000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ha`],
    ['voirie', `${(s.voirie / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`],
    ['altitudes', s.altitudes.min === null ? '—' : `${Math.round(s.altitudes.min)} – ${Math.round(s.altitudes.max)} m`],
    ['hauteurs taguées', `${s.hauteurs}/${s.batiments}`],
    ['parcelle', s.parcelle === null ? '—' : `${Math.round(s.parcelle).toLocaleString('fr-FR')} m²`]
  ];
  $('#man-stats').innerHTML = lignes.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}

/* ─────────────────────────── parcelle ─────────────────────────── */

function majParcelle() {
  const boite = $('#man-parcel');
  if (!etat.parcelle.length) {
    boite.textContent = 'Aucun point — « Dessiner », puis cliquez sur la planche.';
    return;
  }
  const points = etat.parcelle.map((p, i) =>
    `${i + 1}. ${p[0].toFixed(0)} / ${p[1].toFixed(0)} m`).join('   ');
  let aire = 0;
  if (etat.parcelle.length >= 3) {
    for (let i = 0; i < etat.parcelle.length; i++) {
      const a = etat.parcelle[i], b = etat.parcelle[(i + 1) % etat.parcelle.length];
      aire += a[0] * b[1] - b[0] * a[1];
    }
    aire = Math.abs(aire / 2);
  }
  boite.textContent = points + (etat.parcelle.length >= 3
    ? `\nsurface ≈ ${Math.round(aire).toLocaleString('fr-FR')} m²` : '');
}

/* Clic sur la planche : millimètres papier → mètres du site. */
function lierClics() {
  const svg = $('#man-sheet svg');
  if (!svg) return;
  svg.style.cursor = etat.dessin ? 'crosshair' : 'default';
  svg.addEventListener('click', evenement => {
    if (!etat.dessin) return;
    const r = etat.dernier;
    if (!r) return;
    const point = svg.createSVGPoint();
    point.x = evenement.clientX; point.y = evenement.clientY;
    const p = point.matrixTransform(svg.getScreenCTM().inverse());
    const k = 1000 / r.scale;
    const [pw, ph] = formatPapier($('#man-paper').value, $('#man-ori').value);
    const dw = pw - 2 * MARGIN, dh = ph - 2 * MARGIN;
    const cx = MARGIN + dw / 2, cy = MARGIN + dh / 2;
    const vx = etat.parcelle.length
      ? etat.parcelle.reduce((s, q) => s + q[0], 0) / etat.parcelle.length : 0;
    const vy = etat.parcelle.length
      ? etat.parcelle.reduce((s, q) => s + q[1], 0) / etat.parcelle.length : 0;
    const x = vx + (p.x - cx) / k;
    const y = vy - (p.y - cy) / k;
    etat.parcelle.push([Math.round(x), Math.round(y)]);
    majParcelle();
    afficher();
  });
}

/* ─────────────────────────── comparaison ─────────────────────────── */

function masquerComparaison() {
  const boite = $('#man-compare-box');
  boite.hidden = true;
  boite.innerHTML = '';
  $('#man-compare-close')?.remove();
}

function comparer() {
  if (!etat.ctx) return;
  const boite = $('#man-compare-box');
  boite.innerHTML = ['site', 'figure-fond', 'nolli'].map(style => {
    const r = renderPlanche(etat.ctx, { ...options(), style, parcelle: etat.parcelle });
    return `<figure><figcaption>${STYLES[style].fr}</figcaption><div class="man-sheet">${r.svg}</div></figure>`;
  }).join('');
  boite.hidden = false;
  const fermer = document.createElement('button');
  fermer.id = 'man-compare-close';
  fermer.className = 'man-btn';
  fermer.textContent = 'Fermer la comparaison';
  fermer.addEventListener('click', masquerComparaison);
  document.body.append(fermer);
  statut('Trois écritures, même emprise, même cartouche.');
}

/* ─────────────────────────── exports ─────────────────────────── */

function activerExports(actif) {
  for (const id of ['#man-dxf', '#man-svg', '#man-png', '#man-print']) $(id).disabled = !actif;
}

function exporterDXF() {
  if (!etat.ctx) return;
  try {
    const r = dxfMiseAuNet(etat.ctx, {
      couches: etat.couches,
      parcelle: etat.parcelle,
      boundary: [],
      titre: `UrbaTrame - Mise au net - ${$('#man-place').value || ''}`
    });
    telecharger(r.dxf, nomFichier(etat.style, 'dxf'), 'application/dxf');
    etatExport(`DXF écrit · ${r.entites} entités · calques ${r.calques.join(', ')}`);
  } catch (error) {
    etatExport(`DXF impossible : ${error.message}`);
  }
}

function exporterSVG() {
  if (!etat.dernier) return;
  telecharger(etat.dernier.svg, nomFichier(etat.style, 'svg'), 'image/svg+xml');
  etatExport('SVG écrit — vectoriel, à l’échelle, prêt pour l’impression grand format.');
}

async function exporterPNG() {
  if (!etat.dernier) return;
  try {
    await versPNG(etat.dernier.svg, nomFichier(etat.style, 'png'), 300);
    etatExport('PNG écrit à 300 dpi sur la largeur de la planche.');
  } catch (error) {
    etatExport(`PNG impossible : ${error.message}`);
  }
}

function imprimer() {
  window.print();
}

/* ─────────────────────────── câblage ─────────────────────────── */

$('#man-sample').addEventListener('click', chargerExemple);
$('#man-load').addEventListener('click', chargerSite);
$('#man-render').addEventListener('click', afficher);
$('#man-compare').addEventListener('click', comparer);
$('#man-draw').addEventListener('click', () => {
  etat.dessin = !etat.dessin;
  $('#man-draw').textContent = etat.dessin ? 'Terminer le tracé' : 'Dessiner sur la planche';
  $('#man-draw').classList.toggle('man-btn-primary', etat.dessin);
  const svg = $('#man-sheet svg');
  if (svg) svg.style.cursor = etat.dessin ? 'crosshair' : 'default';
});
$('#man-clear').addEventListener('click', () => {
  etat.parcelle = [];
  majParcelle();
  afficher();
});
$$('#man-styles .man-chip').forEach(bouton => {
  bouton.addEventListener('click', () => {
    $$('#man-styles .man-chip').forEach(b => { b.classList.remove('on'); b.setAttribute('aria-checked', 'false'); });
    bouton.classList.add('on'); bouton.setAttribute('aria-checked', 'true');
    etat.style = bouton.dataset.style;
    afficher();
  });
});
$$('#man-layers .man-chip').forEach(bouton => {
  bouton.addEventListener('click', () => {
    const couche = bouton.dataset.layer;
    etat.couches[couche] = !etat.couches[couche];
    bouton.classList.toggle('on', etat.couches[couche]);
    afficher();
  });
});
$('#man-labels').addEventListener('click', () => {
  etat.etiquettes = !etat.etiquettes;
  $('#man-labels').classList.toggle('on', etat.etiquettes);
  afficher();
});
for (const id of ['#man-paper', '#man-ori', '#man-scale']) {
  $(id).addEventListener('change', afficher);
}
for (const id of ['#man-title', '#man-place', '#man-author', '#man-group']) {
  $(id).addEventListener('change', afficher);
}
$('#man-dxf').addEventListener('click', exporterDXF);
$('#man-svg').addEventListener('click', exporterSVG);
$('#man-png').addEventListener('click', exporterPNG);
$('#man-print').addEventListener('click', imprimer);
document.addEventListener('keydown', e => { if (e.key === 'Escape') masquerComparaison(); });

/* Le contexte du noyau (engine.js) est chargé par la page : sans lui, les
   courbes de niveau ne peuvent pas être tracées. On le signale plutôt que de
   dessiner un plan muet. */
if (!globalThis.FMEngine?.contours) {
  etatSite('Noyau graphique absent : les courbes de niveau seront omises.');
}

activerExports(false);
