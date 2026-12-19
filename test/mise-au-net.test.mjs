/* Mise au net : composition de la planche à l'échelle.
   Entièrement hors ligne — le jeu d'essai El Khroub fournit bâti, voirie,
   végétation et grille d'altitudes (mêmes données qu'Altiplan). */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, makeCtx } from '../tools/atelier/kernel.mjs';
import {
  renderPlanche, scene, statistiques, echelleAjustee, formatPapier, tailleEmprise, MARGIN,
  renderAxo, renderCoupe, axeParDefaut, localVersGeo
} from '../public/js/mise-au-net/planche.mjs';
import { dxfMiseAuNet } from '../public/js/mise-au-net/export-dxf.mjs';
import { modeleDeScene, vueAxon, altitudeLocale, hauteurDeReference } from '../public/js/mise-au-net/modele3d.mjs';
import {
  objMiseAuNet, stlMiseAuNet, ifcMiseAuNet, geojsonMiseAuNet, dxfCoupeMiseAuNet, guidIfc, angleCompose
} from '../public/js/mise-au-net/export-cao.mjs';
import {
  sansAccent, chercherLieux, plusProche, projeterSurCarte, inverserSurCarte,
  lireGeoJSON, lireProjet, ecrireProjet, lireExtrait, estEnDegres
} from '../public/js/mise-au-net/site.mjs';
import fs from 'node:fs';

loadKernel();
const ctx = makeCtx();

const nombre = (texte, motif) => (texte.match(motif) || []).length;

describe('planche · emprise et échelle', () => {
  test('l’emprise est le diamètre du site', () => {
    assert.equal(tailleEmprise(ctx), 1200);
    assert.equal(tailleEmprise({ curR: 350 }), 700);
  });

  test('le format papier suit l’orientation', () => {
    assert.deepEqual(formatPapier('A3', 'paysage'), [420, 297]);
    assert.deepEqual(formatPapier('A3', 'portrait'), [297, 420]);
    assert.deepEqual(formatPapier('A4', 'portrait'), [210, 297]);
  });

  test('l’échelle auto contient l’emprise — et reste une échelle courante', () => {
    const e = echelleAjustee(ctx, { paper: 'A3', orientation: 'paysage' });
    assert.equal(e, 5000);                                  // 1200 m sur 273 mm utiles
    const [pw, ph] = formatPapier('A3', 'paysage');
    assert.ok(2 * ctx.curR * (1000 / e) <= Math.min(pw, ph) - 2 * MARGIN + 1e-6);
  });

  test('une échelle imposée trop grande annonce un cadrage partiel', () => {
    const r = renderPlanche(ctx, { scale: 500, paper: 'A3' });
    assert.equal(r.couvre, false);
    assert.ok(r.emprise[0] < 250, `emprise dessinée ${r.emprise[0]} m`);
    const s = renderPlanche(ctx, { scale: 'auto', paper: 'A3' });
    assert.equal(s.couvre, true);
  });
});

