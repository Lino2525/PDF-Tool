// Erzeugt sw.js mit vollständiger Offline-Dateiliste und Inhalts-Hash als Version.
// Aufruf: node tools/build-sw.mjs
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

const root = new URL('..', import.meta.url).pathname;
const skip = new Set(['.git', 'tools', 'test', 'node_modules', 'sw.js', 'README.md', '.gitignore', '.nojekyll']);

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name) || name.endsWith('.map') || name === 'LICENSE' || name === 'LICENSE.md') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(relative(root, p).split('\\').join('/'));
  }
  return out;
}

const files = walk(root, []).sort();
const h = createHash('sha256');
for (const f of files) { h.update(f); h.update(readFileSync(join(root, f))); }
const version = h.digest('hex').slice(0, 12);
const assets = ['./', ...files.map((f) => './' + f)];

const sw = `// Automatisch erzeugt von tools/build-sw.mjs – nicht von Hand bearbeiten.
const VERSION = '${version}';
const CACHE = 'pdftool-' + VERSION;
const ASSETS = ${JSON.stringify(assets, null, 0)};

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('pdftool-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Nur eigene Dateien, immer zuerst aus dem Offline-Speicher
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const idx = await c.match('./');
        if (idx) return idx;
      }
      return fetch(req);
    }),
  );
});
`;
writeFileSync(join(root, 'sw.js'), sw);
console.log(`sw.js: ${assets.length} Dateien, Version ${version}`);
