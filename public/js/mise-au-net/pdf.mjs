/* Mise au net · PDF vectoriel à l'échelle
   ─────────────────────────────────────────────────────────────────────────
   Le SVG de `planche.mjs` est déjà dessiné en millimètres papier : `width`
   vaut « 594mm », le `viewBox` 594 × 420, et l'échelle 1 : N est portée par le
   facteur mètres → millimètres. Ce module relit **ce même SVG** et le réécrit
   en opérateurs PDF, 1 unité = 1 mm = 72/25,4 pt. Le PDF qui en sort est donc
   vectoriel **et** exactement au format choisi : un A2 mesure 594 × 420 mm
   dans Acrobat, pas la taille d'une fenêtre de navigateur.

   Ce n'est pas une impression de page web : aucun raster, aucune mise à
   l'échelle implicite, aucune dépendance externe. Le sous-ensemble SVG émis
   par la planche est volontairement petit — `path` (M/L/Z), `circle`, `rect`,
   `text`, `g` avec `transform="rotate(a x y)"`, `clip-path`, `pattern` de
   hachures — et c'est tout ce que ce traducteur accepte. Un élément inconnu
   est compté dans `ignores` plutôt que dessiné de travers.

   Limites assumées : polices Base-14 (Helvetica, Helvetica-Bold), donc pas
   d'incorporation de fonte ; les accents sont en Latin-1 (WinAnsiEncoding),
   ce qui couvre le français ; les hachures deviennent des motifs PDF, pas des
   images. */

const PT = 72 / 25.4;              // 1 mm = 2,8346 pt

/* Chaîne d'octets Latin-1 : les décalages du PDF valent des octets, pas des
   caractères Unicode. Tout ce qui sort d'ici tient sur un octet. */
function octetsLatin1(str) {
  const s = String(str).replace(/[^\x00-\xff]/g, '?');
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
const H = 1000;                    // unités de largeur des polices Base-14

/* Largeurs Helvetica /1000 (AFM, caractères 32 → 126). Elles servent à
   centrer et à aligner à droite comme le fait `text-anchor`. */
const LARGEURS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584
];

export function largeurHelvetica(texte, taille) {
  let total = 0;
  const s = String(texte ?? '');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    total += (c >= 32 && c <= 126 ? LARGEURS[c - 32] : 556) / H;
  }
  return total * taille;
}

/* ─────────────────────────── couleurs et nombres ─────────────────────────── */

const n3 = v => (Math.round(v * 1000) / 1000).toString();

function couleur(valeur) {
  if (!valeur || valeur === 'none' || valeur === 'transparent') return null;
  const v = valeur.trim().toLowerCase();
  if (v.startsWith('#')) {
    const hex = v.length === 4
      ? v.slice(1).split('').map(c => c + c).join('')
      : v.slice(1, 7);
    if (hex.length !== 6) return null;
    return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  }
  const m = v.match(/^(?:rgb|hsl)a?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    if (v.startsWith('rgb')) {
      const n = parts.slice(0, 3).map(p => (p.endsWith('%') ? parseFloat(p) * 2.55 : parseFloat(p)));
      if (n.every(Number.isFinite)) return n.map(x => Math.max(0, Math.min(1, x / 255)));
    } else {
      const h = parseFloat(parts[0]) || 0;
      const s = (parseFloat(parts[1]) || 0) / 100;
      const l = (parseFloat(parts[2]) || 0) / 100;
      return hslVersRgb(h, s, l);
    }
  }
  const nommees = {
    white: [1, 1, 1], black: [0, 0, 0], red: [1, 0, 0], none: null,
    grey: [0.5, 0.5, 0.5], gray: [0.5, 0.5, 0.5]
  };
  return nommees[v] || null;
}

function hslVersRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs(hp % 2 - 1));
  const t = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x]
    : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return t.map(v => Math.max(0, Math.min(1, v + m)));
}

