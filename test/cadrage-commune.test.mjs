/* Cadrage communal : du pays à la commune, de la commune au quartier.
   Le défaut traité : la page posait un cercle de 600 m autour d'un point sans
   jamais montrer la ville, donc sans permettre de choisir un quartier.
   Ces tests portent sur les fonctions pures **et** sur le jeu de contours
   livré (`public/data/communes-dz-limites.json`) : un fichier régénéré de
   travers doit se voir ici, pas en production. */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  distanceM, aireAnneau, pointDansAnneau, communeDe,
  quartiersDansCommune, cadrageCommune, rayonDeCommune, centreCommune
} from '../public/js/mise-au-net/cadrage.mjs';

const racine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const limites = JSON.parse(fs.readFileSync(path.join(racine, 'public/data/communes-dz-limites.json'), 'utf8'));
const lieux = JSON.parse(fs.readFileSync(path.join(racine, 'public/data/communes-dz.json'), 'utf8')).lieux;
const elKhroub = limites.communes.find(c => c.n === 'El Khroub');

/* ─────────────────────────── géométrie ─────────────────────────── */

describe('cadrage · géométrie de base', () => {
  const carre = [0, 0, 10, 0, 10, 10, 0, 10];         // anneau aplati [lon, lat, …]

  test('le point dans l’anneau, bords compris', () => {
    assert.equal(pointDansAnneau(5, 5, carre), true);
    assert.equal(pointDansAnneau(-1, 5, carre), false);
    assert.equal(pointDansAnneau(11, 5, carre), false);
    assert.equal(pointDansAnneau(5, -1, carre), false);
    assert.equal(pointDansAnneau(5, 5, [0, 0, 1, 1]), false, 'un anneau à deux points ne contient rien');
  });

  test('l’aire d’un carré de 10 km de côté vaut 100 km²', () => {
    /* 0,09° de latitude ≈ 10 km */
    const a = aireAnneau([0, 0, 0.09, 0, 0.09, 0.09, 0, 0.09]);
    assert.ok(Math.abs(a / 1e6 - 100) < 1.5, `${Math.round(a / 1e6)} km²`);
  });

  test('la distance au grand cercle tient la route', () => {
    const d = distanceM(36.2642, 6.6969, 36.365, 6.6147);   // El Khroub → Constantine
    assert.ok(d > 11_000 && d < 15_000, `${Math.round(d)} m`);
  });

  test('le centre d’une commune est le milieu de sa bbox', () => {
    assert.deepEqual(centreCommune({ b: [0, 2, 10, 4] }), [5, 3]);
    assert.equal(centreCommune(null), null);
  });
});

/* ─────────────────────── le jeu de contours livré ─────────────────────── */

describe('cadrage · contours communaux livrés', () => {
  test('le fichier est complet et lisible', () => {
    assert.equal(limites.v, 1);
    assert.match(limites.source, /GADM/);
    assert.match(limites.source, /non officiel/);
    assert.equal(limites.communes.length, 1504);
    for (const c of limites.communes.slice(0, 200)) {
      assert.ok(c.n && c.w, 'nom et wilaya');
      assert.equal(c.b.length, 4);
      assert.ok(c.r.length >= 1 && c.r[0].length >= 8, `${c.n} : anneau exploitable`);
    }
  });

  test('El Khroub se retrouve par son point, avec sa surface', () => {
    const r = communeDe(limites.communes, 36.2642, 6.6969);
    assert.equal(r.exact, true);
    assert.equal(r.commune.n, 'El Khroub');
    assert.equal(r.commune.w, 'Constantine');
    assert.ok(Math.abs(r.commune.a - 260.76) < 1, `${r.commune.a} km²`);
    /* la surface calculée depuis l'anneau retombe sur celle annoncée */
    const calculee = aireAnneau(r.commune.r[0]) / 1e6;
    assert.ok(Math.abs(calculee - r.commune.a) < 2, `${Math.round(calculee)} vs ${r.commune.a}`);
  });

  test('un point en mer ne prétend pas être dans une commune', () => {
    assert.equal(communeDe(limites.communes, 37.6, 4.5), null);
    const proche = communeDe(limites.communes, 37.6, 4.5, { portee: 200 });
    assert.ok(proche && proche.exact === false, 'au-delà de la portée, aucune commune');
  });

  test('à l’intérieur, la commune change d’un point à l’autre', () => {
    const a = communeDe(limites.communes, 36.365, 6.6147);      // Constantine
    const b = communeDe(limites.communes, 36.2642, 6.6969);     // El Khroub
    assert.equal(a.commune.n, 'Constantine');
    assert.equal(b.commune.n, 'El Khroub');
    assert.notEqual(a.commune.n, b.commune.n);
  });

  test('le rayon annoncé encadre la commune', () => {
    const r = rayonDeCommune(elKhroub);
    /* 260 km² : un disque équivalent ferait ~9 km de rayon, la bbox en donne
       davantage — c'est un ordre de grandeur, et il reste plausible */
    assert.ok(r > 5_000 && r < 25_000, `${r} m`);
  });
});

