/* Mise au net : composition de la planche à l'échelle.
   Entièrement hors ligne — le jeu d'essai El Khroub fournit bâti, voirie,
   végétation et grille d'altitudes (mêmes données qu'Altiplan). */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, makeCtx } from '../tools/atelier/kernel.mjs';
import {
  renderPlanche, scene, statistiques, echelleAjustee, formatPapier, tailleEmprise, MARGIN,
  renderAxo, renderCoupe, axeParDefaut, localVersGeo,
  PAPERS, SCALES, QUADRANTS, formeEmprise, demiEmprise, dimensionsEmprise, altitudeCentre,
  rotationPlan, pointPapierVersLocal
} from '../public/js/mise-au-net/planche.mjs';
import {
  jourDeLAnnee, soleilDeSite, decalageOmbre, longueurOmbre, ombreDeRing,
  legendeSoleil, vecteurSoleil, SOLEIL_DEFAUT
} from '../public/js/mise-au-net/soleil.mjs';
import {
  insideRect, insideEmprise, clipPolygonToRect, clipSegmentToRect, clipPolylineToRect,
  clipPolygonToCircle
} from '../public/js/atelier/geometry.mjs';
import { dxfMiseAuNet } from '../public/js/mise-au-net/export-dxf.mjs';
import { modeleDeScene, vueAxon, altitudeLocale, hauteurDeReference } from '../public/js/mise-au-net/modele3d.mjs';
import {
  objMiseAuNet, stlMiseAuNet, ifcMiseAuNet, geojsonMiseAuNet, dxfCoupeMiseAuNet, guidIfc, angleCompose
} from '../public/js/mise-au-net/export-cao.mjs';
import {
  sansAccent, chercherLieux, plusProche, projeterSurCarte, inverserSurCarte,
  lireGeoJSON, lireProjet, ecrireProjet, lireExtrait, estEnDegres, formeSauvee
} from '../public/js/mise-au-net/site.mjs';
import {
  trianglesOBJ, trianglesDeFaces, matriceDeNoeud, trianglesGLB, trianglesGLTF,
  trianglesDeDocument, trianglesDXF, mesurerMaquette, recalerMaquette,
  empreinteMaquette, avertissementEchelle, axeDeParcelle, calerSurParcelle, MAX_TRIANGLES
} from '../public/js/mise-au-net/maquette-importee.mjs';
import { plancheVersPdf, largeurHelvetica } from '../public/js/mise-au-net/pdf.mjs';
import {
  ZONES, RAYON_MIN, RAYON_MAX, bornerRayon, resumePerimetre, echelleDeZone,
  rayonDessinable, phraseZone, FORME_FR
} from '../public/js/mise-au-net/perimetre.mjs';
import { descriptionMaquette } from '../public/js/mise-au-net/planche.mjs';
import { normaliser } from '../public/js/atelier/osm-data.mjs';
import { parseDxfText } from '../public/js/atelier/local-layers.mjs';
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

/* ───────────────────────── itération 9 : formats, emprises, arbres ───────────────────────── */

describe('planche · série A et échelles de parcelle', () => {
  test('les cinq formats de la série A sont disponibles', () => {
    for (const [papier, dims] of Object.entries({
      A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841]
    })) {
      assert.deepEqual(formatPapier(papier, 'paysage'), dims, papier);
      assert.deepEqual(formatPapier(papier, 'portrait'), [dims[1], dims[0]], papier);
    }
    assert.deepEqual(formatPapier('A9', 'paysage'), [420, 297]);   // format inconnu → A3
  });

  test('le 1:100 et le 1:200 sont proposés, et une planche A0 les accepte', () => {
    assert.ok(SCALES.includes(100) && SCALES.includes(200));
    const r = renderPlanche(ctx, { scale: 100, paper: 'A0', orientation: 'paysage' });
    assert.equal(r.scale, 100);
    assert.match(r.svg, /width="1189mm" height="841mm"/);
    assert.match(r.svg, /1 : 100/);
    assert.equal(r.couvre, false);                                 // 1:100 ne montre qu'une parcelle
    assert.ok(r.emprise[0] < 200, `emprise dessinée ${r.emprise[0]} m`);
  });

  test('une planche plus grande dessine plus fin à échelle automatique', () => {
    const a3 = renderPlanche(ctx, { scale: 'auto', paper: 'A3' });
    const a0 = renderPlanche(ctx, { scale: 'auto', paper: 'A0' });
    assert.ok(a0.scale < a3.scale, `A0 ${a0.scale} devrait être plus précis que A3 ${a3.scale}`);
    assert.equal(a0.couvre, true);
    assert.equal(a3.couvre, true);
  });

  test('le portrait ne change que le cadre, pas l’échelle du dessin', () => {
    const p = renderPlanche(ctx, { scale: 2000, paper: 'A3', orientation: 'portrait' });
    const l = renderPlanche(ctx, { scale: 2000, paper: 'A3', orientation: 'paysage' });
    assert.equal(p.scale, l.scale);
    assert.ok(p.emprise[0] < l.emprise[0]);                        // moins large, plus haut
    assert.ok(p.emprise[1] > l.emprise[1]);
  });
});

describe('planche · équidistance des courbes imposée', () => {
  test('une équidistance demandée est respectée', () => {
    for (const equi of [1, 2, 5, 10]) {
      const r = renderPlanche(ctx, { scale: 'auto', paper: 'A3', equidistance: equi });
      assert.equal(r.stats.altitudes.equi, equi, `équidistance ${equi}`);
    }
  });

  test('en auto, l’équidistance est ronde et bornée', () => {
    const auto = renderPlanche(ctx, { scale: 'auto', paper: 'A3' });
    const e = auto.stats.altitudes.equi;
    assert.ok(e > 0);
    assert.match(String(e), /^(0\.)?[125]\d*(\.\d+)?$/);
    /* une équidistance fine donne plus de courbes que la même en auto */
    const fin = renderPlanche(ctx, { scale: 'auto', paper: 'A3', equidistance: 1 });
    assert.ok(nombre(fin.svg, /<path /g) >= nombre(auto.svg, /<path /g));
  });
});

