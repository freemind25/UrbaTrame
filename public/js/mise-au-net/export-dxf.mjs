/* Mise au net · export CAO de la planche
   ─────────────────────────────────────────────────────────────────────────
   Réutilise le plan topographique d'Altiplan (`entitesTopo`) et son écriture
   DXF R12 (`dxf`) : mêmes calques, même repère, mêmes unités (mètres). On y
   ajoute seulement ce qui est propre à la mise au net — la parcelle dessinée
   sur la planche et son étiquette de surface.

   Rien n'est redessiné une seconde fois : si un calque change dans
   `exports.mjs`, il change ici aussi. */

import { entitesTopo, dxf, repere } from '../atelier/exports.mjs';
import { polygonArea } from '../atelier/geometry.mjs';
import { arbresDansEmprise } from './planche.mjs';

/* Correspondance couche de planche → calque du plan topographique. */
const CALQUES = Object.freeze({
  bati: 'BATI', voirie: 'VOIRIE', eau: 'EAU', vegetation: 'VERT', courbes: 'COURBES',
  emprise: 'EMPRISE', arbres: 'ARBRES'
});

/**
 * @param {object} ctx  contexte Altiplan
 * @param {object} o    { couches, parcelle, shape, boundary, equidistance, titre }
 * @returns {{dxf:string, entites:number, calques:string[]}}
 */
export function dxfMiseAuNet(ctx, o = {}) {
  const couches = o.couches || {};
  const avec = Object.entries(CALQUES)
    .filter(([cle, calque]) => couches[cle] !== false && calque !== 'ARBRES')
    .map(([, calque]) => calque);

  /* Même emprise que la planche : cercle, carré, ou rectangle aux
     proportions du cadre — sinon le DXF et le plan ne montreraient pas la
     même surface. */
  const { hx, hy } = o.demiEmprise || { hx: ctx.curR, hy: ctx.curR };
  const r = entitesTopo(ctx, {
    avec,
    shape: ctx.shape === 'rect' ? 'rect' : ctx.shape === 'square' ? 'square' : 'circle',
    hx, hy,
    boundary: o.boundary || [],
    equidistance: o.equidistance || 0,
    recadrer: true
  });

  const entites = [...r.entites];
  const calques = [...r.calques];

  /* Les arbres sont écrits ici, et non par `entitesTopo` : une rangée OSM y
     donnerait une polyligne, alors que la planche compte un sujet tous les
     7 m. On veut le même nombre de sujets sur le papier et dans la CAO. */
  if (couches.arbres !== false) {
    const arbres = arbresDansEmprise(ctx, o);
    if (arbres.length) {
      if (!calques.some(c => c.nom === 'ARBRES')) calques.push({ nom: 'ARBRES', couleur: 'vert' });
      const rep = repere(ctx, o);
      for (const a of arbres) entites.push({ t: 'point', calque: 'ARBRES', pos: rep.vers(a.x, a.y) });
    }
  }
  const parcelle = (o.parcelle || []).filter(p => Array.isArray(p) && p.length >= 2);

  if (parcelle.length >= 3) {
    if (!calques.some(c => c.nom === 'PARCELLE')) calques.push({ nom: 'PARCELLE', couleur: 'rouge' });
    entites.push({ t: 'poly', calque: 'PARCELLE', pts: parcelle.map(([x, y]) => [x, y]), ferme: true });
    const aire = Math.abs(polygonArea(parcelle));
    const cx = parcelle.reduce((s, p) => s + p[0], 0) / parcelle.length;
    const cy = parcelle.reduce((s, p) => s + p[1], 0) / parcelle.length;
    entites.push({ t: 'texte', calque: 'PARCELLE', txt: `${Math.round(aire)} m2`, pos: [cx, cy], h: 2.5, align: 'center' });
  }

  /* Maquette importée : son empreinte au sol, triangle par triangle, sur un
     calque à part. C'est un contour, pas un volume — les volumes sont dans
     OBJ/STL/IFC, où ils ont un sens. Un seul calque suffit à l'isoler dans
     AutoCAD ou Illustrator. */
  const importee = Array.isArray(o.importee) ? o.importee : [];
  if (importee.length) {
    if (!calques.some(c => c.nom === 'MAQUETTE')) calques.push({ nom: 'MAQUETTE', couleur: 'bleu' });
    for (const triangle of importee) {
      const pts = triangle.map(([x, y]) => [x, y]);
      if (pts.length < 3) continue;
      entites.push({ t: 'poly', calque: 'MAQUETTE', pts, ferme: true });
    }
  }

  return {
    dxf: dxf(entites, calques, { titre: o.titre || `UrbaTrame - Mise au net - ${ctx.siteName || ''}` }),
    entites: entites.length,
    calques: calques.map(c => c.nom),
    maquette: importee.length
  };
}
