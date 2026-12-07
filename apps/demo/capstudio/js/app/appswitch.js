// The Canvasmith bar above both Capstudio pages: the app menu (Editor, Video editor, Caption studio, the same
// one as on the image editor) and the light/dark button. Each app is a real page and a real link (so it opens
// in a new tab too); a plain click hands over to `go`, which carries the current work across.
import { icon } from './icons.js';
import { h } from './ui.js';

const APPS = [
  ['image', 'Editor', 'Design & photo editing', 'image', '/'],
  ['editor', 'Video editor', 'Timeline, clips & effects', 'editor', '/edit'],
  ['captions', 'Caption studio', 'Auto captions for your videos', 'captions', '/index.html'],
];
let handlers = {};
let bar = null;

const mode = () => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

// Show the bar (once), with `active` ticked. Pages that redraw call this again to update the handlers.
export function appBar(active, go = {}) {
  handlers = go;
  if (bar) return;
  const close = (focus) => { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focus) btn.focus(); };
  const items = APPS.map(([id, name, desc, ico, href]) => h('a', {
    href, role: 'menuitemradio', 'data-app': id, 'aria-checked': String(id === active),
    html: `<span class="cs-ico">${icon(ico)}</span><span><b>${name}</b><small>${desc}</small></span>${icon('check')}`,
    onclick: (e) => {
      if (id === active) { e.preventDefault(); close(true); return; }
      if (!handlers[id] || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
      e.preventDefault();
      close();
      handlers[id]();
    },
  }));
  const pop = h('div', { class: 'cs-app-pop', role: 'menu', 'aria-label': 'Apps', hidden: true }, ...items);
  const btn = h('button', { class: 'cs-app-btn', type: 'button', title: 'Switch app', 'aria-haspopup': 'menu', 'aria-expanded': 'false',
    html: `<i class="cs-logo"></i><b>Canvasmith</b><span>· ${APPS.find((a) => a[0] === active)[1]}</span>${icon('down')}`,
    onclick: () => { if (!pop.hidden) return close(); pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); items[0].focus(); } });

  const theme = h('button', { class: 'cs-theme', type: 'button', 'aria-label': 'Toggle light/dark theme', title: 'Toggle light/dark theme' });
  const paint = () => { theme.innerHTML = icon(mode() === 'dark' ? 'sun' : 'moon'); };
  theme.addEventListener('click', () => {
    const next = mode() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('canvasmith.mode', next); } catch (e) { /* storage blocked */ }
    dispatchEvent(new Event('capstudio:theme'));
  });
  addEventListener('capstudio:theme', paint);
  paint();

  const menu = h('div', { class: 'cs-app' }, btn, pop);
  menu.addEventListener('keydown', (e) => {
    if (pop.hidden) return;
    const k = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(k + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
    else if (e.key === 'Escape' || e.key === 'Tab') close(e.key === 'Escape');
    e.stopPropagation();   // menu keys must not reach the page's shortcuts
  });
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !menu.contains(e.target)) close(); });

  bar = h('header', { class: 'cs-bar' }, menu, theme);
  document.body.prepend(bar);
  document.documentElement.classList.add('has-cs-bar');
}

// Leave for the other workspace, with a cross-fade where the browser has it.
export function goTo(url) {
  document.documentElement.classList.add('leaving');
  location.href = url;
}
