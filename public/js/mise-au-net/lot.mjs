/* Le lot d'export : un seul ZIP qui contient la planche (les trois vues), les
   fichiers de CAO, le PDF vectoriel et les géodonnées — plus un LISEZ-MOI qui
   dit ce que chaque fichier est et ne vaut pas.

   L'écrivain ZIP existant (`atelier/zip-writer.mjs`, sans compression, avec
   CRC32) est réutilisé : pas de nouvelle dépendance, et les archives produites
   se lisent avec `unzip`, PowerShell, Finder ou Python `zipfile`.
*/
import { createStoredZip } from '../atelier/zip-writer.mjs';

export const NOM_LOT = 'urbatrame-mise-au-net';

/** Nom de fichier sûr : ASCII sans accent, sans espace, sans séparateur. */
export function nomSûr(texte, defaut = 'sans-nom') {
  const s = String(texte ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || defaut;
}

/**
 * Texte du LISEZ-MOI : ce que contient le lot, à quelle échelle, d'où viennent
 * les données, et ce que les fichiers ne sont pas.
 */
export function lisezMoi({ titre, site, lieu, papier, orientation, echelle, vues = [], echelles = {}, fichiers = [], date = new Date() }) {
  const L = [];
  L.push('URBATRAME — MISE AU NET');
  L.push(titre ? `Projet : ${titre}` : 'Projet : (sans titre)');
  if (site) L.push(`Site : ${site}`);
  if (lieu) L.push(`Lieu : ${lieu}`);
  L.push(`Format : ${papier} ${orientation} · échelle ${echelle ? `1 : ${echelle}` : 'variable selon la vue'}`);
  L.push(`Date d’export : ${date.toISOString().slice(0, 10)}`);
  L.push('');
  L.push('CONTENU');
  for (const f of fichiers) L.push(`  ${f.name}${f.note ? `  — ${f.note}` : ''}`);
  if (vues.length) {
    L.push('');
    L.push('VUES');
    for (const v of vues) L.push(`  ${v.nom}${echelles[v.vue] ? `  — 1 : ${echelles[v.vue]}` : ''}`);
  }
  L.push('');
  L.push('À SAVOIR');
  L.push('  · Fonds OpenStreetMap (ODbL) et relief Terrarium : non officiels, couverture variable.');
  L.push('  · Le contour de parcelle est celui que vous avez saisi ou importé : aucune valeur');
  L.push('    juridique, ce n’est pas un extrait cadastral. Ce lot ne remplace pas un relevé de géomètre.');
  L.push('  · Hauteurs : valeur OSM quand elle existe, sinon estimation — la propriété');
  L.push('    hauteur_estimee des géodonnées le dit objet par objet.');
  L.push('  · SVG : tracés et textes vectoriels en millimètres, sans feuille de style ni filtre,');
  L.push('    font-family Helvetica/Arial — s’ouvre dans Illustrator, Inkscape, Affinity.');
  L.push('  · PDF : une page au format exact, échelle 1 : N réelle ; polices Base-14 non incorporées.');
  L.push('  · DXF : R12, unités mètres, calques séparés, géométrie au nord.');
  L.push('  · GeoJSON : WGS84 (RFC 7946), un fichier par nature d’objet.');
  L.push('');
  L.push('Attribution à conserver : © OpenStreetMap contributors (ODbL).');
  return L.join('\n') + '\n';
}

/**
 * Construit l'archive du lot.
 * @param {{fichiers:Array<{name:string,data:string|Uint8Array,note?:string}>, lisezMoi:string, maxBytes?:number}} o
 * @returns {{bytes:Uint8Array, noms:string[], octets:number}}
 */
export function construireLot({ fichiers, lisezMoi: lire, maxBytes = 40 * 1024 * 1024 }) {
  const tous = fichiers || [];
  if (!tous.length) {
    const error = new Error('LOT_VIDE');
    error.code = 'LOT_VIDE';
    throw error;
  }
  /* Aucun filtre silencieux : un fichier annoncé dans le LISEZ-MOI mais absent
     de l'archive est pire qu'une erreur (c'est arrivé : les géodonnées
     portaient `texte` au lieu de `data` et disparaissaient sans un mot). */
  const invalide = tous.find(f => !f || !f.name || f.data === undefined || f.data === null);
  if (invalide) {
    const error = new Error(`LOT_ENTREE_INVALIDE:${invalide?.name || 'sans nom'}`);
    error.code = 'LOT_ENTREE_INVALIDE';
    throw error;
  }
  const utiles = tous;
  const entries = utiles.map(f => ({ name: f.name, data: f.data }));
  if (lire) entries.push({ name: 'LISEZ-MOI.txt', data: lire });
  const bytes = createStoredZip(entries, { maxBytes });
  return { bytes, noms: entries.map(e => e.name), octets: bytes.byteLength };
}