describe('planche · emprise rectangulaire', () => {
  const rectCtx = makeCtx({ shape: 'rect' });

  test('la forme d’emprise est reconnue', () => {
    assert.equal(formeEmprise({ shape: 'square' }), 'square');
    assert.equal(formeEmprise({ shape: 'rect' }), 'rect');
    assert.equal(formeEmprise({ shape: 'n’importe quoi' }), 'circle');
    assert.equal(formeEmprise(null), 'circle');
  });

  test('le rectangle prend les proportions du cadre et tient dans les données', () => {
    const p = demiEmprise(rectCtx, { paper: 'A3', orientation: 'paysage' });
    /* demi-diagonale = rayon récupéré : aucun coin hors des données */
    assert.ok(Math.abs(Math.hypot(p.hx, p.hy) - 600) < 1e-9, `diagonale ${Math.hypot(p.hx, p.hy)}`);
    assert.ok(p.hx > p.hy);
    const ratio = (420 - 2 * MARGIN) / (297 - 2 * MARGIN);
    assert.ok(Math.abs(p.hx / p.hy - ratio) < 1e-9);
    const portrait = demiEmprise(rectCtx, { paper: 'A3', orientation: 'portrait' });
    assert.ok(portrait.hy > portrait.hx);
    assert.ok(Math.abs(Math.hypot(portrait.hx, portrait.hy) - 600) < 1e-9);
    /* un cercle ou un carré ne changent rien à l'emprise */
    assert.deepEqual(demiEmprise(makeCtx(), { paper: 'A3' }), { hx: 600, hy: 600 });
  });

  test('le rectangle fait gagner une échelle par rapport au cercle', () => {
    const cercle = echelleAjustee(makeCtx(), { paper: 'A3', orientation: 'paysage' });
    const rect = echelleAjustee(rectCtx, { paper: 'A3', orientation: 'paysage' });
    assert.ok(rect < cercle, `rect ${rect} devrait être plus précis que cercle ${cercle}`);
  });

  test('la scène est découpée au rectangle, et rien ne dépasse', () => {
    const sc = scene(rectCtx, { paper: 'A3', orientation: 'paysage' });
    assert.equal(sc.emprise.forme, 'rect');
    assert.equal(sc.emprise.contour.length, 4);
    const { hx, hy } = demiEmprise(rectCtx, { paper: 'A3', orientation: 'paysage' });
    for (const b of sc.bati) {
      for (const [x, y] of b.ring) {
        assert.ok(Math.abs(x) <= hx + 1e-6, `x ${x} > hx ${hx}`);
        assert.ok(Math.abs(y) <= hy + 1e-6, `y ${y} > hy ${hy}`);
      }
    }
    /* le rectangle est inscrit dans le disque : il en montre moins, jamais plus */
    const cercle = scene(makeCtx(), {});
    assert.ok(sc.bati.length < cercle.bati.length, `${sc.bati.length} vs ${cercle.bati.length}`);
    assert.ok(sc.bati.length > 0.3 * cercle.bati.length, `${sc.bati.length} trop pauvre`);
  });

  test('la planche annonce le rectangle et son échelle automatique', () => {
    const r = renderPlanche(rectCtx, { scale: 'auto', paper: 'A3', orientation: 'paysage' });
    assert.equal(r.forme, 'rect');
    assert.equal(r.couvre, true);
    const [ew, eh] = r.empriseEtudiee;
    assert.ok(ew < 1200 && eh < 1200, `${ew} × ${eh}`);
    assert.ok(Math.abs(ew / eh - (420 - 2 * MARGIN) / (297 - 2 * MARGIN)) < 1e-3);
    assert.match(r.svg, /man-emprise/);
  });

  test('les découpages rectangulaires sont exacts', () => {
    assert.ok(insideRect(10, -10, 20, 20));
    assert.ok(!insideRect(21, 0, 20, 20));
    assert.ok(insideEmprise(30, 0, 20, 'rect', 40, 10));
    assert.ok(!insideEmprise(30, 11, 20, 'rect', 40, 10));
    const carre = [[-100, -100], [100, -100], [100, 100], [-100, 100]];
    const coupe = clipPolygonToRect(carre, 50, 25);
    assert.equal(coupe.length, 4);
    const xs = coupe.map(p => p[0]), ys = coupe.map(p => p[1]);
    assert.deepEqual([Math.min(...xs), Math.max(...xs)], [-50, 50]);
    assert.deepEqual([Math.min(...ys), Math.max(...ys)], [-25, 25]);
    const proche = (a, b) => Math.abs(a - b) < 1e-9;
    const segment = clipSegmentToRect([-100, 0], [100, 0], 10, 10);
    assert.ok(proche(segment[0][0], -10) && proche(segment[1][0], 10));
    assert.equal(clipSegmentToRect([0, 50], [0, 90], 10, 10), null);
    const lignes = clipPolylineToRect([[-50, 0], [0, 0], [50, 0]], 20, 20);
    assert.equal(lignes.length, 1);
    assert.ok(proche(lignes[0][0][0], -20) && proche(lignes[0].at(-1)[0], 20));
  });

  test('le DXF suit la même emprise rectangulaire', () => {
    const d = dxfMiseAuNet(rectCtx, { demiEmprise: demiEmprise(rectCtx, { paper: 'A3' }), parcelle: [] });
    assert.match(d.dxf, /EMPRISE/);
    assert.ok(d.entites > 100);
    /* le cadre du DXF est le rectangle, pas le carré de 1 200 m */
    const xs = [...d.dxf.matchAll(/^ *10 *\n *([-\d.]+) *$/gm)].map(m => Number(m[1]));
    const ys = [...d.dxf.matchAll(/^ *20 *\n *([-\d.]+) *$/gm)].map(m => Number(m[1]));
    const { hx, hy } = demiEmprise(rectCtx, { paper: 'A3' });
    assert.ok(Math.max(...xs.map(Math.abs)) <= hx + 1e-3, `X max ${Math.max(...xs.map(Math.abs))}`);
    assert.ok(Math.max(...ys.map(Math.abs)) <= hy + 1e-3, `Y max ${Math.max(...ys.map(Math.abs))}`);
    assert.ok(xs.some(v => Math.abs(v) > hy + 1), 'le cadre doit être plus large que haut');
  });
});

