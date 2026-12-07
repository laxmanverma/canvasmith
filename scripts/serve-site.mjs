/* The whole site on one port, laid out exactly as the Netlify build lays it out (scripts/netlify-build.mjs):
     /                    the Canvasmith editor (apps/demo)        /apps/demo/*, /packages/core/*, /docs/*
     /index.html          CapStudio's Caption studio               /edit         the Video editor
     /js, /css, /vendor…  CapStudio's own files                    /fonts/*      the caption fonts
     /panel/*             the Premiere Pro / After Effects panel (zip and installers made for this address)
   There is no server logic: every page does its work in the browser.
     node scripts/serve-site.mjs [port]      (default 8901; or PORT=9000)
   In development /packages/react/dist (built by `npm run dev`) is served too. */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installScript, panelZip } from './panel-pack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const cap = join(root, 'apps/demo/capstudio');
// CAPSTUDIO_TEST=1 (the browser tests): "/" is the Caption studio, and some test-only pages are added
const testing = !!process.env.CAPSTUDIO_TEST;
const tests = join(root, 'test/capstudio');
const TEST_MOUNTS = testing ? [['/__parity', join(tests, 'parity')], ['/__panel-src', join(cap, 'panel')],
  ['/__panel-ae', join(tests, 'ae')], ['/__panel', join(tests, 'panel')], ['/__media', join(tests, 'media')]] : [];
const port = +process.env.PORT || +process.argv[2] || 8901;

// First match wins: [url prefix, folder]
const MOUNTS = [
  ...TEST_MOUNTS,
  ['/apps/demo', join(root, 'apps/demo')], ['/packages', join(root, 'packages')], ['/docs', join(root, 'docs')],
  ['/fonts', join(cap, 'fonts')], ['/panel', join(cap, 'panel')], ['/', cap],
];
const PAGES = { '/': testing ? 'index.html' : 'apps/demo/index.html', '/edit': 'edit.html', '/edit.html': 'edit.html' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2', '.zip': 'application/zip',
  '.jsx': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon' };

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const site = `http://${req.headers.host}`;
    let path = normalize(decodeURIComponent(url.pathname));
    if (path === '/panel/capstudio-panel.zip' || path === '/premiere/capstudio-premiere.zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="capstudio-panel.zip"', 'Cache-Control': 'no-cache' });
      res.end(await panelZip(site)); return;
    }
    const inst = /^\/(?:panel|premiere)\/install\.(sh|ps1)$/.exec(path);
    if (inst) { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(installScript(inst[1], site)); return; }
    let mount = null, file;
    if (PAGES[path]) { file = resolve(PAGES[path].startsWith('apps/') ? root : cap, PAGES[path]); mount = '/'; }
    else {
      const [prefix, dir] = MOUNTS.find(([p]) => p === '/' || path === p || path.startsWith(`${p}/`));
      file = resolve(dir, `.${prefix === '/' ? path : path.slice(prefix.length)}`);
      mount = dir;
      if (file !== dir && !file.startsWith(dir + sep)) { res.writeHead(403).end(); return; }
    }
    let st = await stat(file);
    if (st.isDirectory()) { file = join(file, 'index.html'); st = await stat(file); }
    // unchanged files answer 304, so switching between the apps doesn't download them again
    const etag = `"${st.size}-${Math.round(st.mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag }).end(); return; }
    res.writeHead(200, { ETag: etag, 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
      // styles may be shown from cache while re-checked, or the Captions/Editor cross-fade is dropped with a console error
      'Cache-Control': /\/fonts\/.*\.(ttf|otf)$/.test(path) ? 'public, max-age=2592000, immutable' : path.startsWith('/css/') ? 'max-age=0, stale-while-revalidate=60' : 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
}).listen(port, () => console.log(`Site: http://localhost:${port}/   (Caption studio: /index.html, Video editor: /edit)`));
