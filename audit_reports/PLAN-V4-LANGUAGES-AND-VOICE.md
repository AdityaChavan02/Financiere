# Plan v4: languages, voice, and a fast decision model

Written 2026-10-29. Nothing here is built yet except the browser dev setup (tools/dev-browser.mjs). Facts marked
**verified** were read from a primary page or a model card during this session; **secondary** means a blog or listing
said so and it must be checked before anything ships; **unknown** means not found.

## 1. Languages

### The risk named by the owner
A word-for-word translation can read wrongly or mean something else. Finance is worse than most text: "balance",
"credit", "debit", "statement", "EMI", "SIP" each have one natural word in some languages and a borrowed English word in
others, and a wrong choice changes the meaning of a screen about money.

### Approach: translate meaning, keep a glossary, have a person check
1. **Messages, not sentences.** Every string in the app moves into a message catalogue with a key, a plain-English
   description of where it appears, and variables. Plurals, genders and number formats use the ICU message format, which
   the browser's built-in `Intl` already understands. Library choice: **Lingui** or **react-i18next + ICU**; both are
   standard and free. No decision made.
2. **A finance glossary per language, written first.** About 150 terms (account, balance, statement, debit, credit,
   EMI, SIP, interest, budget, goal, transfer, ...), each with the chosen word, a note on when to keep the English term,
   and an example sentence. Reviewers decide the glossary before any screen is translated.
3. **Draft by machine, finish by a person.** For the 22 scheduled Indian languages, **IndicTrans2** (AI4Bharat) is a
   strong open draft source: its paper and Hugging Face pages state an MIT licence for the weights, for research and
   commercial use (**verified** from the paper's intended-use statement; its training data is mixed CC0 and CC-BY-4.0,
   so keep attribution). It runs at build time to make drafts, never inside the app, so no text leaves the computer
   when someone uses the app. Drafts are NOT shipped: a native speaker who understands money reviews every string.
4. **Review in context.** Reviewers see each string on its real screen (screenshots generated from the app), not as a
   spreadsheet cell, with the English next to it and a back-translation to catch drift.
5. **Tone guide per language.** Formal or friendly register ("aap" vs "tum", honorific forms), how errors are worded
   (never blame the person), and which English words stay in English because that is how people actually say them.
6. **Ship a language only when it is reviewed.** A language is "ready" when 100% of the screens a new user sees
   (setup, import, home, transactions) are reviewed; the rest falls back to English per string, and the language picker
   says which are complete.
7. **Layout and script checks automated:** pseudo-localisation (long strings, accents) to catch overflow, Noto fonts
   for each script, right-to-left for Urdu and later Arabic, DD/MM/YYYY and lakh grouping already in place, native
   numerals as an option.

### Order of languages
Wave 1 (largest reach): Hindi, Marathi, Gujarati, Tamil, Telugu, Kannada, Bengali, Malayalam. Wave 2: Punjabi, Odia,
Assamese, Urdu. Wave 3: the remaining scheduled languages, then international (Spanish, Arabic, Indonesian, ...).
Reviewer cost and availability decide the pace; machine drafts are cheap, reviewers are the real limit.

### Statement and merchant text
Bank statements are mostly English even in regional-language households, so import and categorisation keep working
on English narrations. Regional-script narrations are a separate, later problem.

## 2. Voice

### Two separate jobs
- **Speaking to the app** (speech to text, then an action).
- **The app speaking back** (text to speech), plus an optional end-to-end speech-to-speech mode.

