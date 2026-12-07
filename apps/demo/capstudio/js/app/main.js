// App entry: loads the fonts, then shows the Studio.
import { loadCatalogue, setCatalogue } from '../engine/fonts.js';
import { appConfig } from '../local/config.js';
import { groqKey } from '../local/groq.js';
import { exportRunning } from './export.js';
import { resumeQueue } from './queue.js';
import { leaveProject } from './session.js';
import { set, state } from './store.js';
import { openInEditor, openSaved, renderStudio } from './studio.js';
import { aiKeyButton } from './aikey.js';
import { appBar } from './appswitch.js';
import { $, toast } from './ui.js';

async function boot() {
  setCatalogue(await loadCatalogue(), '/fonts/');
  const config = appConfig(groqKey());
  set({ config });
  const chip = $('#privacy-chip');
  chip.textContent = 'Your videos stay on this computer';
  chip.title = 'Nothing is uploaded: the video is read in this browser. Only the sound goes to Groq to be turned into words.';
  // after a key is added or removed, re-read what it unlocks (e.g. script conversion)
  chip.before(aiKeyButton(config, () => set({ config: appConfig(groqKey()) })));
  if (!document.documentElement.classList.contains('in-panel')) {
    appBar('captions', { editor: openInEditor });
  }
  route();
  resumeQueue();
  // from the editor's Captions switch: open that captioned video right away
  const open = new URLSearchParams(location.search).get('open');
  if (open) { history.replaceState(null, '', '/index.html'); openSaved(open); }
}

function route() {
  // One page: the Studio. Old links (e.g. #/demo) land here too.
  const view = $('#view');
  view.className = 'studio';
  renderStudio(view);
  set({ route: 'studio' }, 'route');
  // a page that shows this one in a frame (with its own loading screen) is told when it's ready
  if (window.parent !== window) window.parent.postMessage('capstudio-ready', '*');
}

window.addEventListener('pagehide', () => { if (state.project?.kind) leaveProject({ beacon: true }); });
window.addEventListener('beforeunload', (e) => {
  const busy = state.phase === 'uploading' || state.phase === 'generating' || exportRunning();
  if (busy || (state.project && state.captions.length && !state.project.exported && !state.project.saved)) { e.preventDefault(); e.returnValue = ''; }
});

boot().finally(() => window.pageLoader?.done()).catch((e) => toast(`Capstudio couldn't start: ${e.message}`, 'error', 15000));
