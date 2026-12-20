/* Mise au net · page
   ─────────────────────────────────────────────────────────────────────────
   Relie les réglages au composeur (`planche.mjs`), à la maquette
   (`modele3d.mjs`) et aux exports (`export-dxf.mjs`, `export-cao.mjs`).

   Données : le répertoire des localités et la carte d'Algérie sont des
   fichiers locaux (`/data/…`), l'exemple d'El Khroub aussi. Rien n'oblige à
   passer par le réseau pour choisir un lieu, composer ou exporter ; seule la
   récupération d'un site réel interroge `/api/atelier/extract`.

   Reprise de fichier : GeoJSON (parcelle ou centre), projet Mise au net,
   extrait Altiplan. */

import { normaliser } from '../atelier/osm-data.mjs';
import {
  renderPlanche, scene, axeParDefaut, STYLES, MARGIN, formatPapier, statistiques,
  demiEmprise, dimensionsEmprise, altitudeCentre, formeEmprise,
  pointPapierVersLocal, rotationPlan, descriptionMaquette
} from './planche.mjs';
import { soleilDeSite, legendeSoleil } from './soleil.mjs';
import { modeleDeScene } from './modele3d.mjs';
import { dxfMiseAuNet } from './export-dxf.mjs';
import {
  trianglesOBJ, trianglesGLB, trianglesGLTF, trianglesDXF,
  mesurerMaquette, recalerMaquette, calerSurParcelle, avertissementEchelle
} from './maquette-importee.mjs';
import { plancheVersPdf } from './pdf.mjs';
import {
  ZONES, bornerRayon, resumePerimetre, phraseZone, rayonDessinable, FORME_FR
} from './perimetre.mjs';
import {
  objMiseAuNet, stlMiseAuNet, ifcMiseAuNet, geojsonMiseAuNet, dxfCoupeMiseAuNet
} from './export-cao.mjs';
import {
  chercherLieux, plusProche, projeterSurCarte, inverserSurCarte,
  lireGeoJSON, lireProjet, ecrireProjet, lireExtrait
} from './site.mjs';
import {
  communeDe, quartiersDansCommune, cadrageCommune, rayonDeCommune, distanceM
} from './cadrage.mjs';
import { situationDepuis, renderSituation } from './situation.mjs';
import { regleImpression } from './impression.mjs';
import { decouperGeodata, fondGeo, fichiersGeodata } from './geodata.mjs';
import { construireLot, lisezMoi, nomSûr, NOM_LOT } from './lot.mjs';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const SAMPLE_URL = '/data/atelier-elkhroub.json';
const LIEUX_URL = '/data/communes-dz.json';
/* Contours communaux (GADM niveau 2, simplifiés, non officiels) : c'est ce qui
   permet de montrer la ville entière avant de choisir un quartier. */
const LIMITES_URL = '/data/communes-dz-limites.json';
const CARTE_URL = '/data/carte-algerie.json';

/* Réponses d'erreur connues de /api/atelier/extract, dites en clair. Un
   déploiement où la session étudiante est active refuse sans cookie (401) ;
   quand la base, la clé ou le mail manquent, c'est un 503. */
const MESSAGES_API = {
  STUDENT_AUTH_REQUIRED:
    'connexion étudiante requise sur ce déploiement — connectez-vous depuis l’accueil, '
    + 'ou continuez avec l’exemple local',
  STUDENT_AUTH_UNAVAILABLE:
    'la session étudiante n’est pas disponible sur ce déploiement — ouvrez la Mise au net '
    + 'depuis l’Atelier topo une fois connecté, ou continuez avec l’exemple local',
  ORIGIN_NOT_ALLOWED: 'cette adresse n’est pas autorisée à interroger le service',
  RELIEF_UNAVAILABLE: 'le relief est momentanément indisponible (courbes absentes)',
  TOO_MANY_REQUESTS: 'trop de demandes en peu de temps — réessayez dans un instant',
  RATE_LIMITED: 'trop de demandes en peu de temps — réessayez dans un instant'
};

const etat = {
  ctx: null,
  vue: 'plan',
  style: 'site',
  couches: {
    bati: true, voirie: true, eau: true, vegetation: true,
    courbes: true, arbres: true, ombres: true, equipements: false
  },
  etiquettes: false,
  parcelle: [],
  axe: null,
  montrerAxe: true,
  dessinParcelle: false,
  dessinAxe: false,
  dernier: null,
  charger: false,
  lieux: null,
  /* cadrage : le contour communal et la vue de la carte ('pays' ou 'commune') */
  limites: null,
  commune: null,
  quartiers: [],
  periodeCommune: null,
  vueCarte: 'pays',
  vueDefaut: null,
  carte: null,
  maquette: null,
  maquettePour: null,
  /* rayon des données réellement disponibles : la zone dessinée ne peut pas
     le dépasser sans une nouvelle récupération */
  rCharge: 0,
  /* maquette du projet importée : les triangles du fichier, ceux qui sont
     posés dans le site, et la décision d'échelle qui les relie */
  importeeBrute: null,
  importeeNom: '',
  importeeEmpreinte: '',
  importee: [],
  maquetteInfo: null,
  projetMaquette: null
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
const etatImport = message => { $('#man-import-state').textContent = message; };
const etatMaquette = message => { const t = $('#man-mq-state'); if (t) t.textContent = message; };

function telecharger(contenu, nom, type) {
  const url = URL.createObjectURL(new Blob([contenu], { type: `${type};charset=utf-8` }));
  const lien = document.createElement('a');
  lien.href = url; lien.download = nom;
  document.body.append(lien); lien.click(); lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* SVG → PNG par le navigateur. Le facteur vise 300 dpi sur la largeur réelle
   de la planche : une planche A3 fait 420 mm, soit 16,5 pouces. */
function versPNG(svg, nom, dpi = 300) {
  const largeurMm = Number((svg.match(/width="([\d.]+)mm"/) || [])[1]) || 420;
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
    shape: formeEmprise({ shape }),
    D: normaliser(elements || []),
    terrain: terrain || null,
    lang: 'fr'
  };
}

function majChampsSite({ lat, lon, radius, shape, name }) {
  if (Number.isFinite(lat)) $('#man-lat').value = lat;
  if (Number.isFinite(lon)) $('#man-lon').value = lon;
  if (Number.isFinite(radius)) $('#man-radius').value = radius;
  if (shape) $('#man-shape').value = shape;
  if (name) { $('#man-place').value = name; }
  marquerCarte(Number($('#man-lat').value), Number($('#man-lon').value));
  majCadrage();
}

function appliquerContexte(ctx, message) {
  etat.ctx = ctx;
  etat.maquette = null; etat.maquettePour = null;
  if (!etat.axe) etat.axe = axeParDefaut(ctx, etat.parcelle);
  etatSite(message);
  activerExports(true);
  majZone();
  afficher();
}

/* L'exemple est le seul jeu de données qui ne demande ni réseau ni connexion :
   c'est lui qui remplit la planche à l'ouverture, pour que la page ne s'ouvre
   jamais sur une boîte vide. */
async function chargerExemple({ auto = false } = {}) {
  try {
    if (!auto) etatSite('Chargement de l’exemple local…');
    const r = await fetch(SAMPLE_URL, { cache: 'force-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const demo = await r.json();
    majChampsSite({
      lat: demo.site.lat, lon: demo.site.lon, radius: demo.site.R,
      shape: 'circle', name: (demo.site.name || '').split('(')[0].trim()
    });
    etat.parcelle = [];
    etat.axe = null;
    majParcelle();
    const ctx = contexteDepuis({
      lat: demo.site.lat, lon: demo.site.lon, radius: demo.site.R,
      shape: 'circle', name: demo.site.name, elements: demo.elements, terrain: demo.terrain
    });
    etat.rCharge = Number(demo.site.R) || 600;
    const n = ctx.D.raw?.length || 0;
    appliquerContexte(ctx, auto
      ? `Planche de démonstration · exemple local El Khroub · ${n.toLocaleString('fr-FR')} objets `
        + 'OpenStreetMap, aucun réseau sollicité — « Récupérer ce site » demande les données du point choisi'
      : `Exemple local · ${n.toLocaleString('fr-FR')} objets OpenStreetMap · aucun réseau sollicité`);
    majAxe();
    if (!auto) toast('Exemple chargé');
  } catch (error) {
    etatSite(`Exemple indisponible : ${error.message}`);
    toast('Exemple indisponible');
  }
}

async function chargerSite() {
  if (etat.charger) return;
  const lat = Number($('#man-lat').value), lon = Number($('#man-lon').value);
  const radius = bornerRayon($('#man-radius').value);
  const shape = formeEmprise({ shape: $('#man-shape').value });
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) { etatSite('Coordonnées invalides.'); return; }
  etat.charger = true;
  etatSite('Interrogation des services cartographiques…');
  try {
    const r = await fetch('/api/atelier/extract', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat, lon, radius,
        /* `trees` fait partie de la demande : sans lui le serveur ne descend
           jamais les arbres, et la couche restait vide par construction. */
        include: ['buildings', 'roads', 'landuse', 'water', 'trees', 'parcels'],
        terrain: true, terrainN: 24
      })
    });
    if (!r.ok) {
      let code = '';
      try { code = (await r.json())?.error || ''; } catch { /* corps non JSON */ }
      throw new Error(MESSAGES_API[code] || `HTTP ${r.status}${code ? ' ' + code : ''}`);
    }
    const donnees = await r.json();
    const nom = $('#man-place').value || 'Emprise personnalisée';
    const ctx = contexteDepuis({ lat, lon, radius, shape, name: nom, elements: donnees.elements, terrain: donnees.terrain });
    ctx.sansDonnees = false;
    etat.rCharge = radius;
    etat.parcelle = [];
    etat.axe = null;
    majParcelle();
    appliquerContexte(ctx, `${(donnees.elements || []).length.toLocaleString('fr-FR')} objets reçus`
      + (donnees.warnings?.includes('RELIEF_UNAVAILABLE') ? ' · relief indisponible (courbes absentes)' : ''));
    majAxe();
  } catch (error) {
    /* Ni planche vide, ni planche figée : on pose l'emprise demandée, et la
       planche compose le **plan de situation** de la commune du point — qui
       change donc à chaque changement de lieu, même sans réseau. */
    await empriseSeule({ motif: `récupération impossible (${error.message})` });
  } finally {
    etat.charger = false;
  }
}

/* ─────────────────────────── lieu : recherche et carte ─────────────────────────── */

async function chargerLieux() {
  if (etat.lieux) return etat.lieux;
  try {
    const r = await fetch(LIEUX_URL, { cache: 'force-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    etat.lieux = Array.isArray(d.lieux) ? d.lieux : [];
  } catch {
    etat.lieux = [];
    toast('Répertoire des localités indisponible');
  }
  return etat.lieux;
}

function afficherResultats(liste, requete) {
  const ul = $('#man-search-results');
  if (!liste.length) {
    ul.innerHTML = `<li class="man-results-vide">Aucune localité pour « ${requete} »</li>`;
    ul.hidden = false;
    return;
  }
  ul.innerHTML = liste.map((l, i) => {
    const pop = l.population ? ` · ${Math.round(l.population / 1000)} k hab.` : '';
    return `<li role="option" data-index="${i}" tabindex="0"><span><b>${escapeHtml(l.nom)}</b>`
      + `${l.chefLieu ? ' · chef-lieu' : ''}</span>`
      + `<small>${escapeHtml(l.wilaya)}${pop}</small></li>`;
  }).join('');
  ul.hidden = false;
  $('#man-search').setAttribute('aria-expanded', 'true');
  ul.querySelectorAll('li[data-index]').forEach(li => {
    const choisir = () => {
      const l = liste[Number(li.dataset.index)];
      ul.hidden = true;
      $('#man-search').setAttribute('aria-expanded', 'false');
      choisirLieu(l);
    };
    li.addEventListener('click', choisir);
    li.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choisir(); } });
  });
}