describe('planche · composition', () => {
  test('le SVG est en millimètres de papier', () => {
    const r = renderPlanche(ctx, { scale: 'auto', paper: 'A3' });
    assert.match(r.svg, /width="420mm" height="297mm"/);
    assert.match(r.svg, /viewBox="0 0 420 297"/);
  });

  test('les couches demandées sont dessinées, les autres non', () => {
    const avec = renderPlanche(ctx, { scale: 'auto', couches: { courbes: true } });
    assert.equal(nombre(avec.svg, /id="man-courbes"/g), 1);
    const sans = renderPlanche(ctx, { scale: 'auto', couches: { courbes: false, bati: false } });
    assert.equal(nombre(sans.svg, /id="man-courbes"/g), 0);
    assert.equal(nombre(sans.svg, /id="man-bati"/g), 0);
  });

  test('les trois écritures produisent trois dessins différents', () => {
    const site = renderPlanche(ctx, { style: 'site' }).svg;
    const fg = renderPlanche(ctx, { style: 'figure-fond' }).svg;
    const nolli = renderPlanche(ctx, { style: 'nolli' }).svg;
    assert.notEqual(site, fg);
    assert.notEqual(fg, nolli);
    assert.match(fg, /fill="#17150F"/);                    // bâti noir
    assert.match(nolli, /fill="#3A3A38"/);                 // bâti gris foncé cerné
    assert.match(site, /fill="#D9D4CA"/);                  // bâti gris clair
  });

  test('le bâti reste dans l’emprise circulaire', () => {
    const s = scene(ctx, {});
    assert.ok(s.bati.length > 0);
    for (const b of s.bati) {
      for (const [x, y] of b.ring) {
        const dedans = Math.hypot(x, y) <= ctx.curR + 0.5;
        if (!dedans) assert.fail(`sommet hors emprise : ${x.toFixed(1)}, ${y.toFixed(1)}`);
      }
    }
  });

  test('le cartouche porte l’échelle, les coordonnées et l’avertissement', () => {
    const r = renderPlanche(ctx, { scale: 'auto', titre: 'El Khroub — gare', lieu: 'El Khroub' });
    assert.match(r.svg, /URBATRAME · MISE AU NET/);
    assert.match(r.svg, /1 : 5000 \(auto\)/);
    assert.match(r.svg, /36\.26420 N/);
    assert.match(r.svg, /fonds non officiels/);
    assert.match(r.svg, /A3 paysage/);
  });
});

describe('planche · parcelle', () => {
  const carre = [[-100, -100], [100, -100], [100, 100], [-100, 100]];

  test('la surface de la parcelle est calculée et affichée', () => {
    const r = renderPlanche(ctx, { scale: 'auto', parcelle: carre });
    assert.equal(Math.round(r.stats.parcelle), 40000);
    assert.match(r.svg, /40 000 m²/);
  });

  test('la parcelle n’apparaît que si elle est dessinée', () => {
    assert.equal(nombre(renderPlanche(ctx, {}).svg, /id="man-parcelle"/g), 0);
    assert.equal(nombre(renderPlanche(ctx, { parcelle: carre }).svg, /id="man-parcelle"/g), 1);
  });
});

describe('mise au net · statistiques', () => {
  test('les totaux sont cohérents avec la scène', () => {
    const s = statistiques(scene(ctx, {}));
    assert.ok(s.batiments > 100, `bâtiments ${s.batiments}`);
    assert.ok(s.empriseBatie > 0);
    assert.ok(s.voirie > 0);
    assert.ok(s.altitudes.min < s.altitudes.max);
    assert.ok(s.hauteurs > 0 && s.hauteurs <= s.batiments);
  });
});

describe('mise au net · export DXF', () => {
  const parcelle = [[-120, -90], [130, -95], [140, 110], [-115, 95]];

  test('le DXF est en mètres, sur les calques attendus, avec la parcelle', () => {
    const r = dxfMiseAuNet(ctx, { parcelle, couches: {} });
    assert.match(r.dxf, /AC1009/);                          // R12
    assert.match(r.dxf, /\$INSUNITS[\s\S]{0,12}6/);          // 6 = mètres
    for (const calque of ['BATI', 'VOIRIE', 'COURBES', 'PARCELLE']) {
      assert.ok(r.calques.includes(calque), `calque ${calque} absent (${r.calques.join(',')})`);
      assert.ok(r.dxf.includes(calque));
    }
    assert.match(r.dxf, new RegExp(`${Math.round(Math.abs(
      ((parcelle[0][0] * parcelle[1][1] - parcelle[1][0] * parcelle[0][1])
        + (parcelle[1][0] * parcelle[2][1] - parcelle[2][0] * parcelle[1][1])
        + (parcelle[2][0] * parcelle[3][1] - parcelle[3][0] * parcelle[2][1])
        + (parcelle[3][0] * parcelle[0][1] - parcelle[0][0] * parcelle[3][1])) / 2))} m2`));
  });

  test('les couches décochées ne sont pas écrites', () => {
    const r = dxfMiseAuNet(ctx, { couches: { bati: false, voirie: false }, parcelle: [] });
    assert.equal(r.calques.includes('BATI'), false);
    assert.ok(r.dxf.includes('COURBES'));
  });
});


