#!/usr/bin/env node
/* Builds fonts/fonts.json, the caption font catalogue, from the font files in fonts/.

   It replaces the Python catalogue (server/fonts.py + fontTools): the same file is read by the
   browser (setCatalogue in static/js/engine/fonts.js) and, until the server is gone, by server/fonts.py.
   Zero dependencies: a small TrueType/OpenType reader for the four tables it needs (head, name, OS/2, cmap).

     node scripts/build-fonts.mjs           # write fonts/fonts.json
     node scripts/build-fonts.mjs --check   # exit 1 if fonts/fonts.json is out of date

   Each font file is its own entry. `assName` is the full name (name ID 4) so libass picks exactly that
   file; `scale` converts libass's winAscent+winDescent sizing to CSS's em square; `ascent` places the
   baseline in a libass line box; `scripts` lists the writing systems the font fully covers; `ranges` are
   the code points it has (the editor never offers a font that would draw empty boxes). */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const FONTS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps/demo/capstudio/fonts');
const OUT = join(FONTS_DIR, 'fonts.json');

// Letters a font must contain to count as supporting a script.
const SCRIPT_SAMPLES = {
  latin: 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  devanagari: 'अआइईउऊएऐओऔकखगघचछजझटठडढणतथदधनपफबभमयरलवशषसहािीुूेैोौ्ं',
  bengali: 'অআইঈউঊএঐওঔকখগঘচছজঝটঠডঢণতথদধনপফবভমযরলশষসহািীুে্',
  gurmukhi: 'ਅਆਇਈਉਊਏਐਓਔਕਖਗਘਚਛਜਝਟਠਡਢਣਤਥਦਧਨਪਫਬਭਮਯਰਲਵਸਹਾਿੀੁੇ੍',
  gujarati: 'અઆઇઈઉઊએઐઓઔકખગઘચછજઝટઠડઢણતથદધનપફબભમયરલવશષસહાિીુે્',
  oriya: 'ଅଆଇଈଉଊଏଐଓଔକଖଗଘଚଛଜଝଟଠଡଢଣତଥଦଧନପଫବଭମଯରଲଶଷସହାିୀୁେ୍',
  tamil: 'அஆஇஈஉஊஎஏஐஒஓஔகஙசஞடணதநபமயரலவழளறனாிீுெ்',
  telugu: 'అఆఇఈఉఊఎఏఐఒఓఔకఖగఘచఛజఝటఠడఢణతథదధనపఫబభమయరలవశషసహాిీుె్',
  kannada: 'ಅಆಇಈಉಊಎಏಐಒಓಔಕಖಗಘಚಛಜಝಟಠಡಢಣತಥದಧನಪಫಬಭಮಯರಲವಶಷಸಹಾಿೀುೆ್',
  malayalam: 'അആഇഈഉഊഎഏഐഒഓഔകഖഗഘചഛജഝടഠഡഢണതഥദധനപഫബഭമയരലവശഷസഹാിീുെ്',
  arabic: 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي',
  sinhala: 'අආඉඊඋඌඑඒඓඔඕඖකඛගඝචඡජඣටඨඩඪණතථදධනපඵබභමයරලවශෂසහ',
};

const WEIGHT_LABELS = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
  600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };

// Families shown first in the picker, in this order. Others follow by category.
const PREFERRED = ['Poppins', 'Montserrat', 'Inter', 'Anton', 'Bebas Neue', 'Archivo Expanded',
  'Bricolage Grotesque', 'Playfair Display', 'Instrument Serif', 'Baloo 2', 'Noto Sans'];
const CATEGORY_ORDER = ['sans', 'display', 'condensed', 'serif', 'script', 'mono'];

// ------------------------------------------------------------------ font file reader

function tables(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tag = String.fromCharCode(...buf.subarray(0, 4));
  if (tag === 'ttcf') throw new Error('font collections (.ttc) are not supported');
  const n = dv.getUint16(4);
  const out = {};
  for (let i = 0; i < n; i++) {
    const rec = 12 + i * 16;
    const name = String.fromCharCode(...buf.subarray(rec, rec + 4));
    out[name] = { offset: dv.getUint32(rec + 8), length: dv.getUint32(rec + 12) };
  }
  return { dv, tables: out };
}

const MAC_ROMAN_HIGH = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

function decode(buf, platform, offset, length) {
  const bytes = buf.subarray(offset, offset + length);
  if (platform === 1) { // Mac Roman
    let s = '';
    for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : MAC_ROMAN_HIGH[b - 0x80];
    return s;
  }
  let s = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]); // UTF-16BE
  return s;
}

/** The name table as fontTools' getDebugName sees it: the first English record for an ID, else any. */
function readNames(buf, dv, t) {
  const base = t.offset;
  const count = dv.getUint16(base + 2);
  const strings = base + dv.getUint16(base + 4);
  const names = new Map(); // id -> { english, some }
  for (let i = 0; i < count; i++) {
    const rec = base + 6 + i * 12;
    const platform = dv.getUint16(rec), lang = dv.getUint16(rec + 4), id = dv.getUint16(rec + 6);
    const len = dv.getUint16(rec + 8), off = dv.getUint16(rec + 10);
    const entry = names.get(id) || {};
    if (entry.english !== undefined) continue;
    const text = decode(buf, platform, strings + off, len);
    entry.some = text;
    if ((platform === 3 && lang === 0x409) || (platform === 1 && lang === 0)) entry.english = text;
    names.set(id, entry);
  }
  return (id) => {
    const e = names.get(id);
    return e ? (e.english || e.some || null) || null : null;
  };
}

