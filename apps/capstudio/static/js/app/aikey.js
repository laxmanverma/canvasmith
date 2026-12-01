// The "Groq key" button: lets a visitor use their own free Groq key, the way Canvasmith's editor takes
// a Gemini key. Captions (speech to text), script conversion and the AI emoji/keyword picks run on
// Groq; the key is kept in this browser only (api.js sends it with each call). The server's own
// GROQ_API_KEY, if it has one, is used when no key is added here.
import { api, groqKey, setGroqKey } from './api.js';
import { icon } from './icons.js';
import { h, toast } from './ui.js';

let openPop = null;
function close() {
  if (!openPop) return;
  openPop.el.remove();
  removeEventListener('pointerdown', openPop.away, true);
  removeEventListener('keydown', openPop.esc, true);
  openPop.btn.setAttribute('aria-expanded', 'false');
  openPop = null;
}

// config: the /api/config answer (serverKey says whether this server has a key of its own).
// onChange(): called after the key is saved or removed, e.g. to reload the config.
export function aiKeyButton(config, onChange = () => {}) {
  const dot = h('i', { class: 'aikey-dot' });
  const btn = h('button', { class: 'btn ghost sm aikey-btn', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', html: `${icon('key')}<span>Groq key</span>` });
  btn.append(dot);
  const sync = () => {
    const mine = !!groqKey(), on = mine || !!config?.serverKey;
    dot.dataset.on = String(on);
    btn.title = mine ? 'Using your Groq key — click to change it' : on ? 'Using this server’s Groq key — click to use your own' : 'Add a Groq API key for captions and AI tools';
  };
  sync();
  btn.addEventListener('click', () => (openPop?.btn === btn ? close() : open(btn, config, () => { sync(); onChange(); })));
  return btn;
}

function open(btn, config, changed) {
  close();
  const mine = groqKey();
  const input = h('input', { class: 'input aikey-input', type: 'password', placeholder: 'gsk_…', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Groq API key' });
  const msg = h('p', { class: 'aikey-msg', role: 'status' });
  const say = (t, err) => { msg.textContent = t || ''; msg.dataset.err = String(!!err); };
  const save = h('button', { class: 'btn brand sm', type: 'button' }, 'Save key');
  const remove = mine ? h('button', { class: 'btn ghost sm', type: 'button' }, 'Remove') : null;

  save.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) { say('Paste your key first.', true); input.focus(); return; }
    save.disabled = true; say('Checking the key with Groq…');
    try {
      await api('/api/key/check', { method: 'POST', key });   // the candidate, not the stored one
      setGroqKey(key);
      close(); changed();
      toast('Groq key saved — captions and AI tools now use it.', 'ok', 2600);
    } catch (e) { say(e.message, true); save.disabled = false; input.select(); }
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
  remove?.addEventListener('click', () => {
    setGroqKey(''); close(); changed();
    toast(config?.serverKey ? 'Your key was removed — the server’s own key is used again.' : 'Your key was removed.', 'info', 2600);
  });

  const el = h('div', { class: 'aikey-pop', role: 'dialog', 'aria-label': 'Groq API key' },
    h('b', {}, 'Groq API key'),
    h('p', { html: 'Captions, script conversion and AI emoji picks run on <b>your own free Groq key</b> — Groq gives every account free usage, no card. '
      + 'Create one at <a href="https://console.groq.com/keys" target="_blank" rel="noopener">console.groq.com/keys</a> and paste it:' }),
    mine ? h('p', { class: 'aikey-cur' }, `Using your key ••••${mine.slice(-4)}. Paste a new one to replace it.`)
      : config?.serverKey ? h('p', { class: 'aikey-cur' }, 'This server has its own key, so you don’t need one — yours is used instead while it’s set.') : null,
    input, msg,
    h('div', { class: 'aikey-actions' }, remove, h('span', { class: 'grow' }), save),
    h('p', { class: 'aikey-note' }, 'Separate from the image editor’s Gemini key. Kept only in this browser; it’s sent to this app’s server with each request and passed straight to Groq — never stored there.'));
  document.body.append(el);
  const r = btn.getBoundingClientRect();
  el.style.top = `${Math.round(r.bottom + 8)}px`;
  el.style.left = `${Math.round(Math.max(8, Math.min(r.right - el.offsetWidth, innerWidth - el.offsetWidth - 8)))}px`;
  const away = (e) => { if (!el.contains(e.target) && !btn.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); } };
  addEventListener('pointerdown', away, true);
  addEventListener('keydown', esc, true);
  btn.setAttribute('aria-expanded', 'true');
  openPop = { el, btn, away, esc };
  input.focus();
}