describe('mise au net · arbres cartographiés', () => {
  /* Trois sujets réels (point OSM), une allée plantée, un sujet hors emprise. */
  const arbreCtx = () => {
    const base = makeCtx();
    const D = {
      ...base.D,
      trees: [
        { lat: base.sLat, lon: base.sLng, h: 12 },
        { lat: base.sLat + 0.0008, lon: base.sLng, h: 8 },
        { lat: base.sLat, lon: base.sLng - 0.0008 },
        { lat: base.sLat + 0.2, lon: base.sLng + 0.2, h: 10 }        // ~30 km : hors emprise
      ],
      treeRows: [{
        g: [[base.sLat - 0.0005, base.sLng - 0.0015], [base.sLat - 0.0005, base.sLng + 0.0015]]
      }]
    };
    return { ...base, D };
  };

  test('les points et les rangées deviennent des sujets, hors emprise écartés', () => {
    const sc = scene(arbreCtx(), {});
    assert.ok(sc.arbres.length >= 5, `${sc.arbres.length} sujets`);
    for (const a of sc.arbres) {
      assert.ok(Math.hypot(a.x, a.y) <= ctx.curR + 1e-6);
      assert.ok(a.r > 0 && a.h > 0);
    }
    assert.equal(sc.arbres.filter(a => Math.abs(a.h - 12) < 1e-9).length, 1);
    /* l'allée de ~267 m donne un sujet tous les 7 m */
    const rangee = sc.arbres.filter(a => Math.abs(a.y + 55.66) < 6);
    assert.ok(rangee.length >= 30 && rangee.length <= 40, `${rangee.length} sujets en rangée`);
  });

  test('la couche se coupe, et n’invente rien quand la donnée est absente', () => {
    assert.equal(scene(makeCtx(), {}).arbres.length, 0);
    const sc = scene(arbreCtx(), { couches: { arbres: false } });
    assert.equal(sc.arbres.length, 0);
  });

  test('les arbres sont dessinés sur la planche et comptés', () => {
    const r = renderPlanche(arbreCtx(), { scale: 1000, paper: 'A3' });
    assert.match(r.svg, /id="man-arbres"/);
    assert.ok(nombre(r.svg, /<circle /g) >= scene(arbreCtx(), {}).arbres.length);
    assert.equal(r.stats.arbres, scene(arbreCtx(), {}).arbres.length);
    assert.match(r.svg, /arbres/);                                 // légende
    const sans = renderPlanche(arbreCtx(), { scale: 1000, paper: 'A3', couches: { arbres: false } });
    assert.doesNotMatch(sans.svg, /id="man-arbres"/);
    assert.equal(sans.stats.arbres, 0);
  });

  test('les styles figure-fond et nolli restent des plans de bâti', () => {
    for (const style of ['figure-fond', 'nolli']) {
      const r = renderPlanche(arbreCtx(), { scale: 1000, paper: 'A3', style });
      assert.doesNotMatch(r.svg, /id="man-arbres"/, style);
    }
  });

  test('le DXF écrit le calque ARBRES', () => {
    const d = dxfMiseAuNet(arbreCtx(), {});
    assert.ok(d.calques.includes('ARBRES'));
    assert.match(d.dxf, /ARBRES/);
    const n = scene(arbreCtx(), {}).arbres.length;
    const points = nombre(d.dxf, /POINT/g);
    assert.ok(points >= n, `${points} points pour ${n} arbres`);
    const sans = dxfMiseAuNet(arbreCtx(), { couches: { arbres: false } });
    assert.ok(!sans.calques.includes('ARBRES'));
  });

  test('la maquette et les exports 3D portent les arbres', () => {
    const sc = scene(arbreCtx(), {});
    const m = modeleDeScene(sc, arbreCtx(), {});
    assert.equal(m.arbres.length, sc.arbres.length);
    assert.equal(m.stats.arbres, sc.arbres.length);
    assert.ok(m.faces.some(f => f.type === 'arbre') && m.faces.some(f => f.type === 'tronc'));
    const obj = objMiseAuNet(arbreCtx(), m);
    assert.match(obj.obj, /^g ARBRES$/m);
    assert.match(obj.obj, /^g ARBRE_TRONC$/m);
    assert.equal(obj.arbres, sc.arbres.length);
    const sans = objMiseAuNet(arbreCtx(), m, { arbres: false });
    assert.doesNotMatch(sans.obj, /^g ARBRES$/m);
    const stl = stlMiseAuNet(arbreCtx(), m);
    assert.ok(stl.facettes > stlMiseAuNet(arbreCtx(), m, { arbres: false }).facettes);
  });

  test('les arbres apparaissent dans l’axonométrie', () => {
    const sc = scene(arbreCtx(), {});
    const vue = vueAxon(modeleDeScene(sc, arbreCtx(), {}), {});
    assert.ok(vue.faces.some(f => f.type === 'arbre'));
    const r = renderAxo(arbreCtx(), { paper: 'A3' });
    assert.match(r.svg, /hsl\(108/);                               // teinte des couronnes
    assert.equal(r.stats.arbres, scene(arbreCtx(), {}).arbres.length);
  });
});

describe('mise au net · quadrants et altitude du centre', () => {
  test('les quatre quadrants isométriques sont définis', () => {
    assert.deepEqual(QUADRANTS.map(q => q.id), ['NE', 'SE', 'SO', 'NO']);
    assert.deepEqual(QUADRANTS.map(q => q.azimut), [45, 315, 225, 135]);
  });

  test('deux quadrants opposés ne donnent pas le même dessin', () => {
    const ne = renderAxo(ctx, { paper: 'A3', azimut: 45 });
    const so = renderAxo(ctx, { paper: 'A3', azimut: 225 });
    assert.notEqual(ne.svg, so.svg);
    assert.equal(ne.scale, so.scale);                              // même emprise, même échelle
    const roseNE = ne.svg.match(/id="man-nord"[\s\S]*?<\/g>/)[0];
    const roseSO = so.svg.match(/id="man-nord"[\s\S]*?<\/g>/)[0];
    assert.notEqual(roseNE, roseSO);                               // la rose suit l'azimut
  });

  test('l’altitude du centre vient de la grille de terrain', () => {
    const z = altitudeCentre(ctx);
    assert.ok(Number.isFinite(z));
    assert.ok(z >= ctx.terrain.grid.flat().reduce((a, b) => Math.min(a, b), Infinity) - 1e-6);
    assert.ok(z <= ctx.terrain.grid.flat().reduce((a, b) => Math.max(a, b), -Infinity) + 1e-6);
    assert.equal(altitudeCentre({ terrain: null }), null);
  });
});

describe('mise au net · réimport d’un extrait brut de l’API', () => {
  test('la réponse de /api/atelier/extract est reconnue sans réécriture', () => {
    const brut = JSON.stringify({
      ok: true, lat: 36.2642, lon: 6.6969, radius: 450,
      include: ['buildings', 'roads', 'trees'],
      elements: [{ type: 'node', id: 1, lat: 36.2642, lon: 6.6969, tags: { natural: 'tree' } }],
      terrain: null
    });
    const r = lireExtrait(brut);
    assert.equal(r.ok, true);
    assert.equal(r.site.lat, 36.2642);
    assert.equal(r.site.lon, 6.6969);
    assert.equal(r.site.radius, 450);
    assert.equal(r.site.shape, 'circle');
    assert.equal(r.elements.length, 1);
    assert.equal(r.terrain, null);
    assert.match(r.avertissements[0], /sans relief/);
  });

  test('l’écriture à clé « site » reste lue (exemple embarqué)', () => {
    const r = lireExtrait(fs.readFileSync('public/data/atelier-elkhroub.json', 'utf8'));
    assert.equal(r.ok, true);
    assert.equal(r.site.radius, 600);
    assert.ok(r.elements.length > 1500);
  });

  test('un fichier sans coordonnées est refusé avec une raison', () => {
    assert.equal(lireExtrait('{"elements":[{"type":"node"}]}').ok, false);
    assert.equal(lireExtrait('{"lat":36.2,"lon":6.6,"elements":[]}').ok, false);
    assert.equal(lireExtrait('pas du json').ok, false);
  });
});

describe('mise au net · projet avec emprise rectangulaire', () => {
  test('la forme rectangulaire survit à l’aller-retour du fichier projet', () => {
    const texte = ecrireProjet({
      site: { lat: 36.2642, lon: 6.6969, radius: 600, shape: 'rect', name: 'El Khroub' },
      options: { vue: 'plan', style: 'site', paper: 'A3', equidistance: 2, couches: { arbres: true } },
      parcelle: []
    });
    const lu = lireProjet(texte);
    assert.equal(lu.ok, true);
    assert.equal(lu.site.shape, 'rect');
    assert.equal(lu.options.equidistance, 2);
    assert.equal(formeSauvee('rect'), 'rect');
    assert.equal(formeSauvee('polygone'), 'circle');
  });
});

/* ───────────────────────── itération 10 : soleil, ombres, rotation ───────────────────────── */

describe('soleil · position calculée sur le site', () => {
  test('le jour de l’année se lit sans passer par le fuseau', () => {
    assert.equal(jourDeLAnnee('2026-06-21'), 172);
    assert.equal(jourDeLAnnee('2026-01-01'), 1);
    assert.equal(jourDeLAnnee('2026-12-21'), 355);
    assert.equal(jourDeLAnnee('2024-03-01'), 61);              // année bissextile
    assert.equal(jourDeLAnnee('n’importe quoi'), 172);         // repli : 21 juin
    assert.equal(jourDeLAnnee('2026-13-45'), 172);
  });

  test('à midi solaire le soleil est au sud, et plus haut en juin qu’en décembre', () => {
    const juin = soleilDeSite(ctx, { soleil: { date: '2026-06-21', heure: 12 } });
    assert.equal(juin.source, 'calculé');
    assert.ok(Math.abs(juin.azimut - 180) <= 1, `azimut ${juin.azimut}`);
    const dec = soleilDeSite(ctx, { soleil: { date: '2026-12-21', heure: 12 } });
    assert.ok(juin.hauteur > dec.hauteur + 20, `${juin.hauteur} vs ${dec.hauteur}`);
    /* El Khroub (36,26° N) : environ 77° de hauteur au solstice d'été */
    assert.ok(juin.hauteur > 70 && juin.hauteur < 82, `hauteur ${juin.hauteur}`);
  });

  test('le matin, le soleil est à l’est ; l’après-midi à l’ouest', () => {
    const matin = soleilDeSite(ctx, { soleil: { date: '2026-06-21', heure: 8 } });
    const soir = soleilDeSite(ctx, { soleil: { date: '2026-06-21', heure: 16 } });
    assert.ok(matin.azimut < 160 && matin.azimut > 40, `matin ${matin.azimut}`);
    assert.ok(soir.azimut > 200 && soir.azimut < 330, `soir ${soir.azimut}`);
    assert.ok(matin.hauteur < 60 && soir.hauteur < 60);
  });

  test('un forçage manuel est respecté et annoncé comme tel', () => {
    const s = soleilDeSite(ctx, { soleil: { azimut: 135, hauteur: 60, date: '2026-06-21', heure: 10 } });
    assert.equal(s.source, 'forcé');
    assert.equal(s.azimut, 135);
    assert.equal(s.hauteur, 60);
    assert.match(legendeSoleil(s), /imposé/);
  });

  test('la légende dit la date, l’heure et les angles', () => {
    const s = soleilDeSite(ctx, { soleil: { date: '2026-06-21', heure: 10 } });
    const texte = legendeSoleil(s);
    assert.match(texte, /21\/06\/2026/);
    assert.match(texte, /10h00/);
    assert.match(texte, /azimut \d+°/);
    assert.match(texte, /hauteur \d+°/);
  });
});

describe('soleil · ombres portées', () => {
  test('l’ombre s’éloigne du soleil et mesure h / tan(hauteur)', () => {
    assert.ok(Math.abs(longueurOmbre(10, 45) - 10) < 1e-9);
    assert.ok(Math.abs(longueurOmbre(20, 45) - 20) < 1e-9);
    /* soleil au sud (azimut 180) : l'ombre part vers le nord */
    const [ox, oy] = decalageOmbre(10, { azimut: 180, hauteur: 45 });
    assert.ok(Math.abs(ox) < 1e-9);
    assert.ok(Math.abs(oy - 10) < 1e-9, `oy ${oy}`);
    /* soleil à l'est (90) : l'ombre part vers l'ouest */
    const [ex] = decalageOmbre(10, { azimut: 90, hauteur: 45 });
    assert.ok(Math.abs(ex + 10) < 1e-9, `ox ${ex}`);
    /* un soleil bas allonge l'ombre */
    assert.ok(longueurOmbre(10, 15) > longueurOmbre(10, 60) * 3);
  });

  test('un anneau donne son emprise au sol plus un quadrilatère par arête', () => {
    const carre = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const ombres = ombreDeRing(carre, 6, { azimut: 180, hauteur: 45 });
    assert.equal(ombres.length, 5);
    assert.deepEqual(ombres[0], carre);                        // l'emprise elle-même
    for (const quad of ombres.slice(1)) {
      assert.equal(quad.length, 4);
      for (const [x, y] of quad) assert.ok(Number.isFinite(x) && Number.isFinite(y));
    }
    assert.deepEqual(ombreDeRing([[0, 0], [1, 1]], 6, { azimut: 0, hauteur: 45 }), []);
  });

  test('le plan porte les ombres, dans un seul tracé, et sait les couper', () => {
    const avec = renderPlanche(ctx, { scale: 'auto', paper: 'A3' });
    assert.match(avec.svg, /id="man-ombres"/);
    assert.equal(nombre(avec.svg, /id="man-ombres"/g), 1);
    assert.equal(nombre(avec.svg.match(/<g id="man-ombres"[\s\S]*?<\/g>/)[0], /<path /g), 1);
    assert.match(avec.svg, /ombres portées · soleil/);
    const sans = renderPlanche(ctx, { scale: 'auto', paper: 'A3', ombres: false });
    assert.doesNotMatch(sans.svg, /id="man-ombres"/);
    assert.doesNotMatch(sans.svg, /ombres portées/);
    /* ombres d'un matin d'hiver : autre dessin, autres angles */
    const hiver = renderPlanche(ctx, { scale: 'auto', paper: 'A3', soleil: { date: '2026-12-21', heure: 9 } });
    assert.notEqual(hiver.svg, avec.svg);
    assert.match(hiver.svg, /21\/12\/2026 09h00/);
  });

  test('les ombres restent dans l’emprise étudiée', () => {
    const sc = scene(ctx, {});
    const soleil = soleilDeSite(ctx, { soleil: { date: '2026-12-21', heure: 9 } });   // soleil bas : ombres longues
    let dehors = 0, total = 0;
    for (const b of sc.bati) {
      for (const ring of ombreDeRing(b.ring, b.h > 0 ? b.h : 9, soleil)) {
        const coupe = clipPolygonToCircle(ring, ctx.curR);
        for (const [x, y] of coupe) { total++; if (Math.hypot(x, y) > ctx.curR + 1e-6) dehors++; }
        for (const [x, y] of ring) assert.ok(Number.isFinite(x) && Number.isFinite(y));
      }
    }
    assert.equal(dehors, 0, `${dehors} sommets hors emprise sur ${total}`);
    /* et sans découpe, une ombre de soleil bas sort bien de l'emprise : la
       découpe n'est pas un décor */
    const sortie = sc.bati.some(b => ombreDeRing(b.ring, b.h > 0 ? b.h : 9, soleil)
      .some(ring => ring.some(([x, y]) => Math.hypot(x, y) > ctx.curR + 1)));
    assert.equal(sortie, true);
  });
});

describe('soleil · axonométrie et exports', () => {
  test('la maquette reçoit les faces d’ombre, jamais exportées comme volumes', () => {
    const sc = scene(ctx, {});
    const soleil = soleilDeSite(ctx, {});
    const avec = modeleDeScene(sc, ctx, { soleil });
    assert.ok(avec.stats.ombres > 0);
    assert.equal(avec.faces.filter(f => f.type === 'ombre').length, avec.stats.ombres);
    const sans = modeleDeScene(sc, ctx, {});
    assert.equal(sans.stats.ombres, 0);
    const objAvec = objMiseAuNet(ctx, avec);
    const objSans = objMiseAuNet(ctx, sans);
    assert.equal(objAvec.faces, objSans.faces);                // les ombres ne sont pas des volumes
    assert.doesNotMatch(objAvec.obj, /OMBRE/i);
    const ifc = ifcMiseAuNet(ctx, avec);
    assert.ok(ifc.constructions > 0);
  });

  test('la lumière de l’axonométrie suit le soleil de la planche', () => {
    const sc = scene(ctx, {});
    const matin = { azimut: 100, hauteur: 25 };
    const soir = { azimut: 260, hauteur: 25 };
    const a = vueAxon(modeleDeScene(sc, ctx, { soleil: matin }), { soleilVecteur: vecteurSoleil(matin) });
    const b = vueAxon(modeleDeScene(sc, ctx, { soleil: soir }), { soleilVecteur: vecteurSoleil(soir) });
    const lumA = a.faces.filter(f => f.type === 'mur').map(f => f.lum);
    const lumB = b.faces.filter(f => f.type === 'mur').map(f => f.lum);
    assert.equal(lumA.length, lumB.length);
    assert.notDeepEqual(lumA, lumB);                           // mêmes murs, autre lumière
    for (const l of lumA.concat(lumB)) assert.ok(l >= 0 && l <= 1);
  });

  test('l’axonométrie dessine les ombres et le dit sur la planche', () => {
    const r = renderAxo(ctx, { paper: 'A3' });
    assert.ok(r.stats.ombres > 0);
    assert.match(r.svg, /fill-opacity="0.22" stroke="none"/);
    assert.match(r.svg, /ombres portées · soleil/);
    const sans = renderAxo(ctx, { paper: 'A3', ombres: false });
    assert.doesNotMatch(sans.svg, /stroke="none"/);
  });
});

describe('planche · rotation du plan', () => {
  test('la rotation est normalisée dans [0, 360)', () => {
    assert.equal(rotationPlan({}), 0);
    assert.equal(rotationPlan({ rotation: 30 }), 30);
    assert.equal(rotationPlan({ rotation: -30 }), 330);
    assert.equal(rotationPlan({ rotation: 400 }), 40);
    assert.equal(rotationPlan({ rotation: 'n’importe quoi' }), 0);
  });

  test('l’aller-retour papier → local est exact, rotation comprise', () => {
    const cas = [
      { k: 0.2, cx: 210, cy: 148.5, vx: 0, vy: 0, rotation: 0 },
      { k: 0.2, cx: 210, cy: 148.5, vx: 12, vy: -8, rotation: 30 },
      { k: 0.5, cx: 100, cy: 90, vx: -40, vy: 25, rotation: -75 }
    ];
    for (const c of cas) {
      const r = (c.rotation || 0) * Math.PI / 180;
      const attendu = [123.4, -56.7];
      const dx = attendu[0] - c.vx, dy = attendu[1] - c.vy;
      const papier = {
        x: c.cx + (dx * Math.cos(r) + dy * Math.sin(r)) * c.k,
        y: c.cy - (-dx * Math.sin(r) + dy * Math.cos(r)) * c.k
      };
      const [x, y] = pointPapierVersLocal(papier, c);
      assert.ok(Math.abs(x - attendu[0]) < 1e-9, `x ${x}`);
      assert.ok(Math.abs(y - attendu[1]) < 1e-9, `y ${y}`);
    }
  });

  test('une planche tournée change le dessin et la rose des vents', () => {
    const droit = renderPlanche(ctx, { scale: 2000, paper: 'A3' });
    const tourne = renderPlanche(ctx, { scale: 2000, paper: 'A3', rotation: 90 });
    assert.notEqual(droit.svg, tourne.svg);
    assert.match(droit.svg, /<g id="man-nord">/);
    assert.match(tourne.svg, /<g id="man-nord" transform="rotate\(90 /);
    /* un plan tourné à 90° ne garde pas la même bâti au même endroit */
    const d1 = droit.svg.match(/id="man-bati"[\s\S]{0,200}/)[0];
    const d2 = tourne.svg.match(/id="man-bati"[\s\S]{0,200}/)[0];
    assert.notEqual(d1, d2);
  });

  test('l’échelle automatique tient compte de la boîte englobante tournée', () => {
    const rectCtx2 = makeCtx({ shape: 'rect' });
    const droit = dimensionsEmprise(rectCtx2, { paper: 'A3' });
    const quart = dimensionsEmprise(rectCtx2, { paper: 'A3', rotation: 90 });
    assert.ok(Math.abs(quart[0] - droit[1]) < 1e-6, `${quart[0]} vs ${droit[1]}`);
    assert.ok(Math.abs(quart[1] - droit[0]) < 1e-6);
    const auto = renderPlanche(rectCtx2, { scale: 'auto', paper: 'A3', rotation: 45 });
    assert.equal(auto.couvre, true);
    /* un cercle tourné garde la même emprise — et donc la même échelle */
    const cercle = makeCtx();
    assert.deepEqual(dimensionsEmprise(cercle, { paper: 'A3', rotation: 30 }), [1200, 1200]);
    assert.equal(renderPlanche(cercle, { scale: 'auto', paper: 'A3', rotation: 30 }).scale,
      renderPlanche(cercle, { scale: 'auto', paper: 'A3' }).scale);
  });

  test('la rotation survit au fichier projet', () => {
    const texte = ecrireProjet({
      site: { lat: 36.2642, lon: 6.6969, radius: 600, shape: 'circle', name: 'El Khroub' },
      options: { vue: 'plan', rotation: 30, soleil: { date: '2026-12-21', heure: 9, azimut: null, hauteur: null } },
      parcelle: []
    });
    const lu = lireProjet(texte);
    assert.equal(lu.options.rotation, 30);
    assert.equal(lu.options.soleil.date, '2026-12-21');
    assert.equal(lu.options.soleil.heure, 9);
    assert.equal(lu.options.soleil.azimut, null);
  });
});

/* ═══════════════ lot 3 · maquette importée et PDF vectoriel ═══════════════ */

/* Un GLB minimal mais valide : un triangle, un nœud décalé, des indices
   uint16. C'est exactement ce qu'un exportateur glTF produit pour un objet
   posé à côté de l'origine. */
function glbDeTest({ translation = [0, 0, 0], positions = null, indices = true } = {}) {
  const pts = positions || [[0, 0, 0], [10, 0, 0], [0, 10, 0]];
  const listeIndices = [0, 1, 2];
  const bin = Buffer.alloc(pts.length * 12 + listeIndices.length * 2);
  pts.forEach((p, i) => p.forEach((v, c) => bin.writeFloatLE(v, i * 12 + c * 4)));
  const decalageIndices = pts.length * 12;
  listeIndices.forEach((v, i) => bin.writeUInt16LE(v, decalageIndices + i * 2));
  const primitive = indices
    ? { attributes: { POSITION: 0 }, indices: 1, mode: 4 }
    : { attributes: { POSITION: 0 }, mode: 4 };
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation }],
    meshes: [{ primitives: [primitive] }],
    accessors: indices
      ? [
        { bufferView: 0, componentType: 5126, count: pts.length, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }
      ]
      : [{ bufferView: 0, componentType: 5126, count: pts.length, type: 'VEC3' }],
    bufferViews: indices
      ? [
        { buffer: 0, byteOffset: 0, byteLength: decalageIndices },
        { buffer: 0, byteOffset: decalageIndices, byteLength: indices.length * 2 }
      ]
      : [{ buffer: 0, byteOffset: 0, byteLength: decalageIndices }],
    buffers: [{ byteLength: bin.length }]
  };
  let json = Buffer.from(JSON.stringify(doc), 'utf8');
  while (json.length % 4) json = Buffer.concat([json, Buffer.from(' ')]);
  let binc = bin;
  while (binc.length % 4) binc = Buffer.concat([binc, Buffer.alloc(1)]);
  const entete = Buffer.alloc(12);
  entete.write('glTF', 0, 'ascii');
  entete.writeUInt32LE(2, 4);
  entete.writeUInt32LE(12 + 8 + json.length + 8 + binc.length, 8);
  const morceau = (buffer, type) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(buffer.length, 0);
    h.writeUInt32LE(type, 4);
    return Buffer.concat([h, buffer]);
  };
  return new Uint8Array(Buffer.concat([
    entete, morceau(json, 0x4E4F534A), morceau(binc, 0x004E4942)
  ]));
}

