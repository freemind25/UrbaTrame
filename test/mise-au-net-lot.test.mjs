/* Formats d'impression, lot d'export (ZIP) et géodonnées séparées.
   Ces trois ajouts traitent le même manque : la planche savait se dessiner en
   A4 → A0 et exporter, mais pas **imprimer** à ces formats, ni partir en un
   seul fichier, ni livrer ses géodonnées par nature d'objet. */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { regleImpression } from '../public/js/mise-au-net/impression.mjs';
import { construireLot, lisezMoi, nomSûr, NOM_LOT } from '../public/js/mise-au-net/lot.mjs';
import { decouperGeodata, fondGeo, fichiersGeodata } from '../public/js/mise-au-net/geodata.mjs';

const racine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ───────────────────────────── impression ───────────────────────────── */

describe('impression · la page prend le format choisi', () => {
  test('les cinq formats de la série A, dans les deux sens', () => {
    const attendu = {
      A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841]
    };
    for (const [papier, [l, h]] of Object.entries(attendu)) {
      const r = regleImpression(papier, 'paysage');
      assert.equal(r.largeur, l, papier);
      assert.equal(r.hauteur, h, papier);
      assert.ok(r.css.includes(`@page{size:${l}mm ${h}mm;margin:0}`), papier);
      /* la feuille est posée à sa taille réelle, sinon le pilote la remet à
         l'échelle de la page et l'échelle 1 : N du cartouche devient fausse */
      assert.ok(r.css.includes(`width:${l}mm!important`), papier);
      assert.ok(r.css.includes(`height:${h}mm!important`), papier);
    }
    const portrait = regleImpression('A1', 'portrait');
    assert.deepEqual([portrait.largeur, portrait.hauteur], [594, 841]);
  });

  test('la marge par défaut du navigateur est annulée', () => {
    /* sans cela, les 8 px de marge du body débordaient d'une page : un A0
       sortait sur deux pages, la seconde vide */
    const r = regleImpression('A0', 'paysage');
    assert.match(r.css, /html,body\{margin:0!important;padding:0!important/);
  });

  test('aucun format n’est plus écrit en dur dans la feuille de style', () => {
    const css = fs.readFileSync(path.join(racine, 'public/mise-au-net.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '');          // les commentaires parlent de @page, sans en poser
    assert.ok(!/@page\s*\{/.test(css), 'un @page en dur écraserait A1 et A0');
  });
});

/* ────────────────────────────── le lot ────────────────────────────── */

describe('lot d’export · ZIP', () => {
  const fichiers = [
    { name: 'planche/plan-A2-site.svg', data: '<svg xmlns="http://www.w3.org/2000/svg" width="594mm" height="420mm"></svg>', note: 'vue plan' },
    { name: 'geodata/cadastre.geojson', data: '{"type":"FeatureCollection","features":[]}', note: 'parcelle' },
    { name: 'cao/plan.dxf', data: '0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n', note: 'DXF' }
  ];

  test('un nom de fichier sûr, sans accent ni espace', () => {
    assert.equal(nomSûr('Él-Khroub (Algérie)'), 'El-Khroub-Algerie');
    assert.equal(nomSûr('   '), 'sans-nom');
    assert.equal(nomSûr('axonométrie-A2-site'), 'axonometrie-A2-site');
    assert.ok(nomSûr('x'.repeat(200)).length <= 60);
  });

  test('l’archive contient chaque fichier et un LISEZ-MOI en dernier', () => {
    const lot = construireLot({ fichiers, lisezMoi: 'URBATRAME\n' });
    assert.equal(lot.noms.length, 4);
    assert.equal(lot.noms.at(-1), 'LISEZ-MOI.txt');
    const texte = new TextDecoder().decode(lot.bytes);
    for (const f of fichiers) assert.ok(texte.includes(f.name), f.name);
    assert.ok(texte.includes('URBATRAME'));
    /* signature ZIP et répertoire central */
    const vue = new DataView(lot.bytes.buffer, lot.bytes.byteOffset, lot.bytes.byteLength);
    assert.equal(vue.getUint32(0, true), 0x04034b50);
    assert.equal(vue.getUint32(lot.bytes.byteLength - 22, true), 0x06054b50);
    assert.equal(vue.getUint16(lot.bytes.byteLength - 12, true), 4, '4 entrées au répertoire');
    assert.equal(lot.octets, lot.bytes.byteLength);
  });

  test('une entrée sans données est refusée, pas ignorée en silence', () => {
    /* c'est le défaut trouvé en vérifiant : les géodonnées portaient `texte`
       au lieu de `data` et disparaissaient du ZIP sans un mot, tout en restant
       annoncées dans le LISEZ-MOI */
    assert.throws(() => construireLot({ fichiers: [{ name: 'geodata/cadastre.geojson', texte: '{}' }] }),
      e => e.code === 'LOT_ENTREE_INVALIDE' && /cadastre/.test(e.message));
    assert.throws(() => construireLot({ fichiers: [] }), e => e.code === 'LOT_VIDE');
    assert.throws(() => construireLot({ fichiers: [{ data: 'x' }] }), e => e.code === 'LOT_ENTREE_INVALIDE');
  });

  test('un lot trop lourd est refusé avec un code clair', () => {
    assert.throws(() => construireLot({ fichiers: [{ name: 'gros.bin', data: 'x'.repeat(5000) }], maxBytes: 1000 }),
      e => e.code === 'ZIP_WRITE_TOO_LARGE');
  });

  test('le LISEZ-MOI dit ce que les fichiers valent', () => {
    const t = lisezMoi({
      titre: 'Plan de site', site: 'El Khroub, Constantine', papier: 'A2', orientation: 'paysage',
      echelle: 4000, fichiers, echelles: { plan: 4000, coupe: 2500 },
      vues: [{ vue: 'plan', nom: 'plan' }, { vue: 'coupe', nom: 'coupe' }]
    });
    assert.match(t, /Format : A2 paysage · échelle 1 : 4000/);
    assert.match(t, /planche\/plan-A2-site\.svg/);
    assert.match(t, /plan  — 1 : 4000/);
    assert.match(t, /coupe  — 1 : 2500/);
    assert.match(t, /aucune valeur\s+juridique/);
    assert.match(t, /OpenStreetMap contributors \(ODbL\)/);
    assert.match(t, /Illustrator/);
    assert.ok(!/undefined/.test(t));
  });
});

/* ──────────────────────────── géodonnées ──────────────────────────── */

describe('géodonnées · cadastre, bâti, emprise, fond', () => {
  const geo = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { type: 'batiment', hauteur_m: 12 } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { type: 'batiment', hauteur_m: 7 } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { type: 'parcelle', surface_m2: 10800 } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: { type: 'emprise', rayon_m: 600 } }
    ]
  };

  test('chaque objet va dans son fichier', () => {
    const d = decouperGeodata(geo);
    assert.equal(d.bati.features.length, 2);
    assert.equal(d.cadastre.features.length, 1);
    assert.equal(d.emprise.features.length, 1);
    assert.equal(d.maquette, null);
    assert.match(d.cadastre.note, /pas un extrait cadastral/i);
    /* le texte comme l'objet sont acceptés */
    assert.equal(decouperGeodata(JSON.stringify(geo)).bati.features.length, 2);
  });

  test('les fichiers ne sortent que s’ils portent quelque chose', () => {
    const f = fichiersGeodata({ geojson: geo, fond: { type: 'FeatureCollection', features: [] } });
    assert.deepEqual(f.map(x => x.name),
      ['geodata/cadastre.geojson', 'geodata/bati.geojson', 'geodata/emprise.geojson']);
    for (const x of f) assert.doesNotThrow(() => JSON.parse(x.texte));
  });

  test('le fond de plan garde ses natures et ses attributs', () => {
    const ctx = { sLat: 36.2642, sLng: 6.6969, curR: 600 };
    const scène = {
      voirie: [{ pts: [[-50, 0], [50, 0]], largeur: 7.5, kind: 'secondary', nom: 'Rue A' }],
      eaux: [{ ring: [[-10, 10], [10, 10], [10, 20], [-10, 20]] }],
      verts: [{ ring: [[-30, -30], [-10, -30], [-10, -10], [-30, -10]], k: 'grass' }],
      arbres: [[5, 5], [6, 6]],
      courbes: [{ pts: [[-40, -40], [40, -40]], z: 630 }]
    };
    const fond = fondGeo(ctx, scène);
    const t = f => fond.features.filter(x => x.properties.type === f);
    assert.equal(t('voirie').length, 1);
    assert.equal(t('voirie')[0].properties.largeur_m, 7.5);
    assert.equal(t('voirie')[0].properties.nom, 'Rue A');
    assert.equal(t('voirie')[0].geometry.type, 'LineString');
    assert.equal(t('eau').length, 1);
    assert.equal(t('vegetation').length, 1);
    assert.equal(t('arbre').length, 2);
    assert.equal(t('courbe_de_niveau')[0].properties.altitude_m, 630);
    /* coordonnées WGS84 plausibles, dans l'ordre lon/lat de la RFC 7946 */
    const [lon, lat] = t('arbre')[0].geometry.coordinates;
    assert.ok(Math.abs(lon - 6.6969) < 0.001 && Math.abs(lat - 36.2642) < 0.001, `${lon}, ${lat}`);
    for (const x of fond.features) {
      const c = (x.geometry.coordinates.flat(3));
      for (let i = 0; i < c.length; i += 2) {
        assert.ok(Math.abs(c[i]) <= 180 && Math.abs(c[i + 1]) <= 90, 'bornes WGS84');
      }
      assert.match(String(x.properties.source), /ODbL|Terrarium/);
    }
  });

  test('un fond vide ne produit pas de fichier', () => {
    assert.equal(fondGeo({ sLat: 0, sLng: 0 }, {}).features.length, 0);
    assert.equal(fichiersGeodata({ geojson: { type: 'FeatureCollection', features: [] }, fond: null }).length, 0);
  });
});

/* ─────────────────────────── noms du lot ─────────────────────────── */

test('le préfixe du lot est stable', () => {
  assert.equal(NOM_LOT, 'urbatrame-mise-au-net');
});
