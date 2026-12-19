/* Mise au net · le soleil et les ombres portées
   ─────────────────────────────────────────────────────────────────────────
   Deux usages, un seul calcul :

     · le plan (ombres projetées au sol à l'échelle de la planche) ;
     · l'axonométrie (faces d'ombre posées sur le terrain, et lumière qui
       éclaire les façades du bon côté).

   La position du soleil n'est pas un curseur posé au hasard : elle se calcule
   à partir de la **latitude du site**, de la **date** et de l'**heure solaire**,
   avec la fonction `sunPosition` déjà écrite pour l'analyse architecturale de
   la rue (`archi-rue.mjs`) — pas de second moteur solaire dans le dépôt. Un
   forçage manuel (azimut, hauteur) reste possible, et il est alors écrit comme
   tel sur la planche.

   Aucune dépendance au DOM : la page et les tests Node évaluent ce module. */

import { sunPosition } from '../archi-rue.mjs';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/* Hypothèse par défaut, écrite sur la planche : solstice d'été, milieu de
   matinée solaire — l'heure où les ombres sont longues sans être illisibles. */
export const SOLEIL_DEFAUT = Object.freeze({ date: '2026-06-21', heure: 10 });

/* Jour de l'année (1–365) d'une date ISO « AAAA-MM-JJ », sans passer par le
   fuseau du navigateur : une planche doit donner le même dessin partout. */
export function jourDeLAnnee(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || '').trim());
  if (!m) return 172;                                        // 21 juin
  const annee = Number(m[1]), mois = Number(m[2]), jour = Number(m[3]);
  if (mois < 1 || mois > 12 || jour < 1 || jour > 31) return 172;
  const bissextile = (annee % 4 === 0 && annee % 100 !== 0) || annee % 400 === 0;
  const cumul = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  const n = cumul[mois - 1] + jour + (bissextile && mois > 2 ? 1 : 0);
  return Math.max(1, Math.min(bissextile ? 366 : 365, n));
}

/**
 * Position du soleil retenue pour la planche.
 * @param {object} ctx contexte du site (au moins `sLat`)
 * @param {object} o   options ; `o.soleil` accepte
 *                     { date, heure } pour un calcul, ou
 *                     { azimut, hauteur } pour un forçage manuel
 * @returns {{azimut:number, hauteur:number, date:string, heure:number, source:string}}
 */
export function soleilDeSite(ctx, o = {}) {
  const s = o.soleil && typeof o.soleil === 'object' ? o.soleil : {};
  const forcerAz = Number.isFinite(Number(s.azimut)) && s.azimut !== '' && s.azimut !== null;
  const forcerH = Number.isFinite(Number(s.hauteur)) && s.hauteur !== '' && s.hauteur !== null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(s.date || '')) ? String(s.date) : SOLEIL_DEFAUT.date;
  const heure = Number.isFinite(Number(s.heure)) ? Math.max(0, Math.min(24, Number(s.heure))) : SOLEIL_DEFAUT.heure;
  if (forcerAz || forcerH) {
    const soleil = sunPosition({ day: jourDeLAnnee(date), solarHour: heure, latitude: Number(ctx?.sLat) || 36 });
    return {
      azimut: forcerAz ? ((Number(s.azimut) % 360) + 360) % 360 : Math.round(soleil.azimuth),
      hauteur: forcerH ? Math.max(1, Math.min(89, Number(s.hauteur))) : Math.round(soleil.altitude),
      date, heure,
      source: 'forcé'
    };
  }
  const soleil = sunPosition({ day: jourDeLAnnee(date), solarHour: heure, latitude: Number(ctx?.sLat) || 36 });
  return {
    azimut: Math.round(((soleil.azimuth % 360) + 360) % 360),
    hauteur: Math.max(1, Math.min(89, Math.round(soleil.altitude))),
    date, heure,
    source: 'calculé'
  };
}

/* Décalage au sol (mètres locaux, X est / Y nord) de l'ombre d'un point situé
   à la hauteur `h`, pour un soleil d'azimut et de hauteur donnés.
   L'ombre s'éloigne du soleil : direction opposée à celle du soleil. */
export function decalageOmbre(h, soleil) {
  const alt = Math.max(1, Math.min(89, Number(soleil?.hauteur) || 45)) * D2R;
  const az = (Number(soleil?.azimut) || 0) * D2R;
  const longueur = (Number(h) > 0 ? Number(h) : 0) / Math.tan(alt);
  return [-Math.sin(az) * longueur, -Math.cos(az) * longueur];
}

/* Longueur de l'ombre au sol d'un point de hauteur `h` (mètres). */
export function longueurOmbre(h, hauteurSoleil) {
  const alt = Math.max(1, Math.min(89, Number(hauteurSoleil) || 45)) * D2R;
  return (Number(h) > 0 ? Number(h) : 0) / Math.tan(alt);
}

/**
 * Ombres portées d'un anneau de bâtiment : un quadrilatère par arête (de
 * l'arête haute à son ombre au sol) **et** l'emprise au sol elle-même, qui est
 * à l'ombre de son propre bâtiment.
 *
 * Les polygones se recouvrent : c'est voulu. Ils sont écrits dans un seul
 * tracé dont le remplissage « nonzero » fusionne les recouvrements, au lieu de
 * les assombrir les uns sur les autres.
 *
 * @param {number[][]} ring  emprise au sol, mètres locaux
 * @param {number} h         hauteur du bâtiment
 * @param {{azimut:number,hauteur:number}} soleil
 * @returns {number[][][]}   anneaux (le premier est l'emprise au sol)
 */
export function ombreDeRing(ring, h, soleil) {
  const pts = (ring || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (pts.length < 3) return [];
  const [ox, oy] = decalageOmbre(h, soleil);
  const out = [pts.map(([x, y]) => [x, y])];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) continue;
    out.push([
      [a[0], a[1]], [b[0], b[1]],
      [b[0] + ox, b[1] + oy], [a[0] + ox, a[1] + oy]
    ]);
  }
  return out;
}

/* Phrase écrite sur la planche : elle dit d'où vient le soleil, et si la
   position est calculée ou imposée. */
export function legendeSoleil(soleil) {
  const heure = Number(soleil?.heure);
  const hh = Number.isFinite(heure)
    ? `${String(Math.floor(heure)).padStart(2, '0')}h${String(Math.round((heure % 1) * 60)).padStart(2, '0')}`
    : '—';
  const date = String(soleil?.date || '').split('-').reverse().join('/');
  return `ombres portées · soleil ${soleil?.source === 'forcé' ? 'imposé' : date + ' ' + hh + ' (solaire)'}`
    + ` · azimut ${Math.round(Number(soleil?.azimut) || 0)}° · hauteur ${Math.round(Number(soleil?.hauteur) || 0)}°`;
}

/* Vecteur unitaire « vers le soleil » en repère local (X est, Y nord, Z haut) :
   sert à éclairer les faces de la maquette du bon côté. */
export function vecteurSoleil(soleil) {
  const alt = Math.max(1, Math.min(89, Number(soleil?.hauteur) || 45)) * D2R;
  const az = (Number(soleil?.azimut) || 0) * D2R;
  return [Math.sin(az) * Math.cos(alt), Math.cos(az) * Math.cos(alt), Math.sin(alt)];
}

/* Repère écran de l'axonométrie, pour vérifier qu'une face regarde le soleil :
   exposé ici parce que les tests s'en servent. */
export const enDegres = v => Math.round(v * R2D * 10) / 10;
