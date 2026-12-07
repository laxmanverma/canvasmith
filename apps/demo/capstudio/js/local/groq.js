// Talking to Groq straight from the browser: the visitor's own key (kept in this browser only),
// the speech-to-text call and the text-model call. There is no server in between.
import { GROQ_BASE, TEXT_MODELS, TRANSCRIBE_MODEL } from './config.js';

const KEY_STORE = 'capstudio.groq.key';

export function groqKey() { try { return localStorage.getItem(KEY_STORE) || ''; } catch { return ''; } }
export function setGroqKey(key) {
  try { if (key) localStorage.setItem(KEY_STORE, key); else localStorage.removeItem(KEY_STORE); } catch { /* storage blocked */ }
}

export const NEEDS_KEY = 'This needs a Groq API key — add yours with the Groq key button at the top.';

/** An error whose message is fit to show the person as it is. */
export class GroqError extends Error {}
/** The key is missing or Groq refused it. */
export class KeyError extends GroqError {}

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = (key) => ({ Authorization: `Bearer ${key}` });

/** Is this key good? Asked once, when a visitor saves their own key. */
export async function checkKey(key, { fetch: f = fetch } = {}) {
  if (!key) throw new GroqError('Paste a key first.');
  let r;
  try { r = await f(`${GROQ_BASE}/models`, { headers: headers(key) }); }
  catch { throw new GroqError('Couldn’t reach Groq to check the key. Try again in a moment.'); }
  if (r.status === 401 || r.status === 403) throw new GroqError('Groq didn’t accept that key. Check it was copied in full.');
  if (r.status !== 200) throw new GroqError(`Groq answered ${r.status} while checking the key. Try again in a moment.`);
  return true;
}

function retryAfter(r) {
  const n = Number.parseFloat(r.headers.get('retry-after') ?? '5');
  return Number.isFinite(n) ? n : 60;
}

/** One chunk of audio (a File/Blob) to Groq's Whisper. Returns the verbose_json answer. */
export async function transcribeChunk({ key, blob, filename = 'audio.wav', code, prompt, signal, fetch: f = fetch, sleep = realSleep }) {
  if (!key) throw new KeyError('Captions need a Groq API key — add yours with the Groq key button at the top.');
  const build = () => {
    const form = new FormData();
    form.append('model', TRANSCRIBE_MODEL);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    form.append('temperature', '0');
    if (code) form.append('language', code);
    if (prompt) form.append('prompt', prompt.slice(-800)); // APIs cap the prompt at ~224 tokens
    form.append('file', blob, filename);
    return form;
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    let r;
    try {
      r = await f(`${GROQ_BASE}/audio/transcriptions`, { method: 'POST', headers: headers(key), body: build(), signal });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      if (attempt === 3) throw new GroqError(`Couldn’t reach Groq: ${e?.message || 'network error'}`);
      await sleep(2 ** attempt * 1000);
      continue;
    }
    if (r.status === 200) return r.json();
    if (r.status === 429 || r.status >= 500) {
      const wait = retryAfter(r);
      if (attempt < 3 && wait <= 30) { await sleep(wait * 1000); continue; }
      throw new GroqError(`Groq is busy or down (HTTP ${r.status}, rate limit or outage). Try again in a minute.`);
    }
    if (r.status === 401 || r.status === 403) {
      throw new KeyError('The API key was rejected — check it with the Groq key button at the top.');
    }
    throw new GroqError(`Transcription failed: ${(await r.text()).slice(0, 300)}`);
  }
  throw new GroqError('Groq gave no answer.');
}

function parseJsonObject(content) {
  const m = /\{[\s\S]*\}/.exec(content || '');
  if (!m) throw new Error('no JSON object');
  return JSON.parse(m[0]);
}

/** A chat call that must answer in JSON. Tries each text model in turn. */
export async function chatJson(system, user, { key = groqKey(), fetch: f = fetch } = {}) {
  if (!key) throw new KeyError(NEEDS_KEY);
  let last = 'no model answered';
  for (const model of TEXT_MODELS) {
    const body = { model, temperature: 0, response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }] };
    let r;
    try {
      r = await f(`${GROQ_BASE}/chat/completions`, { method: 'POST', headers: { ...headers(key), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) { last = `network error: ${e?.message}`; continue; }
    if (r.status === 200) {
      try { return parseJsonObject((await r.json()).choices[0].message.content); }
      catch (e) { last = `unreadable reply from ${model}: ${e.message}`; continue; }
    }
    last = `${model}: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
    if (r.status === 401 || r.status === 403) throw new KeyError('Groq rejected the API key — check it with the Groq key button at the top.');
    if (r.status === 429) throw new GroqError('The text service is busy (rate limit). Try again in a minute.');
  }
  throw new GroqError(`The text service couldn’t do this right now (${last}).`);
}
