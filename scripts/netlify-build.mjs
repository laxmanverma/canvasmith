/* Netlify build: assembles the static site in ./netlify-dist (netlify.toml publishes that folder).
   Only what the browser needs goes in: the editor, its core, the docs, the React bundle, and CapStudio's
   Video editor and Caption studio (its pages, scripts, fonts and Adobe panel). CapStudio has no server:
   every page works in the browser, so one static site is everything. The layout is the same as
   scripts/serve-site.mjs gives locally. */
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installScript, panelZip } from './panel-pack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}netlify-dist`;
rmSync(out, { recursive: true, force: true });
for (const dir of ['apps/demo', 'packages/core', 'docs']) cpSync(`${root}${dir}`, `${out}/${dir}`, { recursive: true, filter: (src) => !src.includes('apps/demo/capstudio') });

/* CapStudio: its static files are the site's root files (/index.html is the Caption studio, /edit the Video editor) */
cpSync(`${root}apps/demo/capstudio`, out, { recursive: true, filter: (src) => !/\/(README\.md|panel\.png)$|\/panel\/install/.test(src) });

/* the React page (apps/demo/react.html) needs its bundle; the plain editor works without it */
try {
  execSync('node scripts/build.mjs', { cwd: root, stdio: 'inherit' });
  cpSync(`${root}packages/react/dist`, `${out}/packages/react/dist`, { recursive: true });
} catch (e) {
  console.warn('React bundle not built — the plain editor is unaffected; apps/demo/react.html will be blank.');
}

/* the Adobe panel's download and install lines carry the site's own address */
const site = (process.env.SITE_URL || process.env.URL || process.env.DEPLOY_PRIME_URL || '').trim().replace(/\/$/, '');
if (!site) console.warn('SITE_URL (or Netlify\'s URL) is not set: the Adobe panel files are not built.');
else {
  mkdirSync(`${out}/panel`, { recursive: true });
  writeFileSync(`${out}/panel/capstudio-panel.zip`, await panelZip(site));
  for (const kind of ['sh', 'ps1']) writeFileSync(`${out}/panel/install.${kind}`, installScript(kind, site));
  console.log(`Adobe panel built for ${site}`);
}
/* JavaScript and CSS go in a folder named after their contents, /v/<hash>/, which the browser may keep for 30
   days without asking. The pages are re-checked on every load and point at the current folder, so a new build
   is served at once, and one page never mixes old and new files (the modules import each other relatively,
   inside the folder). The unversioned copies stay for the few absolute paths (/vendor, opencv, other hosts). */
const VERSIONED = ['js', 'css', 'packages/core', 'apps/demo/loader.js'];
const walk = (p) => (statSync(p).isDirectory() ? readdirSync(p).sort().flatMap((n) => walk(`${p}/${n}`)) : [p]);
const staging = `${out}/v/building`;
for (const dir of VERSIONED) cpSync(`${out}/${dir}`, `${staging}/${dir}`, { recursive: true });

/* Faster to load: each app's modules are bundled into a few minified files (shared parts and what's imported
   on demand stay separate), instead of the browser fetching dozens one chain after another. Styles and the
   loader are minified too. If this step can't run, the build stops rather than shipping something untested. */
const esbuild = (args) => execSync(`npx -y esbuild@0.24.2 ${args} --log-level=warning`, { cwd: out, stdio: 'inherit' });
const entries = ['js/app/main.js', 'js/editor/main.js', 'packages/core/src/index.js'];
esbuild(`${entries.join(' ')} --bundle --splitting --format=esm --minify --target=es2022 --charset=utf8 --outbase=. --outdir=v/building `
  + `--chunk-names=chunks/[name]-[hash] --allow-overwrite --external:/vendor/* --external:/js/*`);
for (const f of [...walk(`${staging}/css`).map((f) => f.slice(out.length + 1)), 'v/building/apps/demo/loader.js']) {
  esbuild(`${f} --minify --charset=utf8 --allow-overwrite --outfile=${f}`);
}

const hash = createHash('sha256');
for (const f of walk(staging)) hash.update(f.slice(staging.length)).update(readFileSync(f));
const v = `/v/${hash.digest('hex').slice(0, 10)}`;
renameSync(staging, `${out}${v}`);

const point = (page, pairs) => {
  let html = readFileSync(`${out}/${page}`, 'utf8');
  for (const [from, to] of pairs) {
    if (!html.includes(from)) throw new Error(`${page}: "${from}" not found, so it couldn't be pointed at the versioned files`);
    html = html.replaceAll(from, to);
  }
  writeFileSync(`${out}/${page}`, html);
};
const loader = ['src="/apps/demo/loader.js"', `src="${v}/apps/demo/loader.js"`];
point('index.html', [loader, ['href="css/', `href="${v}/css/`], ['src="js/', `src="${v}/js/`]]);
point('edit.html', [loader, ['href="css/', `href="${v}/css/`], ['src="js/', `src="${v}/js/`]]);
point('apps/demo/index.html', [loader, ["'../../packages/core/src/index.js'", `'${v}/packages/core/src/index.js'`]]);
console.log(`JavaScript and CSS versioned under ${v}/`);

/* the same rules as netlify.toml, inside the folder, so it also works when the folder is uploaded by hand */
writeFileSync(`${out}/_redirects`, '/  /apps/demo/index.html  200!\n/edit  /edit.html  200\n');
writeFileSync(`${out}/_headers`, [
  '/packages/*', '  Access-Control-Allow-Origin: *',
  // fonts are kept for 30 days without asking again: a changed font needs a new file name.
  // (fonts.json, their catalogue, is still checked on each load.)
  '/fonts/*.ttf', '  Cache-Control: public, max-age=2592000, immutable',
  // versioned by build (above), and the video library by its file name
  '/v/*', '  Cache-Control: public, max-age=2592000, immutable',
  '/vendor/*', '  Cache-Control: public, max-age=2592000, immutable',
].join('\n') + '\n');

console.log('netlify-dist ready');