const opacite = v => (v === undefined || v === '' || isNaN(Number(v)) ? 1 : Math.max(0, Math.min(1, Number(v))));

/* ─────────────────────────── lecture du SVG ─────────────────────────── */

const ATTRS = /([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const decoder = s => String(s ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&amp;/g, '&');

function attributs(source) {
  const out = {};
  ATTRS.lastIndex = 0;
  let m;
  while ((m = ATTRS.exec(source))) out[m[1]] = m[2] !== undefined ? m[2] : m[3];
  return out;
}

/* Transformations SVG du sous-ensemble émis : rotate(a), rotate(a cx cy),
   translate(tx ty), scale(s). Toute autre est ignorée et signalée. */
function matricesDe(transform, ignores) {
  const out = [];
  if (!transform) return out;
  const re = /(rotate|translate|scale|matrix)\s*\(([^)]*)\)/g;
  let m;
  while ((m = re.exec(transform))) {
    const n = m[2].split(/[\s,]+/).filter(Boolean).map(Number);
    if (m[1] === 'rotate' && n.length >= 1) {
      const a = n[0] * Math.PI / 180;
      const cos = Math.cos(a), sin = Math.sin(a);
      const cx = n[1] || 0, cy = n[2] || 0;
      out.push([cos, sin, -sin, cos, cx - cx * cos + cy * sin, cy - cx * sin - cy * cos]);
    } else if (m[1] === 'translate' && n.length >= 1) {
      out.push([1, 0, 0, 1, n[0] || 0, n[1] || 0]);
    } else if (m[1] === 'scale' && n.length >= 1) {
      out.push([n[0] || 1, 0, 0, n.length > 1 ? n[1] : (n[0] || 1), 0, 0]);
    } else if (m[1] === 'matrix' && n.length === 6) {
      out.push(n);
    } else {
      ignores.push(`transform ${m[1]}`);
    }
  }
  return out;
}

const IDENTITE = [1, 0, 0, 1, 0, 0];
const multiplier = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]
];

/* Chemin : uniquement les commandes absolues M/L/H/V/Z et leurs relatives.
   Aucune courbe n'est émise par la planche ; si elle en émettait, elle serait
   signalée au lieu d'être approximée en silence. */
function chemin(d, ignores) {
  const jetons = String(d || '').match(/[MmLlHhVvZzCcSsQqAaTt]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) || [];
  const ops = [];
  let i = 0, cmd = '', x = 0, y = 0, depart = [0, 0], nb = 0;
  while (i < jetons.length) {
    const jeton = jetons[i];
    if (/^[a-zA-Z]$/.test(jeton)) { cmd = jeton; i++; nb = 0; if (/[Zz]/.test(cmd)) { ops.push('h'); x = depart[0]; y = depart[1]; } continue; }
    const relatif = cmd === cmd.toLowerCase();
    if (/[MLml]$/.test(cmd)) {
      const nx = parseFloat(jetons[i]), ny = parseFloat(jetons[i + 1]);
      x = relatif ? x + nx : nx; y = relatif ? y + ny : ny;
      i += 2;
      if (/[Mm]/.test(cmd) && nb === 0) { ops.push('m', x, y); depart = [x, y]; cmd = relatif ? 'l' : 'L'; }
      else ops.push('l', x, y);
      nb++;
    } else if (/[Hh]$/.test(cmd)) {
      const nx = parseFloat(jetons[i]);
      x = relatif ? x + nx : nx; i++;
      ops.push('l', x, y); nb++;
    } else if (/[Vv]$/.test(cmd)) {
      const ny = parseFloat(jetons[i]);
      y = relatif ? y + ny : ny; i++;
      ops.push('l', x, y); nb++;
    } else {
      ignores.push(`commande de chemin ${cmd}`);
      i++;
    }
  }
  if (!ops.length) return '';
  const sortie = [];
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    if (op === 'm' || op === 'l') {
      sortie.push(`${n3(ops[k + 1] * PT)} ${n3(ops[k + 2] * PT)} ${op === 'm' ? 'm' : 'l'}`);
      k += 2;
    } else if (op === 'h') sortie.push('h');
  }
  return sortie.join('\n');
}

