// What the server told the pages at /api/config, now fixed in the page: the languages Whisper can
// transcribe, the team glossary, and the prompts that steer it. No DOM, so it runs in node too.

// id -> [whisper language code (null = detect), label, group]
export const LANGUAGES = [
  ["auto", null, "Auto-detect", "Common"],
  ["en-IN", "en", "English (India)", "English"],
  ["en-US", "en", "English (US spelling)", "English"],
  ["en-GB", "en", "English (UK spelling)", "English"],
  ["hinglish", "hi", "Hinglish – Hindi in Devanagari, English in Latin", "Hindi"],
  ["hinglish-roman", "hi", "Hinglish – all Roman script", "Hindi"],
  ["hi", "hi", "Hindi (हिन्दी)", "Indian"],
  ["bn", "bn", "Bengali (বাংলা)", "Indian"],
  ["ta", "ta", "Tamil (தமிழ்)", "Indian"],
  ["te", "te", "Telugu (తెలుగు)", "Indian"],
  ["mr", "mr", "Marathi (मराठी)", "Indian"],
  ["gu", "gu", "Gujarati (ગુજરાતી)", "Indian"],
  ["kn", "kn", "Kannada (ಕನ್ನಡ)", "Indian"],
  ["ml", "ml", "Malayalam (മലയാളം)", "Indian"],
  ["pa", "pa", "Punjabi (ਪੰਜਾਬੀ)", "Indian"],
  ["ur", "ur", "Urdu (اردو)", "Indian"],
  ["as", "as", "Assamese (অসমীয়া)", "Indian"],
  ["ne", "ne", "Nepali (नेपाली)", "Indian"],
  ["sa", "sa", "Sanskrit (संस्कृतम्)", "Indian"],
  ["sd", "sd", "Sindhi", "Indian"],
  ["ar", "ar", "Arabic", "International"],
  ["zh", "zh", "Chinese", "International"],
  ["nl", "nl", "Dutch", "International"],
  ["fr", "fr", "French", "International"],
  ["de", "de", "German", "International"],
  ["id", "id", "Indonesian", "International"],
  ["it", "it", "Italian", "International"],
  ["ja", "ja", "Japanese", "International"],
  ["ko", "ko", "Korean", "International"],
  ["ms", "ms", "Malay", "International"],
  ["pt", "pt", "Portuguese", "International"],
  ["ru", "ru", "Russian", "International"],
  ["es", "es", "Spanish", "International"],
  ["th", "th", "Thai", "International"],
  ["tr", "tr", "Turkish", "International"],
  ["vi", "vi", "Vietnamese", "International"]
];
export const LANG_INDEX = new Map(LANGUAGES.map(([id, code, label]) => [id, { code, label }]));
// Shown in the language list but not selectable: the speech model can't transcribe them yet.
export const UNSUPPORTED = [['or', 'Odia (ଓଡ଼ିଆ) — not supported yet']];
// Scripts written without spaces between words.
export const UNSPACED = new Set(['zh', 'ja', 'th', 'lo', 'my', 'km', 'yue']);

// Steering prompts. Whisper imitates the style of the prompt, which is the most reliable way to get
// code-mixed Hindi/English in the expected script.
export const PROMPTS = {
  hinglish: 'तो दोस्तों, आज हम बात करेंगे कि कैसे अपना business grow करें। ये video बहुत important है, तो end तक ज़रूर देखना।',
  'hinglish-roman': 'Toh doston, aaj hum baat karenge ki kaise apna business grow karein. Yeh video bahut important hai, toh end tak zaroor dekhna.',
};

// Names and terms every caption should spell exactly like this. They're given to the speech engine for
// every video, words that match apart from capitals are fixed automatically (shiprocket -> Shiprocket),
// and near misses are suggested in the editor. Add your own product names here.
export const GLOSSARY = ["Fastrr", "Shiprocket", "Pickrr", "Capstudio", "Shopify", "WooCommerce", "UPI", "COD", "RTO", "NDR", "D2C", "SKU"];

export const GROQ_BASE = 'https://api.groq.com/openai/v1';
export const TRANSCRIBE_MODEL = 'whisper-large-v3';
// Tried in order; the next is used when Groq retires or rejects one.
export const TEXT_MODELS = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'llama-3.1-8b-instant'];

export const MAX_FILE_MB = 4096;

/** What /api/config used to answer. `hasKey`: whether a Groq key is set (see groq.js). */
export function appConfig(hasKey) {
  return {
    engine: 'groq',
    model: TRANSCRIBE_MODEL,
    serverKey: false,
    captionsReady: !!hasKey,
    languages: [
      ...LANGUAGES.map(([id, , label, group]) => ({ id, label, group })),
      ...UNSUPPORTED.map(([id, label]) => ({ id, label, group: 'Indian', unsupported: true })),
    ],
    maxUploadMB: MAX_FILE_MB,
    glossary: GLOSSARY,
    scriptConvert: !!hasKey,
  };
}
