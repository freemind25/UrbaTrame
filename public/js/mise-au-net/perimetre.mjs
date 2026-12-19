/* Mise au net · la zone d'étude
   ─────────────────────────────────────────────────────────────────────────
   Le rayon et la forme de l'emprise étaient lus **une seule fois**, au moment
   de la récupération : les modifier ensuite ne changeait rien sur la planche,
   et une recherche de localité qui échouait (réseau, 401, 503) ne laissait
   aucune zone d'étude du tout.

   Ce module isole ce qui doit être vrai dans tous les cas :

     · la zone demandée est bornée (150 m – 1 500 m) et **résumée en clair**
       (côté ou diamètre, surface, forme, échelle papier qui en découle) ;
     · la zone **dessinée** ne peut pas dépasser la zone **effectivement
       chargée** : une planche qui annonce 1 600 m d'emprise alors que les
       données s'arrêtent à 1 200 m serait un mensonge sur la couverture ;
     · une emprise **sans données** reste une emprise : cadre, échelle,
       cartouche, parcelle, maquette importée et exports fonctionnent, seul le
       fond est vide — et c'est écrit.

   Aucun accès au DOM : la page et les tests Node évaluent ce module. */

import { dimensionsEmprise, formatPapier, formeEmprise, SCALES, MARGIN } from './planche.mjs';

export const RAYON_MIN = 150;
export const RAYON_MAX = 1500;
export const RAYON_DEFAUT = 600;

/* Cinq zones nommées, plutôt qu'un champ libre seul : on choisit une échelle
   de travail (l'îlot, le quartier, le secteur…), pas un nombre au hasard. */
export const ZONES = Object.freeze([
  { rayon: 150, nom: 'Îlot', detail: '300 m' },
  { rayon: 300, nom: 'Quartier', detail: '600 m' },
  { rayon: 600, nom: 'Secteur', detail: '1 200 m' },
  { rayon: 1000, nom: 'Site élargi', detail: '2 000 m' },
  { rayon: 1500, nom: 'Grande emprise', detail: '3 000 m' }
]);

/* Espaces insécables de `toLocaleString` → espaces simples : le libellé part
   aussi dans des PDF en Latin-1 et dans des tests, une typographie fine n'y
   apporte rien. */
const fr = (v, opts) => String(Number(v).toLocaleString('fr-FR', opts))
  .replace(/[\u202f\u00a0]/g, ' ');

export const FORME_FR = Object.freeze({
  circle: 'circulaire', square: 'carré', rect: 'rectangle (forme de la planche)'
});

/* Le champ « rayon » accepte n'importe quoi (vide, 12, 99999) : on borne, et on
   dit la valeur retenue plutôt que d'envoyer une requête absurde. */
export function bornerRayon(valeur, defaut = RAYON_DEFAUT) {
  const v = Number(valeur);
  if (!Number.isFinite(v) || v <= 0) return defaut;
  return Math.round(Math.max(RAYON_MIN, Math.min(RAYON_MAX, v)));
}

/**
 * Résumé de la zone d'étude, tel qu'il est affiché sous les champs.
 *
 * @param {object} o
 *   · radius       rayon demandé (m)
 *   · shape        'circle' | 'square' | 'rect'
 *   · paper, orientation  format de planche (le rectangle en dépend)
 *   · charge       rayon des données réellement disponibles (m) ; 0 = aucune
 * @returns {{rayon:number, forme:string, largeur:number, hauteur:number,
 *            diametre:number, surfaceM2:number, surfaceHa:number,
 *            echelle:number, couvert:boolean, depasse:number, libelle:string}}
 */
