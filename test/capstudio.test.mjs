/* CapStudio's browser-side speech and text pipeline (apps/demo/capstudio/js/local): runs in bare node
   with a fake fetch, like the Groq service. These replace the old server's pytest cases
   (test_hosted.py, test_script.py, test_user_key.py). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { appConfig, LANGUAGES, GLOSSARY } from '../apps/demo/capstudio/js/local/config.js';
import { checkKey, chatJson, transcribeChunk, GroqError, KeyError } from '../apps/demo/capstudio/js/local/groq.js';
import { buildPrompt, fixGlossaryCase, fixOverlaps, splitPlan, transcribeSamples, wavBlob, wordsFromResponse } from '../apps/demo/capstudio/js/local/transcribe.js';
import { romanizeDevanagari } from '../apps/demo/capstudio/js/local/romanize.js';
import { convertWord } from '../apps/demo/capstudio/js/local/spelling.js';
import { convertScript } from '../apps/demo/capstudio/js/local/script.js';
import { enhanceItems } from '../apps/demo/capstudio/js/local/enhance.js';

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const verbose = (words, text, logprob = -0.2, language = 'english') => ({ language, segments: [{ text, avg_logprob: logprob }], words: words.map(([word, start, end]) => ({ word, start, end })) });
const noSleep = async () => {};
const silence = (seconds) => new Float32Array(Math.round(seconds * 16000));

test('config: every language has a code or auto, and the config follows the key', () => {
  assert.ok(LANGUAGES.length >= 36);
  assert.equal(appConfig('').captionsReady, false);
  assert.equal(appConfig('gsk_x').scriptConvert, true);
  assert.ok(appConfig('x').languages.some((l) => l.unsupported));
  assert.ok(GLOSSARY.includes('Shiprocket'));
});

test('transcribe: punctuation is restored from the segment text and unsure words are flagged', async () => {
  const sent = [];
  const fetch = async (url, init) => { sent.push(init.body); return json(verbose([['hello', 0.1, 0.4], ['world', 0.5, 0.9]], ' Hello, world!', -1.2)); };
  const out = await transcribeSamples(silence(30), { language: 'en-US', vocabulary: 'Pickrr', key: 'k', transport: { fetch, sleep: noSleep } });
  assert.deepEqual(out.words.map((w) => w.text), ['Hello,', 'world!']);
  assert.ok(out.words.every((w) => w.conf === 0.4));
  assert.equal(out.language, 'en');
  assert.equal(out.engine, 'groq');
  const form = sent[0];
  assert.equal(form.get('model'), 'whisper-large-v3');
  assert.equal(form.get('language'), 'en');
  assert.match(form.get('prompt'), /Pickrr/);
  assert.deepEqual(form.getAll('timestamp_granularities[]'), ['word', 'segment']);
  assert.equal(form.get('file').type, 'audio/wav');
});

test('transcribe: long audio is chunked, offsets are added and the previous tail is passed on', async () => {
  const prompts = [];
  let n = 0;
  const fetch = async (url, init) => { n++; prompts.push(init.body.get('prompt')); return json(verbose([[`w${n}`, 1.0, 1.5]], ` w${n}.`)); };
  const out = await transcribeSamples(silence(30), { language: 'auto', key: 'k', glossary: [], transport: { fetch, sleep: noSleep }, plan: { chunkBytes: 1000, chunkSeconds: 10 } });
  assert.equal(n, 3);
  const starts = out.words.map((w) => w.start);
  assert.equal(starts[0], 1.0);
  assert.ok(starts.slice(1).every((s, i) => s - starts[i] > 9.5 && s - starts[i] < 11.5));
  assert.match(prompts[1], /w1\./);
});

test('transcribe: splitPlan keeps one piece when it fits, else equal pieces', () => {
  assert.equal(splitPlan(16000 * 60).length, 1);
  const plan = splitPlan(16000 * 1500);
  assert.equal(plan.length, 3);
  assert.equal(plan[0].from, 0);
  assert.equal(plan.at(-1).to, 16000 * 1500);
  assert.ok(plan.every((p, i) => i === 0 || p.from === plan[i - 1].to));
});

test('transcribe: 429 waits and retries, 401 is a key error', async () => {
  let calls = 0;
  const waits = [];
  const fetch = async () => (++calls < 3 ? new Response('slow down', { status: 429, headers: { 'retry-after': '2' } }) : json(verbose([['ok', 0, 0.5]], ' ok')));
  const out = await transcribeChunk({ key: 'k', blob: new Blob(['x']), code: 'en', fetch, sleep: async (ms) => waits.push(ms) });
  assert.equal(calls, 3);
  assert.deepEqual(waits, [2000, 2000]);
  assert.equal(out.words.length, 1);
  await assert.rejects(transcribeChunk({ key: 'k', blob: new Blob(['x']), fetch: async () => new Response('no', { status: 401 }), sleep: noSleep }), KeyError);
  await assert.rejects(transcribeChunk({ key: 'k', blob: new Blob(['x']), fetch: async () => new Response('x', { status: 429, headers: { 'retry-after': '120' } }), sleep: noSleep }), /busy or down/);
  await assert.rejects(transcribeChunk({ key: '', blob: new Blob(['x']) }), /Groq API key/);
});

test('transcribe: tidying (glossary case, overlaps, Roman script, UK spelling)', async () => {
  const words = [{ text: 'shiprocket,', start: 0, end: 0.5 }, { text: 'upi', start: 0.4, end: 0.4 }, { text: 'colour', start: 1, end: 1.2 }];
  fixGlossaryCase(words, ['Shiprocket', 'UPI']);
  assert.deepEqual(words.map((w) => w.text), ['Shiprocket,', 'UPI', 'colour']);
  fixOverlaps(words);
  assert.ok(words[1].start >= words[0].end);
  assert.ok(words.every((w) => w.end - w.start >= 0.04 - 1e-9));
  const fetch = async () => json(verbose([['क्या', 0, 0.3], ['बात', 0.4, 0.7]], ' क्या बात'));
  const roman = await transcribeSamples(silence(5), { language: 'hinglish-roman', key: 'k', transport: { fetch, sleep: noSleep } });
  assert.deepEqual(roman.words.map((w) => w.text), ['kya', 'baat']);
  const fetchUs = async () => json(verbose([['colour', 0, 0.3]], ' colour'));
  const us = await transcribeSamples(silence(5), { language: 'en-US', key: 'k', transport: { fetch: fetchUs, sleep: noSleep } });
  assert.equal(us.words[0].text, 'color');
  assert.equal(convertWord('Colour,', 'en-US'), 'Color,');
  assert.equal(convertWord('COLOR', 'en-GB'), 'COLOUR');
  assert.equal(convertWord('program', 'en-GB'), 'program');
});

test('transcribe: unsupported language and missing words', async () => {
  await assert.rejects(transcribeSamples(silence(1), { language: 'xx', key: 'k' }), /Unsupported language/);
  assert.deepEqual(wordsFromResponse({ words: [{ word: ' ', start: 0, end: 1 }] }), []);
});

test('transcribe: the prompt carries the editor’s names first, then the glossary, within its budget', () => {
  const p = buildPrompt('en-US', 'Zed, Quark', ['Fastrr', 'zed']);
  assert.match(p, /Zed, Quark, Fastrr\.$/);
  assert.ok(buildPrompt('auto', '', Array.from({ length: 200 }, (_, i) => `Term${i}`)).length < 500);
  assert.match(buildPrompt('hinglish', '', []), /business grow/);
});

test('transcribe: wav files have a correct header', async () => {
  const wav = new Uint8Array(await wavBlob(new Float32Array([0, 1, -1, 0.5]), 0, 4).arrayBuffer());
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.subarray(8, 12)), 'WAVE');
  assert.equal(wav.length, 44 + 8);
  const dv = new DataView(wav.buffer);
  assert.equal(dv.getUint32(24, true), 16000);
  assert.equal(dv.getInt16(46, true), 32767);
  assert.equal(dv.getInt16(48, true), -32768);
});

test('groq: key check reports good, rejected and unreachable keys', async () => {
  assert.equal(await checkKey('gsk_ok', { fetch: async () => json({ data: [] }) }), true);
  await assert.rejects(checkKey('bad', { fetch: async () => new Response('no', { status: 401 }) }), /didn’t accept that key/);
  await assert.rejects(checkKey('x', { fetch: async () => { throw new Error('offline'); } }), /Couldn’t reach Groq/);
  await assert.rejects(checkKey(''), /Paste a key first/);
  await assert.rejects(checkKey('x', { fetch: async () => new Response('', { status: 500 }) }), /500/);
});

test('groq: chat tries the next model, and stops on a rejected key or a rate limit', async () => {
  const models = [];
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    models.push(body.model);
    if (models.length === 1) return new Response('gone', { status: 404 });
    return json({ choices: [{ message: { content: 'sure: {"items": []}' } }] });
  };
  assert.deepEqual(await chatJson('s', 'u', { key: 'k', fetch }), { items: [] });
  assert.equal(models.length, 2);
  await assert.rejects(chatJson('s', 'u', { key: 'k', fetch: async () => new Response('', { status: 401 }) }), KeyError);
  await assert.rejects(chatJson('s', 'u', { key: 'k', fetch: async () => new Response('', { status: 429 }) }), /busy/);
  await assert.rejects(chatJson('s', 'u', { key: '' }), KeyError);
});

test('script: Roman needs no service; Devanagari and English use the text model and keep what they can’t trust', async () => {
  const items = [{ id: 'a', words: ['क्या', 'बात'] }, { id: 'b', words: ['hello', 'there'] }];
  assert.deepEqual(await convertScript('roman', items), [{ id: 'a', words: ['kya', 'baat'] }, { id: 'b', words: ['hello', 'there'] }]);
  const chat = async (system, user) => {
    const payload = JSON.parse(user).items;
    if (/Devanagari/.test(system)) return { items: [{ id: 'a', words: ['क्या', 'बात'] }, { id: 'b', words: ['only one'] }] };
    return { items: payload.map((x) => ({ id: x.id, text: `T:${x.text}` })) };
  };
  const dev = await convertScript('devanagari', items, { chat });
  assert.deepEqual(dev[0].words, ['क्या', 'बात']);
  assert.deepEqual(dev[1].words, ['hello', 'there']); // wrong word count: the original is kept
  assert.deepEqual(await convertScript('english', items, { chat }), [{ id: 'a', text: 'T:क्या बात' }, { id: 'b', text: 'T:hello there' }]);
  await assert.rejects(convertScript('english', items), /Groq API key/);
  await assert.rejects(convertScript('klingon', items, { chat }), GroqError);
});

test('enhance: the basic picker stars a keyword and spaces the emojis; the AI picker only uses emojis it can draw', async () => {
  const emoji = JSON.parse(readFileSync(new URL('../apps/demo/capstudio/emoji/emoji.json', import.meta.url), 'utf8'));
  const items = ['Your order is on fire today', 'We ship 50% faster with UPI', 'fire sale hot deals', 'hello there my friend']
    .map((t, i) => ({ id: String(i), words: t.split(' ') }));
  const basic = await enhanceItems(items, emoji, { useAi: false });
  assert.equal(basic.source, 'basic');
  assert.equal(basic.items[1].keyword, 2); // "50%": numbers win
  assert.equal(basic.items.filter((r) => r.emoji).length >= 1, true);
  const noEmoji = await enhanceItems(items, emoji, { useAi: false, emoji: false });
  assert.ok(noEmoji.items.every((r) => r.emoji === null && r.emojiWord === null));
  const chat = async () => ({ items: [{ id: '0', keyword: 99, emoji: '🔥', emojiWord: 3 }, { id: '1', keyword: 2, emoji: 'not-an-emoji', emojiWord: 1 }] });
  const ai = await enhanceItems(items.slice(0, 2), emoji, { useAi: true, chat });
  assert.equal(ai.source, 'ai');
  assert.deepEqual(ai.items[0], { id: '0', keyword: null, emoji: '🔥', emojiWord: 3 });
  assert.deepEqual(ai.items[1], { id: '1', keyword: 2, emoji: null, emojiWord: null });
  const failing = await enhanceItems(items, emoji, { useAi: true, chat: async () => { throw new GroqError('busy'); } });
  assert.equal(failing.source, 'basic'); // falls back instead of failing
});

test('romanize: casual Roman letters for Devanagari, anything else untouched', () => {
  assert.equal(romanizeDevanagari('क्या'), 'kya');
  assert.equal(romanizeDevanagari('ज़रूर'), 'zaroor');
  assert.equal(romanizeDevanagari('hello'), 'hello');
  assert.equal(romanizeDevanagari('२०२४'), '2024');
});