### What exists (checked)
- **Fish Audio.** Their repository says code is Apache and **model weights are CC-BY-NC-SA-4.0 (non-commercial)**;
  their developer page says a paid commercial licence exists, and self-hosting is an enterprise arrangement
  (**verified** from the repository README and the vendor's developer page, via search results). We cannot ship their
  weights in a product without a written commercial licence. The open model is the small S1-mini; the flagship S1 is
  their hosted service.
- **AI4Bharat** has open speech data (IndicVoices, 22 languages, over 7,000 hours) and speech models for Indian
  languages. Licences for each checkpoint were **not confirmed** (one secondary blog says mostly Apache 2.0). Each
  checkpoint's own model card must be read before use.
- **Sarvam:** open text models exist; whether its speech models are open is **unknown**.
- Lightweight offline text-to-speech and speech-to-text engines exist, but none was checked here. Candidates to
  evaluate: Whisper-class speech recognition, and small offline voices. Licences and Indian-language quality
  must be tested, not assumed.

### Design rules
1. **Audio stays on the computer by default.** Speech about money is sensitive. Cloud voice is an option the person
   turns on, with a clear notice, never the default. This is the same stance as the rest of the product.
2. **Voice never moves money.** Voice can open screens, search, answer questions, add a draft entry, and read things
   aloud. Anything that changes money or deletes data is shown on screen and needs a tap to confirm.
3. **Voice runs through the same action catalogue as the typed assistant** (`apps/api/src/actions/catalog.ts` and the
   local intent reader), so there is one set of things the app can do, with one set of safety checks.
4. **Language of the voice follows the app language**, and is offered only for languages where the speech models are
   good enough to test. A poor voice is worse than none.

### Pipeline
microphone -> speech to text (local) -> intent and slots (rules first, then the decision model below) -> action
catalogue with confirmation -> result shown -> optional spoken reply (text to speech).
A true speech-to-speech model can replace the middle for casual conversation, but it would not replace the
confirmation step.

## 3. A fast "System 1" decision model (Laya, JEV)

What they are (**verified** from model cards and search results; "DeepOpen" was **not found**; ask the owner for a link):
- **Laya** (Convai Innovations): an open decision model that picks among options rather than writing text. The English
  model is built on ModernBERT-large (about 421M parameters) and is **Apache-2.0** (verified on the model page and its
  derivatives, including browser-quantised and GGUF builds). A separate multilingual checkpoint (100+ languages)
  exists; its licence and base model must be checked separately. Reported latency is about 33 ms per decision on a GPU
  (**secondary**). Out of the box it is barely better than guessing and needs fine-tuning for each task; it gets worse
  beyond about 20 options (**secondary**).
- **JEV:** reported as a hosted API (**secondary**). A hosted API sends text to someone else's server, which conflicts
  with the product's local-first stance, so it is not a candidate.

Where such a model could help here (to test, not assume):
1. **Voice intent routing.** Choose one action from the catalogue, plus a "none of these" answer. A small closed set of
   options, which fits the model's limits. Needs a labelled set of spoken-style commands in each language.
2. **Re-ranking category candidates.** Choose the best of the top few categories the dictionary and household model
   propose. Must beat the current pipeline on a held-out, labelled set, and answer "not sure" otherwise (a wrong
   category costs more than a blank).
3. **Not for numbers.** Amounts, dates and balances stay in plain code that can be tested to the paisa.

Practical limits: 421M parameters is large to bundle in a desktop installer and slow on a CPU; the browser-quantised
build suggests it can run locally, but speed and size on the owner's hardware must be measured before any decision.

Experiment (small, first): take the 15 real statements, label them once, fine-tune Laya on part, and compare with
the current categoriser on the rest. Adopt only if it wins and fits in memory.

## 4. Order of work

1. Browser dev setup (done: `node tools/dev-browser.mjs`).
2. Finish import and categorisation depth (in progress).
3. i18n foundation: message catalogue, extract every string, English as the first locale, language picker, pseudo-locale
   test. No translations yet.
4. Glossary and tone guide for Hindi and Marathi; reviewers found; first reviewed language shipped behind a switch.
5. Voice: typed assistant first (already partly present), then speech to text locally for English and Hindi, then
   spoken replies. Licence check of every model before bundling.
6. Decision-model experiment on the labelled real statements.

## 5. Decisions needed from the owner
- Which first language after English (suggest Hindi and Marathi).
- Whether paid reviewers are available per language, and who.
- Whether to pursue a commercial licence with Fish Audio, or use fully open voices (lower quality, no licence cost).
- A link or name for "DeepOpen".
- Whether voice may ever use a cloud service (default: no).