/* ─────────────────────── v2 : lieu, import, vues, exports ─────────────────────── */

describe('mise au net · répertoire des localités', () => {
  const lieux = JSON.parse(fs.readFileSync(new URL('../public/data/communes-dz.json', import.meta.url), 'utf8')).lieux;

  test('le répertoire est là et couvre l’Algérie', () => {
    assert.ok(lieux.length > 5000, `${lieux.length} localités`);
    assert.ok(lieux.every(e => Number.isFinite(e[2]) && Math.abs(e[2]) <= 90));
    const wilayas = new Set(lieux.map(e => e[1]).filter(Boolean));
    assert.ok(wilayas.size >= 50, `${wilayas.size} wilayas`);
  });

  test('la recherche ignore accents, casse, apostrophes', () => {
    assert.equal(sansAccent('Aïn Témouchent'), 'ain temouchent');
    assert.equal(sansAccent('El M’Ghair'), 'el m ghair');
    const r1 = chercherLieux(lieux, 'bejaia');
    assert.ok(r1.length && /Béjaïa|Bejaia/.test(r1[0].nom), `premier : ${r1[0]?.nom}`);
    const r2 = chercherLieux(lieux, 'el khroub', 3);
    assert.equal(r2[0].nom, 'El Khroub');
    assert.equal(r2[0].wilaya, 'Constantine');
    assert.ok(Math.abs(r2[0].lat - 36.2633) < 0.01);
  });

  test('deux lettres au minimum, et un plafond de résultats', () => {
    assert.deepEqual(chercherLieux(lieux, 'e'), []);
    assert.ok(chercherLieux(lieux, 'a', 5).length <= 5);
    assert.ok(chercherLieux(lieux, 'el', 4).length <= 4);
  });

  test('un chef-lieu ou une grande ville passe devant un hameau homonyme', () => {
    const resultat = chercherLieux([
      ['Constantine', '', 0, 0, 0],
      ['Constantine', 'Constantine', 36.365, 6.6147, 448028, 1]
    ], 'constantine');
    assert.equal(resultat[0].population, 448028);
    assert.equal(resultat[0].chefLieu, true);
  });

  test('la localité la plus proche sert de nom après un clic', () => {
    const p = plusProche(lieux, 36.2642, 6.6969);
    assert.equal(p.nom, 'El Khroub');
    assert.ok(p.distance < 500, `${Math.round(p.distance)} m`);
  });
});

describe('mise au net · carte d’Algérie', () => {
  const carte = JSON.parse(fs.readFileSync(new URL('../public/data/carte-algerie.json', import.meta.url), 'utf8'));

  test('le contour est un chemin SVG fermé, dans le cadre', () => {
    assert.match(carte.path, /^M[\d.,\-L]+Z$/);
    assert.ok(carte.path.length > 2000, `${carte.path.length} caractères`);
    assert.ok(carte.w > 0 && carte.h > 0);
  });

  test('projeter puis inverser redonne le point de départ', () => {
    for (const [lat, lon] of [[36.2642, 6.6969], [19.5, 5.5], [35.7, -0.63]]) {
      const [x, y] = projeterSurCarte(carte, lat, lon);
      const retour = inverserSurCarte(carte, x, y);
      assert.ok(Math.abs(retour.lat - lat) < 0.001, `lat ${retour.lat} ≠ ${lat}`);
      assert.ok(Math.abs(retour.lon - lon) < 0.001, `lon ${retour.lon} ≠ ${lon}`);
    }
  });

  test('un point connu tombe dans le cadre de la carte', () => {
    const [x, y] = projeterSurCarte(carte, 36.2642, 6.6969);        // El Khroub, au nord-est
    assert.ok(x > carte.w * 0.4 && x <= carte.w && y > 0 && y < carte.h * 0.5);
  });
});

