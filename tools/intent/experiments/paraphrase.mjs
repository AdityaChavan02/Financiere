import { rng } from "../generate.mjs";
/** Cheap phrasing diversity: swap words for their near-synonyms and add the little framing words people use. Applied to TRAINING phrasings only. */
const SYN = {
  en: [["show", ["show", "display", "give me", "let me see", "pull up", "tell me"]], ["tell me", ["tell me", "show me", "give me", "let me know"]], ["how much", ["how much", "what amount", "what is the total of", "how many rupees"]], ["spend", ["spend", "spent", "pay", "use up", "put into"]], ["spent", ["spent", "paid", "used", "put"]], ["add", ["add", "put in", "record", "log", "note", "enter"]], ["delete", ["delete", "remove", "erase", "get rid of", "cancel"]], ["set", ["set", "make", "fix", "put", "keep"]], ["create", ["create", "make", "start", "set up", "open", "add"]], ["my", ["my", "the", "my own"]], ["bills", ["bills", "payments", "dues", "what I owe"]], ["balance", ["balance", "amount", "money", "funds"]], ["go to", ["go to", "open", "take me to", "switch to", "jump to"]], ["open", ["open", "go to", "show", "bring up", "launch"]], ["what is", ["what is", "whats", "tell me", "how is"]], ["i want to", ["i want to", "i would like to", "i need to", "let me", "can i"]], ["please", ["please", "kindly", "pls"]], ["rupees", ["rupees", "rs", "inr", "bucks"]], ["for", ["for", "towards", "on", "as"]], ["goal", ["goal", "target", "savings goal"]], ["budget", ["budget", "limit", "cap", "allowance"]], ["remind me", ["remind me", "alert me", "notify me", "ping me"]], ["transfer", ["transfer", "move", "send", "shift"]]],
  hg: [["batao", ["batao", "bata do", "bataiye", "dikhao", "do"]], ["dikhao", ["dikhao", "dikha do", "dikhaiye", "batao", "dekhna hai"]], ["kitna", ["kitna", "kitne", "kitni raashi"]], ["karo", ["karo", "kar do", "kijiye", "kar dena"]], ["add", ["add", "daalo", "jodo", "likh do", "enter karo"]], ["mere", ["mere", "meri", "mera", "apne"]], ["kholo", ["kholo", "open karo", "dikhao", "le chalo"]], ["hata do", ["hata do", "delete karo", "mita do"]], ["mujhe", ["mujhe", "main", "hamein"]], ["rakho", ["rakho", "set karo", "kar do", "daalo"]]],
  hi: [["दिखाओ", ["दिखाओ", "दिखा दो", "बताओ", "बताइए"]], ["बताओ", ["बताओ", "बता दो", "बताइए", "दिखाओ"]], ["कितना", ["कितना", "कितनी", "कितने"]], ["करो", ["करो", "कर दो", "कीजिए", "कर देना"]], ["जोड़ो", ["जोड़ो", "डालो", "दर्ज करो", "लिख दो"]], ["मेरे", ["मेरे", "मेरी", "मेरा"]], ["खोलो", ["खोलो", "खोल दो", "दिखाओ"]], ["हटाओ", ["हटाओ", "मिटा दो", "डिलीट करो"]], ["मुझे", ["मुझे", "मैं", "हमें"]]],
  mr: [["दाखवा", ["दाखवा", "दाखव", "सांगा", "दाखवून द्या"]], ["सांगा", ["सांगा", "सांग", "दाखवा"]], ["किती", ["किती", "किती रुपये"]], ["करा", ["करा", "कर", "करून द्या"]], ["जोडा", ["जोडा", "टाका", "नोंदवा", "लिहा"]], ["माझी", ["माझी", "माझे", "माझा"]], ["उघडा", ["उघडा", "उघडून द्या", "दाखवा"]], ["हटवा", ["हटवा", "काढून टाका", "डिलीट करा"]], ["मला", ["मला", "मी", "आम्हाला"]]],
};
const FRAMES = {
  en: [(t) => `can you ${t}`, (t) => `i need you to ${t}`, (t) => `${t} for me`, (t) => `hey ${t}`, (t) => `${t} right now`, (t) => `could you ${t}`],
  hg: [(t) => `${t} na`, (t) => `ek kaam karo ${t}`, (t) => `bhai ${t}`, (t) => `${t} jaldi`, (t) => `zara ${t}`],
  hi: [(t) => `कृपया ${t}`, (t) => `${t} ज़रा`, (t) => `भाई ${t}`, (t) => `${t} जल्दी`],
  mr: [(t) => `कृपया ${t}`, (t) => `${t} जरा`, (t) => `${t} लवकर`, (t) => `अरे ${t}`],
};
export function paraphrase(text, lang, r) {
  let t = text;
  for (const [w, alts] of SYN[lang] ?? []) {
    const re = new RegExp(lang === "hi" || lang === "mr" ? w : `\\b${w}\\b`, "i");
    if (re.test(t) && r() < 0.6) t = t.replace(re, alts[Math.floor(r() * alts.length)]);
  }
  const fr = FRAMES[lang];
  if (fr && r() < 0.4) t = fr[Math.floor(r() * fr.length)](t);
  return t;
}
export function augment(rows, per = 6, seed = 11) {
  const r = rng(seed);
  const out = [];
  for (const d of rows) for (let i = 0; i < per; i++) {
    const text = paraphrase(d.text, d.lang, r);
    if (text !== d.text) out.push({ ...d, text, aug: true });
  }
  const seen = new Set(rows.map((d) => d.text));
  return out.filter((d) => !seen.has(d.text) && seen.add(d.text));
}
