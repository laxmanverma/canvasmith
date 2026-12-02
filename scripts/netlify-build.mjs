/* Netlify build: assembles the static site in ./netlify-dist (netlify.toml publishes that folder).
   Only what the browser needs goes in — the editor, its core, the docs, and the React bundle — not the
   whole repo (CapStudio's server code, tests and tooling stay out of the published site).

   CapStudio is a Python server (captions, export) that Netlify can't run, so the editor's Video editor and
   Caption studio frames point at CapStudio running elsewhere — e.g. the Render service (render.yaml).
   Its address comes from the CAPSTUDIO_URL build setting (netlify.toml / Netlify's environment
   variables) and is written to apps/demo/capstudio.json, which the editor reads at start-up. */
import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}netlify-dist`;
rmSync(out, { recursive: true, force: true });
for (const dir of ['apps/demo', 'packages/core', 'docs']) cpSync(`${root}${dir}`, `${out}/${dir}`, { recursive: true });

/* the React page (apps/demo/react.html) needs its bundle; the plain editor works without it */
try {
  execSync('node scripts/build.mjs', { cwd: root, stdio: 'inherit' });
  cpSync(`${root}packages/react/dist`, `${out}/packages/react/dist`, { recursive: true });
} catch (e) {
  console.warn('React bundle not built — the plain editor is unaffected; apps/demo/react.html will be blank.');
}

const raw = (process.env.CAPSTUDIO_URL || '').trim();
if (!raw) {
  console.warn('CAPSTUDIO_URL is not set: the Video editor and Caption studio will say CapStudio isn\'t running.');
} else {
  let url;
  try { url = new URL(raw); } catch { throw new Error(`CAPSTUDIO_URL is not a valid address: ${raw}`); }
  if (url.protocol !== 'https:') throw new Error(`CAPSTUDIO_URL must be https (the site is served over https, which blocks http frames): ${raw}`);
  writeFileSync(`${out}/apps/demo/capstudio.json`, JSON.stringify({ url: url.origin + '/' }) + '\n');
  console.log(`Video editor and Caption studio will open from ${url.origin}/`);
}
console.log('netlify-dist ready');