function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

let minuterieRecherche = null;
function surRecherche() {
  const q = $('#man-search').value.trim();
  clearTimeout(minuterieRecherche);
  const ul = $('#man-search-results');
  if (q.length < 2) { ul.hidden = true; return; }
  minuterieRecherche = setTimeout(async () => {
    const lieux = await chargerLieux();
    afficherResultats(chercherLieux(lieux, q, 8), q);
  }, 120);
}

const nomLieu = l => [l.nom, l.wilaya].filter(Boolean).join(', ');

async function choisirLieu(lieu) {
  const radius = Number($('#man-radius').value) || 600;
  majChampsSite({ lat: lieu.lat, lon: lieu.lon, radius, name: nomLieu(lieu) });
  /* choisir une localité, c'est choisir une ville : on la montre entière */
  majCadrage({ cadrer: true });
  $('#man-search').value = lieu.nom;
  const resume = majZone(nomLieu(lieu));
  etatSite(`${nomLieu(lieu)} · ${lieu.lat.toFixed(4)}, ${lieu.lon.toFixed(4)} · ${resume.libelle} — récupération des données…`);
  await chargerSite();
}

async function chargerCarte() {
  const boite = $('#man-map');
  try {
    const r = await fetch(CARTE_URL, { cache: 'force-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    etat.carte = await r.json();
  } catch {
    boite.innerHTML = '<p class="man-map-hint">Carte indisponible — saisissez les coordonnées.</p>';
    return;
  }
  const c = etat.carte;
  /* Le ratio du cadre est figé : sans cela, « voir la commune » (viewBox étroit)
     faisait grandir la carte jusqu'à 800 px de haut et poussait les boutons. */
  boite.innerHTML = `<svg viewBox="0 0 ${c.w} ${c.h}" style="aspect-ratio:${c.w}/${c.h}" `
    + `preserveAspectRatio="xMidYMid meet" role="img" aria-label="Contour de l’Algérie">`
    + `<path d="${c.path}" fill="#DDE6DE" stroke="#5C7A66" stroke-width="1.1" `
    + 'vector-effect="non-scaling-stroke"/>'
    + '<path id="man-map-contour" d="" fill="#B8573A" fill-opacity=".18" stroke="#8A3E28" '
    + 'stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke" '
    + 'style="display:none"/>'
    + '<g id="man-map-points"></g>'
    + '<g id="man-map-quartiers" style="pointer-events:none"></g>'
    + '<circle id="man-map-ring" r="7.5" fill="none" stroke="#B8573A" stroke-width="1" '
    + 'vector-effect="non-scaling-stroke" stroke-dasharray="2 2" cx="-99" cy="-99" '
    + 'style="display:none"/>'
    + '<circle id="man-map-marker" r="3.4" fill="#B8573A" stroke="#FFFFFF" stroke-width="1.2" '
    + 'vector-effect="non-scaling-stroke" cx="-99" cy="-99" style="display:none"/>'
    + '</svg><p class="man-map-note">Contour pays geoBoundaries (CC BY 4.0) ; commune en rouge, '
    + 'contour GADM simplifié (non officiel). Un clic fixe le point du site. <b>Voir la commune</b> '
    + 'cadre la ville entière, <b>Vue du pays</b> revient à l’Algérie — à cette échelle, 1 200 m '
    + 'tiendraient dans un dixième de pixel.</p>';
  etat.vueDefaut = { x: 0, y: 0, w: c.w, h: c.h };
  marquerCarte(Number($('#man-lat').value), Number($('#man-lon').value));
  chargerLieux().then(tracerPoints);
  /* au chargement, la carte ouvre sur la **commune** du point courant : c'est
     le périmètre de la ville qu'on veut voir avant de choisir un quartier */
  majCadrage({ cadrer: true });
  boite.querySelector('svg').addEventListener('click', async evenement => {
    const svg = boite.querySelector('svg');
    const p = svg.createSVGPoint();
    p.x = evenement.clientX; p.y = evenement.clientY;
    const q = p.matrixTransform(svg.getScreenCTM().inverse());
    const geo = inverserSurCarte(c, q.x, q.y);
    if (!geo) return;
    const lieux = await chargerLieux();
    const proche = lieux.length ? plusProche(lieux, geo.lat, geo.lon) : null;
    const nom = proche
      ? `${proche.nom}${proche.wilaya ? ', ' + proche.wilaya : ''}`
      : `${geo.lat.toFixed(3)}, ${geo.lon.toFixed(3)}`;
    majChampsSite({ lat: geo.lat, lon: geo.lon, name: nom });
    const resume = majZone(nom);
    etatSite(`Point choisi sur la carte · ${nom} · ${resume.libelle} — « Récupérer ce site » charge le fond`);
  });
}

/* ─────────────────────── la commune, puis le quartier ───────────────────────
   L'ordre manquait : on choisissait un point, la page posait un cercle de 600 m
   et ne montrait jamais la ville. Ici, le point choisi désigne d'abord une
   **commune** (contour GADM simplifié, non officiel) que la carte sait cadrer,
   puis une **localité** de cette commune sert de point de départ. Le contour
   communal cadre la vue ; il ne devient pas l'emprise chargée — les données OSM
   s'arrêtent à 3 000 m de diamètre, et le dire vaut mieux que le laisser croire.
   ─────────────────────────────────────────────────────────────────────────── */

async function chargerLimites() {
  if (etat.limites) return etat.limites;
  try {
    const r = await fetch(LIMITES_URL, { cache: 'force-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    etat.limites = Array.isArray(d.communes) ? d.communes : [];
    etat.limitesSource = d.source || '';
  } catch {
    etat.limites = [];
    etat.limitesSource = '';
  }
  return etat.limites;
}

const fr = (v, o) => String(Number(v).toLocaleString('fr-FR', o));

/* Trace le contour communal sur la carte du pays. */
function tracerCommune(commune) {
  const chemin = $('#man-map-contour');
  if (!chemin) return;
  if (!commune || !etat.carte) { chemin.style.display = 'none'; chemin.setAttribute('d', ''); return; }
  const morceaux = [];
  for (const ring of commune.r || []) {
    let d = '';
    for (let i = 0; i < ring.length; i += 2) {
      const [x, y] = projeterSurCarte(etat.carte, ring[i + 1], ring[i]);
      d += `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    }
    if (d) morceaux.push(`${d}Z`);
  }
  chemin.setAttribute('d', morceaux.join(''));
  chemin.style.display = morceaux.length ? '' : 'none';
}

/* Deux vues : le pays entier, ou la commune. La vue de la commune est ce que
   l'utilisateur demandait depuis le début — voir la ville avant le quartier. */
/* À l'échelle du pays, un repère de 3 unités se voit ; à l'échelle d'une
   commune, il couvre la moitié du cadre. Les rayons suivent donc la fenêtre, et
   les chefs-lieux disparaissent quand on entre dans la commune — ce sont des
   points de repère nationaux, pas des quartiers. */
function ajusterDecor() {
  const svg = $('#man-map svg');
  if (!svg) return;
  const [, , w] = String(svg.getAttribute('viewBox') || '0 0 420 470').split(/\s+/).map(Number);
  const k = Number.isFinite(w) && w > 0 ? w : 420;
  const marqueur = $('#man-map-marker');
  const anneau = $('#man-map-ring');
  if (marqueur) marqueur.setAttribute('r', (k / 120).toFixed(2));
  if (anneau) anneau.setAttribute('r', (k / 70).toFixed(2));
  const points = $('#man-map-points');
  if (points) points.style.display = etat.vueCarte === 'commune' ? 'none' : '';
  tracerQuartiers();
  /* l'anneau figure la zone d'étude : à l'échelle d'une commune (15 km) un
     rayon de 600 m ferait un pixel, le montrer serait mentir */
  if (anneau && etat.vueCarte === 'commune') anneau.style.display = 'none';
}

function cadrerCarte(vue) {
  const svg = $('#man-map svg');
  if (!svg || !etat.carte) return;
  if (vue === 'commune' && etat.commune) {
    const cadre = cadrageCommune(etat.carte, etat.commune.r, projeterSurCarte);
    if (cadre) {
      svg.setAttribute('viewBox', `${cadre.x.toFixed(1)} ${cadre.y.toFixed(1)} `
        + `${cadre.w.toFixed(1)} ${cadre.h.toFixed(1)}`);
      etat.vueCarte = 'commune';
      ajusterDecor();
      return;
    }
  }
  const d = etat.vueDefaut || { x: 0, y: 0, w: etat.carte.w, h: etat.carte.h };
  svg.setAttribute('viewBox', `${d.x} ${d.y} ${d.w} ${d.h}`);
  etat.vueCarte = 'pays';
  ajusterDecor();
}

/* Ce que le cadrage affiche : commune trouvée, quartiers connus dedans. */
async function majCadrage({ cadrer = false } = {}) {
  const boite = $('#man-cadre');
  if (!boite) return;
  const lat = Number($('#man-lat').value), lon = Number($('#man-lon').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) { boite.hidden = true; return; }
  const jetons = `${lat.toFixed(5)}|${lon.toFixed(5)}`;
  /* Deux appels se croisent dès qu'un point change : `majChampsSite` déclenche
     un cadrage sans demande de recadrage, puis `choisirLieu` en réclame un.
     Sans ce verrou, le second trouvait le jeton du premier, cadrait sur
     l'**ancienne** commune et la carte restait sur la ville précédente. */
  if (etat.periodeCommune === jetons) {
    if (!cadrer) return;
    if (etat.cadrageEnCours) { etat.cadrerApres = true; return; }
    if (etat.commune) cadrerCarte('commune');
    return;
  }
  etat.periodeCommune = jetons;
  etat.cadrageEnCours = true;

  const communes = await chargerLimites();
  const avant = etat.commune;
  const trouve = communeDe(communes, lat, lon);
  etat.commune = trouve ? trouve.commune : null;
  /* changer de commune change le cadre : garder la fenêtre de la ville
     précédente laisserait le repère hors champ sans le dire */
  const changeDeCommune = !avant || !etat.commune || avant !== etat.commune;
  tracerCommune(etat.commune);
  const bouton = $('#man-map-commune');
  if (bouton) bouton.disabled = !etat.commune;

  const etatCommune = $('#man-commune-state');
  const liste = $('#man-quartiers');
  const note = $('#man-quartiers-note');
  /* le drapeau ne retombe qu'à la toute fin : une demande de recadrage arrivée
     pendant le calcul doit encore être honorée */
  const finDeCadrage = () => {
    etat.cadrageEnCours = false;
    if ((cadrer || etat.cadrerApres || changeDeCommune) && etat.commune) {
      etat.cadrerApres = false;
      cadrerCarte('commune');
    }
  };
  if (!etat.commune) {
    boite.hidden = false;
    if (etatCommune) {
      etatCommune.textContent = communes.length
        ? 'Aucune commune trouvée à ce point (au large, ou hors du jeu de contours GADM). '
          + 'Choisissez un point sur le territoire, ou saisissez les coordonnées.'
        : 'Contours communaux indisponibles — la recherche de localité reste utilisable.';
    }
    if (liste) liste.innerHTML = '';
    if (note) note.textContent = '';
    finDeCadrage();
    return;
  }
  boite.hidden = false;
  const c = etat.commune;
  const s = resumeCommune(c, trouve.exact, trouve.distanceKm);
  if (etatCommune) etatCommune.textContent = s;

  /* Quartiers : les localités du répertoire qui tombent dans le contour. Ce
     sont des localités connues, pas des quartiers administratifs — la note le
     dit, et la carte reste le moyen de choisir un point libre. */
  const lieux = await chargerLieux();
  const quartiers = quartiersDansCommune(lieux, c, { limite: 14 });
  etat.quartiers = quartiers;
  const choisi = { lat, lon };
  if (liste) {
    liste.innerHTML = quartiers.map(q => {
      const actif = distanceM(q.lat, q.lon, choisi.lat, choisi.lon) < 400;
      const detail = q.population
        ? `${fr(q.population, { notation: 'compact', maximumFractionDigits: 1 })} hab`
        : (q.chefLieu ? 'chef-lieu' : 'localité');
      return `<button class="man-chip${actif ? ' on' : ''}" data-quartier="${q.lat},${q.lon}" `
        + `data-nom="${q.nom.replace(/"/g, '&quot;')}" `
        + `title="${q.nom} — ${detail}, à ${fr(Math.round(q.distanceM / 100) / 10)} km du centre communal">`
        + `${q.nom}<small>${detail}</small></button>`;
    }).join('');
    liste.querySelectorAll('[data-quartier]').forEach(b => {
      b.addEventListener('click', () => choisirQuartier(b.dataset.quartier, b.dataset.nom));
    });
  }
  etat.quartiers = quartiers;
  etat.pointCourant = { lat, lon };
  tracerQuartiers();
  if (note) {
    note.textContent = quartiers.length
      ? `${quartiers.length} localité(s) connue(s) dans la commune — cliquez-en une, ou cliquez `
        + 'n’importe où dans le contour. Ce sont des localités du répertoire GeoNames, '
        + 'pas un découpage administratif de quartiers.'
      : 'Aucune localité du répertoire ne tombe dans cette commune : cliquez sur la carte '
        + 'pour poser le point vous-même.';
  }
  finDeCadrage();
}

/* Les quartiers sur la carte : sans eux, la liste du panneau resterait une
   liste de noms sans lieu. Pastilles non cliquables — le clic sur la carte
   choisit déjà le point ; elles servent à voir où l'on met les pieds. */
function tracerQuartiers() {
  const g = $('#man-map-quartiers');
  if (!g || !etat.carte) return;
  const svg = $('#man-map svg');
  const [, , w] = String(svg?.getAttribute('viewBox') || '0 0 420 470').split(/\s+/).map(Number);
  const k = Number.isFinite(w) && w > 0 ? w : 420;
  const choisi = etat.pointCourant;
  g.innerHTML = (etat.quartiers || []).map(q => {
    const [x, y] = projeterSurCarte(etat.carte, q.lat, q.lon);
    const actif = choisi && distanceM(q.lat, q.lon, choisi.lat, choisi.lon) < 400;
    return `<circle cx="${x.toFixed(3)}" cy="${y.toFixed(3)}" r="${(k / (actif ? 60 : 90)).toFixed(3)}" `
      + `fill="${actif ? '#8A3E28' : '#B8573A'}" stroke="#FFFFFF" `
      + 'vector-effect="non-scaling-stroke" stroke-width="1"/>';
  }).join('');
  g.style.display = etat.vueCarte === 'commune' ? '' : 'none';
}

function resumeCommune(c, exact, distanceKm) {
  const r = rayonDeCommune(c);
  const base = `Commune de ${c.n}${c.w ? ` · ${c.w}` : ''} · ${fr(c.a, { maximumFractionDigits: 1 })} km²`
    + (r ? ` · environ ${fr(Math.round(r / 100) / 10)} km de rayon` : '');
  const source = ' · contour GADM simplifié, non officiel';
  const repli = exact ? '' : ` · point hors du contour : commune la plus proche, à `
    + `${fr(Math.round((distanceKm || 0) * 10) / 10, { maximumFractionDigits: 1 })} km`;
  return base + source + repli;
}

/* Choisir un quartier : le point s'y pose, la zone reprend une taille de
   quartier, et la planche le dit. Rien n'est chargé sans un clic sur
   « Récupérer ce site ». */
async function choisirQuartier(coordonnees, nom) {
  const [lat, lon] = String(coordonnees).split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  majChampsSite({ lat, lon, name: nom || '' });
  const rayon = Math.min(1500, Math.max(300, Number($('#man-radius').value) || 600));
  $('#man-radius').value = rayon;
  const resume = majZone(nom || '');
  etatSite(`Quartier « ${nom} » retenu · ${resume.libelle} — chargement du fond…`);
  majCadrage();
  /* Choisir un quartier, c'est choisir un lieu : la planche doit suivre d'elle-
     même. Sans données (réseau coupé, session absente), c'est le plan de
     situation de la commune qui s'affiche — jamais la planche précédente. */
  await chargerSite();
}

/* Chefs-lieux seulement : 8 000 points feraient une carte illisible. */
function tracerPoints() {
  if (!etat.carte || !etat.lieux) return;
  const g = $('#man-map-points');
  if (!g) return;
  const chefs = etat.lieux.filter(l => l[5] === 1);
  g.innerHTML = chefs.map(l => {
    const [x, y] = projeterSurCarte(etat.carte, l[2], l[3]);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.1" fill="#3F5B4B" opacity=".55"/>`;
  }).join('');
}

function marquerCarte(lat, lon) {
  if (!etat.carte) return;
  const m = $('#man-map-marker');
  if (!m || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const [x, y] = projeterSurCarte(etat.carte, lat, lon);
  m.setAttribute('cx', x.toFixed(1));
  m.setAttribute('cy', y.toFixed(1));
  m.style.display = '';
  const anneau = $('#man-map-ring');
  if (anneau) {
    anneau.setAttribute('cx', x.toFixed(1));
    anneau.setAttribute('cy', y.toFixed(1));
    anneau.style.display = etat.vueCarte === 'commune' ? 'none' : '';
  }
  ajusterDecor();
}

function geolocaliser() {
  if (!navigator.geolocation) { etatSite('Géolocalisation non disponible dans ce navigateur.'); return; }
  etatSite('Demande de position au navigateur…');
  navigator.geolocation.getCurrentPosition(async position => {
    const { latitude, longitude } = position.coords;
    const lieux = await chargerLieux();
    const proche = lieux.length ? plusProche(lieux, latitude, longitude) : null;
    const nom = proche ? `${proche.nom}${proche.wilaya ? ', ' + proche.wilaya : ''}` : 'Ma position';
    majChampsSite({ lat: Number(latitude.toFixed(4)), lon: Number(longitude.toFixed(4)), name: nom });
    etatSite(`Position trouvée · ${nom}`);
  }, erreur => {
    etatSite(`Position refusée ou indisponible (${erreur.message}).`);
  }, { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 });
}

/* ─────────────────────── la zone d'étude ─────────────────────── */

/* Tout ce qui décrit le périmètre est lu ici, et nulle part ailleurs : le
   rayon, la forme, le format de planche (le rectangle en dépend) et le rayon
   réellement chargé. */
function zoneCourante() {
  return {
    radius: Number($('#man-radius')?.value),
    shape: $('#man-shape')?.value || 'circle',
    paper: $('#man-paper')?.value || 'A3',
    orientation: $('#man-ori')?.value || 'paysage',
    charge: etat.rCharge
  };
}

/* Le résumé affiché sous les champs : diamètre ou côtés, surface, échelle
   papier — les mêmes nombres que la planche, puisqu'ils sortent des mêmes
   fonctions. */
function majZone(nom) {
  const zone = zoneCourante();
  const resume = resumePerimetre(zone);
  const cible = $('#man-zone-state');
  if (cible) {
    /* pendant une récupération, l'emprise affichée n'est pas encore celle du
       nouveau site : on ne la qualifie pas de « vide » à ce moment-là */
    cible.textContent = phraseZone(resume, {
      sansDonnees: Boolean(etat.ctx?.sansDonnees) && !etat.charger,
      nom: nom || ''
    });
    cible.classList.toggle('man-state-warn', !resume.couvert || Boolean(etat.ctx?.sansDonnees));
  }
  $$('#man-zones [data-rayon]').forEach(b => {
    const actif = Number(b.dataset.rayon) === bornerRayon(zone.radius);
    b.classList.toggle('on', actif);
    b.setAttribute('aria-checked', actif ? 'true' : 'false');
  });
  const charger = $('#man-load');
  if (charger) charger.classList.toggle('man-btn-primary', !resume.couvert);
  return resume;
}

/* Changer le périmètre ne redemande pas de données tant que la nouvelle zone
   tient dans celles déjà chargées : la planche se recompose tout de suite.
   Au-delà, la planche **reste à l'emprise couverte** — on ne dessine pas un
   cadre vide en prétendant qu'il est documenté — et le message le dit. */
function appliquerPerimetre({ rayon = null } = {}) {
  if (rayon !== null) $('#man-radius').value = String(bornerRayon(rayon));
  const zone = zoneCourante();
  const resume = resumePerimetre(zone);
  const dessinable = etat.ctx?.sansDonnees
    ? resume.rayon
    : rayonDessinable(resume.rayon, etat.rCharge);
  if (etat.ctx) {
    etat.ctx.curR = dessinable;
    etat.ctx.shape = resume.forme;
    etat.maquette = null; etat.maquettePour = null;
    afficher();
  }
  majZone();
  if (!etat.ctx) {
    statut(`Zone d’étude : ${resume.libelle} — chargez le site pour la dessiner.`);
  } else if (!resume.couvre) {
    statut(`Zone d’étude : ${resume.libelle} · cadrage partiel — la planche ne montre que `
      + `${Math.round(resume.montreLargeur)} × ${Math.round(resume.montreHauteur)} m `
      + 'à cette échelle : agrandissez le format (A2, A1, A0) ou réduisez la zone.');
  } else if (!resume.couvert) {
    statut(`Zone demandée : ${resume.libelle} · planche maintenue à ${Math.round(dessinable)} m de rayon `
      + '(données chargées) · « Récupérer ce site » élargira l’emprise.');
  }
}

/* Emprise sans données : le cadre, l'échelle, le cartouche, la parcelle, la
   maquette importée et tous les exports fonctionnent ; seul le fond est vide.
   C'est ce qui rend une zone d'étude possible quand le service refuse ou que
   le réseau est absent. */
async function empriseSeule({ motif = '' } = {}) {
  const lat = Number($('#man-lat').value), lon = Number($('#man-lon').value);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) { etatSite('Coordonnées invalides.'); return; }
  const rayon = bornerRayon($('#man-radius').value);
  const shape = formeEmprise({ shape: $('#man-shape').value });
  const nom = $('#man-place').value || 'Emprise personnalisée';
  const ctx = contexteDepuis({ lat, lon, radius: rayon, shape, name: nom, elements: [], terrain: null });
  ctx.sansDonnees = true;
  etat.rCharge = 0;
  etat.parcelle = [];
  etat.axe = null;
  majParcelle();
  /* Le plan de situation a besoin du **bon** contour : on attend que la commune
     du point soit connue avant de composer, sinon la planche montrerait la
     commune précédente — exactement le défaut signalé. */
  await majCadrage();
  appliquerContexte(ctx, `Emprise seule · ${nom} · ${Math.round(lat * 1e4) / 1e4}, ${Math.round(lon * 1e4) / 1e4}`
    + (motif ? ` · ${motif}` : '')
    + (etat.commune
      ? ` · plan de situation de la commune de ${etat.commune.n} (contour GADM simplifié, non officiel)`
      : ' · aucune donnée OpenStreetMap chargée'));
  majAxe();
  toast('Plan de situation composé (sans données OSM)');
}

/* ─────────────────────────── import ─────────────────────────── */

async function importerFichier() {
  const fichier = $('#man-import-file').files?.[0];
  if (!fichier) { etatImport('Choisissez d’abord un fichier.'); return; }
  let texte = '';
  try {
    texte = await fichier.text();
  } catch {
    etatImport('Lecture du fichier impossible.'); return;
  }
  etatImport(`Lecture de ${fichier.name}…`);

  /* 0. maquette du projet : c'est un maillage, pas un projet — on la reconnaît
     à son extension avant d'essayer d'y lire du JSON. */
  if (/\.(obj|glb|gltf|dxf)$/i.test(fichier.name)) { await importerMaquette(fichier); return; }

  /* 1. projet Mise au net */
  const projet = lireProjet(texte);
  if (projet.ok) {
    majChampsSite({ lat: projet.site.lat, lon: projet.site.lon, radius: projet.site.radius, shape: projet.site.shape, name: projet.site.name });
    etat.parcelle = projet.parcelle;
    majParcelle();
    appliquerOptions(projet.options);
    if (etat.ctx && Math.abs(etat.ctx.sLat - projet.site.lat) < 1e-6 && Math.abs(etat.ctx.sLng - projet.site.lon) < 1e-6) {
      etat.axe = Array.isArray(projet.options.axe) && projet.options.axe.length === 2 ? projet.options.axe : etat.axe;
      afficher();
      etatImport(`Projet repris : ${projet.parcelle.length} sommets de parcelle, mêmes réglages.`);
    } else {
      etatImport(`Projet chargé (${projet.site.name}). Récupérez le site ou chargez l’exemple pour retrouver les données.`);
    }
    majAxe();
    return;
  }

  /* 2. extrait Altiplan ou exemple : les données sont dans le fichier */
  const extrait = lireExtrait(texte);
  if (extrait.ok) {
    majChampsSite({ lat: extrait.site.lat, lon: extrait.site.lon, radius: extrait.site.radius, shape: extrait.site.shape, name: extrait.site.name });
    const ctx = contexteDepuis({ ...extrait.site, name: extrait.site.name, elements: extrait.elements, terrain: extrait.terrain });
    etat.parcelle = [];
    etat.axe = null;
    majParcelle();
    appliquerContexte(ctx, `Extrait importé · ${extrait.elements.length.toLocaleString('fr-FR')} objets`
      + (extrait.terrain ? ' · relief inclus' : ' · sans relief'));
    majAxe();
    etatImport(`Extrait importé : ${extrait.elements.length.toLocaleString('fr-FR')} objets`
      + (extrait.avertissements?.length ? ` — ${extrait.avertissements.join(' ; ')}` : ''));
    return;
  }

  /* 3. GeoJSON : une parcelle ou un centre */
  const origine = etat.ctx ? { lat: etat.ctx.sLat, lon: etat.ctx.sLng } : {
    lat: Number($('#man-lat').value), lon: Number($('#man-lon').value)
  };
  const geo = lireGeoJSON(texte, origine);
  if (!geo.ok) {
    etatImport(`Import impossible : ${geo.erreur || extrait.erreur || 'format non reconnu'}.`);
    return;
  }
  if (!etat.ctx && geo.centre?.lat != null) {
    majChampsSite({ lat: geo.centre.lat, lon: geo.centre.lon });
  }
  if (geo.parcelle?.length >= 3) {
    etat.parcelle = geo.parcelle.map(([x, y]) => [Math.round(x), Math.round(y)]);
    majParcelle();
    if (etat.ctx) afficher();
  }
  const morceaux = [
    geo.parcelle?.length >= 3
      ? `parcelle de ${geo.parcelle.length} sommets · ${Math.round(geo.aire).toLocaleString('fr-FR')} m²`
      : 'aucune parcelle : centre seulement',
    ...(geo.avertissements || [])
  ];
  etatImport(`GeoJSON importé — ${morceaux.join(' ; ')}.`);
  if (!etat.ctx) etatImport('Chargez le site (étape 1) pour voir ce dessin sur la planche.');
  toast('Import terminé');
}

/* ─────────────────── maquette du projet (OBJ, GLB) ─────────────────── */

const CHAMPS_MQ = ['#man-mq-unite', '#man-mq-hauteur', '#man-mq-alt',
  '#man-mq-rot', '#man-mq-dx', '#man-mq-dy', '#man-mq-cx', '#man-mq-cy'];

const nombreDuChamp = (selecteur, defaut = 0) => {
  const v = Number($(selecteur)?.value);
  return Number.isFinite(v) ? v : defaut;
};

function reglagesMaquette() {
  return {
    unite: nombreDuChamp('#man-mq-unite', 1) || 1,
    hauteurCible: nombreDuChamp('#man-mq-hauteur', 0),
    altitude: nombreDuChamp('#man-mq-alt', 0),
    rotation: nombreDuChamp('#man-mq-rot', 0),
    decalage: [nombreDuChamp('#man-mq-dx', 0), nombreDuChamp('#man-mq-dy', 0)],
    centre: [nombreDuChamp('#man-mq-cx', 0), nombreDuChamp('#man-mq-cy', 0)]
  };
}

function remplirChampsMaquette(m) {
  if (!m) return;
  const poser = (selecteur, valeur) => { const el = $(selecteur); if (el) el.value = String(valeur); };
  poser('#man-mq-unite', Number(m.unite) || 1);
  poser('#man-mq-hauteur', Number(m.hauteurCible) || 0);
  poser('#man-mq-alt', Number(m.altitude) || 0);
  poser('#man-mq-rot', Number(m.rotation) || 0);
  poser('#man-mq-dx', Number(m.decalage?.[0]) || 0);
  poser('#man-mq-dy', Number(m.decalage?.[1]) || 0);
  poser('#man-mq-cx', Number(m.centre?.[0]) || 0);
  poser('#man-mq-cy', Number(m.centre?.[1]) || 0);
}

/* Empreinte d'un fichier : nom, nombre de triangles, dimensions mesurées. Elle
   sert à reconnaître « la même maquette » au réimport, donc à réappliquer les
   réglages enregistrés dans le projet — sans stocker le maillage dans le JSON. */
function empreinteDe(nom, triangles) {
  const m = mesurerMaquette(triangles);
  if (!m) return nom;
  return [nom, triangles.length, m.largeur.toFixed(1), m.profondeur.toFixed(1), m.hauteur.toFixed(1)].join('|');
}

async function importerMaquette(fichier) {
  const nom = fichier.name;
  let lu, lecture = '';
  try {
    if (/\.glb$/i.test(nom)) {
      lu = trianglesGLB(await fichier.arrayBuffer(), { fileName: nom });
      lecture = 'glTF binaire';
    } else if (/\.gltf$/i.test(nom)) {
      lu = trianglesGLTF(await fichier.text(), { fileName: nom });
      lecture = 'glTF texte (tampons embarqués)';
    } else if (/\.dxf$/i.test(nom)) {
      const extrusion = Number($('#man-mq-extrusion')?.value) || 3;
      lu = trianglesDXF(await fichier.text(), { hauteur: extrusion, fileName: nom });
      lecture = `DXF : ${lu.faces3d} face(s) 3D`
        + (lu.polylignes
          ? ` · ${lu.polylignes} contour(s) fermé(s) extrudé(s) à ${lu.hauteur} m`
          : '')
        + (lu.ignorees ? ` · ${lu.ignorees} entité(s) sans volume ignorée(s)` : '');
      if (!lu.faces3d && !lu.polylignes) {
        etatImport('DXF sans 3DFACE ni contour fermé : un plan DXF n’a pas de volume. '
          + 'Exportez la maquette en OBJ ou GLB, ou dessinez des contours fermés et donnez-leur une hauteur.');
        return;
      }
    } else {
      lu = trianglesOBJ(await fichier.text(), { fileName: nom });
      lecture = 'OBJ';
    }
  } catch (error) {
    etatImport(`Maquette illisible : ${error.message}`);
    return;
  }
  if (!lu || !lu.triangles?.length) {
    etatImport('Maquette sans triangle exploitable : maillage vide, ou faces seulement (OBJ de points).');
    return;
  }
  etat.maquetteLecture = lecture;
  etat.importeeBrute = lu.triangles;
  etat.importeeNom = fichier.name;
  const empreinte = empreinteDe(fichier.name, lu.triangles);
  etat.importeeEmpreinte = empreinte;
  const memo = etat.projetMaquette && etat.projetMaquette.empreinte === empreinte
    ? etat.projetMaquette : null;
  $('#man-maquette-outils').hidden = false;
  const boite = $('#man-maquette');
  if (boite) boite.open = true;
  if (memo) {
    remplirChampsMaquette(memo);
  } else {
    remplirChampsMaquette({
      unite: 1, hauteurCible: 0,
      altitude: etat.ctx ? Math.round(altitudeCentre(etat.ctx) ?? 0) : 0,
      rotation: 0, decalage: [0, 0], centre: [0, 0]
    });
  }
  appliquerMaquette(memo
    ? `Maquette « ${fichier.name} » reconnue (${lecture}) : les réglages du projet sont réappliqués.`
    : `Maquette « ${fichier.name} » lue (${lecture}) : `
      + `${lu.triangles.length.toLocaleString('fr-FR')} triangles.`);
}

/* Le recalage est la seule opération qui pose la maquette dans le site : il ne
   devine rien, il applique ce qui est écrit dans les champs. */
function appliquerMaquette(prefixe = '') {
  if (!etat.importeeBrute?.length) return;
  const r = reglagesMaquette();
  let recal;
  try {
    recal = recalerMaquette(etat.importeeBrute, {
      centre: r.centre, altitude: r.altitude, echelle: r.unite,
      rotationDeg: r.rotation, decalage: r.decalage, hauteurCible: r.hauteurCible
    });
  } catch (error) {
    etatImport(`Recalage impossible : ${error.message}`);
    return;
  }
  if (!recal.stats) { etatImport('Recalage impossible : maquette sans dimension mesurable.'); return; }
  etat.importee = recal.triangles;
  etat.maquetteInfo = {
    nom: etat.importeeNom || 'maquette',
    empreinte: etat.importeeEmpreinte,
    triangles: recal.triangles.length,
    unite: r.unite,
    hauteurCible: r.hauteurCible,
    altitude: r.altitude,
    rotation: r.rotation,
    decalage: r.decalage,
    centre: r.centre,
    echelle: recal.echelle
  };
  etat.maquette = null;                       // la maquette 3D doit être refaite
  const avert = avertissementEchelle(recal.stats, {
    empriseM: etat.ctx ? 2 * etat.ctx.curR : 1200
  });
  const mesure = `étalée sur ${Math.round(recal.stats.largeur)} × ${Math.round(recal.stats.profondeur)} m, `
    + `${Math.round(recal.stats.hauteur)} m de haut`;
  etatMaquette([mesure, descriptionMaquette(etat.maquetteInfo), avert || '']
    .filter(Boolean).join(' · ')
    + (etat.ctx ? '' : ' · chargez le site (étape 1) pour la voir sur la planche'));
  etatImport(prefixe || `Maquette « ${etat.maquetteInfo.nom} » recalée.`);
  if (etat.ctx) afficher();
}

/* Calage dans la parcelle : une échelle, une rotation et un centre proposés,
   écrits dans les champs — donc corrigeables. Rien n'est appliqué en cachette. */
function calerMaquetteSurParcelle() {
  if (!etat.importeeBrute?.length) { etatImport('Importez d’abord une maquette.'); return; }
  if (!Array.isArray(etat.parcelle) || etat.parcelle.length < 3) {
    etatImport('Aucune parcelle : dessinez-la sur la planche (étape 3) ou importez un GeoJSON, '
      + 'puis « Caler dans la parcelle » posera la maquette dedans.');
    return;
  }
  const calage = calerSurParcelle(etat.importeeBrute, etat.parcelle, { marge: 0.06, aligner: true });
  if (!calage) { etatImport('Calage impossible : parcelle sans surface exploitable.'); return; }
  remplirChampsMaquette({
    unite: calage.echelle,
    hauteurCible: 0,
    altitude: Number($('#man-mq-alt').value) || (etat.ctx ? Math.round(altitudeCentre(etat.ctx) ?? 0) : 0),
    rotation: calage.rotation,
    decalage: [0, 0],
    centre: calage.centre
  });
  appliquerMaquette(`Calage dans la parcelle : ${Math.round(calage.parcelleLargeur)} × `
    + `${Math.round(calage.parcelleProfondeur)} m, maquette à `
    + `${(calage.largeur * calage.echelle).toFixed(1)} × ${(calage.profondeur * calage.echelle).toFixed(1)} m, `
    + `rotation ${Math.round(calage.rotation)}°.`);
}

function retirerMaquette() {
  etat.importeeBrute = null;
  etat.importeeNom = '';
  etat.importeeEmpreinte = '';
  etat.importee = [];
  etat.maquetteInfo = null;
  etat.maquette = null;
  const outils = $('#man-maquette-outils');
  if (outils) outils.hidden = true;
  etatMaquette('');
  etatImport('Maquette retirée : la planche ne contient plus que les données du site.');
  if (etat.ctx) afficher();
}

/* ─────────────────────────── options et rendu ─────────────────────────── */

function options() {
  const scale = $('#man-scale').value;
  return {
    vue: etat.vue,
    style: etat.style,
    paper: $('#man-paper').value,
    orientation: $('#man-ori').value,
    scale: scale === 'auto' ? 'auto' : Number(scale),
    couches: etat.couches,
    arbres: etat.couches.arbres !== false,
    equipements: etat.couches.equipements,
    equidistance: Number($('#man-equi')?.value) || 0,
    rotation: rotationPlan({ rotation: $('#man-rotation')?.value }),
    ombres: etat.couches.ombres !== false,
    soleil: {
      date: $('#man-soleil-date')?.value || '',
      heure: Number($('#man-soleil-heure')?.value) || 0,
      azimut: $('#man-soleil-az')?.value === '' ? null : $('#man-soleil-az')?.value,
      hauteur: $('#man-soleil-h')?.value === '' ? null : $('#man-soleil-h')?.value
    },
    etiquettesCourbes: etat.etiquettes,
    parcelle: etat.parcelle,
    axe: etat.montrerAxe ? etat.axe : null,
    azimut: Number($('#man-azimut').value) || 45,
    elevation: Number($('#man-elevation').value) || 35,
    exageration: Number($('#man-exag').value) || 3,
    hauteurBati: Number($('#man-hdef').value) || undefined,
    importee: etat.importee,
    maquette: etat.maquetteInfo,
    titre: titreCourant(),
    lieu: $('#man-place').value,
    auteur: $('#man-author').value,
    groupe: $('#man-group').value
  };
}

function titreCourant() {
  const titre = $('#man-title').value;
  if (etat.vue === 'axo' && /^plan de site$/i.test(titre.trim())) return 'Axonométrie';
  if (etat.vue === 'coupe' && /^plan de site$/i.test(titre.trim())) return 'Coupe A–B';
  return titre;
}

function appliquerOptions(o) {
  if (!o) return;
  if (o.vue && ['plan', 'axo', 'coupe'].includes(o.vue)) choisirVue(o.vue, { silencieux: true });
  if (o.style) etat.style = o.style;
  if (o.couches) etat.couches = { ...etat.couches, ...o.couches };
  if (o.papier) $('#man-paper').value = o.papier;
  if (o.orientation) $('#man-ori').value = o.orientation;
  if (o.echelle !== undefined) $('#man-scale').value = String(o.echelle);
  if (o.equidistance !== undefined) $('#man-equi').value = String(o.equidistance);
  if (o.rotation !== undefined) $('#man-rotation').value = String(rotationPlan(o));
  if (o.maquette) {
    etat.projetMaquette = o.maquette;
    remplirChampsMaquette(o.maquette);
    const outils = $('#man-maquette-outils');
    if (outils) outils.hidden = false;
    /* Le maillage n'est pas dans le projet : on ne fait que reprendre la
       décision, et on le dit. */
    etatMaquette(`Réglages repris du projet : ${descriptionMaquette(o.maquette)}. `
      + 'Réimportez le fichier d’origine (même nom, mêmes dimensions) pour la voir sur la planche.');
  }
  if (o.soleil) {
    if (o.soleil.date) $('#man-soleil-date').value = o.soleil.date;
    if (Number.isFinite(Number(o.soleil.heure))) $('#man-soleil-heure').value = Number(o.soleil.heure);
    $('#man-soleil-az').value = o.soleil.azimut === null || o.soleil.azimut === undefined ? '' : o.soleil.azimut;
    $('#man-soleil-h').value = o.soleil.hauteur === null || o.soleil.hauteur === undefined ? '' : o.soleil.hauteur;
  }
  if (o.titre) $('#man-title').value = o.titre;
  if (o.lieu) $('#man-place').value = o.lieu;
  if (o.auteur) $('#man-author').value = o.auteur;
  if (o.groupe) $('#man-group').value = o.groupe;
  $$('#man-styles .man-chip').forEach(b => b.classList.toggle('on', b.dataset.style === etat.style));
  $$('#man-layers .man-chip').forEach(b => b.classList.toggle('on', etat.couches[b.dataset.layer] !== false));
}

/* Ce qu'on sait dessiner d'un lieu sans une seule requête : le contour de sa
   commune, ses localités, l'emprise. Construit à la demande, donc toujours à
   jour — c'est ce qui manquait quand la planche restait figée. */
function situationCourante() {
  if (!etat.commune) return null;
  return situationDepuis({
    commune: etat.commune,
    lieux: etat.quartiers || [],
    lat: Number($('#man-lat').value),
    lon: Number($('#man-lon').value),
    rayon: bornerRayon($('#man-radius').value),
    forme: formeEmprise({ shape: $('#man-shape').value })
  });
}

function afficher() {
  if (!etat.ctx) return;
  if (!etat.axe) etat.axe = axeParDefaut(etat.ctx, etat.parcelle);
  let r;
  try {
    const sit = etat.ctx.sansDonnees ? situationCourante() : null;
    if (sit) {
      r = renderSituation(sit, {
        paper: $('#man-paper').value, orientation: $('#man-ori').value,
        lat: Number($('#man-lat').value), lon: Number($('#man-lon').value),
        echelleSituation: null
      });
      r.stats = statistiques(scene(etat.ctx, options()), etat.parcelle);
      r.vue = 'plan';
    } else {
      r = renderPlanche(etat.ctx, options());
    }
  } catch (error) {
    statut(`Composition impossible : ${error.message}`);
    return;
  }
  etat.dernier = r;
  const boite = $('#man-sheet');
  boite.hidden = false;
  boite.innerHTML = r.svg;
  appliquerZoom();
  masquerComparaison();
  lierClics();
  statut(resume(r));
  majStats(r.stats);
  majArbres(r.stats);
  majSoleil();
  majCursor();
}

/* Ce que le soleil retenu donne — calculé, ou imposé si l'utilisateur a
   rempli les deux champs : on ne mélange pas un azimut imposé et une hauteur
   calculée sans le dire. */
function majSoleil() {
  const t = $('#man-soleil-state');
  if (!t || !etat.ctx) return;
  const soleil = soleilDeSite(etat.ctx, options());
  t.textContent = legendeSoleil(soleil)
    + (soleil.source === 'forcé'
      ? ' · position imposée : elle ne correspond plus à la date et à l’heure saisies.'
      : ' · calculée pour ce site (latitude, date, heure solaire).');
}

/* Ce que la couche « arbres » contient réellement — souvent rien, et le dire
   vaut mieux que laisser croire à une couche vide par oubli. */
function majArbres(stats) {
  const t = $('#man-trees');
  if (!t) return;
  const n = Number(stats?.arbres) || 0;
  t.textContent = n
    ? `${n.toLocaleString('fr-FR')} sur l’emprise`
    : 'aucun arbre tagué ici (OpenStreetMap)';
}

function resume(r) {
  const emprise = Math.round(2 * etat.ctx.curR);
  if (r.situation) {
    const c = etat.commune;
    return `Plan de situation · 1 : ${r.scale} · ${c ? `commune de ${c.n}`
      + (c.a ? ` · ${c.a.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km²` : '') : 'commune inconnue'}`
      + ` · emprise ${emprise} m à sa place · contour GADM simplifié, non officiel`
      + ' · aucune donnée OpenStreetMap chargée';
  }
  if (r.vue === 'coupe') {
    return `Coupe · 1 : ${r.scale}${r.auto ? ' (auto)' : ''} · ${Math.round(r.longueur)} m · `
      + `exagération verticale ×${r.exageration}`;
  }
  if (r.vue === 'axo') {
    return `Axonométrie · 1 : ${r.scale}${r.auto ? ' (auto)' : ''} · `
      + `${r.maquette.batiments} volumes · ${r.maquette.estimees} hauteurs estimées`;
  }
  const [ew, eh] = r.empriseEtudiee || [emprise, emprise];
  const forme = r.forme === 'rect' ? `rectangle ${Math.round(ew)} × ${Math.round(eh)} m`
    : r.forme === 'square' ? `carré ${emprise} m` : `emprise ${emprise} m`;
  const rotation = rotationPlan({ rotation: $('#man-rotation')?.value });
  const soleil = etat.ctx && etat.couches.ombres !== false ? soleilDeSite(etat.ctx, options()) : null;
  const extras = [
    rotation ? `rotation ${rotation}°` : '',
    soleil ? `ombres azimut ${soleil.azimut}° / hauteur ${soleil.hauteur}°` : ''
  ].filter(Boolean).join(' · ');
  return `1 : ${r.scale}${r.auto ? ' (auto)' : ''} · `
    + (r.couvre
      ? `${forme} : toute l’emprise tient dans la planche`
      : `cadrage partiel : ${Math.round(r.emprise[0])} × ${Math.round(r.emprise[1])} m dessinés `
        + `sur ${forme}`)
    + (extras ? ` · ${extras}` : '');
}

function majStats(s) {
  const lignes = [];
  if (etat.vue === 'coupe' && s.coupe) {
    lignes.push(['longueur', `${Math.round(s.coupe.longueur)} m`]);
    lignes.push(['dénivelé', `${Math.round(s.coupe.zMax - s.coupe.zMin)} m`]);
    lignes.push(['altitudes', `${Math.round(s.coupe.zMin)} – ${Math.round(s.coupe.zMax)} m`]);
    lignes.push(['bâtiments traversés', s.coupe.bati]);
  } else {
    lignes.push(['bâtiments', s.batiments.toLocaleString('fr-FR')]);
    lignes.push(['arbres', s.arbres === undefined ? '—' : s.arbres.toLocaleString('fr-FR')]);
    lignes.push(['emprise bâtie', `${(s.empriseBatie / 10000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ha`]);
    lignes.push(['voirie', `${(s.voirie / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`]);
    lignes.push(['altitudes', s.altitudes.min === null ? '—' : `${Math.round(s.altitudes.min)} – ${Math.round(s.altitudes.max)} m`]);
    lignes.push(['hauteurs taguées', `${s.hauteurs}/${s.batiments}`]);
    if (etat.ctx) {
      const z = altitudeCentre(etat.ctx);
      lignes.push(['centre', `${etat.ctx.sLat.toFixed(5)} N · ${etat.ctx.sLng.toFixed(5)} E`]);
      lignes.push(['altitude au centre', z === null ? '—' : `${Math.round(z)} m`]);
    }
    if (s.estimees !== undefined) lignes.push(['hauteurs estimées', `${s.estimees}/${s.batiments}`]);
    lignes.push(['parcelle', s.parcelle === null ? '—' : `${Math.round(s.parcelle).toLocaleString('fr-FR')} m²`]);
  }
  $('#man-stats').innerHTML = lignes.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}

/* ─────────────────────────── vues ─────────────────────────── */

function choisirVue(vue, { silencieux = false } = {}) {
  etat.vue = ['plan', 'axo', 'coupe'].includes(vue) ? vue : 'plan';
  $$('#man-views .man-chip').forEach(b => {
    const on = b.dataset.vue === etat.vue;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });
  $('#man-coupe-tools').hidden = etat.vue !== 'coupe';
  /* le tracé de l'axe se fait sur le plan : l'outil reste visible dans les
     deux vues, sinon on demande de cliquer sur une planche qu'on ne voit pas */
  $('#man-axe-tools').hidden = !['plan', 'coupe'].includes(etat.vue);
  $('#man-axo-tools').hidden = etat.vue !== 'axo';
  if (!silencieux && etat.ctx) {
    if (etat.ctx.sansDonnees && etat.vue !== 'plan') {
      /* Axonométrie et coupe n'ont rien à montrer sans fond : la planche reste
         le plan de situation, et le dire évite de croire à une panne. */
      statut(`Vue « ${etat.vue === 'axo' ? 'axonométrie' : 'coupe'} » : aucune donnée `
        + 'OpenStreetMap chargée — la planche reste le plan de situation.');
    }
    afficher();
  }
}

/* ─────────────────────────── parcelle et axe ─────────────────────────── */

function majParcelle() {
  const boite = $('#man-parcel');
  if (!etat.parcelle.length) {
    boite.textContent = 'Aucun point — « Dessiner », puis cliquez sur la planche.';
    return;
  }
  const points = etat.parcelle.map((p, i) => `${i + 1}. ${p[0].toFixed(0)} / ${p[1].toFixed(0)} m`).join('   ');
  let aire = 0;
  if (etat.parcelle.length >= 3) aire = Math.abs(polygoneAire(etat.parcelle));
  boite.textContent = points + (etat.parcelle.length >= 3
    ? `\nsurface ≈ ${Math.round(aire).toLocaleString('fr-FR')} m²` : '');
}

function polygoneAire(pts) {
  let twice = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return twice / 2;
}

function majAxe() {
  const t = $('#man-axe-state');
  if (!t) return;
  if (!etat.axe) { t.textContent = 'Axe par défaut : ouest–est par le centre.'; return; }
  const [[x0, y0], [x1, y1]] = etat.axe;
  const L = Math.hypot(x1 - x0, y1 - y0);
  const angle = (Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI).toFixed(0);
  t.textContent = `Axe A → B : ${Math.round(L)} m, orienté ${angle}° depuis l’est `
    + `(${x0.toFixed(0)}/${y0.toFixed(0)} → ${x1.toFixed(0)}/${y1.toFixed(0)} m).`;
}

function majCursor() {
  const svg = $('#man-sheet svg');
  if (!svg) return;
  svg.style.cursor = (etat.dessinParcelle || etat.dessinAxe) ? 'crosshair' : 'default';
}

/* clic sur la planche : millimètres papier → mètres du site */
function pointLocalDepuisClic(svg, evenement) {
  const r = etat.dernier;
  if (!r || (r.vue || 'plan') !== 'plan') return null;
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
  /* la même inverse que le composeur, rotation du plan comprise */
  return pointPapierVersLocal(p, {
    k, cx, cy, vx, vy, rotation: rotationPlan({ rotation: $('#man-rotation')?.value })
  });
}

let axeEnCours = [];

function lierClics() {
  const svg = $('#man-sheet svg');
  if (!svg) return;
  majCursor();
  lierOrbite(svg);
  svg.addEventListener('click', evenement => {
    if (!etat.dessinParcelle && !etat.dessinAxe) return;
    const point = pointLocalDepuisClic(svg, evenement);
    if (!point) return;
    if (etat.dessinParcelle) {
      etat.parcelle.push([Math.round(point[0]), Math.round(point[1])]);
      majParcelle();
      afficher();
      return;
    }
    axeEnCours.push([Math.round(point[0]), Math.round(point[1])]);
    if (axeEnCours.length === 2) {
      etat.axe = axeEnCours;
      axeEnCours = [];
      etat.dessinAxe = false;
      $('#man-axe-draw').textContent = 'Tracer l’axe sur le plan';
      majAxe();
      choisirVue('coupe');
      toast('Coupe calculée sur l’axe tracé');
    } else {
      statut('Premier point posé — cliquez le second point de l’axe.');
    }
  });
}

/* ─────────────────────────── orbite de la maquette ─────────────────────────── */

/* Glisser dans l'axonométrie tourne la maquette : l'horizontale change
   l'azimut, la verticale la hauteur de vue — comme « Open 3D preview » chez
   Mapsta. Pendant le geste, on ne recompose pas la planche (1 000 volumes
   extrudés coûtent ~1,5 s) : le dessin pivote à l'écran, puis la planche est
   recalculée au relâchement. */
function majQuadrants() {
  const az = Number($('#man-azimut').value);
  $$('#man-quadrants .man-chip').forEach(b => {
    const on = Math.abs(Number(b.dataset.azimut) - az) < 1;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function lierOrbite(svg) {
  if (!svg || etat.vue !== 'axo' || etat.dessinParcelle || etat.dessinAxe) return;
  const groupe = svg.querySelector('#man-axon');
  let depart = null;
  const [pw, ph] = formatPapier($('#man-paper').value, $('#man-ori').value);
  const cx = pw / 2, cy = ph / 2;
  const borner = (v, min, max) => Math.max(min, Math.min(max, v));

  svg.addEventListener('pointerdown', evenement => {
    if (evenement.button !== 0) return;
    depart = {
      x: evenement.clientX, y: evenement.clientY,
      az: Number($('#man-azimut').value) || 45,
      el: Number($('#man-elevation').value) || 35
    };
    try { svg.setPointerCapture(evenement.pointerId); } catch { /* pointeur déjà capturé */ }
    svg.style.cursor = 'grabbing';
  });

  svg.addEventListener('pointermove', evenement => {
    if (!depart) return;
    const dx = evenement.clientX - depart.x;
    const dy = evenement.clientY - depart.y;
    if (groupe) groupe.setAttribute('transform', `rotate(${(dx * 0.25).toFixed(2)} ${n1Mm(cx)} ${n1Mm(cy)})`);
    evenement.preventDefault?.();
  });

  const relacher = evenement => {
    if (!depart) return;
    const dx = evenement.clientX - depart.x;
    const dy = evenement.clientY - depart.y;
    const az = Math.round(((depart.az - dx * 0.4) % 360 + 360) % 360);
    const el = Math.round(borner(depart.el + dy * 0.2, 5, 85));
    depart = null;
    if (groupe) groupe.removeAttribute('transform');
    svg.style.cursor = 'grab';
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
    $('#man-azimut').value = az;
    $('#man-elevation').value = el;
    majQuadrants();
    afficher();
    statut(`Maquette tournée depuis ${quadrantDe(az)} · azimut ${az}°, hauteur ${el}°.`);
  };
  svg.addEventListener('pointerup', relacher);
  svg.addEventListener('pointercancel', () => { depart = null; if (groupe) groupe.removeAttribute('transform'); });
  if (!svg.style.cursor) svg.style.cursor = 'grab';
}

const n1Mm = v => Math.round(v * 10) / 10;

/* Quadrant le plus proche d'un azimut — pour nommer ce qu'on vient de faire. */
function quadrantDe(azimut) {
  const table = [[45, 'nord-est'], [135, 'nord-ouest'], [225, 'sud-ouest'], [315, 'sud-est']];
  const ecart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  return table.reduce((m, [a, nom]) => (ecart(azimut, a) < m[0] ? [ecart(azimut, a), nom] : m), [Infinity, 'nord'])[1];
}

/* ─────────────────────────── zoom de la planche ───────────────────────────
   La planche est dessinée en millimètres de papier : à l'écran, un A0 réduit à
   la largeur du panneau rend les textes du cartouche illisibles (2,5 mm ≈ 2 px).
   Le zoom ne touche ni au SVG ni aux exports — il ne change que la taille
   d'affichage, donc l'échelle du fichier reste 1 : N. */

const ZOOM = { min: 0.2, max: 6, facteur: 1.25 };
const bornerValeur = (v, min, max) => Math.max(min, Math.min(max, v));
const zoom = { valeur: null, ajuste: true };     // null = ajuster à la largeur

function largeurPanneau() {
  const stage = $('.man-stage');
  return Math.max(240, (stage?.clientWidth || 900) - 2);
}

/* Taille « réelle » de la feuille à l'écran : 1 mm papier = 96/25,4 px (CSS). */
function largeurPapierPx() {
  const [pw] = formatPapier($('#man-paper').value, $('#man-ori').value);
  return pw * 96 / 25.4;
}

function appliquerZoom() {
  const feuille = $('#man-sheet');
  if (!feuille || !etat.dernier) return;
  const naturelle = largeurPapierPx();
  const largeur = zoom.ajuste
    ? largeurPanneau()
    : Math.round(naturelle * zoom.valeur);
  feuille.style.width = `${largeur}px`;
  const ratio = Math.round(100 * largeur / naturelle);
  const [pw, ph] = formatPapier($('#man-paper').value, $('#man-ori').value);
  const t = $('#man-zoom-state');
  if (t) {
    t.textContent = `${$('#man-paper').value} · ${pw} × ${ph} mm · affiché à ${ratio} %`
      + (ratio < 100 ? ' de la taille réelle' : '');
  }
  feuille.dataset.zoom = String(ratio);
}

function zoomer(delta) {
  if (!etat.dernier) return;
  const actuel = zoom.ajuste ? largeurPanneau() / largeurPapierPx() : zoom.valeur;
  zoom.valeur = bornerValeur(actuel * (delta > 0 ? ZOOM.facteur : 1 / ZOOM.facteur), ZOOM.min, ZOOM.max);
  zoom.ajuste = false;
  appliquerZoom();
}

function zoomerAjuste() {
  zoom.ajuste = true;
  zoom.valeur = null;
  appliquerZoom();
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
  if (etat.ctx.sansDonnees) {
    /* Trois écritures d'un fond vide ne comparent rien : le dire vaut mieux
       que d'ouvrir trois cadres blancs. */
    toast('Comparaison impossible sans données OpenStreetMap');
    statut('Les trois écritures comparent un fond de site : sans données chargées, '
      + 'il n’y a rien à comparer — la planche reste le plan de situation.');
    return;
  }
  const boite = $('#man-compare-box');
  boite.innerHTML = ['site', 'figure-fond', 'nolli'].map(style => {
    const r = renderPlanche(etat.ctx, { ...options(), vue: 'plan', style });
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

const IDS_EXPORTS = ['#man-dxf', '#man-dxf-coupe', '#man-svg', '#man-pdf', '#man-png', '#man-print',
  '#man-obj', '#man-stl', '#man-ifc', '#man-geojson', '#man-geo-cadastre', '#man-geo-fond',
  '#man-lot', '#man-projet'];

function activerExports(actif) {
  for (const id of IDS_EXPORTS) { const b = $(id); if (b) b.disabled = !actif; }
}

/* La maquette est coûteuse (mille bâtiments extrudés) : on la garde tant que
   le site ne change pas. */
function maquette() {
  if (!etat.ctx) return null;
  const o = options();
  const signature = `${etat.ctx.sLat}|${etat.ctx.sLng}|${etat.ctx.curR}|${etat.ctx.shape}|`
    + `${etat.ctx.D.build?.length}|${$('#man-hdef').value}|`
    + `${JSON.stringify(o.soleil)}|${o.ombres}|${o.arbres}`
    + `|${etat.importee.length}|${etat.maquetteInfo?.rotation || 0}|${etat.maquetteInfo?.altitude || 0}`;
  if (etat.maquette && etat.maquettePour === signature) return etat.maquette;
  const sc = scene(etat.ctx, o);
  etat.maquette = modeleDeScene(sc, etat.ctx, {
    hauteurBati: Number($('#man-hdef').value) || undefined,
    arbres: etat.couches.arbres !== false,
    ombres: o.ombres,
    importee: o.importee,
    soleil: o.ombres ? soleilDeSite(etat.ctx, o) : null
  });
  etat.maquettePour = signature;
  return etat.maquette;
}

function exporterDXF() {
  if (!etat.ctx) return;
  try {
    const r = dxfMiseAuNet(etat.ctx, {
      couches: etat.couches, parcelle: etat.parcelle, boundary: [],
      demiEmprise: demiEmprise(etat.ctx, options()),
      equidistance: Number($('#man-equi')?.value) || 0,
      importee: etat.importee,
      titre: `UrbaTrame - Mise au net - ${$('#man-place').value || ''}`
    });
    telecharger(r.dxf, nomFichier(etat.style, 'dxf'), 'application/dxf');
    etatExport(`DXF écrit · ${r.entites.toLocaleString('fr-FR')} entités · calques ${r.calques.join(', ')}`
      + (r.maquette ? ` · maquette importée : ${r.maquette.toLocaleString('fr-FR')} triangles sur le calque MAQUETTE` : ''));
  } catch (error) {
    etatExport(`DXF impossible : ${error.message}`);
  }
}

function exporterDXFCoupe() {
  if (!etat.ctx) return;
  try {
    const r = dxfCoupeMiseAuNet(etat.ctx, {
      axe: etat.axe || axeParDefaut(etat.ctx, etat.parcelle),
      hauteurBati: Number($('#man-hdef').value) || undefined,
      titre: `UrbaTrame - Mise au net - ${$('#man-place').value || ''}`
    });
    telecharger(r.dxf, nomFichier('coupe', 'dxf'), 'application/dxf');
    etatExport(`DXF de coupe écrit · ${Math.round(r.longueur)} m · ${r.batiments} bâtiment(s) traversé(s) · `
      + `altitudes ${r.zMin.toFixed(1)}–${r.zMax.toFixed(1)} m`);
  } catch (error) {
    etatExport(`DXF de coupe impossible : ${error.message}`);
  }
}

function exporterSVG() {
  if (!etat.dernier) return;
  telecharger(etat.dernier.svg, nomFichier(`${etat.vue}-${etat.style}`, 'svg'), 'image/svg+xml');
  etatExport('SVG écrit — vectoriel, à l’échelle, prêt pour l’impression grand format.');
}

/* PDF vectoriel à l'échelle : le SVG de la planche est déjà en millimètres,
   `pdf.mjs` le réécrit en opérateurs PDF au format exact. Ce n'est pas
   « Imprimer / PDF », qui dépend du pilote et de la fenêtre du navigateur. */
function exporterPDF() {
  if (!etat.dernier) return;
  try {
    const r = plancheVersPdf(etat.dernier.svg, {
      titre: titreCourant(),
      auteur: [$('#man-author').value, $('#man-group').value].filter(Boolean).join(' · ')
    });
    telecharger(r.pdf, nomFichier(`${etat.vue}-${etat.style}`, 'pdf'), 'application/pdf');
    etatExport(`PDF écrit · 1 page ${r.largeurMm} × ${r.hauteurMm} mm (${$('#man-paper').value}) `
      + `· ${r.chemins.toLocaleString('fr-FR')} tracés vectoriels · ${r.textes} textes `
      + `· ${(r.octets / 1024).toFixed(0)} ko`
      + (r.ignores.length ? ` · éléments ignorés : ${r.ignores.join(', ')}` : ''));
  } catch (error) {
    etatExport(`PDF impossible : ${error.message}`);
  }
}

async function exporterPNG() {
  if (!etat.dernier) return;
  try {
    etatExport('Conversion PNG en cours…');
    await versPNG(etat.dernier.svg, nomFichier(`${etat.vue}-${etat.style}`, 'png'), 300);
    etatExport('PNG écrit à 300 dpi sur la largeur de la planche.');
  } catch (error) {
    etatExport(`PNG impossible : ${error.message}`);
  }
}

function exporterOBJ() {
  const m = maquette();
  if (!m) return;
  try {
    const r = objMiseAuNet(etat.ctx, m, { arbres: etat.couches.arbres !== false });
    telecharger(r.obj, nomFichier('maquette', 'obj'), 'text/plain');
    etatExport(`OBJ écrit · ${r.sommets.toLocaleString('fr-FR')} sommets · ${r.faces.toLocaleString('fr-FR')} faces `
      + `· ${m.stats.batiments} constructions · ${r.arbres} arbre(s) · altitudes absolues`);
  } catch (error) {
    etatExport(`OBJ impossible : ${error.message}`);
  }
}

function exporterSTL() {
  const m = maquette();
  if (!m) return;
  try {
    const r = stlMiseAuNet(etat.ctx, m, { arbres: etat.couches.arbres !== false });
    telecharger(r.stl, nomFichier('maquette', 'stl'), 'model/stl');
    etatExport(`STL écrit · ${r.facettes.toLocaleString('fr-FR')} facettes`);
  } catch (error) {
    etatExport(`STL impossible : ${error.message}`);
  }
}

function exporterIFC() {
  const m = maquette();
  if (!m) return;
  try {
    const r = ifcMiseAuNet(etat.ctx, m, {
      titre: `Mise au net - ${$('#man-place').value || etat.ctx.siteName || 'site'}`,
      auteur: $('#man-author').value || 'UrbaTrame'
    });
    telecharger(r.ifc, nomFichier('bim', 'ifc'), 'application/x-step');
    etatExport(`IFC 4 écrit · ${r.constructions} constructions · ${r.entites.toLocaleString('fr-FR')} entités `
      + `· site géoréférencé (${etat.ctx.sLat.toFixed(4)}, ${etat.ctx.sLng.toFixed(4)})`);
  } catch (error) {
    etatExport(`IFC impossible : ${error.message}`);
  }
}

function exporterGeoJSON() {
  const m = maquette();
  if (!m) return;
  try {
    const r = geojsonMiseAuNet(etat.ctx, m, { parcelle: etat.parcelle, maquette: etat.maquetteInfo });
    telecharger(r.geojson, nomFichier('sig', 'geojson'), 'application/geo+json');
    etatExport(`GeoJSON écrit · ${r.objets.toLocaleString('fr-FR')} objets en WGS84 (bâti, parcelle, emprise`
      + `${etat.importee.length ? ', maquette importée' : ''})`);
  } catch (error) {
    etatExport(`GeoJSON impossible : ${error.message}`);
  }
}

function exporterProjet() {
  if (!etat.ctx) return;
  try {
    const texte = ecrireProjet({
      site: {
        lat: etat.ctx.sLat, lon: etat.ctx.sLng, radius: etat.ctx.curR,
        shape: etat.ctx.shape, name: $('#man-place').value || etat.ctx.siteName
      },
      options: options(),
      parcelle: etat.parcelle
    });
    telecharger(texte, nomFichier('projet', 'json'), 'application/json');
    etatExport('Projet écrit — réimportable ici pour reprendre le travail (données à recharger).');
  } catch (error) {
    etatExport(`Projet impossible : ${error.message}`);
  }
}

/* Géodonnées découpées : cadastre (parcelle), bâti, emprise, et le fond de
   plan (voirie, eau, végétation, arbres, courbes). Le fichier « complet » reste
   disponible à côté — l'un sert à ouvrir vite, l'autre à verser proprement. */
function geodata() {
  const m = maquette();
  if (!m) return null;
  const tout = geojsonMiseAuNet(etat.ctx, m, { parcelle: etat.parcelle, maquette: etat.maquetteInfo });
  const sc = scene(etat.ctx, options());
  return { tout, parts: decouperGeodata(tout.geojson), fond: fondGeo(etat.ctx, sc) };
}

function exporterGeodataCadastre() {
  const g = geodata();
  if (!g) return;
  try {
    const cadastre = g.parts.cadastre;
    if (!cadastre.features.length) {
      etatExport('Aucune parcelle dessinée : rien à verser au cadastre. Tracez-la sur la planche '
        + '(étape 3) ou importez un GeoJSON, puis réexportez.');
      return;
    }
    const texte = JSON.stringify(cadastre, null, 1);
    telecharger(texte, nomFichier('cadastre', 'geojson'), 'application/geo+json');
    etatExport(`GeoJSON cadastre écrit · ${cadastre.features.length} parcelle(s) en WGS84 · `
      + 'contour saisi, aucune valeur juridique');
  } catch (error) {
    etatExport(`GeoJSON cadastre impossible : ${error.message}`);
  }
}

function exporterGeodataFond() {
  const g = geodata();
  if (!g) return;
  try {
    const fond = g.fond;
    if (!fond.features.length) {
      etatExport('Fond vide : aucune voirie, eau, végétation, arbre ou courbe dans l’emprise '
        + '(couches peut-être désactivées).');
      return;
    }
    telecharger(JSON.stringify(fond, null, 1), nomFichier('fond', 'geojson'), 'application/geo+json');
    const compte = fond.features.reduce((m, f) => {
      const t = f.properties?.type || '?'; m[t] = (m[t] || 0) + 1; return m;
    }, {});
    etatExport('GeoJSON du fond écrit · ' + Object.entries(compte)
      .map(([t, n]) => `${n.toLocaleString('fr-FR')} ${t}`).join(' · ') + ' · WGS84');
  } catch (error) {
    etatExport(`GeoJSON du fond impossible : ${error.message}`);
  }
}

/* Le lot : un ZIP, les trois vues, le PDF, les DXF, les géodonnées, un
   LISEZ-MOI. Les fichiers sont produits par les mêmes fonctions que les
   exports unitaires — pas de second chemin qui pourrait diverger. */
async function exporterLot() {
  if (!etat.ctx || !etat.dernier) return;
  try {
    etatExport('Composition du lot…');
    const o = options();
    const papier = o.paper, orientation = o.orientation;
    const vues = [['plan', o.style], ['axo', o.style], ['coupe', o.style]];
    const fichiers = [];
    const echelles = {};
    for (const [vue, style] of vues) {
      const r = renderPlanche(etat.ctx, { ...o, vue, style });
      echelles[vue] = r.scale;
      const base = `planche/${nomSûr(`${vue === 'axo' ? 'axonométrie' : vue}-${papier}-${style}`, vue)}`;
      fichiers.push({ name: `${base}.svg`, data: r.svg, note: `vue ${vue}, format ${papier} ${orientation}` });
    }
    const pdf = plancheVersPdf(etat.dernier.svg, {
      titre: titreCourant(),
      auteur: [$('#man-author').value, $('#man-group').value].filter(Boolean).join(' · ')
    });
    fichiers.push({
      name: `planche/planche-${papier}-${nomSûr(etat.vue)}.pdf`, data: pdf.pdf,
      note: `PDF vectoriel, ${pdf.largeurMm} × ${pdf.hauteurMm} mm, ${pdf.chemins} tracés`
    });

    const dxf = dxfMiseAuNet(etat.ctx, {
      couches: etat.couches, parcelle: etat.parcelle, boundary: [],
      demiEmprise: demiEmprise(etat.ctx, o),
      equidistance: Number($('#man-equi')?.value) || 0,
      importee: etat.importee,
      titre: `UrbaTrame - Mise au net - ${$('#man-place').value || ''}`
    });
    fichiers.push({ name: 'cao/plan.dxf', data: dxf.dxf, note: `DXF R12, ${dxf.entites} entités, calques ${dxf.calques.length}` });
    const coupe = dxfCoupeMiseAuNet(etat.ctx, {
      axe: etat.axe || axeParDefaut(etat.ctx, etat.parcelle),
      hauteurBati: Number($('#man-hdef').value) || undefined,
      titre: `UrbaTrame - Mise au net - ${$('#man-place').value || ''}`
    });
    fichiers.push({ name: 'cao/coupe.dxf', data: coupe.dxf, note: `profil, ${Math.round(coupe.longueur)} m` });

    const g = geodata();
    const geo = fichiersGeodata({ geojson: g.tout.geojson, fond: g.fond });
    const notes = {
      'geodata/cadastre.geojson': 'parcelle saisie — aucune valeur juridique',
      'geodata/bati.geojson': 'bâti OpenStreetMap (ODbL)',
      'geodata/emprise.geojson': 'emprise étudiée',
      'geodata/maquette.geojson': 'maquette importée, triangles projetés',
      'geodata/fond.geojson': 'voirie, eau, végétation, arbres, courbes'
    };
    for (const f of geo) fichiers.push({ name: f.name, data: f.texte, note: notes[f.name] || '' });

    const lire = lisezMoi({
      titre: titreCourant(), site: etat.ctx.siteName, lieu: $('#man-place').value,
      papier, orientation, echelle: etat.dernier.scale,
      vues: ['plan', 'axo', 'coupe'].map(v => ({ vue: v, nom: v === 'axo' ? 'axonométrie' : v })),
      echelles, fichiers
    });
    const lot = construireLot({ fichiers, lisezMoi: lire });
    telecharger(lot.bytes, `${NOM_LOT}-${nomSûr(etat.ctx.siteName || 'site')}-${papier}.zip`, 'application/zip');
    etatExport(`Lot écrit · ${lot.noms.length} fichiers · ${(lot.octets / 1024).toFixed(0)} ko `
      + `· ${papier} · vues 1 : ${echelles.plan || '—'} / ${echelles.axo || '—'} / ${echelles.coupe || '—'}`);
  } catch (error) {
    etatExport(error?.code === 'ZIP_WRITE_TOO_LARGE'
      ? 'Lot trop lourd pour être produit d’un coup (plafond 40 Mo) : exportez les vues une à une.'
      : `Lot impossible : ${error.message}`);
  }
}

/* Impression : la page du pilote prend le format choisi, et la feuille y est
   posée à sa taille réelle — sinon un A0 sortirait sur du A3. */
function imprimer() {
  if (!etat.dernier) return;
  const papier = $('#man-paper').value, orientation = $('#man-ori').value;
  const r = regleImpression(papier, orientation);
  const feuille = $('#man-page-rule');
  if (feuille) feuille.textContent = r.css;
  statut(`Impression réglée sur ${papier} ${orientation} · ${r.largeur} × ${r.hauteur} mm.`);
  setTimeout(() => window.print(), 60);
}

/* ─────────────────────────── câblage ─────────────────────────── */

$('#man-sample').addEventListener('click', () => chargerExemple());
$('#man-load').addEventListener('click', chargerSite);
$('#man-geoloc').addEventListener('click', geolocaliser);
$('#man-render').addEventListener('click', afficher);
$('#man-compare').addEventListener('click', comparer);
$('#man-import').addEventListener('click', importerFichier);
for (const id of CHAMPS_MQ) {
  $(id)?.addEventListener('change', () => appliquerMaquette());
}
$('#man-mq-apply')?.addEventListener('click', () => appliquerMaquette());
$('#man-mq-remove')?.addEventListener('click', retirerMaquette);
$('#man-mq-fit')?.addEventListener('click', calerMaquetteSurParcelle);
$('#man-mq-extrusion')?.addEventListener('change', () => {
  if (/\.dxf$/i.test(etat.importeeNom || '')) etatImport('Hauteur d’extrusion modifiée : réimportez le DXF pour l’appliquer.');
});

$('#man-map-commune')?.addEventListener('click', () => {
  if (!etat.commune) return;
  cadrerCarte('commune');
  statut(`Carte cadrée sur la commune de ${etat.commune.n} · `
    + `${fr(etat.commune.a, { maximumFractionDigits: 1 })} km²`);
});
$('#man-map-pays')?.addEventListener('click', () => {
  cadrerCarte('pays');
  statut('Carte du pays — le contour de la commune reste dessiné.');
});
for (const id of ['#man-lat', '#man-lon']) {
  $(id)?.addEventListener('change', () => { etat.periodeCommune = null; majCadrage(); });
}

/* Ouverture : la planche est déjà composée (exemple local, hors réseau). Une
   page qui s'ouvre sur « Chargez un site » ne montre pas ce qu'elle sait faire. */
chargerExemple({ auto: true });

$('#man-search').addEventListener('input', surRecherche);
$('#man-search').addEventListener('focus', chargerLieux);
$('#man-search').addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  $('#man-search-results').hidden = true;
  $('#man-search').setAttribute('aria-expanded', 'false');
});

$$('#man-views .man-chip').forEach(bouton => {
  bouton.addEventListener('click', () => choisirVue(bouton.dataset.vue));
});

/* Quatre quadrants isométriques : un clic donne le point de vue, l'azimut
   libre reste saisissable au clavier. */
$$('#man-quadrants .man-chip').forEach(bouton => {
  bouton.addEventListener('click', () => {
    $('#man-azimut').value = bouton.dataset.azimut;
    majQuadrants();
    if (etat.ctx) afficher();
  });
});

$('#man-axe-draw').addEventListener('click', () => {
  if (etat.vue !== 'plan') { choisirVue('plan'); }
  etat.dessinAxe = !etat.dessinAxe;
  axeEnCours = [];
  $('#man-axe-draw').textContent = etat.dessinAxe ? 'Annuler le tracé' : 'Tracer l’axe sur le plan';
  statut(etat.dessinAxe ? 'Cliquez le point A, puis le point B sur le plan.' : '');
  majCursor();
});
$('#man-axe-show').addEventListener('click', () => {
  etat.montrerAxe = !etat.montrerAxe;
  $('#man-axe-show').classList.toggle('on', etat.montrerAxe);
  $('#man-axe-show').setAttribute('aria-pressed', etat.montrerAxe ? 'true' : 'false');
  if (etat.vue === 'plan') afficher();
});
$('#man-axe-reset').addEventListener('click', () => {
  etat.axe = etat.ctx ? axeParDefaut(etat.ctx, etat.parcelle) : null;
  majAxe();
  if (etat.vue === 'coupe') afficher();
});
for (const id of ['#man-rotation', '#man-soleil-date', '#man-soleil-heure', '#man-soleil-az', '#man-soleil-h']) {
  $(id).addEventListener('change', () => {
    etat.maquette = null;
    majSoleil();
    if (etat.ctx) afficher();
  });
}
for (const id of ['#man-exag', '#man-hdef', '#man-azimut', '#man-elevation']) {
  $(id).addEventListener('change', () => {
    etat.maquette = null;
    if (id === '#man-azimut') majQuadrants();
    if (etat.ctx) afficher();
  });
}

$('#man-draw').addEventListener('click', () => {
  etat.dessinParcelle = !etat.dessinParcelle;
  if (etat.dessinParcelle && etat.vue !== 'plan') choisirVue('plan');
  $('#man-draw').textContent = etat.dessinParcelle ? 'Terminer le tracé' : 'Dessiner sur la planche';
  $('#man-draw').classList.toggle('man-btn-primary', etat.dessinParcelle);
  majCursor();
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
    etat.maquette = null;
    afficher();
  });
});
$('#man-labels').addEventListener('click', () => {
  etat.etiquettes = !etat.etiquettes;
  $('#man-labels').classList.toggle('on', etat.etiquettes);
  afficher();
});
for (const id of ['#man-paper', '#man-ori', '#man-scale', '#man-equi']) {
  $(id).addEventListener('change', () => {
    etat.maquette = null;
    /* un A2 paysage ne donne pas le même rectangle qu'un A3 portrait */
    zoom.ajuste = true; zoom.valeur = null;   // nouveau format, nouveau cadrage d'écran
    majZone();
    if (etat.ctx) afficher();
  });
}
/* Le périmètre est un réglage vivant : le rayon et la forme recomposent la
   planche sans nouvelle requête tant que la zone tient dans les données déjà
   chargées (voir `appliquerPerimetre`). */
$('#man-shape').addEventListener('change', () => appliquerPerimetre());
$('#man-radius').addEventListener('input', () => majZone());
$('#man-radius').addEventListener('change', () => appliquerPerimetre());
for (const id of ['#man-lat', '#man-lon']) {
  $(id).addEventListener('change', () => {
    /* Déplacer le centre change les données : on le signale, on ne fabrique
       pas un fond qui n'existe pas. */
    majZone();
    if (etat.ctx) {
      statut('Centre déplacé : « Récupérer ce site » chargera le fond à ce nouvel emplacement.');
      $('#man-load').classList.add('man-btn-primary');
    }
  });
}
$$('#man-zones [data-rayon]').forEach(bouton => {
  bouton.addEventListener('click', () => appliquerPerimetre({ rayon: Number(bouton.dataset.rayon) }));
});
$('#man-blank').addEventListener('click', () => empriseSeule({
  motif: 'emprise posée sans fond, à la demande'
}));
for (const id of ['#man-title', '#man-place', '#man-author', '#man-group']) {
  $(id).addEventListener('change', afficher);
}
$('#man-dxf').addEventListener('click', exporterDXF);
$('#man-dxf-coupe').addEventListener('click', exporterDXFCoupe);
$('#man-svg').addEventListener('click', exporterSVG);
$('#man-pdf').addEventListener('click', exporterPDF);
$('#man-png').addEventListener('click', exporterPNG);
$('#man-obj').addEventListener('click', exporterOBJ);
$('#man-stl').addEventListener('click', exporterSTL);
$('#man-ifc').addEventListener('click', exporterIFC);
$('#man-geojson').addEventListener('click', exporterGeoJSON);
$('#man-projet').addEventListener('click', exporterProjet);
$('#man-print').addEventListener('click', imprimer);
$('#man-lot').addEventListener('click', exporterLot);
$('#man-geo-cadastre')?.addEventListener('click', exporterGeodataCadastre);
$('#man-geo-fond')?.addEventListener('click', exporterGeodataFond);
$('#man-zoom-in')?.addEventListener('click', () => zoomer(1));
$('#man-zoom-out')?.addEventListener('click', () => zoomer(-1));
$('#man-zoom-fit')?.addEventListener('click', zoomerAjuste);
window.addEventListener('resize', () => { if (zoom.ajuste) appliquerZoom(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') masquerComparaison(); });

/* Le noyau graphique (engine.js) fournit les courbes de niveau : sans lui, on
   le dit plutôt que de dessiner un plan muet. */
if (!globalThis.FMEngine?.contours) {
  etatSite('Noyau graphique absent : les courbes de niveau seront omises.');
}

chargerCarte();
majZone();
activerExports(false);
choisirVue('plan', { silencieux: true });
majQuadrants();
majAxe();