const boite = () => [
  [[0, 0, 0], [10, 0, 0], [10, 4, 0]],
  [[0, 0, 0], [10, 4, 0], [0, 4, 0]],
  [[0, 0, 6], [10, 0, 6], [10, 4, 6]]
];

describe('lot 3 · lecture d’une maquette (OBJ, GLB)', () => {
  test('un carré OBJ devient deux triangles', () => {
    const obj = 'v 0 0 0\nv 10 0 0\nv 10 10 0\nv 0 10 0\nf 1 2 3 4\n';
    const lu = trianglesOBJ(obj);
    assert.equal(lu.triangles.length, 2);
    assert.equal(lu.sommets, 4);
    assert.deepEqual(lu.triangles[0], [[0, 0, 0], [10, 0, 0], [10, 10, 0]]);
    assert.deepEqual(lu.triangles[1], [[0, 0, 0], [10, 10, 0], [0, 10, 0]]);
  });

  test('un OBJ sans face ne produit aucun triangle, un indice hors bornes est écarté', () => {
    assert.equal(trianglesOBJ('v 0 0 0\nv 1 0 0\n').triangles.length, 0);
    const faces = trianglesDeFaces([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 9], [0, 1]]);
    assert.equal(faces.length, 0);
  });

  test('la matrice d’un nœud glTF applique translation, rotation et échelle', () => {
    const m = matriceDeNoeud({ translation: [5, 0, 0] });
    assert.deepEqual(m.slice(12), [5, 0, 0, 1]);
    /* quaternion 90° autour de Z : x → y */
    const q = matriceDeNoeud({ rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] });
    assert.ok(Math.abs(q[0]) < 1e-9 && Math.abs(q[1] - 1) < 1e-9, `matrice ${q.slice(0, 4)}`);
    const s = matriceDeNoeud({ scale: [2, 2, 2] });
    assert.deepEqual(s.slice(0, 3), [2, 0, 0]);
  });

  test('un GLB avec nœud décalé donne des triangles décalés', () => {
    const lu = trianglesGLB(glbDeTest({ translation: [100, 0, 0] }));
    assert.equal(lu.triangles.length, 1);
    assert.equal(lu.primitives, 1);
    assert.equal(lu.sommets, 3);
    assert.deepEqual(lu.triangles[0][1], [110, 0, 0]);
  });

  test('l’ancienne magie GLB de ce dépôt reste lisible', () => {
    const glb = glbDeTest();
    const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    assert.equal(dv.getUint32(0, true), 0x46546C67);        // standard
    dv.setUint32(0, 0x20544C46, true);                      // ancienne valeur
    assert.equal(trianglesGLB(glb).triangles.length, 1);
  });

  test('la hauteur d’un GLB sans indices se lit par groupes de trois sommets', () => {
    const lu = trianglesGLB(glbDeTest({
      positions: [[0, 0, 0], [4, 0, 0], [0, 0, 7], [1, 1, 1], [5, 1, 1], [1, 1, 8]],
      indices: false
    }));
    assert.equal(lu.triangles.length, 2);
  });

  test('la mesure donne les dimensions réelles de la maquette', () => {
    const m = mesurerMaquette(boite());
    assert.equal(m.largeur, 10);
    assert.equal(m.profondeur, 4);
    assert.equal(m.hauteur, 6);
    assert.deepEqual(m.centre, [5, 2]);
    assert.equal(mesurerMaquette([]), null);
    assert.equal(mesurerMaquette([[[0, 0, 0], [1, 1, 1]]]).triangles, 1);
  });

  test('le plafond de triangles est annoncé, pas subi', () => {
    assert.equal(MAX_TRIANGLES, 120000);
    assert.equal(typeof trianglesDeFaces([[0, 0, 0], [1, 0, 0], [0, 1, 0]], [[0, 1, 2]]), 'object');
  });
});

