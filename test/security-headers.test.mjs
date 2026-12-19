/* En-têtes de sécurité : la politique est écrite deux fois (module serveur +
   `vercel.json`, qui ne sait pas importer du JavaScript). Ces tests sont là
   pour que les deux copies ne divergent pas, et pour que les garde-fous de la
   politique ne s'évaporent pas au détour d'un « ça bloque, ajoute une
   exception ». */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP, SECURITY_HEADERS, HSTS } from '../server/security-headers.mjs';

const racine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const vercel = JSON.parse(fs.readFileSync(path.join(racine, 'vercel.json'), 'utf8'));
const bloc = vercel.headers.find(h => h.source === '/(.*)' && h.headers.some(x => x.key === 'Content-Security-Policy'));
const entetesVercel = Object.fromEntries(bloc.headers.map(h => [h.key, h.value]));

const directive = (nom, texte = CSP) => {
  const morceau = texte.split(';').map(d => d.trim()).find(d => d.split(/\s+/)[0] === nom);
  return morceau ? morceau.split(/\s+/).slice(1) : null;
};

test('vercel.json porte exactement la politique du serveur', () => {
  assert.equal(entetesVercel['Content-Security-Policy'], CSP);
  for (const { key, value } of SECURITY_HEADERS) assert.equal(entetesVercel[key], value, key);
  assert.equal(entetesVercel['Strict-Transport-Security'], HSTS);
});

test('la CSP tient en une seule ligne d’en-tête, sans saut de ligne', () => {
  assert.ok(CSP.length > 200 && CSP.length < 1200, `longueur ${CSP.length}`);
  assert.ok(!/[\r\n]/.test(CSP));
  assert.equal(new Set(CSP.split(';').map(d => d.trim().split(/\s+/)[0])).size,
    CSP.split(';').length, 'aucune directive en double');
});

test('les scripts ne s’exécutent pas depuis un texte en ligne', () => {
  const src = directive('script-src');
  assert.deepEqual(src, ["'self'", "'wasm-unsafe-eval'", 'https://vercel.live']);
  assert.ok(!src.includes("'unsafe-inline'"));
  assert.ok(!src.includes("'unsafe-eval'"));
  assert.ok(!src.some(v => v.includes('*')), 'aucun joker de script');
});

test('les garde-fous de structure sont là', () => {
  assert.deepEqual(directive('object-src'), ["'none'"]);
  assert.deepEqual(directive('base-uri'), ["'self'"]);
  assert.deepEqual(directive('frame-ancestors'), ["'self'"]);
  assert.deepEqual(directive('form-action'), ["'self'"]);
  assert.equal(directive('default-src')[0], "'self'");
  assert.ok(directive('worker-src').includes("'self'"));
});

test('les aperçus Vercel restent utilisables', () => {
  /* L'outil de commentaires des aperçus injecte son script et son iframe :
     sans ces deux hôtes, les aperçus perdent l'outil — c'est la casse qu'on
     veut éviter. */
  assert.ok(directive('script-src').includes('https://vercel.live'));
  assert.ok(directive('frame-src').includes('https://vercel.live'));
  assert.ok(directive('connect-src').some(v => v.startsWith('https:')));
});

test('les serveurs posent bien les en-têtes', () => {
  const http = fs.readFileSync(path.join(racine, 'server/http.mjs'), 'utf8');
  assert.match(http, /securityHeaders\(\)/, 'server/http.mjs doit appliquer la politique');
  assert.equal((http.match(/\.\.\.securityHeaders\(\)/g) || []).length, 2,
    'réponses JSON et fichiers statiques');
});