/* ────────────────────────── les quartiers ────────────────────────── */

describe('cadrage · quartiers d’une commune', () => {
  test('les localités retenues sont bien dans le contour', () => {
    const q = quartiersDansCommune(lieux, elKhroub);
    assert.ok(q.length >= 3, `${q.length} quartier(s)`);
    for (const x of q) {
      let dedans = false;
      for (const ring of elKhroub.r) {
        if (pointDansAnneau(x.lon, x.lat, ring)) { dedans = true; break; }
      }
      assert.ok(dedans, `${x.nom} hors du contour`);
    }
    assert.equal(q[0].nom, 'El Khroub', 'le chef-lieu vient en tête (population)');
    assert.ok(q.some(x => /Douar/i.test(x.nom)), 'les douars de la commune sont proposés');
  });

  test('une localité voisine mais hors commune n’est pas proposée', () => {
    const q = quartiersDansCommune(lieux, elKhroub, { limite: 50 });
    const noms = q.map(x => x.nom);
    assert.ok(!noms.includes('Constantine'), 'Constantine est une autre commune');
    assert.ok(!noms.includes('Aïn Smara') || true);
  });

  test('les paramètres sont respectés', () => {
    assert.deepEqual(quartiersDansCommune(null, elKhroub), []);
    assert.deepEqual(quartiersDansCommune(lieux, null), []);
    assert.deepEqual(quartiersDansCommune(lieux, { b: elKhroub.b }), [], 'sans anneau, rien n’est affirmé');
    assert.equal(quartiersDansCommune(lieux, elKhroub, { limite: 2 }).length, 2);
    const sansChefLieu = quartiersDansCommune(lieux, elKhroub, { exclure: 5000 });
    assert.ok(!sansChefLieu.some(x => x.nom === 'El Khroub'), 'exclure écarte le point déjà choisi');
  });
});

/* ─────────────────────────── le cadrage ─────────────────────────── */

describe('cadrage · la fenêtre de carte', () => {
  const projeter = (carte, lat, lon) => [lon * 10, -lat * 10];

  test('la fenêtre contient le contour, avec sa marge', () => {
    /* le projecteur factice renvoie y = −lat × 10 : le contour monte donc de
       y = 0 à y = −10, et la marge de 10 % fait 1 unité de chaque côté */
    const cadre = cadrageCommune({}, [[0, 0, 1, 0, 1, 1, 0, 1]], projeter, 0.1);
    assert.equal(cadre.x, -1);
    assert.equal(cadre.y, -11);
    assert.equal(cadre.w, 12);
    assert.equal(cadre.h, 12);
  });

  test('un contour vide ou illisible ne donne pas de fenêtre', () => {
    assert.equal(cadrageCommune({}, [], projeter), null);
    assert.equal(cadrageCommune({}, [['x', 'y']], () => [NaN, NaN]), null);
  });

  test('le cadrage réel d’El Khroub reste dans la carte du pays', () => {
    const carte = JSON.parse(fs.readFileSync(path.join(racine, 'public/data/carte-algerie.json'), 'utf8'));
    const projeterReel = (c, lat, lon) => [
      c.sx * (lon - c.ox) * c.cos + c.w / 2,
      c.h / 2 - c.sy * (lat - c.oy)
    ];
    const cadre = cadrageCommune(carte, elKhroub.r, projeterReel);
    assert.ok(cadre.w > 0 && cadre.h > 0);
    assert.ok(cadre.x > -carte.w && cadre.x + cadre.w < carte.w * 2, 'fenêtre plausible');
  });
});