describe('mise au net · import de fichier', () => {
  const origine = { lat: 36.2642, lon: 6.6969 };

  test('un GeoJSON de parcelle devient une parcelle en mètres', () => {
    const geojson = JSON.stringify({
      type: 'Feature', properties: {},
      geometry: { type: 'Polygon', coordinates: [[
        [6.6960, 36.2630], [6.6975, 36.2630], [6.6975, 36.2640], [6.6960, 36.2640], [6.6960, 36.2630]
      ]] }
    });
    const r = lireGeoJSON(geojson, origine);
    assert.equal(r.ok, true);
    assert.equal(r.degres, true);
    assert.equal(r.parcelle.length, 4);                       // l'anneau fermé est rouvert
    assert.ok(Math.abs(r.aire - 14988) < 60, `aire ${Math.round(r.aire)} m²`);
    assert.ok(Math.abs(r.parcelle[0][0] - (-81)) < 3, `x ${r.parcelle[0][0]}`);
    assert.ok(Math.abs(r.parcelle[0][1] - (-134)) < 3, `y ${r.parcelle[0][1]}`);
  });

  test('plusieurs polygones : le plus grand est retenu, les autres comptés', () => {
    const carre = (lon, lat, cote) => [[lon, lat], [lon + cote, lat], [lon + cote, lat + cote], [lon, lat + cote], [lon, lat]];
    const geojson = JSON.stringify({ type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [carre(6.696, 36.263, 0.0003)] } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [carre(6.696, 36.263, 0.001)] } }
    ] });
    const r = lireGeoJSON(geojson, origine);
    assert.equal(r.ok, true);
    assert.ok(r.avertissements.some(a => /1 autre/.test(a)), r.avertissements.join(' ; '));
    assert.ok(r.aire > 8000);
  });

  test('un GeoJSON déjà en mètres n’est pas reprojeté', () => {
    /* un carré de 4 km : hors des bornes ±180/±90, donc ce sont des mètres */
    const geojson = JSON.stringify({ type: 'Polygon', coordinates: [[[-2000, -2000], [2000, -2000], [2000, 2000], [-2000, 2000]]] });
    assert.equal(estEnDegres([[-2000, 2000]]), false);
    const r = lireGeoJSON(geojson, origine);
    assert.equal(r.ok, true);
    assert.equal(r.degres, false);
    assert.ok(Math.abs(r.aire - 16000000) < 1, `aire ${r.aire}`);
  });

  test('un dessin très loin du site est signalé', () => {
    const geojson = JSON.stringify({ type: 'Point', coordinates: [3.0588, 36.7538] });   // Alger
    const r = lireGeoJSON(geojson, origine);
    assert.equal(r.ok, true);
    assert.ok(r.distance > 300000, `${Math.round(r.distance)} m`);
    assert.ok(r.avertissements.some(a => /recentrez/.test(a)));
  });

  test('un fichier illisible est refusé avec une raison', () => {
    assert.equal(lireGeoJSON('{ pas du json', origine).ok, false);
    assert.equal(lireGeoJSON('{"type":"FeatureCollection","features":[]}', origine).ok, false);
  });

  test('un projet enregistré se relit à l’identique', () => {
    const texte = ecrireProjet({
      site: { lat: 36.2642, lon: 6.6969, radius: 600, shape: 'circle', name: 'El Khroub' },
      options: { vue: 'coupe', style: 'nolli', paper: 'A3', orientation: 'paysage', scale: 'auto', axe: [[-500, 0], [500, 0]] },
      parcelle: [[-81, -134], [54, -134], [54, -22]]
    });
    const r = lireProjet(texte);
    assert.equal(r.ok, true);
    assert.equal(r.site.name, 'El Khroub');
    assert.equal(r.options.vue, 'coupe');
    assert.deepEqual(r.parcelle[0], [-81, -134]);
    assert.equal(lireProjet('{"format":"autre"}').ok, false);
  });

  test('un extrait Altiplan se charge sans réseau', () => {
    const extrait = JSON.stringify({
      site: { lat: 36.2642, lon: 6.6969, R: 600, name: 'El Khroub' },
      elements: [{ type: 'way', tags: { building: 'yes' }, geometry: [{ lat: 36.264, lon: 6.697 }, { lat: 36.265, lon: 6.697 }, { lat: 36.265, lon: 6.698 }] }],
      terrain: null
    });
    const r = lireExtrait(extrait);
    assert.equal(r.ok, true);
    assert.equal(r.elements.length, 1);
    assert.ok(r.avertissements.some(a => /sans relief/.test(a)));
    assert.equal(lireExtrait('{"rien":"ici"}').ok, false);
  });
});

