/* Mise au net · export CAO de la planche
   ─────────────────────────────────────────────────────────────────────────
   Réutilise le plan topographique d'Altiplan (`entitesTopo`) et son écriture
   DXF R12 (`dxf`) : mêmes calques, même repère, mêmes unités (mètres). On y
   ajoute seulement ce qui est propre à la mise au net — la parcelle dessinée
   sur la planche et son étiquette de surface.

   Rien n'est redessiné une seconde fois : si un calque change dans
   `exports.mjs`, il change ici aussi. */

import { entitesTopo, dxf } from '../atelier/exports.mjs';
import { polygonArea } from '../atelier/geometry.mjs';

/* Correspondance couche de planche → calque du plan topographique. */
const CALQUES = Object.freeze({
  bati: 'BATI', voirie: 'VOIRIE', eau: 'EAU', vegetation: 'VERT', courbes: 'COURBES'
});

/**
 * @param {object} ctx  contexte Altiplan
 * @param {object} o    { couches, parcelle, shape, boundary, equidistance, titre }
 * @returns {{dxf:string, entites:number, calques:string[]}}
 */
export function dxfMiseAuNet(ctx, o = {}) {
  const couches = o.couches || {};
  const avec = Object.entries(CALQUES)
    .filter(([cle]) => couches[cle] !== false)
    .map(([, calque]) => calque);

  const r = entitesTopo(ctx, {
    avec,
    shape: ctx.shape === 'square' ? 'square' : 'circle',
    boundary: o.boundary || [],
    equidistance: o.equidistance || 0,
    recadrer: true
  });

  const entites = [...r.entites];
  const calques = [...r.calques];
  const parcelle = (o.parcelle || []).filter(p => Array.isArray(p) && p.length >= 2);

  if (parcelle.length >= 3) {
    if (!calques.some(c => c.nom === 'PARCELLE')) calques.push({ nom: 'PARCELLE', couleur: 'rouge' });
    entites.push({ t: 'poly', calque: 'PARCELLE', pts: parcelle.map(([x, y]) => [x, y]), ferme: true });
    const aire = Math.abs(polygonArea(parcelle));
    const cx = parcelle.reduce((s, p) => s + p[0], 0) / parcelle.length;
    const cy = parcelle.reduce((s, p) => s + p[1], 0) / parcelle.length;
    entites.push({ t: 'texte', calque: 'PARCELLE', txt: `${Math.round(aire)} m2`, pos: [cx, cy], h: 2.5, align: 'center' });
  }

  return {
    dxf: dxf(entites, calques, { titre: o.titre || `UrbaTrame - Mise au net - ${ctx.siteName || ''}` }),
    entites: entites.length,
    calques: calques.map(c => c.nom)
  };
}
