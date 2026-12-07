// English (US) <-> English (UK) spelling normalisation.
//
// Whisper does not distinguish regional English spellings, so the chosen variant is enforced
// word-by-word after transcription. Only unambiguous spellings are mapped (e.g. "program" is left
// alone because it is correct in UK English for software).

const PAIRS = `
color colour|colors colours|colored coloured|colorful colourful|coloring colouring
favor favour|favors favours|favorite favourite|favorites favourites|favored favoured
honor honour|honors honours|honored honoured|humor humour|labor labour|neighbor neighbour
neighbors neighbours|neighborhood neighbourhood|behavior behaviour|behaviors behaviours
flavor flavour|flavors flavours|harbor harbour|rumor rumour|savior saviour|vapor vapour
endeavor endeavour|armor armour|parlor parlour|odor odour|valor valour|glamor glamour
center centre|centers centres|centered centred|theater theatre|theaters theatres
meter metre|meters metres|liter litre|liters litres|fiber fibre|caliber calibre
somber sombre|luster lustre|meager meagre|saber sabre
organize organise|organized organised|organizes organises|organizing organising
organization organisation|organizations organisations|realize realise|realized realised
realizes realises|realizing realising|recognize recognise|recognized recognised
recognizes recognises|recognizing recognising|apologize apologise|apologized apologised
apologizing apologising|criticize criticise|criticized criticised|emphasize emphasise
emphasized emphasised|minimize minimise|maximize maximise|optimize optimise
optimized optimised|optimizing optimising|optimization optimisation|customize customise
customized customised|customizing customising|prioritize prioritise|summarize summarise
memorize memorise|categorize categorise|personalize personalise|personalized personalised
specialize specialise|specialized specialised|standardize standardise|visualize visualise
finalize finalise|finalized finalised|utilize utilise|analyze analyse|analyzed analysed
analyzing analysing|paralyze paralyse|catalog catalogue|catalogs catalogues|dialog dialogue
analog analogue|traveled travelled|traveling travelling|traveler traveller|travelers travellers
canceled cancelled|canceling cancelling|labeled labelled|labeling labelling|modeled modelled
modeling modelling|fueled fuelled|leveled levelled|jewelry jewellery|counselor counsellor
enrollment enrolment|fulfill fulfil|fulfillment fulfilment|skillful skilful|willful wilful
defense defence|offense offence|license licence|pretense pretence|gray grey|mom mum
aluminum aluminium|airplane aeroplane|cozy cosy|pajamas pyjamas|plow plough|mold mould
check cheque|tire tyre|tires tyres|curb kerb|aging ageing|judgment judgement
`;

const US_TO_UK = new Map();
for (const pair of PAIRS.split(/[|\n]/)) {
  const p = pair.trim();
  if (!p) continue;
  const [us, uk] = p.split(/\s+/);
  US_TO_UK.set(us, uk);
}
// Words that are too context dependent to change automatically.
for (const w of ['check', 'tire', 'tires', 'curb', 'mom', 'license', 'meter', 'meters']) US_TO_UK.delete(w);
const UK_TO_US = new Map([...US_TO_UK].map(([us, uk]) => [uk, us]));

const WORD = /^([^\p{L}\p{N}_]*)([A-Za-z]+)([^\p{L}\p{N}_]*)$/u;

function matchCase(src, repl) {
  if (src === src.toUpperCase() && src.length > 1) return repl.toUpperCase();
  if (src[0] === src[0].toUpperCase()) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

/** variant: 'en-GB' / 'en-IN' (UK spelling) or 'en-US'. */
export function convertWord(word, variant) {
  const table = variant === 'en-US' ? UK_TO_US : US_TO_UK;
  const m = WORD.exec(word);
  if (!m) return word;
  const [, pre, core, post] = m;
  const repl = table.get(core.toLowerCase());
  return repl ? pre + matchCase(core, repl) + post : word;
}