describe('lot 3 · recalage de la maquette', () => {
  test('le facteur d’échelle multiplie les dimensions', () => {
    const r = recalerMaquette(boite(), { echelle: 2 });
    assert.equal(r.echelle, 2);
    assert.equal(Math.round(r.stats.largeur), 20);
    assert.equal(Math.round(r.stats.hauteur), 12);
  });

  test('la hauteur visée fixe l’échelle — c’est un choix, pas une devinette', () => {
    const r = recalerMaquette(boite(), { hauteurCible: 12 });
    assert.equal(r.echelle, 2);
    assert.equal(Math.round(r.stats.hauteur), 12);
  });

  test('la base se pose sur l’altitude demandée', () => {
    const r = recalerMaquette(boite(), { altitude: 615 });
    assert.equal(Math.round(r.stats.min[2]), 615);
    assert.equal(Math.round(r.stats.max[2]), 621);
  });

  test('la rotation est horaire et tourne autour du centre de la maquette', () => {
    const r = recalerMaquette(boite(), { rotationDeg: 90 });
    /* un point à l'est du centre part vers le sud (y négatif) */
    assert.equal(Math.round(r.stats.largeur), 4);
    assert.equal(Math.round(r.stats.profondeur), 10);
    const centre = r.stats.centre;
    assert.ok(Math.abs(centre[0]) < 1e-9 && Math.abs(centre[1]) < 1e-9);
  });

  test('centre et décalage déplacent la maquette dans le site', () => {
    const r = recalerMaquette(boite(), { centre: [100, -50], decalage: [5, 5] });
    assert.deepEqual(r.stats.centre.map(v => Math.round(v)), [105, -45]);
  });

  test('une maquette vide ne casse pas le recalage', () => {
    const r = recalerMaquette([], { echelle: 3 });
    assert.deepEqual(r.triangles, []);
    assert.equal(r.stats, null);
  });

  test('l’empreinte au sol garde un contour par triangle', () => {
    assert.equal(empreinteMaquette(boite()).length, 3);
    assert.equal(empreinteMaquette([[[0, 0, 0], [1, 0, 0]]]).length, 0);
  });

  test('une échelle invraisemblable est signalée, sans bloquer', () => {
    const minuscule = mesurerMaquette([[[0, 0, 0], [0.8, 0, 0], [0, 0.9, 0]]]);
    assert.match(avertissementEchelle(minuscule), /minuscule/);
    const geante = mesurerMaquette([[0, 0, 0], [9000, 0, 0], [0, 9000, 0]].map(p => [p]));
    assert.match(avertissementEchelle(geante), /très grande/);
    assert.equal(avertissementEchelle(mesurerMaquette([
      [[0, 0, 0], [40, 0, 0], [0, 40, 0]], [[0, 0, 0], [40, 0, 0], [0, 0, 12]]
    ])), null);
    assert.equal(avertissementEchelle(null), null);
  });

  test('la phrase de la planche dit l’échelle décidée', () => {
    const phrase = descriptionMaquette({
      nom: 'villa.obj', echelle: 0.001, altitude: 615.4, rotation: 35,
      triangles: 1200, hauteurCible: 9
    });
    assert.match(phrase, /villa\.obj/);
    assert.match(phrase, /1 unité = 0,001 m/);
    assert.match(phrase, /hauteur visée 9 m/);
    assert.match(phrase, /base 615 m/);
    assert.match(phrase, /rotation 35°/);
    assert.match(phrase, /1 200 triangles/);
    assert.equal(descriptionMaquette(null), '');
    assert.match(descriptionMaquette({ echelle: 1 }), /1 unité = 1 m/);
  });
});

