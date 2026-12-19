/* Impression au format choisi.

   Le défaut corrigé ici : la feuille de style portait `@page{size:A3 landscape}`
   en dur. Imprimer un A1 ou un A0 sortait donc une page A3 — et l'échelle
   « 1 : 2 500 » du cartouche devenait fausse sur le papier. La règle est
   maintenant calculée à partir du format et de l'orientation réellement
   sélectionnés, réécrite à chaque impression, avant `window.print()`.
*/
import { formatPapier } from './planche.mjs';

/**
 * Règle `@page` et dimensions de la feuille pour un format donné.
 * @param {string} papier 'A4' … 'A0'
 * @param {string} orientation 'paysage' | 'portrait'
 * @returns {{largeur:number, hauteur:number, css:string}}
 */
export function regleImpression(papier, orientation) {
  const [largeur, hauteur] = formatPapier(papier, orientation);
  const css = [
    `@page{size:${largeur}mm ${hauteur}mm;margin:0}`,
    '@media print{'
      /* la marge par défaut du navigateur (8 px) suffisait à déborder d'une
         page et à en imprimer une seconde, vide */
      + 'html,body{margin:0!important;padding:0!important;background:#fff!important}'
      + '.man-top,.man-col,.man-bar,.man-toast,.man-zoom,#man-page-rule{display:none!important}'
      + '.man-wrap{display:block;min-height:0}'
      + '.man-stage{padding:0;background:none;overflow:visible}'
      + '.man-sheet{border:0;box-shadow:none;border-radius:0'
      + `;width:${largeur}mm!important;height:${hauteur}mm!important}`
      + `.man-sheet svg{width:${largeur}mm!important;height:${hauteur}mm!important;max-width:none}`
      + '}'
  ].join('');
  return { largeur, hauteur, css };
}
