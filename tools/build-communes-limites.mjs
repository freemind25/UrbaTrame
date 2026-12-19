#!/usr/bin/env node
/* Construit le contour communal servi par la page « Mise au net ».

   Entrée : le GeoJSON GADM 4.1 niveau 2 (communes) du pays, tel que publié par
   GADM — https://geodata.ucdavis.edu/gadm/gadm4.1/json/gadm41_DZA_2.json
   Sortie : `public/data/communes-dz-limites.json`, compact et simplifié.

   Pourquoi ce fichier : la page savait chercher une localité et poser un cercle
   de 600 m autour de son centre, mais **ne montrait jamais la commune** — donc
   impossible de voir le périmètre de la ville avant de choisir un quartier.
   Le contour est stocké en aplati ([lon, lat, lon, lat…]) et simplifié
   (Douglas-Peucker) pour tenir sous 1,5 Mo ; il reste assez fidèle pour un
   cadrage, pas pour un bornage.

   Usage :
     node tools/build-communes-limites.mjs /tmp/gadm41_DZA_2.json
     node tools/build-communes-limites.mjs <entrée> --tolerance 0.0008 --sortie public/data/communes-dz-limites.json
*/
import fs from 'node:fs';
import path from 'node:path';

const R = 6371008.8;                       // rayon moyen (m)
const D2R = Math.PI / 180;

const args = process.argv.slice(2);
const entree = args[0];
const option = (nom, defaut) => {
  const i = args.indexOf(nom);
  return i > -1 ? args[i + 1] : defaut;
};
const sortie = option('--sortie', 'public/data/communes-dz-limites.json');
const tolerance = Number(option('--tolerance', 0.0006));      // ≈ 65 m
if (!entree) {
  console.error('usage : node tools/build-communes-limites.mjs <gadm_XX_2.json> [--tolerance 0.0006] [--sortie chemin]');
  process.exit(1);
}

/* Aire sphérique approchée d'un anneau (m²) : suffisant pour annoncer
   « 197 km² » et pour jeter les îlots minuscules. */
function aire(anneau) {
  if (anneau.length < 3) return 0;
  let lat0 = 0;
  for (const p of anneau) lat0 += p[1];
  lat0 /= anneau.length;
  const kx = D2R * R * Math.cos(lat0 * D2R), ky = D2R * R;
  let s = 0;
  for (let i = 0; i < anneau.length; i++) {
    const [x1, y1] = anneau[i], [x2, y2] = anneau[(i + 1) % anneau.length];
    s += x1 * kx * y2 * ky - x2 * kx * y1 * ky;
  }
  return Math.abs(s / 2);
}

/* Douglas-Peucker sur des [lon, lat]. */
function simplifier(points, eps) {
  if (points.length <= 4) return points;
  const garde = new Uint8Array(points.length);
  garde[0] = 1; garde[points.length - 1] = 1;
  const pile = [[0, points.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    let dmax = -1, index = -1;
    const [xa, ya] = points[a], [xb, yb] = points[b];
    const dx = xb - xa, dy = yb - ya;
    const norme = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = points[i];
      const d = Math.abs(dy * (x - xa) - dx * (y - ya)) / norme;
      if (d > dmax) { dmax = d; index = i; }
    }
    if (dmax > eps && index > 0) {
      garde[index] = 1;
      pile.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => garde[i]);
}

/* GADM colle parfois les mots : « ElKhroub », « BordjBadjiMokhtar ». On remet
   l'espace là où un minuscule précède une majuscule, ou avant une majuscule qui
   commence un mot (« TarikIbn-Ziad »). */
function nomLisible(valeur) {
  return String(valeur || '')
    .replace(/([a-zà-ÿ])([A-ZÀ-Ý])/g, '$1 $2')
    .replace(/([A-ZÀ-Ý])([A-ZÀ-Ý][a-zà-ÿ])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

const geo = JSON.parse(fs.readFileSync(entree, 'utf8'));
const communes = [];
let pointsAvant = 0, pointsApres = 0;

for (const f of geo.features || []) {
  const p = f.properties || {};
  const nom = nomLisible(p.NAME_2);
  const wilaya = nomLisible(p.NAME_1);
  if (!nom) continue;
  const g = f.geometry || {};
  const polygones = g.type === 'Polygon' ? [g.coordinates]
    : g.type === 'MultiPolygon' ? g.coordinates : [];
  const anneaux = [];
  for (const poly of polygones) {
    const exterieur = poly[0];
    if (!Array.isArray(exterieur) || exterieur.length < 4) continue;
    const ouvert = exterieur.slice(0, -1).map(([lon, lat]) => [lon, lat]);
    if (ouvert.length < 4) continue;
    pointsAvant += ouvert.length;
    anneaux.push({ anneau: ouvert, aire: aire(ouvert) });
  }
  if (!anneaux.length) continue;
  const aireTotale = anneaux.reduce((s, a) => s + a.aire, 0);
  /* les îlots décoratifs (aires < 0,4 km² et < 1 % du total) sont écartés :
     ils coûtent des points et ne se voient pas à l'échelle d'une commune */
  const gardes = anneaux
    .filter(a => a.aire > Math.max(400_000, aireTotale * 0.01))
    .sort((a, b) => b.aire - a.aire);
  if (!gardes.length) gardes.push(anneaux.sort((a, b) => b.aire - a.aire)[0]);

  const rings = [];
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const { anneau } of gardes) {
    const simple = simplifier(anneau, tolerance);
    pointsApres += simple.length;
    const plat = [];
    for (const [lon, lat] of simple) {
      plat.push(Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5);
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }
    rings.push(plat);
  }
  communes.push({
    n: nom,
    w: wilaya,
    a: Math.round(aireTotale / 10_000) / 100,          // km², deux décimales
    b: [minLon, minLat, maxLon, maxLat].map(v => Math.round(v * 1e5) / 1e5),
    r: rings
  });
}

communes.sort((a, b) => a.n.localeCompare(b.n, 'fr'));
const doc = {
  v: 1,
  source: 'GADM 4.1 — niveau 2 (communes d’Algérie), simplifié ; © GADM (CC BY 4.0), '
    + 'contour non officiel, ne vaut pas limite administrative',
  tolerance,
  communes
};
fs.mkdirSync(path.dirname(sortie), { recursive: true });
fs.writeFileSync(sortie, JSON.stringify(doc));
const octets = fs.statSync(sortie).size;
console.log(`${communes.length} communes · ${pointsAvant.toLocaleString('fr-FR')} → `
  + `${pointsApres.toLocaleString('fr-FR')} points · ${(octets / 1024).toFixed(0)} ko · ${sortie}`);