export function resumePerimetre({ radius, shape, paper, orientation, charge = 0 } = {}) {
  const rayon = bornerRayon(radius);
  const forme = formeEmprise({ shape });
  /* `dimensionsEmprise` est la fonction de la planche : le résumé et le dessin
     ne peuvent pas diverger. */
  const [largeur, hauteur] = dimensionsEmprise(
    { curR: rayon, shape: forme },
    { paper, orientation }
  );
  const surfaceM2 = Math.round(forme === 'circle'
    ? Math.PI * rayon * rayon
    : largeur * hauteur);
  const chargeBruite = Number(charge) > 0 ? Number(charge) : 0;
  const couvert = !chargeBruite || rayon <= chargeBruite;
  const depasse = couvert ? 0 : rayon - chargeBruite;
  const echelle = echelleDeZone(largeur, hauteur, paper, orientation);
  /* La plus grande échelle courante (1 : 10 000) ne contient pas forcément une
     zone de 3 km sur un A3 : on calcule ce que la planche montre réellement,
     plutôt que de laisser croire que tout y tient. */
  const [pw, ph] = formatPapier(paper, orientation);
  const montreLargeur = (pw - 2 * MARGIN) * echelle / 1000;
  const montreHauteur = (ph - 2 * MARGIN) * echelle / 1000;
  const couvre = largeur <= montreLargeur + 1e-6 && hauteur <= montreHauteur + 1e-6;
  const dimensions = forme === 'circle'
    ? `${fr(2 * rayon)} m de diamètre`
    : `${fr(largeur, { maximumFractionDigits: 0 })} × ${fr(hauteur, { maximumFractionDigits: 0 })} m`;
  const morceaux = [
    `zone ${FORME_FR[forme]}`,
    dimensions,
    `${fr(surfaceM2 / 10000, { maximumFractionDigits: 1 })} ha`,
    `1 : ${fr(echelle)} (auto)`
  ];
  return {
    rayon, forme, largeur, hauteur, diametre: 2 * rayon,
    surfaceM2, surfaceHa: surfaceM2 / 10000, echelle, couvert, depasse,
    couvre, montreLargeur, montreHauteur,
    libelle: morceaux.join(' · ')
  };
}

/* Échelle « auto » de la planche, recalculée ici sur les seules dimensions :
   `echelleAjustee` de la planche prend un contexte, pas un couple de mesures. */
export function echelleDeZone(largeur, hauteur, paper = 'A3', orientation = 'paysage') {
  const [pw, ph] = formatPapier(paper, orientation);
  const dispoW = Math.max(1, pw - 2 * MARGIN);
  const dispoH = Math.max(1, ph - 2 * MARGIN);
  const besoin = Math.max(1000 * largeur / dispoW, 1000 * hauteur / dispoH);
  return SCALES.find(s => s >= besoin) || SCALES[SCALES.length - 1];
}

/* Ce que l'emprise dessinée vaut réellement, quand les données chargées
   s'arrêtent plus près que la zone demandée. */
export function rayonDessinable(radius, charge) {
  const rayon = bornerRayon(radius);
  const limite = Number(charge) > 0 ? Number(charge) : 0;
  return limite ? Math.min(rayon, limite) : rayon;
}

/* Phrase d'état — une seule, pour que le panneau, le plan et le message
   d'export disent la même chose. */
export function phraseZone(resume, { sansDonnees = false, nom = '' } = {}) {
  const tete = nom ? `${nom} · ` : '';
  const corps = `${tete}${resume.libelle}`;
  if (sansDonnees) {
    return `${corps} · aucune donnée OpenStreetMap : fond vide, cadre et exports actifs`
      + (resume.couvre ? '' : ` · format insuffisant : à 1 : ${fr(resume.echelle)} la planche `
        + `ne montre que ${fr(resume.montreLargeur, { maximumFractionDigits: 0 })} × `
        + `${fr(resume.montreHauteur, { maximumFractionDigits: 0 })} m — agrandissez le format ou réduisez la zone`);
  }
  if (!resume.couvre) {
    return `${corps} · format insuffisant : à 1 : ${fr(resume.echelle)} la planche ne montre que `
      + `${fr(resume.montreLargeur, { maximumFractionDigits: 0 })} × `
      + `${fr(resume.montreHauteur, { maximumFractionDigits: 0 })} m — agrandissez le format (A2, A1, A0) ou réduisez la zone`;
  }
  if (!resume.couvert) {
    return `${corps} · les données chargées s’arrêtent à ${fr(resume.rayon - resume.depasse, { maximumFractionDigits: 0 })} m : `
      + `la planche reste à cette emprise tant que le site n’est pas récupéré à nouveau`;
  }
  return corps;
}
