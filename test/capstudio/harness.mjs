// Test harness for the browser tests: serves the site (scripts/serve-site.mjs, in its test mode), and stands in
// for Groq's API inside the browser (no key, no network), the way tests/stub_server.py stood in for the speech
// model. Every page made through `mocked(browser)` has a Groq key set and its Groq calls answered here.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Starts the site on a free port unless BASE_URL says one is already running. Returns { base, stop }. */
export async function startSite() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL, stop() {} };
  const port = 20000 + Math.floor(Math.random() * 20000);
  const p = spawn(process.execPath, ['scripts/serve-site.mjs', String(port)], { cwd: root, stdio: 'ignore', env: { ...process.env, CAPSTUDIO_TEST: '1' } });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(base + '/fonts/fonts.json')).ok) break; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, stop: () => p.kill() };
}

export const TEXT = 'Hey everyone, welcome back to the channel. Today I\'m going to show you how to organize '
  + 'your favorite videos with colour-perfect captions. यह बहुत आसान है, let\'s get started! '
  + 'First, upload your video. Then pick a template and customize it.';

const DEVA = { yeh: 'यह', bahut: 'बहुत', aasan: 'आसान', 'hai,': 'है,', hai: 'है' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const ok = (route, body) => route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });

// What the text model answers: keywords and a few emojis, Devanagari for a few words, an "EN " translation.
function fakeChat(system, user) {
  const items = JSON.parse(user).items;
  if (system.includes('emojis')) {
    const pics = { welcome: '👋', video: '🎬', 'video.': '🎬', videos: '🎬', 'colour-perfect': '✨' };
    return { items: items.map((it) => {
      const ws = it.words.map((w) => w.toLowerCase().replace(/[,.!]/g, ''));
      const hit = ws.findIndex((w) => pics[w]);
      const longest = ws.reduce((best, w, i) => (w.length > ws[best].length ? i : best), 0);
      return { id: it.id, keyword: longest, emoji: hit >= 0 ? pics[ws[hit]] : null, emojiWord: hit >= 0 ? hit : null };
    }) };
  }
  if (system.includes('Devanagari')) return { items: items.map((it) => ({ id: it.id, words: it.words.map((w) => DEVA[w.toLowerCase()] || w) })) };
  return { items: items.map((it) => ({ id: it.id, text: `EN ${it.text}` })) };
}

/** Answers Groq inside a browser context: transcription (the words of TEXT spread over the audio) and chat. */
export async function installGroqMock(context, { calls = [] } = {}) {
  await context.addInitScript(() => { try { localStorage.setItem('capstudio.groq.key', 'gsk_test'); } catch { /* storage blocked */ } });
  await context.route('https://api.groq.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname.replace('/openai/v1', '');
    calls.push(`${req.method()} ${path}`);
    if (path === '/models') return ok(route, { data: [] });
    if (path === '/chat/completions') {
      const body = JSON.parse(req.postData());
      const [system, user] = body.messages.map((m) => m.content);
      return ok(route, { choices: [{ message: { content: JSON.stringify(fakeChat(system, user)) } }] });
    }
    if (path === '/audio/transcriptions') {
      // the WAV's length is in its header: bytes after the 44-byte header at 16 kHz, 16-bit
      const size = req.postDataBuffer().length;
      const duration = Math.max(2, (size - 400) / 32000);
      const toks = TEXT.split(' ');
      const step = (duration - 1) / toks.length;
      const words = toks.map((t, i) => ({ word: t, start: +(0.5 + i * step).toFixed(3), end: +(0.5 + i * step + step * 0.85).toFixed(3) }));
      // words 5 and 17 sit in segments the model was unsure about (flagged "to check" in the editor)
      const segs = [];
      const cuts = [0, 5, 6, 17, 18, toks.length];
      for (let k = 0; k + 1 < cuts.length; k++) segs.push({ text: ` ${toks.slice(cuts[k], cuts[k + 1]).join(' ')}`, avg_logprob: [5, 17].includes(cuts[k]) ? -1.2 : -0.2 });
      return ok(route, { language: 'english', segments: segs, words });
    }
    return route.fulfill({ status: 404, headers: CORS, body: 'unknown' });
  });
  return calls;
}

/** The browser, with every page it makes answered by the Groq stand-in. */
export function mocked(browser) {
  const calls = [];
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts) => { const c = await newContext(opts); await installGroqMock(c, { calls }); return c; };
  browser.newPage = async (opts) => (await browser.newContext(opts)).newPage();
  browser.groqCalls = calls;
  return browser;
}

// ---- image checks (what the Python helpers did with PIL), done in a blank browser page
import { readFileSync } from 'node:fs';

/** RGBA pixels of a PNG file: { w, h, data: Uint8ClampedArray }. */
export async function pngPixels(browser, path) {
  const page = await browser.newPage();
  try {
    const b64 = readFileSync(path).toString('base64');
    const out = await page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      return { w: bmp.width, h: bmp.height, data: Array.from(g.getImageData(0, 0, bmp.width, bmp.height).data) };
    }, b64);
    return { w: out.w, h: out.h, data: Uint8ClampedArray.from(out.data) };
  } finally { await page.close(); }
}

/** Brightness change an export made, inside the watermark's shape and outside it, in the top quarter of the
 *  frame (clear of the captions). Same-size source, export and watermark PNGs. Returns [inside, outside]. */
export async function watermarkStats(browser, srcPath, outPath, wmPath) {
  const [src, out, wm] = await Promise.all([srcPath, outPath, wmPath].map((p) => pngPixels(browser, p)));
  const rows = Math.floor(src.h / 4);
  const L = (d, i) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
  let inSum = 0, inN = 0, outSum = 0, outN = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < src.w; x++) {
      const i = (y * src.w + x) * 4;
      const diff = Math.max(0, Math.min(255, Math.trunc(L(out.data, i)) - Math.trunc(L(src.data, i)) + 128)) - 128;
      const a = wm.data[i + 3];
      if (a > 15) { inSum += diff; inN++; }
      if (a === 0) { outSum += diff; outN++; }
    }
  }
  return [inN ? inSum / inN : 0, outN ? outSum / outN : 0];
}

/** Fractions of fully clear (alpha 0) and solid (alpha >= 250) pixels of a PNG. */
export async function alphaStats(browser, path) {
  const { data } = await pngPixels(browser, path);
  let clear = 0, solid = 0;
  const n = data.length / 4;
  for (let i = 3; i < data.length; i += 4) { if (data[i] === 0) clear++; if (data[i] >= 250) solid++; }
  return [clear / n, solid / n];
}