function cercleVersChemin(cx, cy, r) {
  const k = 0.5522847498 * r;
  const p = (x, y) => `${n3(x * PT)} ${n3(y * PT)}`;
  return [
    `${p(cx + r, cy)} m`,
    `${p(cx + r, cy + k)} ${p(cx + k, cy + r)} ${p(cx, cy + r)} c`,
    `${p(cx - k, cy + r)} ${p(cx - r, cy + k)} ${p(cx - r, cy)} c`,
    `${p(cx - r, cy - k)} ${p(cx - k, cy - r)} ${p(cx, cy - r)} c`,
    `${p(cx + k, cy - r)} ${p(cx + r, cy - k)} ${p(cx + r, cy)} c`,
    'h'
  ].join('\n');
}

/* ─────────────────────────── écriture du PDF ─────────────────────────── */

const echapperTexte = s => String(s ?? '')
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
  .replace(/\u2014|\u2013/g, '-').replace(/\u00a0/g, ' ')
  .replace(/[^\x00-\xff]/g, '?')
  .replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

/**
 * Traduit une planche SVG (millimètres) en PDF vectoriel au format exact.
 * @param {string} svg  sortie de renderPlanche / renderAxo / renderCoupe
 * @param {object} [o]  { titre, auteur }
 * @returns {{pdf:Buffer, pages:number, largeurMm:number, hauteurMm:number,
 *            chemins:number, textes:number, ignores:string[], octets:number}}
 */