/** Code points of the best cmap subtable (the same preference order as fontTools' getBestCmap). */
function readCmap(dv, t) {
  const base = t.offset;
  const n = dv.getUint16(base + 2);
  const subs = new Map();
  for (let i = 0; i < n; i++) {
    const rec = base + 4 + i * 8;
    subs.set(`${dv.getUint16(rec)},${dv.getUint16(rec + 2)}`, base + dv.getUint32(rec + 4));
  }
  const PREFER = ['3,10', '0,6', '0,4', '3,1', '0,3', '0,2', '0,1', '0,0'];
  const key = PREFER.find((k) => subs.has(k));
  if (!key) throw new Error('no usable cmap');
  const at = subs.get(key);
  const format = dv.getUint16(at);
  const cps = new Set();
  if (format === 4) {
    const segX2 = dv.getUint16(at + 6);
    const seg = segX2 / 2;
    const endBase = at + 14, startBase = endBase + segX2 + 2, deltaBase = startBase + segX2, rangeBase = deltaBase + segX2;
    for (let s = 0; s < seg; s++) {
      const end = dv.getUint16(endBase + s * 2), start = dv.getUint16(startBase + s * 2);
      const delta = dv.getInt16(deltaBase + s * 2), rangeOff = dv.getUint16(rangeBase + s * 2);
      for (let c = start; c <= end; c++) {
        let gid;
        if (rangeOff === 0) gid = (c + delta) & 0xffff;
        else {
          const p = rangeBase + s * 2 + rangeOff + (c - start) * 2;
          gid = dv.getUint16(p);
          if (gid !== 0) gid = (gid + delta) & 0xffff;
        }
        if (c === 0xffff && gid === 0) continue; // the format's closing sentinel
        cps.add(c);
      }
    }
  } else if (format === 12 || format === 13) {
    const groups = dv.getUint32(at + 12);
    for (let g = 0; g < groups; g++) {
      const rec = at + 16 + g * 12;
      const start = dv.getUint32(rec), end = dv.getUint32(rec + 4);
      for (let c = start; c <= end; c++) cps.add(c);
    }
  } else if (format === 6) {
    const first = dv.getUint16(at + 6), count = dv.getUint16(at + 8);
    for (let i = 0; i < count; i++) cps.add(first + i);
  } else if (format === 0) {
    for (let c = 0; c < 256; c++) if (dv.getUint8(at + 6 + c)) cps.add(c);
  } else throw new Error(`cmap format ${format} is not supported`);
  return cps;
}

function ranges(cps) {
  const out = [];
  for (const cp of [...cps].sort((a, b) => a - b)) {
    if (out.length && cp === out[out.length - 1][1] + 1) out[out.length - 1][1] = cp;
    else out.push([cp, cp]);
  }
  return out;
}

function readFont(file, categories) {
  const buf = readFileSync(join(FONTS_DIR, file));
  const { dv, tables: tb } = tables(buf);
  for (const t of ['head', 'name', 'OS/2', 'cmap']) if (!tb[t]) throw new Error(`${file}: no ${t} table`);
  const name = readNames(buf, dv, tb.name);
  const os2 = tb['OS/2'].offset;
  const weight = dv.getUint16(os2 + 4);
  const fsSelection = dv.getUint16(os2 + 62);
  const winAscent = dv.getUint16(os2 + 74), winDescent = dv.getUint16(os2 + 76);
  const upm = dv.getUint16(tb.head.offset + 18);
  const cmap = readCmap(dv, tb.cmap);

  const family = name(16) || name(1);
  const full = name(4);
  const win = winAscent + winDescent;
  const italic = Boolean(fsSelection & 1) || (name(17) || name(2) || '').includes('Italic');
  const id = basename(file, extname(file));
  return {
    id,
    file,
    family,
    assName: full,
    ps: name(6) || full.replaceAll(' ', ''), // PostScript name, for After Effects
    weight,
    italic,
    label: (WEIGHT_LABELS[weight] || String(weight)) + (italic ? ' Italic' : ''),
    category: categories[family] || 'sans',
    scripts: Object.entries(SCRIPT_SAMPLES)
      .filter(([, sample]) => [...sample].every((c) => cmap.has(c.codePointAt(0)))).map(([s]) => s),
    scale: win ? upm / win : 1.0,
    ascent: win ? winAscent / win : 0.8,
    ranges: ranges(cmap),
  };
}

export function buildCatalogue() {
  const categoriesFile = join(FONTS_DIR, 'families.json');
  const categories = existsSync(categoriesFile) ? JSON.parse(readFileSync(categoriesFile, 'utf8')) : {};
  const files = readdirSync(FONTS_DIR).filter((f) => /\.[ot]tf$/.test(f)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const fonts = files.map((f) => readFont(f, categories));
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const order = (f) => [
    PREFERRED.includes(f.family) ? PREFERRED.indexOf(f.family) : PREFERRED.length,
    CATEGORY_ORDER.includes(f.category) ? CATEGORY_ORDER.indexOf(f.category) : 9,
    f.family, f.italic ? 1 : 0, f.weight,
  ];
  return fonts.sort((a, b) => {
    const x = order(a), y = order(b);
    for (let i = 0; i < x.length; i++) { const c = cmp(x[i], y[i]); if (c) return c; }
    return 0;
  });
}

// ------------------------------------------------------------------ CLI

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const json = JSON.stringify(buildCatalogue()) + '\n';
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
    if (current !== json) { console.error('fonts/fonts.json is out of date: run  node scripts/build-fonts.mjs'); process.exit(1); }
    console.log('fonts/fonts.json is up to date');
  } else {
    writeFileSync(OUT, json);
    console.log(`wrote ${OUT} (${(json.length / 1024).toFixed(0)} KB, ${JSON.parse(json).length} fonts)`);
  }
}
