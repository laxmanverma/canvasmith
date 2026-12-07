// Speech to text with word timings: audio goes to Groq's hosted Whisper, the words come back and are
// tidied here (spelling variant, Roman script, glossary case, overlapping times). Nothing in this file
// touches the DOM, so it runs in node too (see test/capstudio.test.mjs).
import { GLOSSARY, LANG_INDEX, PROMPTS, UNSPACED } from './config.js';
import { groqKey, transcribeChunk } from './groq.js';
import { romanizeDevanagari } from './romanize.js';
import { convertWord } from './spelling.js';

export const SAMPLE_RATE = 16000;
// Hosted APIs accept files up to 25 MB; audio is split into chunks below that.
export const CHUNK_BYTES = 24 * 1024 * 1024;
export const CHUNK_SECONDS = 600;

const LANG_NAMES = { english: 'en', hindi: 'hi', bengali: 'bn', tamil: 'ta', telugu: 'te', marathi: 'mr', gujarati: 'gu',
  kannada: 'kn', malayalam: 'ml', punjabi: 'pa', urdu: 'ur', assamese: 'as', nepali: 'ne' };

export class TranscriptionError extends Error {}

/** 16-bit mono PCM WAV of samples[from, to) (floats in -1..1). */
export function wavBlob(samples, from = 0, to = samples.length, rate = SAMPLE_RATE) {
  const n = to - from;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[from + i]));
    dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/** [{from, to, offset}] sample ranges: one piece if it fits an upload, else equal-length pieces. */
export function splitPlan(length, { rate = SAMPLE_RATE, chunkBytes = CHUNK_BYTES, chunkSeconds = CHUNK_SECONDS } = {}) {
  if (length * 2 + 44 <= chunkBytes) return [{ from: 0, to: length, offset: 0 }];
  const total = length / rate;
  const pieces = Math.max(1, Math.ceil(Math.trunc(total) / chunkSeconds));
  const step = Math.ceil(length / pieces);
  const out = [];
  for (let from = 0; from < length; from += step) out.push({ from, to: Math.min(length, from + step), offset: from / rate });
  return out;
}

const NORM = /[^\p{L}\p{N}]+/gu;

/** Word timings from the API, with punctuation and casing taken from the segment text (word entries
 *  often come back bare), and words in segments the model was unsure about flagged for review. */
export function wordsFromResponse(body) {
  const raw = (body.words || []).filter((w) => String(w.word ?? '').trim());
  const tokens = [];
  for (const seg of body.segments || []) {
    const unsure = (seg.avg_logprob ?? 0) < -0.8;
    for (const t of (seg.text || '').split(/\s+/).filter(Boolean)) tokens.push([t, unsure]);
  }
  const out = [];
  let j = 0;
  for (const w of raw) {
    let text = w.word.trim(), conf = null;
    const key = text.replace(NORM, '').toLowerCase();
    // look a few tokens ahead so a single mismatch doesn't derail alignment
    for (let k = j; k < Math.min(j + 4, tokens.length); k++) {
      if (key && tokens[k][0].replace(NORM, '').toLowerCase() === key) {
        text = tokens[k][0]; conf = tokens[k][1] ? 0.4 : 0.95; j = k + 1;
        break;
      }
    }
    out.push({ text, start: Number(w.start), end: Number(w.end), conf });
  }
  return out;
}

/** Glossary terms heard right but written in the wrong case get the team's spelling:
 *  "shiprocket," -> "Shiprocket,", "upi" -> "UPI". */
export function fixGlossaryCase(words, glossary) {
  const terms = new Map(glossary.filter((g) => !g.includes(' ')).map((g) => [g.toLowerCase(), g]));
  for (const w of words) {
    const m = /^([^\p{L}\p{N}_]*)(.*?)([^\p{L}\p{N}_]*)$/su.exec(w.text);
    const core = m ? m[2] : w.text;
    const term = terms.get(core.toLowerCase());
    if (term && core !== term) w.text = `${m[1]}${term}${m[3]}`;
  }
}

/** Whisper occasionally emits zero-length or overlapping word timings. */
export function fixOverlaps(words) {
  words.forEach((w, i) => {
    if (i && w.start < words[i - 1].end) w.start = words[i - 1].end;
    if (w.end - w.start < 0.04) w.end = w.start + 0.04;
    const next = i + 1 < words.length ? words[i + 1].start : null;
    if (next !== null && w.end > next && next > w.start) w.end = next;
  });
}

const round3 = (x) => Math.round(x * 1000) / 1000;

/** The vocabulary (the editor's own names first, then the glossary) as it goes into the prompt. */
export function buildPrompt(langId, vocabulary, glossary = GLOSSARY) {
  const vocab = String(vocabulary || '').split(/[,\n]/).map((v) => v.trim()).filter(Boolean).slice(0, 100);
  const seen = new Set(vocab.map((v) => v.toLowerCase()));
  for (const g of glossary || []) if (!seen.has(g.toLowerCase())) vocab.push(g);
  let prompt = PROMPTS[langId] || '';
  if (vocab.length) {
    const terms = [];
    let size = 0;
    for (const v of vocab) {
      if (size + v.length > 360) break;
      terms.push(v);
      size += v.length + 2;
    }
    prompt = `${prompt} ${terms.join(', ')}.`.trim();
  }
  return prompt;
}

/**
 * samples: Float32Array of 16 kHz mono audio, starting at the video's own start (so word times are the
 * times they're heard in the video). Returns { language, languageProbability, requested, spaced, engine, words }.
 */
export async function transcribeSamples(samples, { language, vocabulary = '', glossary = GLOSSARY, onProgress = () => {}, signal,
  key = groqKey(), transport = {}, plan = {} } = {}) {
  if (!LANG_INDEX.has(language)) throw new TranscriptionError(`Unsupported language: ${language}`);
  const { code } = LANG_INDEX.get(language);
  const prompt = buildPrompt(language, vocabulary, glossary);

  onProgress(0.05);
  const pieces = splitPlan(samples.length, plan);
  const words = [];
  let detected = null;
  for (let i = 0; i < pieces.length; i++) {
    const { from, to, offset } = pieces[i];
    // The tail of the previous chunk keeps wording consistent across cuts.
    const tail = words.slice(-30).map((w) => w.text).join(' ');
    const body = await transcribeChunk({ key, blob: wavBlob(samples, from, to), code, prompt: `${prompt} ${tail}`.trim(), signal, ...transport });
    detected ||= body.language;
    for (const w of wordsFromResponse(body)) {
      w.start = round3(w.start + offset);
      w.end = round3(w.end + offset);
      words.push(w);
    }
    onProgress(0.05 + 0.95 * ((i + 1) / pieces.length));
  }
  const lang = String(detected || code || 'en').toLowerCase();
  const spoken = LANG_NAMES[lang] || lang;

  if (['en-US', 'en-GB', 'en-IN'].includes(language)) {
    // Indian English follows British spelling.
    const variant = language === 'en-US' ? 'en-US' : 'en-GB';
    for (const w of words) w.text = convertWord(w.text, variant);
  }
  if (language === 'hinglish-roman') for (const w of words) w.text = romanizeDevanagari(w.text);
  if (glossary?.length) fixGlossaryCase(words, glossary);
  const kept = words.filter((w) => w.text);
  fixOverlaps(kept);
  return { language: spoken, languageProbability: null, requested: language, spaced: !UNSPACED.has(spoken), engine: 'groq', words: kept };
}
