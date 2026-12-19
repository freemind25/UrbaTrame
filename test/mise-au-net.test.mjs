/* Mise au net : composition de la planche à l'échelle.
   Entièrement hors ligne — le jeu d'essai El Khroub fournit bâti, voirie,
   végétation et grille d'altitudes (mêmes données qu'Altiplan). */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, makeCtx } from '../tools/atelier/kernel.mjs';
import {
  renderPlanche, scene, statistiques, echelleAjustee, formatPapier, tailleEmprise, MARGIN
} from '../public/js/mise-au-net/planche.mjs';
import { dxfMiseAuNet } from '../public/js/mise-au-net/export-dxf.mjs';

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