describe('mise au net · maquette 3D', () => {
  const sc = scene(ctx, {});
  const modele = modeleDeScene(sc, ctx, {});

  test('chaque bâtiment donne des murs et un toit', () => {
    assert.equal(modele.stats.batiments, sc.bati.length);
    const murs = modele.faces.filter(f => f.type === 'mur');
    const toits = modele.faces.filter(f => f.type === 'toit');
    assert.equal(toits.length, modele.stats.batiments);
    assert.ok(murs.length >= modele.stats.batiments * 3);
    assert.ok(modele.stats.quadsSol > 0);
  });

  test('les hauteurs manquantes sont estimées et comptées', () => {
    assert.ok(modele.stats.estimees > 0);
    assert.equal(modele.stats.batiments - modele.stats.estimees,
      sc.bati.filter(b => b.h > 0).length);
    assert.ok(modele.hauteurReference >= 3 && modele.hauteurReference <= 30);
    assert.equal(hauteurDeReference([{ h: 0 }, { h: 0 }]), 9);
    assert.equal(hauteurDeReference([{ h: 4 }, { h: 12 }, { h: 20 }]), 12);
  });

  test('le mur monte bien de la hauteur demandée', () => {
    const b = modele.batiments.find(x => !x.estimee);
    assert.ok(b, 'aucun bâtiment avec hauteur taguée');
    assert.ok(Math.abs(b.h - Number(sc.bati[b.index].h)) < 1e-9);
    const murs = modele.faces.filter(f => f.type === 'mur' && f.id === b.index);
    const zs = murs.flatMap(f => f.pts.map(p => p[2]));
    assert.ok(Math.abs(Math.max(...zs) - Math.min(...zs) - b.h) < 1e-6);
  });

  test('l’altitude locale est interpolée dans la grille', () => {
    const R = ctx.curR;
    const auCentre = altitudeLocale({ grid: ctx.terrain.grid, n: ctx.terrain.grid.length }, 0, 0, R);
    assert.ok(auCentre > 500 && auCentre < 900, `${auCentre} m`);
    const hors = altitudeLocale({ grid: ctx.terrain.grid, n: ctx.terrain.grid.length }, 10 * R, 10 * R, R);
    assert.ok(Number.isFinite(hors));
  });

  test('la vue axonométrique trie le sol avant le bâti', () => {
    const vue = vueAxon(modele, {});
    assert.equal(vue.faces.length, modele.faces.length);
    const dernierSol = vue.faces.map(f => f.type).lastIndexOf('sol');
    const premierVolume = vue.faces.findIndex(f => f.type !== 'sol');
    assert.ok(dernierSol < premierVolume, `sol à ${dernierSol}, volume à ${premierVolume}`);
    assert.ok(vue.faces.every(f => f.lum >= 0 && f.lum <= 1));
    assert.ok(vue.bbox.x1 > vue.bbox.x0 && vue.bbox.y1 > vue.bbox.y0);
  });
});