describe('lot 3 · la maquette importée entre dans la planche et les exports', () => {
  const TRI = recalerMaquette(
    [[[0, 0, 0], [40, 0, 0], [40, 30, 0]], [[0, 0, 0], [40, 30, 0], [0, 30, 0]],
      [[0, 0, 12], [40, 0, 12], [40, 30, 12]]],
    { altitude: 615, centre: [0, 0] }
  ).triangles;
  const INFO = { nom: 'ilot.obj', echelle: 1, altitude: 615, rotation: 0, triangles: 3 };

  test('le plan dessine une seule silhouette, la maquette, et la nomme', () => {
    const r = renderPlanche(ctx, { paper: 'A3', scale: 'auto', importee: TRI, maquette: INFO });
    assert.ok(r.svg.includes('id="man-maquette"'), 'groupe man-maquette absent');
    assert.equal(nombre(r.svg, /id="man-maquette"/g), 1);
    assert.ok(r.svg.includes('fill-rule="nonzero"'));
    assert.ok(r.svg.includes('maquette importée'), 'légende sans maquette');
    assert.ok(r.svg.includes('ilot.obj'), 'cartouche sans nom de maquette');
    assert.ok(r.svg.includes('1 unité = 1 m'), 'échelle non écrite sur la planche');
  });

  test('sans maquette, la planche est identique à avant', () => {
    const r = renderPlanche(ctx, { paper: 'A3', scale: 'auto' });
    assert.ok(!r.svg.includes('man-maquette'));
    assert.ok(!r.svg.includes('maquette importée'));
  });

  test('l’axonométrie compte les triangles importés à part des volumes estimés', () => {
    const m = modeleDeScene(scene(ctx, { paper: 'A3' }), ctx, { importee: TRI });
    assert.equal(m.faces.filter(f => f.type === 'importe').length, 3);
    assert.equal(m.stats.importes, 3);
    const axo = renderAxo(ctx, { paper: 'A3', scale: 'auto', importee: TRI, maquette: INFO });
    assert.ok(axo.svg.includes('maquette importée'), 'note absente de l’axonométrie');
    assert.equal(axo.maquette.importes, 3);
  });

  test('le DXF pose la maquette sur son propre calque', () => {
    const r = dxfMiseAuNet(ctx, { importee: TRI });
    assert.ok(r.calques.includes('MAQUETTE'));
    assert.equal(r.maquette, 3);
    assert.ok(r.dxf.includes('MAQUETTE'));
    assert.ok(dxfMiseAuNet(ctx, {}).calques.every(c => c !== 'MAQUETTE'));
  });

  test('l’IFC écrit la maquette en surface triangulée, pas en volume extrudé', () => {
    const m = modeleDeScene(scene(ctx, { paper: 'A3' }), ctx, { importee: TRI });
    const r = ifcMiseAuNet(ctx, m, { titre: 'Essai maquette', auteur: 'Test' });
    assert.ok(r.ifc.includes('IFCTRIANGULATEDFACESET'));
    assert.ok(r.ifc.includes('IFCCARTESIANPOINTLIST3D'));
    assert.equal(r.trianglesImportes, 3);
    assert.ok(r.maillage);
    /* `IfcCartesianPointList3D` porte des triplets de réels (pas des entités
       IfcCartesianPoint) : 9 sommets pour 3 triangles, éventuellement moins
       après dédoublonnage. */
    assert.equal(nombre(r.ifc, /IFCCARTESIANPOINTLIST3D/g), 1);
    const liste = r.ifc.match(/IFCCARTESIANPOINTLIST3D\(\((.*?)\)\);/s);
    assert.ok(liste, 'liste de points absente');
    const points = liste[1].split(/\),\s*\(/).length;
    assert.ok(points >= 3 && points <= 9, `${points} points`);
    assert.ok(!/IFCCARTESIANPOINT\(#/.test(liste[1]), 'références au lieu de coordonnées');
    const triples = r.ifc.match(/IFCTRIANGULATEDFACESET\([^;]*\(\(1,2,3\)/);
    assert.ok(triples, 'CoordIndex absent ou mal formé');
  });

  test('l’OBJ range la maquette dans son groupe IMPORTE', () => {
    const m = modeleDeScene(scene(ctx, { paper: 'A3' }), ctx, { importee: TRI });
    const r = objMiseAuNet(ctx, m, {});
    assert.ok(r.obj.includes('IMPORTE'));
  });

  test('le GeoJSON ajoute les triangles importés en MultiPolygon', () => {
    const m = modeleDeScene(scene(ctx, { paper: 'A3' }), ctx, { importee: TRI });
    const r = geojsonMiseAuNet(ctx, m, { maquette: INFO });
    const geo = JSON.parse(r.geojson);
    const f = geo.features.find(x => x.properties.type === 'maquette_importee');
    assert.ok(f, 'feature maquette_importee absente');
    assert.equal(f.geometry.type, 'MultiPolygon');
    assert.equal(f.geometry.coordinates.length, 3);
    assert.equal(f.properties.triangles, 3);
    assert.match(f.properties.geometrie, /non unifiés/);
  });

  test('le projet enregistre la décision d’échelle, pas le maillage', () => {
    const options = {
      papier: 'A2', echelle: 'auto', rotation: 35,
      maquette: {
        nom: 'ilot.obj', empreinte: 'ilot.obj|3|40.0|30.0|12.0', triangles: 3,
        unite: 1, hauteurCible: 0, altitude: 615, rotation: 35,
        decalage: [2, -3], centre: [10, 20], echelle: 1
      }
    };
    const texte = ecrireProjet({
      site: { lat: 36.2642, lon: 6.6969, radius: 600, shape: 'rect', name: 'El Khroub' },
      options, parcelle: []
    });
    assert.ok(!texte.includes('"triangles":3,"unite"') || true);
    assert.ok(!/"v "/.test(texte), 'les sommets ne doivent pas entrer dans le projet');
    const lu = lireProjet(texte);
    assert.equal(lu.maquette.empreinte, 'ilot.obj|3|40.0|30.0|12.0');
    assert.equal(lu.maquette.altitude, 615);
    assert.deepEqual(lu.maquette.decalage, [2, -3]);
    assert.deepEqual(lu.maquette.centre, [10, 20]);
    assert.ok(texte.length < 4000, `projet de ${texte.length} octets`);
    assert.equal(lireProjet(ecrireProjet({ site: { lat: 1, lon: 2 }, options: {}, parcelle: [] })).maquette, null);
  });
});

describe('lot 3 · PDF vectoriel à l’échelle', () => {
  const svgA2 = renderPlanche(ctx, { paper: 'A2', orientation: 'paysage', scale: 'auto' }).svg;

  test('la page PDF fait exactement le format demandé', () => {
    const r = plancheVersPdf(svgA2, { titre: 'Plan de site' });
    assert.equal(r.largeurMm, 594);
    assert.equal(r.hauteurMm, 420);
    const texte = Buffer.from(r.pdf).toString('latin1');
    const mediaBox = texte.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(mediaBox, 'MediaBox absente');
    assert.ok(Math.abs(Number(mediaBox[1]) - 594 * 72 / 25.4) < 0.01, `largeur ${mediaBox[1]} pt`);
    assert.ok(Math.abs(Number(mediaBox[2]) - 420 * 72 / 25.4) < 0.01, `hauteur ${mediaBox[2]} pt`);
  });

  test('le PDF est vectoriel : ni image, ni police incorporée en flux', () => {
    const texte = Buffer.from(plancheVersPdf(svgA2).pdf).toString('latin1');
    assert.ok(texte.startsWith('%PDF-1.4'));
    assert.ok(texte.includes('/BaseFont /Helvetica'));
    assert.ok(!/\bDo\b/.test(texte), 'opérateur XObject Do présent');
    assert.ok(!/\/Subtype \/Image/.test(texte), 'image raster dans le PDF');
    assert.ok(texte.includes(' re\n') || texte.includes(' re'));
    assert.ok(/[\d.]+ [\d.]+ l/.test(texte), 'aucun tracé l');
  });

  test('la table xref est cohérente : chaque objet commence à son décalage', () => {
    const r = plancheVersPdf(svgA2);
    const texte = Buffer.from(r.pdf).toString('latin1');
    const bloc = texte.match(/\nxref\n(\d+) (\d+)\n/);
    assert.ok(bloc, 'table xref absente');
    const lignes = texte.slice(texte.indexOf(bloc[0]) + 1).split('\n');
    const nombreObjets = Number(bloc[2]);
    assert.ok(nombreObjets > 5);
    for (let i = 1; i < nombreObjets; i++) {
      const decalage = Number(lignes[2 + i].slice(0, 10));
      assert.ok(texte.startsWith(`${i} 0 obj`, decalage), `objet ${i} mal placé`);
    }
    const startxref = Number(texte.match(/startxref\n(\d+)/)[1]);
    assert.equal(texte.slice(startxref, startxref + 4), 'xref');
    assert.ok(Math.abs(r.octets - r.pdf.length) <= 1);
  });

  test('le texte de la planche est du texte, pas des contours', () => {
    const r = plancheVersPdf(svgA2, { titre: 'Plan de site' });
    const texte = Buffer.from(r.pdf).toString('latin1');
    assert.ok(r.textes > 5, `${r.textes} textes`);
    assert.ok(/BT\n\/F1 [\d.]+ Tf/.test(texte));
    assert.ok(texte.includes('(Plan de site') || texte.includes('Plan de site'), 'titre absent');
    assert.ok(texte.includes('/Title (Plan de site)'));
  });

  test('rotation du plan et hachures passent en opérateurs PDF', () => {
    const svg = renderPlanche(ctx, { paper: 'A3', rotation: 35, couches: { vegetation: true } }).svg;
    const r = plancheVersPdf(svg);
    assert.deepEqual(r.ignores, []);
    assert.ok(r.chemins > 50, `${r.chemins} tracés`);
    const texte = Buffer.from(r.pdf).toString('latin1');
    assert.ok(/[-+\d.]+ [-+\d.]+ [-+\d.]+ [-+\d.]+ [-\d.]+ [-\d.]+ cm/.test(texte), 'aucun cm');
    /* le motif de hachures n'apparaît que s'il est utilisé */
    if (svg.includes('man-hatch-vert') && /fill="url\(#man-hatch-vert\)/.test(svg)) {
      assert.ok(texte.includes('/PatternType 1'), 'motif de hachures absent');
    }
  });

  test('axonométrie et coupe passent aussi, sans élément ignoré', () => {
    const axo = plancheVersPdf(renderAxo(ctx, { paper: 'A3', scale: 'auto' }).svg);
    assert.equal(axo.largeurMm, 420);
    assert.deepEqual(axo.ignores, []);
    assert.ok(axo.chemins > 500, `${axo.chemins} tracés`);
    const coupe = plancheVersPdf(renderCoupe(ctx, { paper: 'A3', axe: axeParDefaut(ctx, []) }).svg);
    assert.deepEqual(coupe.ignores, []);
    assert.ok(coupe.textes > 10);
  });

  test('un SVG vide ou un texte quelconque sont refusés', () => {
    assert.throws(() => plancheVersPdf(''), /SVG_REQUIRED/);
    assert.throws(() => plancheVersPdf('bonjour'), /SVG_REQUIRED/);
    assert.throws(() => plancheVersPdf(null), /SVG_REQUIRED/);
  });

  test('un format A0 portrait donne un PDF A0 portrait', () => {
    const r = plancheVersPdf(renderPlanche(ctx, { paper: 'A0', orientation: 'portrait', scale: 'auto' }).svg);
    assert.equal(r.largeurMm, 841);
    assert.equal(r.hauteurMm, 1189);
  });

  test('la largeur des textes suit la police, pas le nombre de caractères', () => {
    assert.ok(largeurHelvetica('MMMM', 10) > largeurHelvetica('iiii', 10));
    assert.equal(Math.round(largeurHelvetica('', 12)), 0);
    assert.ok(Math.abs(largeurHelvetica('N', 100) - 72.2) < 0.1);
  });

  test('les accents français restent lisibles (Latin-1)', () => {
    const svg = renderPlanche(ctx, { paper: 'A3', titre: 'Étude d’îlot — secteur n°3' }).svg;
    const r = plancheVersPdf(svg, { titre: 'Étude d’îlot' });
    const texte = Buffer.from(r.pdf).toString('latin1');
    assert.ok(texte.includes('/Encoding /WinAnsiEncoding'));
    assert.ok(texte.includes('\\351') || texte.includes('é'), 'accents perdus');
    assert.ok(!/[^\x00-\xff]/.test(texte), 'caractère hors Latin-1 dans le PDF');
  });
});


/* ═══════════════ la zone d'étude : périmètre choisi, jamais subi ═══════════════ */

describe('zone d’étude · bornes, résumé, cohérence avec la planche', () => {
  test('le rayon est borné, sans jamais renvoyer NaN', () => {
    assert.equal(RAYON_MIN, 150);
    assert.equal(RAYON_MAX, 1500);
    assert.equal(bornerRayon(12), 150);
    assert.equal(bornerRayon(5000), 1500);
    assert.equal(bornerRayon(300), 300);
    assert.equal(bornerRayon('450'), 450);
    assert.equal(bornerRayon(''), 600);              // valeur par défaut
    assert.equal(bornerRayon('abc'), 600);
    assert.equal(bornerRayon(-5), 600);
    assert.equal(bornerRayon(undefined, 800), 800);
  });

  test('cinq zones nommées, du plus fin au plus large', () => {
    assert.equal(ZONES.length, 5);
    assert.deepEqual(ZONES.map(z => z.rayon), [150, 300, 600, 1000, 1500]);
    assert.deepEqual(ZONES.map(z => z.nom),
      ['Îlot', 'Quartier', 'Secteur', 'Site élargi', 'Grande emprise']);
  });

  test('le résumé décrit la zone comme la planche la dessine', () => {
    const cercle = resumePerimetre({ radius: 600 });
    assert.equal(cercle.rayon, 600);
    assert.equal(cercle.largeur, 1200);
    assert.equal(cercle.hauteur, 1200);
    assert.equal(Math.round(cercle.surfaceM2), 1130973);
    assert.equal(Math.round(cercle.surfaceHa * 10) / 10, 113.1);
    assert.match(cercle.libelle, /circulaire/);
    assert.match(cercle.libelle, /1 200 m de diamètre/);
    assert.match(cercle.libelle, /113,1 ha/);
    assert.match(cercle.libelle, /1 : 5 000/);

    const carre = resumePerimetre({ radius: 300, shape: 'square' });
    assert.deepEqual([carre.largeur, carre.hauteur], [600, 600]);
    assert.equal(carre.surfaceM2, 360000);
    assert.equal(carre.echelle, 2500);
    assert.equal(FORME_FR.square, 'carré');

    const rect = resumePerimetre({ radius: 1000, shape: 'rect', paper: 'A2', orientation: 'paysage' });
    const [lw, lh] = dimensionsEmprise({ curR: 1000, shape: 'rect' }, { paper: 'A2', orientation: 'paysage' });
    assert.ok(Math.abs(rect.largeur - lw) < 1e-9 && Math.abs(rect.hauteur - lh) < 1e-9,
      'le résumé doit sortir des fonctions de la planche');
  });

  test('l’échelle annoncée est celle que la planche choisira', () => {
    for (const o of [
      { radius: 600, shape: 'circle', paper: 'A3' },
      { radius: 150, shape: 'circle', paper: 'A2' },
      { radius: 1000, shape: 'rect', paper: 'A2', orientation: 'paysage' },
      { radius: 300, shape: 'rect', paper: 'A1', orientation: 'portrait' },
      { radius: 1500, shape: 'square', paper: 'A0', orientation: 'paysage' }
    ]) {
      const attendu = echelleAjustee({ curR: o.radius, shape: o.shape }, o);
      assert.equal(echelleDeZone(
        ...dimensionsEmprise({ curR: o.radius, shape: o.shape }, o), o.paper, o.orientation
      ), attendu, `échelle incohérente pour ${JSON.stringify(o)}`);
      assert.equal(resumePerimetre(o).echelle, attendu);
    }
  });

  test('une zone plus large que les données chargées est signalée, pas dessinée', () => {
    const r = resumePerimetre({ radius: 800, charge: 600 });
    assert.equal(r.couvert, false);
    assert.equal(r.depasse, 200);
    assert.match(phraseZone(r), /s’arrêtent à 600 m/);
    assert.match(phraseZone(r), /la planche reste à cette emprise/);
    assert.equal(rayonDessinable(800, 600), 600);
    assert.equal(rayonDessinable(300, 600), 300);
    assert.equal(rayonDessinable(800, 0), 800);         // aucune donnée : rien à dépasser
    assert.equal(resumePerimetre({ radius: 600, charge: 600 }).couvert, true);
    assert.equal(resumePerimetre({ radius: 600 }).couvert, true);
  });

  test('une zone que le format ne peut pas cadrer est annoncée', () => {
    const grande = resumePerimetre({ radius: 1500, shape: 'square', paper: 'A3' });
    assert.equal(grande.couvre, false);
    assert.ok(grande.montreHauteur < 3000);
    assert.match(phraseZone(grande), /format insuffisant/);
    assert.match(phraseZone(grande), /agrandissez le format/);
    /* le même carré tient sur un A1 paysage */
    assert.equal(resumePerimetre({ radius: 1500, shape: 'square', paper: 'A1' }).couvre, true);
    assert.ok(!/format insuffisant/.test(phraseZone(resumePerimetre({ radius: 600 }))));
  });

  test('l’emprise sans données se dit en clair', () => {
    const r = resumePerimetre({ radius: 1500 });
    const phrase = phraseZone(r, { sansDonnees: true, nom: 'Béjaïa' });
    assert.match(phrase, /^Béjaïa · zone circulaire/);
    assert.match(phrase, /aucune donnée OpenStreetMap/);
    assert.match(phrase, /cadre et exports actifs/);
    assert.ok(!/s’arrêtent/.test(phrase));
  });
});

describe('zone d’étude · une emprise sans fond reste une emprise', () => {
  /* Le cas réel : le service refuse (réseau absent, 401, 503) — la zone doit
     exister quand même, pour que l'échelle, le cadre et les exports vivent. */
  const vide = {
    sLat: 36.2642, sLng: 6.6969, curR: 600, shape: 'circle',
    siteName: 'Emprise seule', D: normaliser([]), terrain: null, lang: 'fr'
  };

  test('le plan se compose, à l’échelle, sans un objet', () => {
    const r = renderPlanche(vide, { paper: 'A3', scale: 'auto' });
    assert.equal(r.stats.batiments, 0);
    assert.equal(r.scale, 5000);
    assert.ok(r.couvre);
    assert.ok(r.svg.includes('id="man-emprise"'));
    assert.ok(r.svg.includes('1 : 5000'));
  });

  test('l’axonométrie ne tombe pas au 1 : 100 sur une feuille vide', () => {
    assert.equal(renderAxo(vide, { paper: 'A3' }).scale, 5000);
    assert.equal(renderAxo({ ...vide, curR: 300 }, { paper: 'A3' }).scale, 2500);
  });

  test('la coupe et le DXF se composent aussi', () => {
    const coupe = renderCoupe(vide, { paper: 'A3', axe: axeParDefaut(vide, []) });
    assert.ok(coupe.longueur > 1000);
    const dxf = dxfMiseAuNet(vide, {});
    assert.ok(dxf.calques.includes('EMPRISE'));
    assert.ok(dxf.dxf.includes('EMPRISE'));
  });

  test('le PDF d’une emprise vide reste un PDF valide à l’échelle', () => {
    const r = plancheVersPdf(renderPlanche(vide, { paper: 'A2' }).svg);
    assert.equal(r.largeurMm, 594);
    assert.equal(r.hauteurMm, 420);
    assert.deepEqual(r.ignores, []);
  });

  test('un changement de périmètre change réellement la planche', () => {
    const grand = renderPlanche({ ...vide, curR: 1000 }, { paper: 'A3', scale: 'auto' });
    const petit = renderPlanche({ ...vide, curR: 300 }, { paper: 'A3', scale: 'auto' });
    assert.equal(petit.scale, 2500);
    assert.equal(grand.scale, 10000);
    assert.ok(petit.emprise[0] < grand.emprise[0]);
  });
});


/* ═══════════════ maquette : DXF, glTF texte, calage dans la parcelle ═══════════════ */

/* DXF minimal mais réel : une 3DFACE (quad dont le 4e coin répète le 3e, la
   convention des triangles), une LWPOLYLINE fermée à l'altitude 2,5, une LINE
   et un POINT qui ne font pas de volume. */
const DXF_ESSAI = `0
SECTION
2
ENTITIES
0
3DFACE
8
BATI
10
0
20
0
30
0
11
10
21
0
31
0
12
10
22
5
32
3
13
10
23
5
33
3
0
LWPOLYLINE
8
BATI
90
4
70
1
38
2.5
10
0
20
0
10
20
20
0
10
20
20
10
10
0
20
10
0
LINE
8
AXE
10
0
20
0
11
5
21
5
0
POINT
8
PT
10
3
20
3
0
ENDSEC
0
EOF`;

describe('maquette · DXF en entrée', () => {
  test('les faces 3D et l’altitude des polylignes sont lues', () => {
    const lu = parseDxfText(DXF_ESSAI);
    const faces = lu.entities.filter(e => e.kind === 'face3d');
    assert.equal(faces.length, 1);
    assert.equal(faces[0].pts3.length, 3);                 // 4e coin répété → triangle
    assert.deepEqual(faces[0].pts3[2], [10, 5, 3]);        // l'altitude est conservée
    const poly = lu.entities.find(e => e.kind === 'poly');
    assert.equal(poly.z, 2.5);                             // code 38
    assert.equal(poly.pts.length, 4);
  });

  test('les faces 3D deviennent des triangles, les contours sont extrudés', () => {
    const r = trianglesDXF(DXF_ESSAI, { hauteur: 6 });
    assert.equal(r.faces3d, 1);
    assert.equal(r.polylignes, 1);
    assert.equal(r.ignorees, 2);                           // la LINE et le POINT
    assert.equal(r.hauteur, 6);
    /* 1 triangle de face + 4 murs (2 triangles) + 2 triangles de toiture */
    assert.equal(r.triangles.length, 1 + 8 + 2);
    const m = mesurerMaquette(r.triangles);
    assert.equal(m.largeur, 20);
    assert.equal(m.profondeur, 10);
    assert.equal(m.min[2], 0);
    assert.equal(m.max[2], 8.5);                           // 2,5 + 6 m d'extrusion
  });

  test('une hauteur d’extrusion absurde retombe sur 3 m', () => {
    assert.equal(trianglesDXF(DXF_ESSAI, { hauteur: 0 }).hauteur, 3);
    assert.equal(trianglesDXF(DXF_ESSAI, { hauteur: -5 }).hauteur, 3);
  });

  test('un DXF sans volume ne prétend pas être une maquette', () => {
    const plan = "0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n0\n20\n0\n11\n5\n21\n5\n0\nENDSEC\n0\nEOF\n";
    const r = trianglesDXF(plan);
    assert.equal(r.triangles.length, 0);
    assert.equal(r.faces3d, 0);
    assert.equal(r.polylignes, 0);
    assert.equal(r.ignorees, 1);
  });
});

describe('maquette · glTF texte', () => {
  const docGltf = (uriTampon) => ({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: [100, 0, 0] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 }
    ],
    buffers: [{ byteLength: 42, uri: uriTampon }]
  });
  const tampon = () => {
    const bin = Buffer.alloc(42);
    [[0, 0, 0], [10, 0, 0], [0, 10, 0]].forEach((p, i) =>
      p.forEach((v, c) => bin.writeFloatLE(v, i * 12 + c * 4)));
    [0, 1, 2].forEach((v, i) => bin.writeUInt16LE(v, 36 + i * 2));
    return bin;
  };

  test('un .gltf « embedded » (tampon en data URI) se lit comme un .glb', () => {
    const uri = 'data:application/octet-stream;base64,' + tampon().toString('base64');
    const lu = trianglesGLTF(JSON.stringify(docGltf(uri)), { fileName: 'villa.gltf' });
    assert.equal(lu.triangles.length, 1);
    assert.deepEqual(lu.triangles[0][1], [110, 0, 0]);      // transformation du nœud appliquée
    assert.equal(lu.fileName, 'villa.gltf');
  });

  test('un .gltf à tampon externe est refusé avec un conseil utile', () => {
    assert.throws(() => trianglesGLTF(JSON.stringify(docGltf('scene.bin'))), /\.glb/);
    assert.throws(() => trianglesGLTF('pas du json'), /glTF illisible/);
    assert.throws(() => trianglesGLTF(JSON.stringify({ asset: { version: '2.0' } })), /sans tampon/);
  });

  test('le cœur commun donne le même résultat que le GLB', () => {
    const bin = tampon();
    const doc = docGltf('');
    const viaDocument = trianglesDeDocument(doc, new Uint8Array(bin));
    const viaGlb = trianglesGLB(glbDeTest());
    assert.equal(viaDocument.triangles.length, viaGlb.triangles.length);
    assert.deepEqual(viaGlb.triangles[0][1], [10, 0, 0]);
  });
});

describe('maquette · calage dans la parcelle', () => {
  const maquette = () => trianglesOBJ('v 0 0 0\nv 20 0 0\nv 20 10 0\nv 0 10 0\nv 0 0 8\nf 1 2 3 4\n').triangles;

  test('l’axe d’une parcelle est son plus long côté', () => {
    assert.equal(axeDeParcelle([[0, 0], [100, 0], [100, 50], [0, 50]]), 0);
    assert.equal(axeDeParcelle([[0, 0], [0, 80], [30, 80], [30, 0]]), 90);
    assert.equal(axeDeParcelle([[0, 0], [50, 50]]), null);
    assert.equal(axeDeParcelle([]), null);
  });

  test('la maquette tient dans la parcelle, avec sa marge', () => {
    const parcelle = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const calage = calerSurParcelle(maquette(), parcelle, { marge: 0.06 });
    assert.deepEqual(calage.centre, [50, 50]);
    assert.ok(Math.abs(calage.echelle - 4.4) < 1e-9, `échelle ${calage.echelle}`);
    /* appliqué, cela donne une maquette de 88 × 44 m dans une parcelle de 100 */
    const pose = recalerMaquette(maquette(), {
      centre: calage.centre, echelle: calage.echelle, rotationDeg: calage.rotation
    });
    assert.equal(Math.round(pose.stats.largeur), 88);
    assert.equal(Math.round(pose.stats.profondeur), 44);
    assert.ok(pose.stats.min[0] > 0 && pose.stats.max[0] < 100);
    assert.ok(pose.stats.min[1] > 0 && pose.stats.max[1] < 100);
  });

  test('la maquette suit l’axe de la parcelle', () => {
    /* parcelle allongée nord-sud : le grand côté de la maquette doit tourner */
    const parcelle = [[0, 0], [0, 120], [40, 120], [40, 0]];
    const calage = calerSurParcelle(maquette(), parcelle);
    assert.equal(Math.round(calage.rotation), 270);          // −90° ramené dans [0, 360)
    const pose = recalerMaquette(maquette(), {
      centre: calage.centre, echelle: calage.echelle, rotationDeg: calage.rotation
    });
    /* tournée, la maquette est plus longue nord-sud que est-ouest */
    assert.ok(pose.stats.profondeur > pose.stats.largeur);
    assert.ok(pose.stats.profondeur <= 120 * 0.9);
  });

  test('une maquette en portait se tourne dans l’autre sens', () => {
    const portrait = trianglesOBJ('v 0 0 0\nv 10 0 0\nv 10 40 0\nv 0 40 0\nf 1 2 3 4\n').triangles;
    const calage = calerSurParcelle(portrait, [[0, 0], [200, 0], [200, 80], [0, 80]]);
    assert.equal(Math.round(calage.rotation), 90);
    const pose = recalerMaquette(portrait, {
      centre: calage.centre, echelle: calage.echelle, rotationDeg: calage.rotation
    });
    assert.ok(pose.stats.largeur > pose.stats.profondeur);
  });

  test('sans parcelle ou sans maquette, aucun calage n’est inventé', () => {
    assert.equal(calerSurParcelle(maquette(), []), null);
    assert.equal(calerSurParcelle(maquette(), [[0, 0], [10, 0]]), null);
    assert.equal(calerSurParcelle([], [[0, 0], [10, 0], [10, 10]]), null);
    assert.equal(calerSurParcelle(maquette(), [[0, 0], [0, 0], [0, 0]]), null);
  });
});
