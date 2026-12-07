// Changing the script of finished captions: Hindi words in Roman letters ("aaj ka offer"), Hindi in
// Devanagari, or an English translation.
//
// Roman uses the built-in transliteration, so it's instant and needs no service. Devanagari and English
// use a text model on Groq (the same key as the speech engine). Captions keep their timing:
// transliteration keeps every word, and a translation is spread over the caption's own time span by the editor.
import { GLOSSARY } from './config.js';
import { GroqError, KeyError, NEEDS_KEY, chatJson, groqKey } from './groq.js';
import { romanizeDevanagari } from './romanize.js';

export const BATCH = 40; // captions per request

export const scriptAvailable = () => !!groqKey();

const PROMPTS = {
  devanagari: 'You rewrite Hinglish video captions. Each item is a list of words. Return exactly the same number of '
    + 'words, in the same order, one output word per input word: Hindi words written in standard Devanagari, '
    + 'English words kept in Latin letters exactly as given, numbers and punctuation kept. Keep these names '
    + 'unchanged: {glossary}. Reply with JSON only: {"items": [{"id": "...", "words": ["..."]}]}',
  english: 'You translate Hindi and Hinglish video captions into short, natural English for on-screen captions. '
    + 'Translate each item on its own, keeping its meaning and tone; use the neighbouring items only as context. '
    + 'Keep these names unchanged: {glossary}. Reply with JSON only: '
    + '{"items": [{"id": "...", "text": "..."}]}',
};

/** items: [{id, words: [str]}]. Returns [{id, words}] for 'roman' and 'devanagari' (same word count, or
 *  the item unchanged) and [{id, text}] for 'english'. `chat(system, user)` is injectable for tests. */
export async function convertScript(mode, items, { glossary = GLOSSARY, chat = chatJson } = {}) {
  if (mode === 'roman') return items.map((it) => ({ id: it.id, words: it.words.map(romanizeDevanagari) }));
  if (!['devanagari', 'english'].includes(mode)) throw new GroqError(`Unknown conversion: ${mode}`);
  if (chat === chatJson && !groqKey()) throw new KeyError(NEEDS_KEY);
  const out = [];
  for (let i = 0; i < items.length; i += BATCH) out.push(...(await llmBatch(mode, items.slice(i, i + BATCH), glossary, chat)));
  return out;
}

async function llmBatch(mode, items, glossary, chat) {
  const payload = items.map((it) => (mode === 'devanagari' ? { id: it.id, words: it.words } : { id: it.id, text: it.words.join(' ') }));
  const system = PROMPTS[mode].replace('{glossary}', glossary.join(', ') || 'none');
  const reply = await chat(system, JSON.stringify({ items: payload }));
  const got = new Map((reply.items || []).filter((x) => x && typeof x === 'object').map((x) => [String(x.id), x]));
  return items.map((it) => {
    const r = got.get(String(it.id));
    if (mode === 'devanagari') {
      const words = r?.words;
      const ok = Array.isArray(words) && words.length === it.words.length && words.every((w) => typeof w === 'string' && w.trim());
      return { id: it.id, words: ok ? words.map((w) => w.trim()) : it.words };
    }
    const text = r?.text;
    const ok = typeof text === 'string' && text.trim();
    return { id: it.id, text: ok ? text.trim() : it.words.join(' ') };
  });
}