describe('mise au net · vue axonométrique et coupe', () => {
  test('l’axonométrie produit une planche à l’échelle avec son cartouche', () => {
    const r = renderAxo(ctx, {});
    assert.equal(r.vue, 'axo');
    assert.ok(r.svg.includes('id="man-axon"'));
    assert.ok(r.svg.includes('id="man-cartouche"'));
    assert.ok(r.svg.includes('id="man-nord"'));
    assert.match(r.svg, /width="420mm"/);
    assert.ok(r.stats.estimees > 0);
    assert.ok(r.scale >= 500 && r.scale <= 10000);
  });

  test('l’axe par défaut traverse l’emprise d’ouest en est', () => {
    const axe = axeParDefaut(ctx, []);
    assert.equal(axe[0][1], 0);
    assert.ok(axe[1][0] > axe[0][0]);
    assert.ok(Math.abs(axe[1][0] - ctx.curR * 0.98) < 2, `${axe[1][0]} m`);
  });

  test('un point local se retraduit en latitude et longitude', () => {
    const [lat, lon] = localVersGeo(ctx, [0, 0]);
    assert.ok(Math.abs(lat - ctx.sLat) < 1e-9);
    assert.ok(Math.abs(lon - ctx.sLng) < 1e-9);
    const [lat2] = localVersGeo(ctx, [0, 100]);
    assert.ok(Math.abs(lat2 - ctx.sLat - 100 / 111320) < 1e-9);
  });

  test('la coupe donne un profil, du bâti traversé et une échelle', () => {
    const r = renderCoupe(ctx, { axe: axeParDefaut(ctx) });
    assert.equal(r.vue, 'coupe');
    assert.ok(r.longueur > 1000);
    assert.ok(r.stats.coupe.bati > 0, 'aucun bâtiment traversé');
    assert.ok(r.stats.coupe.zMax > r.stats.coupe.zMin);
    assert.ok(r.svg.includes('id="man-terrain"'));
    assert.ok(r.svg.includes('id="man-bati"'));
    assert.ok(r.svg.includes('id="man-locateur"'));
    assert.ok(r.exageration >= 1);
  });

  test('une coupe inclinée sur un axe imposé reste cohérente', () => {
    const r = renderCoupe(ctx, { axe: [[-300, -300], [300, 300]] });
    assert.ok(Math.abs(r.longueur - Math.hypot(600, 600)) < 15, `${Math.round(r.longueur)} m`);
    assert.ok(r.stats.coupe.bati >= 0);
  });

  test('renderPlanche aiguille sur la vue demandée', () => {
    assert.equal(renderPlanche(ctx, { vue: 'axo' }).vue, 'axo');
    assert.equal(renderPlanche(ctx, { vue: 'coupe' }).vue, 'coupe');
    assert.equal(renderPlanche(ctx, { vue: 'plan' }).vue, undefined);
    assert.ok(renderPlanche(ctx, { vue: 'plan' }).svg.includes('id="man-bati"'));
  });
});

