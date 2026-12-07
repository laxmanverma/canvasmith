// Emojis and keywords for finished captions.
//
// For each caption: the word to emphasise (the keyword), and sometimes an emoji that illustrates one of
// its words. A text model on Groq picks them (the same key as the speech engine), choosing emojis only
// from the set the app can draw (emoji/emoji.json). Without the key, or if the model fails, a simple
// built-in picker matches words against each emoji's keywords instead.
import { GroqError, chatJson, groqKey } from './groq.js';
import { BATCH } from './script.js';

const GAP = 2; // captions between emojis, at least, so they stay special

const STOP = new Set(('a an the and or but if of to in on at for with by from as is are was were be been it its this that '
  + 'these those i you he she we they me my your our their his her them us so do does did not no yes just very '
  + 'really can will would should could have has had what when where who how why all any some more most than '
  + 'then there here about into over also too only like get got go going gonna im i\'m you\'re it\'s that\'s don\'t '
  + 'hai hain tha the ki ka ke ko mein se par aur bhi to ye yeh wo woh hum tum aap main na nahi kya ki ek '
  + 'है हैं था थे की का के को में से पर और भी तो ये यह वो वह हम तुम आप मैं ना नहीं क्या कि एक').split(' '));

const core = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}_%₹$]/gu, '');

function keywordIndex(words) {
  let best = null, score = -1;
  words.forEach((w, i) => {
    const c = core(w);
    if (!c || STOP.has(c)) return;
    const s = (/[\d%₹$]/.test(c) ? 100 : 0) + [...c].length;
    if (s > score) { best = i; score = s; }
  });
  return best;
}

function byWordTable(emoji) {
  const map = new Map();
  for (const [ch, e] of Object.entries(emoji)) for (const k of e.keywords || []) if (!map.has(k.toLowerCase())) map.set(k.toLowerCase(), ch);
  return map;
}

/** The emoji for the caption's keyword if it has one, else for its longest word that has one. */
function matchEmoji(words, keyword, byWord) {
  const found = [];
  words.forEach((w, i) => {
    const c = core(w);
    for (const k of [c, c.endsWith('s') ? c.slice(0, -1) : null, c.endsWith('es') ? c.slice(0, -2) : null]) {
      if (k && byWord.has(k)) { found.push([i === keyword ? 1 : 0, [...c].length, -i, byWord.get(k), i]); break; }
    }
  });
  if (!found.length) return null;
  found.sort((a, b) => (b[0] - a[0]) || (b[1] - a[1]) || (b[2] - a[2]));
  return [found[0][3], found[0][4]];
}

function basic(items, emoji) {
  const byWord = byWordTable(emoji);
  const out = [];
  let lastAt = -GAP - 1, last = null;
  items.forEach((it, n) => {
    const r = { id: it.id, keyword: keywordIndex(it.words), emoji: null, emojiWord: null };
    const m = matchEmoji(it.words, r.keyword, byWord);
    if (m && n - lastAt > GAP && m[0] !== last) { [r.emoji, r.emojiWord] = m; lastAt = n; last = m[0]; }
    out.push(r);
  });
  return out;
}

const PROMPT = 'You add emphasis and emojis to short video captions (English, Hindi or Hinglish) for an Indian e-commerce '
  + 'and logistics brand\'s social videos. For each caption item (a list of words, indexed from 0):\n'
  + '- keyword: the index of the one word that carries the meaning (a number, a price, a strong noun or verb), '
  + 'or null if the caption is filler.\n'
  + '- emoji: an emoji that clearly illustrates a word in the caption, only from this list, or null: {emojis}. '
  + 'Add one to about one caption in three: where it adds meaning, never on two captions in a row, and don\'t '
  + 'repeat the same emoji close together. emojiWord: the index of the word it illustrates.\n'
  + 'Reply with JSON only: {"items": [{"id": "...", "keyword": 0, "emoji": null, "emojiWord": null}]}';

async function llm(items, before, emoji, chat) {
  const listing = Object.entries(emoji).map(([ch, e]) => `${ch} (${e.name})`).join(' ');
  const payload = { context_before: before.map((b) => b.words.join(' ')), items: items.map((it) => ({ id: it.id, words: it.words })) };
  const reply = await chat(PROMPT.replace('{emojis}', listing), JSON.stringify(payload));
  const got = new Map((reply.items || []).filter((x) => x && typeof x === 'object').map((x) => [String(x.id), x]));
  return items.map((it) => {
    const r = got.get(String(it.id)) || {};
    const n = it.words.length;
    const idx = (v) => (Number.isInteger(v) && v >= 0 && v < n ? v : null);
    let ch = typeof r.emoji === 'string' ? r.emoji : null;
    ch = ch && ch in emoji ? ch : (ch && `${ch}️` in emoji ? `${ch}️` : null);
    const word = idx(r.emojiWord);
    return { id: it.id, keyword: idx(r.keyword), emoji: ch || null, emojiWord: ch ? (word ?? 0) : null };
  });
}

/** items: [{id, words: [str]}], emoji: the emoji table (emoji/emoji.json). Returns
 *  { items: [{id, keyword, emoji, emojiWord}], source: 'ai' | 'basic' }. */
export async function enhanceItems(items, emoji, { emoji: wantEmoji = true, keywords = true, chat = chatJson, useAi = !!groqKey() } = {}) {
  let out, source = 'basic';
  if (useAi) {
    try {
      out = [];
      for (let i = 0; i < items.length; i += BATCH) out.push(...(await llm(items.slice(i, i + BATCH), items.slice(Math.max(0, i - 3), i), emoji, chat)));
      source = 'ai';
    } catch (e) {
      if (!(e instanceof GroqError)) throw e;
      out = null; // fell back to the basic picker
    }
  }
  out ||= basic(items, emoji);
  for (const r of out) {
    if (!keywords) r.keyword = null;
    if (!wantEmoji) { r.emoji = null; r.emojiWord = null; }
  }
  return { items: out, source };
}
