/* Plan de situation : ce qui se dessine quand aucune donnée OpenStreetMap
   n'est chargée. Les fonctions sont pures ; les mesures attendues viennent du
   fichier livré (`public/data/communes-dz-limites.json`). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  metresParDegLon, echelleSituation, situationDepuis, renderSituation, pasRond
} from '../public/js/mise-au-net/situation.mjs';

const fichier = JSON.parse(readFileSync(new URL('../public/data/communes-dz-limites.json', import.meta.url), 'utf8'));
const commune = nom => fichier.communes.find(c => c.n === nom);

test('mètres par degré de longitude : 90 km à la latitude d’Alger', () => {
  assert.ok(Math.abs(metresParDegLon(36.75) - 89080) < 400);
  assert.equal(Math.round(metresParDegLon(0)), 111320);
  /* la latitude compte : le même degré vaut moins au nord */
  assert.ok(metresParDegLon(37) < metresParDegLon(30));
});

test('pas rond : 1, 2, 5 × 10ⁿ le plus proche', () => {
  assert.equal(pasRond(1320), 1000);
  assert.equal(pasRond(2200), 2000);
  assert.equal(pasRond(22), 20);
  assert.equal(pasRond(0.4), 1);
});

test('échelle ronde : la commune entière tient sur un A3 paysage', () => {
  /* A3 paysage : 420 × 297 mm, marges de 12 mm */
  const e = echelleSituation(21200, 20600, 396, 273);
  assert.equal(e, 100000);
  /* à l'échelle retenue, le contour tient bien dans le cadre */
  assert.ok(21200 * 1000 / e <= 396 && 20600 * 1000 / e <= 273);
  /* une petite commune demande une échelle plus fine */
  assert.ok(echelleSituation(2000, 2000, 396, 273) < e);
});

test('situation d’El Khroub : contour, bbox et point en mètres', () => {
  const c = commune('El Khroub');
  const s = situationDepuis({ commune: c, lat: 36.2642, lon: 6.6969, rayon: 600, lieux: [] });
  assert.ok(s && s.anneaux.length >= 1);
  assert.ok(s.anneaux[0].length > 50);
  /* bbox en mètres : la commune fait environ 22 km de large */
  assert.ok(s.bbox.w > 15000 && s.bbox.w < 30000, `largeur ${Math.round(s.bbox.w)} m`);
  assert.ok(s.bbox.h > 15000 && s.bbox.h < 40000, `hauteur ${Math.round(s.bbox.h)} m`);
  /* le point choisi tombe dans la bbox */
  assert.ok(s.point[0] > s.bbox.x0 && s.point[0] < s.bbox.x1);
  assert.ok(s.point[1] > s.bbox.y0 && s.point[1] < s.bbox.y1);
});

test('les localités sont projetées, situées et ordonnées', () => {
  const c = commune('Constantine');
  const lieux = [
    { nom: 'Constantine', lat: 36.365, lon: 6.6147, population: 450000, chefLieu: true },
    { nom: 'El Kantara', lat: 36.34, lon: 6.66, population: 2000, chefLieu: false }
  ];
  const s = situationDepuis({ commune: c, lieux, lat: 36.365, lon: 6.6147 });
  assert.equal(s.localites.length, 2);
  assert.equal(s.localites[0].nom, 'Constantine', 'le chef-lieu passe devant');
  assert.ok(s.localites[0].distanceM < 50);
  assert.ok(s.localites[1].distanceM > 1000);
});

test('pas de contour, pas de plan de situation', () => {
  assert.equal(situationDepuis({ commune: null }), null);
  assert.equal(situationDepuis({ commune: { n: 'X', b: ['a', 'b', 'c', 'd'], r: [[0, 0, 1, 1]] } }), null);
});

test('la planche composée porte ses mesures et sa provenance', () => {
  const s = situationDepuis({ commune: commune('Bejaia'), lieux: [], lat: 36.7559, lon: 5.0843, rayon: 600 });
  const r = renderSituation(s, { paper: 'A3', orientation: 'paysage', lat: 36.7559, lon: 5.0843 });
  assert.match(r.svg, /^<svg[^>]*width="420mm" height="297mm"/);
  assert.match(r.svg, /PLAN DE SITUATION/);
  assert.match(r.svg, /GADM/);
  assert.match(r.svg, /aucune donnée OpenStreetMap chargée/);
  assert.ok(r.scale >= 10000 && r.scale <= 250000, `échelle ${r.scale}`);
  assert.ok(r.couvre, 'la commune entière tient dans la planche');
  /* l'emprise est reportée à sa taille réelle : 1 200 m de diamètre */
  assert.equal(r.empriseEtudiee[0], 1200);
  const rayonMm = 600 * 1000 / r.scale;
  assert.ok(rayonMm > 1, `rayon ${rayonMm.toFixed(2)} mm`);
});

test('un A0 agrandit le dessin : échelle plus fine qu’en A3', () => {
  const s = situationDepuis({ commune: commune('Bejaia'), lieux: [], lat: 36.7559, lon: 5.0843 });
  const a3 = renderSituation(s, { paper: 'A3', orientation: 'paysage' });
  const a0 = renderSituation(s, { paper: 'A0', orientation: 'paysage' });
  assert.ok(a0.scale <= a3.scale, `A0 ${a0.scale} vs A3 ${a3.scale}`);
  assert.match(a0.svg, /width="1189mm" height="841mm"/);
});