export function plancheVersPdf(svg, o = {}) {
  if (typeof svg !== 'string' || !/<svg/i.test(svg)) {
    const e = new Error('SVG_REQUIRED');
    e.code = 'SVG_REQUIRED';
    throw e;
  }
  const racine = svg.match(/<svg\b([^>]*)>/i);
  const attrs = attributs(racine ? racine[1] : '');
  let largeurMm = parseFloat(attrs.width);
  let hauteurMm = parseFloat(attrs.height);
  const vb = (attrs.viewBox || '').split(/[\s,]+/).filter(Boolean).map(Number);
  if (!Number.isFinite(largeurMm) || !Number.isFinite(hauteurMm)) {
    largeurMm = vb[2] || 297; hauteurMm = vb[3] || 210;
  }
  /* Le viewBox fait foi quand il diffère de la taille physique : 1 unité
     n'est alors plus 1 mm, et tout le dessin suit ce facteur. */
  const unitesParMm = vb.length === 4 && vb[2] > 0 && vb[3] > 0
    ? [(vb[2] / largeurMm), (vb[3] / hauteurMm)]
    : [1, 1];

  const ignores = [];
  const motifs = [];            // { id, largeur, hauteur, rotation, traits }
  const clips = [];             // { id, x, y, largeur, hauteur }
  const gstates = new Map();    // « ca|CA » → { nom, ca, CA }
  const style = {               // style hérité, valeurs SVG par défaut
    fill: '#000000', stroke: 'none', 'stroke-width': '1', 'fill-opacity': '1',
    opacity: '1', 'stroke-dasharray': '', 'fill-rule': 'nonzero',
    'stroke-linejoin': '', 'font-size': '10', 'text-anchor': 'start',
    'letter-spacing': '0', 'stroke-opacity': '1'
  };

  const ops = [];
  let chemins = 0, textes = 0;

  const gstate = (ca, CA) => {
    const cle = `${ca}|${CA}`;
    if (!gstates.has(cle)) gstates.set(cle, { nom: `GS${gstates.size + 1}`, ca, CA });
    return gstates.get(cle);
  };

  const peindre = (chemin, st, ferme) => {
    const trait = couleur(st.stroke);
    const fond = /^url\(#/.test(st.fill) ? st.fill.match(/#([^)]+)/)[1] : null;
    const remplissage = fond ? null : couleur(st.fill);
    const aUnTrait = Boolean(trait);
    const aUnFond = Boolean(fond) || Boolean(remplissage);
    if (!aUnTrait && !aUnFond) return;
    ops.push('q');
    const ca = opacite(st.opacity) * opacite(st['fill-opacity']);
    const CA = opacite(st.opacity) * opacite(st['stroke-opacity']);
    if (ca < 1 || CA < 1) ops.push(`/${gstate(ca, CA).nom} gs`);
    if (aUnFond) {
      if (fond) ops.push('/Pattern cs', `/${motifDe(fond)} scn`);
      else ops.push(`${remplissage.map(n3).join(' ')} rg`);
    }
    if (aUnTrait) {
      ops.push(`${trait.map(n3).join(' ')} RG`, `${n3((parseFloat(st['stroke-width']) || 1) * PT)} w`);
      if (st['stroke-linejoin'] === 'round') ops.push('1 j');
      if (st['stroke-linecap'] === 'round') ops.push('1 J');
      const tirets = String(st['stroke-dasharray'] || '').split(/[\s,]+/).filter(v => v !== '').map(Number);
      if (tirets.length && tirets.every(v => v >= 0)) ops.push(`[${tirets.map(v => n3(v * PT)).join(' ')}] 0 d`);
    }
    ops.push(chemin);
    const regle = st['fill-rule'] === 'evenodd' ? 'B*' : 'B';
    if (aUnFond && aUnTrait) ops.push(regle);
    else if (aUnFond) ops.push(st['fill-rule'] === 'evenodd' ? 'f*' : 'f');
    else ops.push('S');
    ops.push('Q');
    chemins++;
  };

  /* Motif de hachures : le SVG décrit des lignes dans une tuile ; on en fait
     un motif de remplissage PDF de même pas et de même rotation. */
  const motifDe = id => {
    let index = motifs.findIndex(m => m.id === id);
    if (index < 0) { motifs.push({ id, largeur: 4, hauteur: 4, rotation: 45, traits: [] }); index = motifs.length - 1; }
    return `P${index + 1}`;
  };

  /* Parcours : pile de contextes (style + transformations + clip). */
  const pile = [{ style: { ...style }, matrice: IDENTITE, clip: null }];
  const courant = () => pile[pile.length - 1];
  const hygiene = valeurs => {
    const s = { ...courant().style };
    for (const [k, v] of Object.entries(valeurs)) if (v !== undefined && k !== 'id' && k !== 'class' && k !== 'transform' && k !== 'd' && k !== 'x' && k !== 'y' && k !== 'width' && k !== 'height' && k !== 'cx' && k !== 'cy' && k !== 'r' && k !== 'points' && k !== 'clip-path' && k !== 'x1' && k !== 'x2' && k !== 'y1' && k !== 'y2') s[k] = v;
    return s;
  };

  const jeton = /<[^>]+>|[^<]+/g;
  let m;
  let dansDefs = 0;
  let motifCourant = null;
  let clipCourant = null;
  let texteCourant = null;
  let dernier = null;
  const ouvrir = [];

  while ((m = jeton.exec(svg))) {
    const morceau = m[0];
    if (morceau.startsWith('</')) {
      const nom = morceau.slice(2).replace(/[\s>]/g, '').toLowerCase();
      if (nom === 'defs') { dansDefs = Math.max(0, dansDefs - 1); continue; }
      if (nom === 'pattern') { motifCourant = null; continue; }
      if (nom === 'clippath') { clipCourant = null; continue; }
      if (nom === 'text' && texteCourant) {
        const taille = (parseFloat(texteCourant.style['font-size']) || 10);
        const contenu = texteCourant.contenu.join('').replace(/\s+/g, ' ').trim();
        if (contenu) {
          const largeur = largeurHelvetica(contenu, taille)
            + (parseFloat(texteCourant.style['letter-spacing']) || 0) * (contenu.length - 1);
          const ancre = texteCourant.style['text-anchor'];
          const decalage = ancre === 'middle' ? -largeur / 2 : ancre === 'end' ? -largeur : 0;
          const [x, y] = texteCourant.position;
          const c = couleur(texteCourant.style.fill) || [0, 0, 0];
          ops.push('q');
          const ca = opacite(texteCourant.style.opacity) * opacite(texteCourant.style['fill-opacity']);
          if (ca < 1) ops.push(`/${gstate(ca, ca).nom} gs`);
          const espacement = parseFloat(texteCourant.style['letter-spacing']) || 0;
          ops.push('BT', `/F${/bold/i.test(texteCourant.style['font-weight'] || '') ? 2 : 1} ${n3(taille * PT)} Tf`);
          if (espacement) ops.push(`${n3(espacement * PT)} Tc`);
          /* Le contenu est dessiné dans un repère inversé en Y (origine en
             haut, comme le SVG) : la matrice de texte le redresse. */
          ops.push(`1 0 0 -1 ${n3((x + decalage) * PT)} ${n3(y * PT)} Tm`);
          ops.push(`${c.map(n3).join(' ')} rg`);
          ops.push(`(${echapperTexte(contenu)}) Tj`, 'ET', 'Q');
          textes++;
        }
        texteCourant = null;
        continue;
      }
      if (nom === 'g' || nom === 'svg') {
        const etat = ouvrir.pop();
        if (etat) {
          if (etat.transforme) ops.push('Q');
          if (etat.clip) ops.push('Q');
          pile.pop();
        }
        continue;
      }
      continue;
    }
    if (!morceau.startsWith('<')) {
      if (texteCourant) texteCourant.contenu.push(morceau);
      continue;
    }

    const nomBrut = morceau.slice(1).replace(/\/?>$/, '').split(/[\s/>]/)[0].toLowerCase();
    const autoFermant = /\/>$/.test(morceau);
    const a = attributs(morceau.slice(1 + nomBrut.length));

    if (nomBrut === 'svg' || nomBrut === 'defs') { if (nomBrut === 'defs') { dansDefs++; } continue; }
    if (nomBrut === 'title' || nomBrut === 'desc') continue;

    if (dansDefs) {
      if (nomBrut === 'pattern') {
        motifCourant = {
          id: a.id, largeur: parseFloat(a.width) || 2, hauteur: parseFloat(a.height) || 2,
          rotation: 0, traits: []
        };
        const r = String(a.patternTransform || '').match(/rotate\(\s*(-?[\d.]+)/);
        if (r) motifCourant.rotation = Number(r[1]);
        if (!autoFermant) { /* le contenu suit */ }
        continue;
      }
      if (nomBrut === 'line' && motifCourant) {
        motifCourant.traits.push({
          x1: parseFloat(a.x1) || 0, y1: parseFloat(a.y1) || 0,
          x2: parseFloat(a.x2) || 0, y2: parseFloat(a.y2) || 0,
          stroke: a.stroke || '#000000', largeur: parseFloat(a['stroke-width']) || 0.3
        });
        continue;
      }
      if (nomBrut === 'clippath') { clipCourant = { id: a.id, rects: [] }; continue; }
      if (nomBrut === 'rect' && clipCourant) {
        clipCourant.rects.push({
          x: parseFloat(a.x) || 0, y: parseFloat(a.y) || 0,
          l: parseFloat(a.width) || 0, h: parseFloat(a.height) || 0
        });
        clips.push(clipCourant);
        continue;
      }
      continue;
    }

    if (nomBrut === 'g') {
      const etatG = { transforme: false, clip: null };
      const matrice = matricesDe(a.transform, ignores).reduce((acc, mm) => multiplier(acc, mm), IDENTITE);
      pile.push({ style: hygiene(a), matrice, clip: courant().clip });
      if (a.transform) {
        /* Mêmes conventions de matrice qu'en SVG ([a b c d e f]) ; seule la
           translation est en millimètres à convertir en points. */
        ops.push('q');
        ops.push(`${n3(matrice[0])} ${n3(matrice[1])} ${n3(matrice[2])} ${n3(matrice[3])} `
          + `${n3(matrice[4] * PT)} ${n3(matrice[5] * PT)} cm`);
        etatG.transforme = true;
      }
      const idClip = String(a['clip-path'] || '').match(/#([^)"]+)/);
      if (idClip) {
        const clip = clips.find(c => c.id === idClip[1]);
        if (clip && clip.rects.length) {
          ops.push('q');
          for (const r of clip.rects) {
            ops.push(`${n3(r.x * PT)} ${n3(r.y * PT)} ${n3(r.l * PT)} ${n3(r.h * PT)} re`);
          }
          ops.push('W n');
          etatG.clip = idClip[1];
          pile[pile.length - 1].clip = idClip[1];
        } else ignores.push(`clip-path ${idClip[1]}`);
      }
      if (!autoFermant) ouvrir.push(etatG);
      else {
        if (etatG.transforme) ops.push('Q');
        if (etatG.clip) ops.push('Q');
        pile.pop();
      }
      continue;
    }

    const st = hygiene(a);
    const matrice = courant().matrice;

    if (nomBrut === 'path') {
      const d = chemin(a.d, ignores);
      if (d) peindre(d, st, true);
      dernier = 'path';
    } else if (nomBrut === 'rect') {
      const x = parseFloat(a.x) || 0, y = parseFloat(a.y) || 0;
      const l = parseFloat(a.width) || 0, hh = parseFloat(a.height) || 0;
      if (l > 0 && hh > 0) {
        peindre(`${n3(x * PT)} ${n3(y * PT)} ${n3(l * PT)} ${n3(hh * PT)} re`, st, true);
      }
      dernier = 'rect';
    } else if (nomBrut === 'circle') {
      const cx = parseFloat(a.cx) || 0, cy = parseFloat(a.cy) || 0, r = parseFloat(a.r) || 0;
      if (r > 0) peindre(cercleVersChemin(cx, cy, r), st, true);
      dernier = 'circle';
    } else if (nomBrut === 'line') {
      const x1 = parseFloat(a.x1) || 0, y1 = parseFloat(a.y1) || 0;
      const x2 = parseFloat(a.x2) || 0, y2 = parseFloat(a.y2) || 0;
      peindre(`${n3(x1 * PT)} ${n3(y1 * PT)} m ${n3(x2 * PT)} ${n3(y2 * PT)} l`, st, false);
      dernier = 'line';
    } else if (nomBrut === 'text') {
      texteCourant = {
        style: st, contenu: [],
        position: [parseFloat(a.x) || 0, parseFloat(a.y) || 0],
        matrice
      };
      dernier = 'text';
    } else if (nomBrut === 'tspan') {
      if (texteCourant) {
        texteCourant.style = st;
        if (a.x !== undefined) texteCourant.position[0] = parseFloat(a.x);
        if (a.y !== undefined) texteCourant.position[1] = parseFloat(a.y);
      }
    } else {
      ignores.push(nomBrut);
    }
    void dernier;
  }

  /* Un motif déclaré mais jamais utilisé n'a pas à entrer dans le PDF. */
  const utilises = [...new Set(ops.map(op => String(op).match(/^\/(P\d+) scn$/)).filter(Boolean).map(x => x[1]))];
  const motifsGardes = motifs
    .map((m0, i) => ({ ...m0, nom: `P${i + 1}` }))
    .filter(m0 => utilises.includes(m0.nom));
  const renommage = new Map(motifsGardes.map((m0, i) => [m0.nom, `P${i + 1}`]));
  const contenu = ops.map(op => {
    const mm = String(op).match(/^\/(P\d+) scn$/);
    return mm ? `/${renommage.get(mm[1])} scn` : op;
  });

  const largeurPt = largeurMm * PT;
  const hauteurPt = hauteurMm * PT;
  const flux = ['q', `1 0 0 -1 0 ${n3(hauteurPt)} cm`,
    ...(unitesParMm[0] !== 1 || unitesParMm[1] !== 1
      ? [`${n3(unitesParMm[0])} 0 0 ${n3(unitesParMm[1])} 0 0 cm`] : []),
    ...contenu, 'Q'].join('\n');

  /* ── assemblage des objets ── */
  const objets = [];
  objets[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objets[2] = '<< /Type /Pages /Kids [5 0 R] /Count 1 >>';
  objets[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objets[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const ressources = [];
  const gsObjets = [];
  if (gstates.size) {
    const entrees = [];
    for (const g of gstates.values()) {
      const numero = 7 + gsObjets.length;
      gsObjets.push(numero);
      objets[numero] = `<< /Type /ExtGState /ca ${n3(g.ca)} /CA ${n3(g.CA)} >>`;
      entrees.push(`/${g.nom} ${numero} 0 R`);
    }
    ressources.push(`/ExtGState << ${entrees.join(' ')} >>`);
  }
  const motifsObjets = [];
  for (const motif of motifsGardes) {
    const numero = 7 + gsObjets.length + motifsObjets.length;
    const a = motif.rotation * Math.PI / 180;
    const traits = motif.traits.map(t => {
      const c = couleur(t.stroke) || [0, 0, 0];
      return `${c.map(n3).join(' ')} RG ${n3(t.largeur * PT)} w `
        + `${n3(t.x1 * PT)} ${n3(t.y1 * PT)} m ${n3(t.x2 * PT)} ${n3(t.y2 * PT)} l S`;
    }).join('\n');
    objets[numero] = `<< /Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 `
      + `/BBox [0 0 ${n3(motif.largeur * PT)} ${n3(motif.hauteur * PT)}] `
      + `/XStep ${n3(motif.largeur * PT)} /YStep ${n3(motif.hauteur * PT)} `
      + `/Matrix [${n3(Math.cos(a))} ${n3(Math.sin(a))} ${n3(-Math.sin(a))} ${n3(Math.cos(a))} 0 0] `
      + `/Resources << >> /Length ${traits.length} >>\nstream\n${traits}\nendstream`;
    motifsObjets.push(numero);
  }
  if (motifsGardes.length) {
    ressources.push(`/Pattern << ${motifsGardes.map((m0, i) => `/${m0.nom} ${motifsObjets[i]} 0 R`).join(' ')} >>`);
  }
  ressources.push('/Font << /F1 3 0 R /F2 4 0 R >>');
  const contenuObj = 7 + gsObjets.length + motifsObjets.length;
  objets[5] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n3(largeurPt)} ${n3(hauteurPt)}] `
    + `/Resources << ${ressources.join(' ')} >> /Contents ${contenuObj} 0 R >>`;
  objets[6] = `<< /Title (${echapperTexte(o.titre || 'Mise au net')}) `
    + `/Producer (UrbaTrame · Mise au net) /Creator (UrbaTrame) `
    + `${o.auteur ? `/Author (${echapperTexte(o.auteur)}) ` : ''}`
    + `/CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`;
  objets[contenuObj] = `<< /Length ${flux.length} >>\nstream\n${flux}\nendstream`;

  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const decalages = [0];
  const total = objets.length;
  for (let i = 1; i < total; i++) {
    if (!objets[i]) { objets[i] = '<< >>'; }
    decalages[i] = pdf.length;
    pdf += `${i} 0 obj\n${objets[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) xref += `${String(decalages[i]).padStart(10, '0')} 00000 n \n`;
  pdf += xref + `trailer\n<< /Size ${total} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return {
    pdf: octetsLatin1(pdf),
    pages: 1,
    largeurMm: Math.round(largeurMm * 10) / 10,
    hauteurMm: Math.round(hauteurMm * 10) / 10,
    chemins,
    textes,
    ignores: [...new Set(ignores)],
    octets: pdf.length
  };
}
