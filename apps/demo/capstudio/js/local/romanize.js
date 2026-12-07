// Casual, chat-style romanisation of Devanagari ('क्या बात है' -> 'kya baat hai'), so Hinglish captions
// can be shown in Roman letters.

const CONS = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th',
  ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh',
  म: 'm', य: 'y', र: 'r', ल: 'l', ळ: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h', 'क़': 'q', 'ख़': 'kh',
  'ग़': 'g', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'rh', 'फ़': 'f', 'य़': 'y',
};
const NUKTA = { क: 'क़', ख: 'ख़', ग: 'ग़', ज: 'ज़', ड: 'ड़', ढ: 'ढ़', फ: 'फ़', य: 'य़' };
const VOWELS = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ॲ: 'e' };
const MATRAS = { 'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o' };
const MISC = { 'ं': 'n', 'ँ': 'n', 'ः': 'h', '।': '.', '॥': '.', 'ॐ': 'om' };
const DIGITS = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String.fromCharCode(0x966 + i), String(i)]));
const HAS_DEVANAGARI = /[ऀ-ॿ]/;
const VIRAMA = '्', NUKTA_MARK = '़';

export function romanizeDevanagari(word) {
  if (!HAS_DEVANAGARI.test(word)) return word;
  const out = [];
  const chars = [...word];
  for (let i = 0; i < chars.length; i++) {
    let c = chars[i];
    if (i + 1 < chars.length && chars[i + 1] === NUKTA_MARK && c in NUKTA) { c = NUKTA[c]; i++; }
    if (c in CONS) {
      out.push(CONS[c]);
      const nxt = i + 1 < chars.length ? chars[i + 1] : '';
      if (nxt in MATRAS) { out.push(MATRAS[nxt]); i++; }
      else if (nxt === VIRAMA) i++;
      else out.push('a');
    } else if (c in VOWELS) out.push(VOWELS[c]);
    else if (c in MISC) out.push(MISC[c]);
    else if (c in DIGITS) out.push(DIGITS[c]);
    else out.push(c);
  }
  let s = out.join('');
  // Final schwa deletion and casual long-vowel endings: "kyaa" -> "kya".
  if (s.length > 2) s = s.replace(/(?<=[^aeiou\W])a(?=\W*$)/u, '');
  s = s.replace(/aa(?=\W*$)/u, 'a');
  s = s.replace(/ee(?=\W*$)/u, 'i');
  return s;
}