describe('mise au net · exports 3D, BIM et SIG', () => {
  const modele = modeleDeScene(scene(ctx, {}), ctx, {});
  const parcelle = [[-120, -90], [130, -95], [140, 110], [-115, 95]];

  test('l’OBJ est un maillage indexé valide, en mètres', () => {
    const r = objMiseAuNet(ctx, modele);
    assert.ok(r.sommets > 1000 && r.faces > 1000);
    assert.match(r.obj, /^# UrbaTrame/m);
    assert.match(r.obj, /unites : metres/);
    const lignes = r.obj.split('\n');
    const nbSommets = lignes.filter(l => l.startsWith('v ')).length;
    assert.equal(nbSommets, r.sommets);
    for (const ligne of lignes.filter(l => l.startsWith('f '))) {
      for (const ref of ligne.split(' ').slice(1)) {
        const i = Number(ref.split('/')[0]);
        assert.ok(i >= 1 && i <= nbSommets, `indice ${i} hors bornes`);
      }
    }
    assert.ok(lignes.some(l => l === 'g TERRAIN'));
    assert.ok(lignes.some(l => l === 'g BATI'));
  });

  test('le STL est un solide ASCII complet', () => {
    const r = stlMiseAuNet(ctx, modele);
    assert.ok(r.facettes > 1000, `${r.facettes} facettes`);
    const lignes = r.stl.trim().split('\n');
    assert.match(lignes[0], /^solid /);
    assert.match(lignes[lignes.length - 1], /^endsolid /);
    assert.equal((r.stl.match(/outer loop/g) || []).length, r.facettes);
    assert.equal((r.stl.match(/endfacet/g) || []).length, r.facettes);
  });

  test('l’IFC est un STEP IFC4 complet et géoréférencé', () => {
    const r = ifcMiseAuNet(ctx, modele, { titre: 'Test', auteur: 'Atelier' });
    assert.match(r.ifc, /^ISO-10303-21;/);
    assert.match(r.ifc, /FILE_SCHEMA\(\('IFC4'\)\)/);
    assert.ok(r.ifc.trimEnd().endsWith('END-ISO-10303-21;'));
    assert.equal(r.constructions, modele.stats.batiments);
    for (const entite of ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY',
      'IFCRELAGGREGATES', 'IFCRELCONTAINEDINSPATIALSTRUCTURE', 'IFCEXTRUDEDAREASOLID',
      'IFCARBITRARYCLOSEDPROFILEDEF', 'IFCUNITASSIGNMENT', 'IFCSIUNIT']) {
      assert.ok(r.ifc.includes(entite), `${entite} absent`);
    }
    assert.equal((r.ifc.match(/IFCBUILDINGELEMENTPROXY/g) || []).length, r.constructions);
    const [latD, latM] = angleCompose(ctx.sLat);
    assert.equal(latD, Math.floor(ctx.sLat));
    assert.ok(latM >= 0 && latM < 60);
    /* chaque GUID fait 22 caractères et commence par 0-3 */
    const guids = [...r.ifc.matchAll(/IFC[A-Z0-9]+?\('([^']{22})'/g)].map(m => m[1]);
    assert.ok(guids.length > r.constructions);
    for (const g of guids) {
      assert.equal(g.length, 22);
      assert.match(g[0], /[0-3]/);
      assert.match(g, /^[0-9A-Za-z_$]{22}$/);
    }
  });

  test('les GUID sont stables d’un export à l’autre', () => {
    assert.equal(guidIfc('site|1'), guidIfc('site|1'));
    assert.notEqual(guidIfc('site|1'), guidIfc('site|2'));
  });

  test('le GeoJSON est en WGS84, avec bâti, parcelle et emprise', () => {
    const r = geojsonMiseAuNet(ctx, modele, { parcelle });
    const d = JSON.parse(r.geojson);
    assert.equal(d.type, 'FeatureCollection');
    assert.equal(r.objets, d.features.length);
    const types = new Set(d.features.map(f => f.properties.type));
    assert.ok(types.has('batiment') && types.has('parcelle') && types.has('emprise'));
    for (const f of d.features) {
      for (const [lon, lat] of f.geometry.coordinates[0]) {
        assert.ok(lon > -180 && lon < 180, `longitude ${lon}`);
        assert.ok(lat > -90 && lat < 90, `latitude ${lat}`);
      }
    }
    const batiment = d.features.find(f => f.properties.type === 'batiment');
    assert.ok(batiment.properties.hauteur_m > 0);
    assert.equal(typeof batiment.properties.hauteur_estimee, 'boolean');
    const p = d.features.find(f => f.properties.type === 'parcelle');
    assert.equal(p.properties.valide_juridiquement, false);
    assert.equal(p.properties.surface_m2, 49200);
  });

  test('le DXF de la coupe est un dessin coté sur ses propres calques', () => {
    const r = dxfCoupeMiseAuNet(ctx, { axe: axeParDefaut(ctx) });
    assert.ok(r.longueur > 1000);
    assert.ok(r.batiments > 0);
    assert.match(r.dxf, /AC1009/);
    for (const calque of ['TERRAIN', 'BATI', 'AXE']) assert.ok(r.dxf.includes(calque), calque);
  });
});
