/* The Adobe panel as downloads: capstudio-panel.zip (the panel's files, pointed at a site) and the two
   install lines' scripts. They depend on the site's address, so the dev server makes them per request
   and the Netlify build writes them once, for the deployed address.

     import { panelZip, installScript } from './panel-pack.mjs'
       panelZip(site)             -> Buffer of the zip
       installScript('sh'|'ps1', site) -> text */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zip } from '../apps/demo/capstudio/js/app/zip.js';

const PANEL = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps/demo/capstudio/panel');

function walk(dir) {
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export async function panelZip(site) {
  const files = walk(PANEL).map((f) => ({ f, rel: relative(PANEL, f).split(sep).join('/') }))
    .filter(({ rel }) => !rel.startsWith('install/'))
    .map(({ f, rel }) => {
      let data = readFileSync(f);
      if (rel === 'index.html') data = Buffer.from(data.toString('utf8').replace(/data-site="[^"]*"/, `data-site="${site}"`));
      return { name: rel, data: new Uint8Array(data) };
    });
  return Buffer.from(await zip(files).arrayBuffer());
}

export function installScript(kind, site) {
  if (!['sh', 'ps1'].includes(kind)) throw new Error('unknown installer');
  return readFileSync(join(PANEL, 'install', `install.${kind}`), 'utf8').replaceAll('__SITE__', site);
}
