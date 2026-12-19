/* Couche HTTP : envoi de réponses, lecture du corps, IP cliente, fichiers
   statiques. Aucune dépendance externe — le projet tient en Node standard. */
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { securityHeaders } from './security-headers.mjs';

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.wasm': 'application/wasm'
};

/* Identifiant de trace commun à toutes les réponses d'une instance : il permet
   de rattacher un incident signalé par un utilisateur à un journal serveur. */
export const TRACE = crypto.randomBytes(4).toString('hex');

export function log(...a) {
  console.log(new Date().toISOString().slice(11, 19), ...a);
}

export function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': type,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Expose-Headers': 'X-EM-Trace, Retry-After',
    'X-EM-Trace': TRACE,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...securityHeaders(),
    ...extra
  });
  res.end(payload);
}

export function readBody(req, limit = 4 * 1024 * 1024) {
  /* Certaines plateformes serverless analysent le corps avant de nous appeler
     et le posent sur `req.body` : on le reprend tel quel plutôt que d'attendre
     un flux déjà consommé. Ailleurs (serveur Node), c'est le flux qui parle. */
  const pre = req.body;
  if (pre !== undefined && pre !== null) {
    if (Buffer.isBuffer(pre)) return Promise.resolve(pre);
    if (typeof pre === 'string') return Promise.resolve(Buffer.from(pre));
    if (typeof pre === 'object') {
      const ct = String(req.headers?.['content-type'] || '');
      const text = ct.includes('application/x-www-form-urlencoded')
        ? new URLSearchParams(Object.entries(pre).map(([k, v]) => [k, String(v)])).toString()
        : JSON.stringify(pre);
      return Promise.resolve(Buffer.from(text));
    }
  }
  return new Promise((resolve, reject) => {
    let n = 0;
    const chunks = [];
    req.on('data', c => {
      n += c.length;
      if (n > limit) { reject(new Error('TOO_LARGE')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* Derrière un proxy, la vraie IP est la première de X-Forwarded-For. */
export const clientIp = req =>
  (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
  req.socket.remoteAddress || '0.0.0.0';

/* Règle perf 27 : un asset servit avec ?v=<version> est immuable (nom + empreinte
   de version dans l'URL) -> cache navigateur d'un an. Sans ?v=, on reste prudent. */
export function cacheControlFor(urlPath, ext) {
  if (ext === '.html') return 'no-store';
  const hasV = /[?&]v=[^&]+/.test(urlPath);
  return hasV ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
}

export async function serveStatic(req, res, urlPath, publicDir) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const full = path.join(publicDir, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!full.startsWith(publicDir)) return send(res, 403, 'Forbidden', 'text/plain');
  try {
    const st = await fsp.stat(full);
    if (st.isDirectory()) return serveStatic(req, res, path.join(rel, 'index.html'), publicDir);
    const ext = path.extname(full).toLowerCase();
    let data = await fsp.readFile(full);
    /* Règle perf 9 : compression des réponses texte (prod Vercel le fait déjà en
       brotli automatiquement ; ceci couvre le serveur local). > 1 Ko seulement. */
    const compressible = /\.(html|css|js|mjs|json|svg|xml|txt|md|webmanifest)$/.test(ext);
    let encoding = null;
    if (compressible && data.length > 1024) {
      const accept = String(req.headers?.['accept-encoding'] || '');
      if (/\bbr\b/.test(accept)) { data = zlib.brotliCompressSync(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: data.length > 500_000 ? 5 : 11 } }); encoding = 'br'; }
      else if (/\bgzip\b/.test(accept)) { data = zlib.gzipSync(data, { level: 6 }); encoding = 'gzip'; }
    }
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-EM-Trace': TRACE,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': cacheControlFor(urlPath, ext),
      'Vary': 'Accept-Encoding',
      ...securityHeaders()
    };
    if (encoding) headers['Content-Encoding'] = encoding;
    res.writeHead(200, headers);
    res.end(data);
  } catch {
    send(res, 404, 'Not found', 'text/plain');
  }
}
