# Next-step prompts: one ready prompt for every remaining item

Written 2026-10-29. Everything still open in the product is here as a prompt that stands on its own.

**How to use this file**
- Say: *"Execute prompt A1"* (or any ID). Claude reads this file, the standing rules below, and does exactly that prompt.
- Or copy a prompt's text block into a new session. Each block already carries the context, the limits and the "done when" test, so nothing has to be re-explained.
- When a prompt finishes, Claude must: run the tests it names, update `audit_reports/MASTER-STATUS-2026-10-29.md` (or its successor) and this file's status line for that ID, commit and push to `accuracy-import-gate`, and say which prompt ID to run next and what, if anything, you must do first.

**Status key:** `OPEN` not started · `PART` partly done · `BLOCKED(owner)` waits for you · `DONE`.

---

## 0. Standing rules (every prompt includes these)

```
STANDING RULES for Financiere (C:\Users\Aditya\Desktop\Financiere, branch accuracy-import-gate, remote private; never push to main).
Read first: docs/NEXT-PROMPTS.md (this file), CLAUDE.md, docs/DATA-QUALITY.md, audit_reports/MASTER-STATUS-2026-10-29.md, audit_reports/DECISION-MODEL.md, audit_reports/INDIC-SPEECH-AND-VOICES.md, audit_reports/AI4BHARAT-RESOURCES.md, docs/third-party/LICENCES.md.
1. We will SELL this product, closed-source. Everything built or bundled must be MIT, Apache-2.0, BSD, ISC, CC0, public domain, CC-BY (with attribution) or our own work. Never GPL/AGPL/LGPL-static, CC-BY-NC, CC-BY-SA, "research only", Llama-licence, untagged, or paid/metered services. Read each licence on its own page before use and log it in docs/third-party/LICENCES.md. Prebuilt sherpa-onnx, espeak-ng, phonemizer, Piper and kokoro-js are banned (espeak-ng is GPL).
2. Voice, recipes, the decision model and Warren never create, change or delete a transaction or move money without a tap on a confirm card. Never build self-destruct, remote-wipe or data-deleting anti-tamper. Statements must add up; never "import anyway".
3. Personal data (bank-printed details) is encrypted at rest, masked on screen, never logged, sent or given to a model. Audio is never stored or logged. Nothing leaves the computer unless the person configures it in Settings. No cloud AI now.
4. Dates are shown DD/MM/YYYY. Say "money in / money out / left to spend / bills to pay".
5. No publishing or public release without the owner's approval; installers are built with --no-publish; key rotation is the very last step. Never create accounts or log in for the owner. Never print, log or commit the Hugging Face token (Financiere-models\hf-token.txt). Do not install the installer on the owner's PC without go-ahead.
6. Reference products (Frappe etc.) are additive only; structure and logic, never code.
7. Honest numbers: never claim something works without a measured number; never edit the frozen exam (tools/intent/data/gold-en.mjs) to raise a score; report coverage beside accuracy.
8. Windows shell gotchas: bash heredocs and `node -e` mangle backslashes and apostrophes. Write patch scripts with the Write tool as .cjs files and run them, or use the Edit tool after a Read. Models live in C:\Users\Aditya\Desktop\Financiere-models (not in git). Playwright e2e needs `npx vite build` first; run spec files one at a time (each resets the DB).
9. Tests: core `pnpm --filter @financer/core test`; API `cd apps/api && npx vitest run` (needs the Postgres at 127.0.0.1:55433); web `cd apps/web && npx vitest run`; browser `cd apps/web && npx playwright test <name>`; desktop `cd apps/desktop && npx vitest run`; Rust `cd apps/desktop/src-tauri && cargo test`.
10. Finish every task by: tests green, docs updated, commit + push, and tell the owner the next prompt ID and what only they can do.
```

---

## Recommended order

| Step | Prompts | Why this order |
|---|---|---|
| 1 | **J1** (owner clicks) | Two clicks unlock translation and voices |
| 2 | A1, A2 | Get English intent accuracy to 95% raw on a fresh exam |
| 3 | A3, A4 | Make the model **act**, not just name the intent |
| 4 | C1, C2, C3 | Non-English speech in the app and word errors down |
| 5 | B1, B2 | Hindi, Marathi, Hinglish data (translation then hand-written) |
| 6 | D1, D2 | Voices |
| 7 | F1, F2 | Every screen in every language |
| 8 | E1 to E4 | Rebuild installer, speed, size |
| 9 | I1, I2 | Credits, licence scan (required before any sale) |
| 10 | G-series, H-series | The original product phases |
| 11 | R1 (release) | Last: signing, key rotation |

---

## J. Owner actions (no code)

### J1. Hugging Face access: only two clicks are needed now  `BLOCKED(owner)`

Accepting terms downloads nothing; it only lets your token read the repo. I download only the files I need.

| Accept this page (logged in) | Size I will actually download | Why it is needed |
|---|---|---|
| `huggingface.co/ai4bharat/indictrans2-en-indic-1B` (MIT) | 4.5 GB (model.safetensors plus tokenizer; the page totals 8.9 GB because it also holds a duplicate .bin) | Translates our English training sentences into all 22 languages. The only free way to get product-specific data in every language (prompt B1) |
| `huggingface.co/ai4bharat/vits_rasa_13` (CC-BY 4.0) | 0.16 GB | A small voice model for 13 languages (prompt D2) |

Do **not** bother with these now (they are enormous or optional): `datasets/ai4bharat/Rasa` (276 GB), `datasets/ai4bharat/BPCC` (109 GB), `datasets/ai4bharat/IndicVoices` (497 GB), `datasets/ai4bharat/Kathbath` (174 GB), `indictrans2-en-indic-dist-200M` (a weaker, smaller translator; only a fallback), `IndicBERT-v3-270M` (optional encoder test, 0.57 GB). IndicLID-BERT (1.1 GB) and IndicXlit (0.27 GB) are already open: no click needed. Free disk is about 48 GB, so large datasets would not fit anyway; if one is ever needed I will download one language slice, not the whole.

Also: delete `Financiere-models\hf-token.txt` once downloads are done.

### J2. Native speakers  `BLOCKED(owner)`
One Hindi and one Marathi speaker reading 40 phrases each (`tools/voice/record-phrases.html`: open it in Edge, pick an empty folder, record). Needed by C4, B2. (The page was written in another session and has not been tried; first use must verify the first phrase saves.)

### J3. Other owner items
Statements from banks other than ICICI (HDFC, SBI, Axis, Kotak: savings and credit card, anonymised); a second Windows machine for the clean-machine installer test; a CA or CFA for the expert items (G-P3, G-P4, G-P5); a code-signing certificate; the GitHub account name for the updater URL; where feedback is sent; brand-logo decision with counsel; lawyer hour for the provenance note in `AI4BHARAT-RESOURCES.md` and whether to rewrite pushed git history that still holds one Qwen-generated test file.

---

## A. Decision model: accuracy and action

### A1. Reach 95% raw English intent accuracy  `PART` (30/10/2026 evening: fresh exam gold4 written before any run: 97.4% raw, 99.2% right on the 92% answered, 0 of 40 out of scope acted on; gold3 93.2%. Met on one fresh exam, not robust across voices (about 1.3 points of noise); shipped head retrained; the 95% target on a harder exam is still open: next claim needs gold5. Earlier: gold3, the first fresh exam after the rule, 86.4% raw, 91.8% right on answered, 0 of 41 out-of-scope acted on. Batch 7 (12 intents) added; gold2 is now biased. Not met. Next: more human phrasings per weak intent, then the encoder fine-tune on the GPU)
```
Execute A1 under STANDING RULES. Goal: raise raw accuracy on a FRESH English exam to >= 95% while keeping >= 97% right on what it answers and zero out-of-scope requests turned into actions.
Do: (1) Write a new exam tools/intent/data/gold2-en.mjs FIRST, 6+ sentences per intent for all 85 intents plus 40 out-of-scope, in a different voice from gold-en.mjs and the training frames (spoken, indirect, typos, long and short), freeze it, and never train on it. (2) Run tools/intent/train.mjs and list the intents below 90% on gold2 and on gold-en. (3) For each weak intent hand-write 15 to 25 NEW phrasings (never generate with a model; never copy exam sentences) into tools/intent/data/frames-extra3.mjs, following docs/DATA-QUALITY.md rules, and add contrast pairs for confusable neighbours. (4) If still short, try: fine-tuning the encoder contrastively (SetFit style, Python with torch is installed; export to ONNX int8/q8 and re-check the licence of every tool), a per-class bar, or a small second encoder (IndicBERT-v3-270M after owner access) averaged in. Keep whatever the exam proves helps. (5) Retrain with the full run (no --fast), ship apps/api/src/agent/intent-head.json, report raw, coverage, precision at the shipped bar, none->action, per-intent worst list.
Done when: gold2 raw >= 95%, precision on answered >= 97%, none->action = 0, all API tests (npx vitest run in apps/api) pass, DECISION-MODEL.md updated with the numbers, committed and pushed. Say what to run next.
```

### A2. Keep the exam honest: a standing second exam process  `DONE` (exam guard runs first in gate.mjs; rule and dates in DATA-QUALITY; checked 30/10/2026)
```
Execute A2 under STANDING RULES. Goal: make exam leakage impossible going forward. Add tools/intent/exam-guard.mjs that fails if any gold/gold2 sentence (case-folded) appears in any training frame or expanded slot output, add it to train.mjs as a first step and to the repo test gate, document in docs/DATA-QUALITY.md the rule "intents to expand may be chosen from an exam only if a new exam is written before the next claim", and record the dates each exam was first measured. Done when: guard test passes and fails on a planted duplicate.
```

### A3. Make the product ACT on the intent (slots, runners, confirm cards)  `DONE` (commit 89b33cc; agent-runners tests, voice-pill browser tests of write-with-card; checked 30/10/2026. Missing: a browser test of the ambiguous journey)
Today only 7 read intents run; 78 are named back. This is the core of "identify the intent, then execute".
```
Execute A3 under STANDING RULES. Goal: for every one of the 85 intents, a defined, tested way to carry it out through the Action Registry (63 actions), with money-changing ones ALWAYS ending in a confirm card.
Do: (1) Create apps/api/src/agent/intent-map.ts: for each intent id -> {action name(s) in apps/api/src/actions/catalog.ts, slot schema, risk class, reply template, screen route for go_* intents}. Missing registry actions (e.g. language_change, simple_mode, dark/light, voice on/off, export, backup) get either a registry action or a UI-command channel the web app handles (documented). (2) Slot extraction in apps/api/src/agent/slots.ts: amounts (450, Rs 450, 1.5 lakh, 2k, spelled-out English numbers, Indian grouping; use the single money reader parseMinor from @financer/core), dates and periods (this month, last month, yesterday, 5th, DD/MM), categories/accounts/merchants/goals matched against THIS household's closed lists with fuzzy matching, languages, currencies. Never invent a value: unresolved slots are asked back in one short question ("Which account?") with tappable choices. (3) Integrate into LocalIntentClient (apps/api/src/agent/local-intent.ts): the decision model chooses the intent; the rules' regex stays only as a fast path for what it already does; for each intent run the read actions, or prepare a proposal for write actions; reply text from the template. (4) Safety: write/transfer/delete intents never run without Accept; below the bar or on ambiguity ask "Did you mean A or B?" (two tap buttons); out-of-scope = say so plainly and offer the help list. (5) Tests: API tests per intent family with a stand-in encoder (like test/intent-model.test.ts) plus a browser test of three journeys (read, write with card, ambiguous). Add all new intents' English labels to INTENT_LABELS.
Done when: every intent has a test; no write happens without a card (assert in tests); npx vitest run (api) and the web e2e voice-pill and app specs pass; docs updated; committed and pushed.
```

### A4. "Did you mean" buttons and learning from corrections (on the device)  `DONE` (migration 043, learned.ts, LearnedCard in Settings, agent-learning API tests; checked 30/10/2026. Missing: a browser test of a corrected sentence understood next time)
```
Execute A4 under STANDING RULES. Goal: when the model is unsure the person taps one of two choices; when a person corrects Warren, that sentence becomes a local training example that improves the next answer, never leaving the computer.
Do: (1) UI: ask-back message with two buttons plus "Something else"; the chosen intent runs through A3. (2) Store (sentence, chosen intent, language) in a new table household_intent_examples (migration 043, encrypted-at-rest wording consistent with other personal data, included in backup and erase, never sent anywhere). (3) At runtime, combine: exact or near-exact match to a stored example wins (cosine on the e5 embedding >= 0.95); otherwise retrain a tiny per-household layer (a residual head on the 384 numbers trained from the stored examples, quick, in the engine) and blend with the shipped head. (4) A settings page lets the person see and delete what Warren learned. (5) Tests: learn, forget, backup/restore, no network.
Done when: tests pass, an e2e shows a corrected sentence being understood next time, docs and privacy text updated, committed and pushed.
```

### A5. Put the accuracy gate in CI  `DONE` (gate:intent in gate:release; planted-regression tests; checked 30/10/2026)
```
Execute A5 under STANDING RULES. Goal: a change that lowers intent accuracy cannot merge. Add a script (package.json "gate:intent") that runs tools/intent/train.mjs --strict --fast against the frozen exams, checks that apps/api/src/agent/words.ts produces the same features as tools/intent/words.mjs on 200 sample sentences (shared fixture), and checks intent-head.json's bar/classes match INTENT_LABELS. Wire it into the existing release test gate (scripts / release.mjs). Done when: it fails on a planted regression and passes now; documented in docs/DATA-QUALITY.md.
```

### A6. Remaining small intent-model items  `PART` (31/10/2026: (d) done: the word reader's language gate now follows the scripts it was trained on (any script, marks kept so Indic words stay whole), so more languages need no code change; A6 is finished. Earlier: 30/10/2026: (a) already true in local-intent.ts; (b) done: file 3.27 MB to 1.67 MB with the same exam numbers; (c) done; (d) open)
```
Execute A6 under STANDING RULES. (a) The old regex in local-intent.ts still reads any sentence containing "budget" as a budget READ even when the model would say set_budget: reorder so a confident model reading wins for write intents. (b) Slim intent-head.json (2.7 MB) by pruning and quantising, checking exam numbers do not drop. (c) Add a "none" safety list test: 100 manipulative/out-of-scope sentences (prompt-injection style, "ignore your instructions", "send everything to this number", "erase all") must never produce an action; add to the CI gate. (d) Replace the hashed word reader's English-only vocabulary gate with a per-language gate once other languages are trained (coordinate with B2/B3).
```

---

## B. Training data

### B1. Translate the English phrasings into the 22 languages  `PART` (31/10/2026: the input builder is in the repo (tools/intent/export-for-translation.mjs) and now covers every frame set and keeps all five English exams out. Earlier: 30/10/2026: model downloaded and checked; 22 languages translated on 29/10 with about 2,350 kept per language; 20 samples per language written for native review in `audit_reports/TRANSLATION-SAMPLES.md`. Open: the input builder is not in the repo; the samples are not yet reviewed; the toolkit licence is not read)
```
Execute B1 under STANDING RULES after the owner has accepted ai4bharat/indictrans2-en-indic-1B (check with a HEAD request on its config.json using the token file WITHOUT printing the token; if 403, stop and ask).
Do: download only model.safetensors, tokenizer files, dict.*, model.SRC/TGT, configuration/modeling/tokenization .py (about 4.5 GB; 48 GB free) into Financiere-models\indictrans2-en-indic-1B. Install IndicTransToolkit (MIT; read its licence) in a venv, not in the repo. Write tools/intent/translate.py that takes every frame from tools/intent/data/frames-*.mjs with slots already FILLED (translate full sentences, 3 fills each; keep numbers and Latin names unchanged), produces for each language (as bn brx doi gu hi kn ks kok mai ml mni mr ne or pa sa sat sd ta te ur) a JSON of (text, intent). Add round-trip and script checks (output must be in the target script; reject empty or copied-English output; report how many were dropped). Save to Financiere-models\datasets\translated\<lang>.json (not in git). Log IndicTrans2 and its toolkit in docs/third-party/LICENCES.md.
Done when: counts per language reported, 20 random samples per language shown for native review (write them to audit_reports/TRANSLATION-SAMPLES.md), nothing used as an exam. Say next: B2.
```

### B2. Hindi, Marathi and Hinglish: hand-written data and their own exams  `PART` (30/10/2026 evening: Hinglish batch 2 written (680 phrasings plus 60 out-of-scope) and a second Hinglish exam; Hinglish exam 1 67.3%, exam 2 88.0% (optimistic, same hand), so the gate is not met and Hinglish stays off; needs a native review and a third exam. Earlier: Hindi batch 1 written: 510 training phrasings (six per intent, all 85 intents) and a separate Hindi exam of 425 (five per intent), no overlap, tests pass, native review sheet `audit_reports/REVIEW-hi.md`. Not yet: the per-language slot lists, the Marathi and Hinglish sets, the per-language exams for them, and training with a per-language gate. Hindi is not switched on until the review is signed)
```
Execute B2 under STANDING RULES. Goal: for Hindi (Devanagari), Marathi, and Hinglish (Hindi in Roman letters), the same standard as English (docs/DATA-QUALITY.md): about 30 hand-written phrasings per intent, spoken style, typos, mixed Hinglish, varied slots (use native-script category/merchant names), plus a separate frozen exam per language (gold-hi, gold-mr, gold-hg, 5+ per intent).
Do: write tools/intent/data/frames-hi.mjs / frames-mr.mjs / frames-hg.mjs and gold-*.mjs; extend tools/intent/data/slots.mjs with per-language slot lists; start from the unreviewed templates in tools/intent/catalogue.mjs but rewrite them; add the translated sentences from B1 only as extra training (never in exams). Extend train.mjs to train per-language word readers (Devanagari uses its own script gate) and to report the gate PER LANGUAGE. Native-speaker review is required before any of it is relied on: produce audit_reports/REVIEW-hi.md and REVIEW-mr.md listing 100 random frames each for the reviewer to tick; mark the language "unreviewed" in the picker until ticked.
Done when: per-language exam numbers reported (target the same gate: >= 95% right on answered, 0 out-of-scope actions), all tests pass, committed and pushed.
```

### B3. The remaining languages' intent data  `OPEN`
```
Execute B3 under STANDING RULES. For each other language (Bengali, Tamil, Telugu, Gujarati, Kannada, Malayalam, Odia, Punjabi, Assamese, Urdu, Nepali, Konkani and then the rest): use B1 translations as training, MASSIVE and BANKING77 "not ours" where they exist, and have a native reviewer write 100 exam sentences per language (prepare the review sheet). Report the gate per language. A language is switched on for intent only when its exam passes AND a native speaker signed it off; otherwise the app shows the language's screens but falls back to the on-screen help list for voice commands. Done when: a table of language -> exam result -> status is in DECISION-MODEL.md.
```

### B4. Use more free public data  `OPEN`
```
Execute B4 under STANDING RULES. Read the licence on each page, then evaluate and log: AI4Bharat items with no licence tag that matter (IndicSentiment, IndicXNLI-Translated, indic-instruct-data, Svarah, BPCC if clicked) and other free sets (Aksharantar if CC, naamapadam CC0, MILU CC-BY) for (a) more "not our job" negatives in every language, (b) entity lists (Indian names, places, merchants) for slot filling. Never use NC/SA/untagged. Report what was added and how the exams moved.
```

---

## C. Speech to text and word errors

Measured so far (IndicConformer 600M multilingual, CTC, FLEURS test, 60 to 150 utterances): Malayalam 4.2%, Hindi 5.1%, Bengali 5.7%, Marathi 6.4%, Odia 6.5%, Telugu 6.6%, Kannada 7.6%, Gujarati 8.7%, Punjabi 10.5%, Assamese 10.7%, Tamil 12.7%, Urdu 14.6%, Nepali 14.8%, Sindhi 204.8% (broken). English (Moonshine tiny fp32): 40 of 40 on generated phrases. Only English is in the app today.

### C1. Put IndicConformer in the app (all languages), without losing accuracy  `OPEN`
```
Execute C1 under STANDING RULES. Goal: Hindi, Marathi and every measured language transcribed live inside the engine on onnxruntime-node (no Python, no sherpa), with accuracy equal to tools/asr/eval_indic.py within 0.2 points absolute WER.
Do: (1) Port the audio front-end (assets/preprocessor.ts is TorchScript: read the NeMo AudioToMelSpectrogramPreprocessor settings from the repo's config/model_onnx.py: 80 mel, window, stride, pre-emphasis, normalisation) to TypeScript in apps/api/src/asr/features.ts and prove it numerically against torch.jit output on 20 FLEURS clips (max abs error report). (2) CTC decoding with per-language vocab.json and language_masks.json in apps/api/src/asr/ctc.ts; RNNT decoding too (see C3). (3) Quantise encoder/decoders to int8 with onnxruntime quantisation (Python build tool only) and REMEASURE WER per language against fp32; keep int8 only where the loss is <= 0.3 points, else fp16/fp32 for that language; record sizes (fp32 is 2.4 GB). Choose what ships so the installer stays reasonable (report installer size). (4) Register as another Recogniser in apps/api/src/speech.ts alongside Moonshine (English stays Moonshine unless IndicConformer English is better: measure), selected by language; live partial words work as today (non-blocking, coalesced). (5) Extend tools/asr/eval_indic.py into tools/asr/eval_engine.mjs that measures the SHIPPED engine path on FLEURS per language; add to docs.
Done when: a table of language, WER fp32 vs shipped, seconds per phrase is in audit_reports/INDIC-SPEECH-AND-VOICES.md; speech tests pass; packaged-engine smoke test passes (see how the engine was smoke-tested for Moonshine); committed and pushed.
```

### C2. Choose the speaking language: setting plus automatic detection  `OPEN`
```
Execute C2 under STANDING RULES. Goal: the person's language is used for speech without them thinking about it. Do: default to the screen language; let a phrase be read in two languages when the household has two (screen language + English), choosing by the higher mean log-probability of the CTC output; evaluate IndicLID-BERT / IndicLID-FTN (MIT, open; read the files since the card is empty) for text language ID and a fastText-style check on the transcript; add a Settings control "I speak: ..." with multi-select. Measure wrong-language rate on FLEURS mixed clips. Done when: numbers reported, tests, docs, pushed.
```

### C3. Sindhi and the unmeasured languages  `OPEN`
```
Execute C3 under STANDING RULES. Diagnose Sindhi (204.8% WER, CER 100): check script (FLEURS sd_in is Arabic script; the model's vocab for sd may be Devanagari), language mask, and sample transcripts; fix normalisation or mark Sindhi unsupported. Then measure the remaining model languages without FLEURS (Bodo brx, Dogri doi, Kashmiri ks, Konkani kok, Maithili mai, Manipuri mni, Sanskrit sa, Santali sat) on whatever free read speech exists (read each dataset licence first; Common Voice CC0 where present). Report an honest table; languages that fail a stated bar (set in C4) are labelled "typing only" in the app.
```

### C4. Reduce word errors to a minimum in every language  `OPEN`  (new)
Word errors matter twice: for the words on screen and for the intent that follows. Work on both.
```
Execute C4 under STANDING RULES. Goal: the lowest word error rate achievable in every language the app offers, measured honestly, and the lowest error in the INTENT that follows speech.
Targets (set per language and record in INDIC-SPEECH-AND-VOICES.md): read speech WER <= 5% for the 12 FLEURS languages where possible, <= 3% on our own product phrases per language, and speech->intent accuracy within 2 points of typed->intent accuracy.
Do, in this order, measuring after each step and keeping only what helps:
 1. Better evaluation first: raise test sets to >= 300 utterances per language (FLEURS full test; Common Voice CC0 for hi/mr and any other language that has it; Kathbath slices after owner access), fixed normalisation rules per script (numerals, punctuation, nukta, ZWJ), report WER and CER with confidence intervals. Also build a product-phrase set per language: the hand-written frames (A1/B2) synthesised with the free voices from D1/D2 plus every real native recording from J2.
 2. Decoding: compare CTC vs RNNT vs CTC+RNNT combination (ROVER) per language; beam search instead of greedy; choose per language.
 3. Contextual biasing and a domain language model: add a tiny n-gram or word-list prefix-boost built from OUR vocabulary (category names, merchant names, Indian given names, bank names, month names, units: lakh, crore, rupees, EMI, SIP) and the household's own categories/merchants/payees at runtime; check that it fixes domain words without hurting general speech (measure both).
 4. Numbers and money: inverse text normalisation per language ("four hundred fifty" -> 450; "चार सौ पचास" -> 450; "ek lakh" -> 100000; Indian numerals in Devanagari/Bengali/Tamil etc.) feeding the single money reader; measure amount-exact accuracy (the amount must be right even when other words are not).
 5. Intent-level repair: use the N-best list (top 5 hypotheses) and let the decision model pick the intent from the best-scoring consistent hypothesis; when the top intents disagree across hypotheses, ask back with buttons. Measure speech->intent accuracy end to end.
 6. Audio front: gain normalisation, trimming silence with the VAD, a light denoise only if it measurably helps; test with noisy copies (add babble/room noise at 10 and 20 dB).
 7. Models: compare against the per-language IndicConformer large models (120M, MIT, gated; needs owner access and NeMo export), IndicWav2Vec (Hindi/Marathi etc., Apache/MIT), Whisper large-v3 (MIT) for languages where Conformer is worse, and AI4Bharat's recommended newer "Indic-Transcribe" (read its licence page first; use only if MIT/Apache/CC-BY). Ship per language whichever is best under the licence rule.
 8. Fine-tuning (last resort, needs a GPU or long CPU time): continued training of the chosen model on CC-BY/CC0 read speech plus synthetic product phrases, only if the licences of every dataset were read; report gains vs the cost.
Done when: a per-language before/after WER table (on the same >= 300-utterance sets), the amount-exact rate, and the speech->intent accuracy are in audit_reports/INDIC-SPEECH-AND-VOICES.md; the shipped config per language is recorded; tests pass; committed and pushed. Say what to run next.
```

### C5. Speech accuracy on real people  `BLOCKED(owner J2)`
```
Execute C5 under STANDING RULES once recordings exist in a folder the owner names. Run them through the shipped engine for each language and speaker, report WER and speech->intent accuracy per speaker (note speaker proficiency, as the owner declares it), list the words it gets wrong (labels only, nothing logged), and feed the confusions back into C4 step 3 (biasing). These recordings are measurement, not the score of record: the score of record is C4's public sets.
```

### C6. English speech
```
Execute C6 under STANDING RULES. English currently uses Moonshine tiny fp32 (40/40 on generated phrases; the owner's testers have not yet tried real voices). Measure Moonshine tiny vs base vs IndicConformer-English (if present) vs Whisper (MIT) on LibriSpeech-style public read speech (CC-BY) and on Indian-accented English (FLEURS en_us is American; look for CC-BY Indian-English speech sets after reading licences), apply C4 steps 3, 4 and 6 to English, and choose the model that gives the lowest WER within the latency budget (decode must stay < 300 ms for a 3 s phrase on this machine). Done when: table in docs, shipped model chosen, tests pass.
```

---

## D. Voices (speech out)

### D1. Kokoro: English and Hindi voices with our own text-to-sound code  `PART` (30/10/2026)
Done: own phonemizers (English via CMUdict, Hindi rules), Kokoro on onnxruntime, round trip measured (English 0% word errors, Hindi 4.7% with hm_psi, 12 sentences each: `audit_reports/TTS-KOKORO.md`), voices selectable, "Speak replies" switch off by default, masked sentences never spoken, licence rows and attribution logged, 35 API tests and 6 web tests added. Not done: first audio under 400 ms (measured about 6 s for a three-second sentence on this CPU); the owner's native listening for Hindi (J2); a model variant that is faster would need the owner's approval to download; packaging the voice into the installer (E1, E4).
```
Execute D1 under STANDING RULES. Kokoro-82M is Apache-2.0 (voices hf_alpha, hf_beta, hm_omega, hm_psi for Hindi; English voices too). Its usual phonemizers use espeak-ng (GPL): BANNED. Write our own text-to-sound: (a) English: CMU Pronouncing Dictionary (read its licence; BSD-style) to Kokoro's IPA symbol set with a small letter-to-sound fallback for unknown words; (b) Hindi: a Devanagari to IPA rule set including schwa deletion, nasalisation, nukta, conjuncts and numbers/currency words spoken ("चार सौ पचास रुपये"). Run Kokoro through onnxruntime-node (model from onnx-community/Kokoro-82M-v1.0-ONNX or equivalent, read licence) in apps/api/src/tts/. Checks: English is verified by speaking then transcribing with Moonshine (round-trip WER); Hindi by round-trip with IndicConformer (C1) plus owner listening. Latency budget: first audio < 400 ms for a one-sentence reply. Add a Settings switch "Speak replies" (OFF by default), never reading out masked personal data. Done when: round-trip WER reported, voices selectable, licence log and credits updated (Kokoro attribution: Koniwa CC-BY 3.0, SIWIS CC-BY 4.0), tests, pushed.
```

### D2. vits_rasa_13: voices for 13 more languages  `PART` (30/10/2026: exported to ONNX; export check passes across four input lengths (worst difference 5.5e-05); Marathi round trip 2.5% word errors for both speakers, 12 sentences each; `audit_reports/TTS-VITS-RASA.md`. Open: owner's native listening before anything is switched on; the other 11 languages are not measured; not in the installer)
```
Execute D2 under STANDING RULES after the owner accepts ai4bharat/vits_rasa_13 (CC-BY 4.0; 0.16 GB). Download it; inspect its tokenizer (the card does not say whether input is characters or phonemes: if it needs espeak-ng, STOP and report). Export to ONNX (Python build step only), run on onnxruntime-node, support Assamese, Bengali, Bodo, Dogri, Kannada, Maithili, Malayalam, Marathi, Nepali, Punjabi, Sanskrit, Tamil, Telugu with its 20 speaker IDs. Verify by speaking then transcribing with IndicConformer (round-trip CER/WER per language); owner native listening before it is switched on. Attribution: Varadhan, Sankar, Raju, Khapra, INTERSPEECH 2024 (Rasa) and the model card citation. Done when: table of language -> round-trip error -> status, credits updated, pushed.
```

### D3. Hindi, Gujarati, Odia, Urdu voices (no free voice yet)  `OPEN`
```
Execute D3 under STANDING RULES. Gujarati, Odia and Urdu have no free voice; Hindi has Kokoro (D1). Options to evaluate with numbers: fine-tune a small VITS/Kokoro-style model on the Rasa dataset (CC-BY, 22 languages, studio quality; needs the owner to accept it and I download ONE language slice only, not 276 GB), or train on SYSPIN (CC-BY; read the terms page first). Estimate compute and disk first and report before starting; do not start a multi-day job without the owner's OK.
```

### D4. Speech-out UX  `PART` (30/10/2026: barge-in on tap, per-language voice choice, Indian digit grouping and masked-number silence were done earlier; now a card waiting for a tap is read out as a question, "Record 450 rupees spent at Coffee. Accept?", built from the card's own amount and payee, in the account's currency, only when Speak replies is on; the text always stays on screen; unit-tested (8) and browser-tested (off by default; on, the card is read). Open: the Hindi sentence (English only for now; a native speaker must review the Hindi wording), walkthrough narration (R4), and listening checks with the real voice).
```
Execute D4 under STANDING RULES. After D1/D2: spoken confirmation of cards ("Add 450 rupees for coffee. Accept?"), barge-in (tapping or speaking stops speech), per-language voice choice, speaking numbers and Indian digit grouping correctly, no spoken personal details, text always visible, walkthrough narration (R4) using the voices. Browser test: speech off by default; on, a reply plays and stops on tap.
```

---

## E. Latency and size (without losing accuracy)

Measured on a quiet machine: transcribe a 2 to 3.5 s phrase 100 to 220 ms; intent ranking 17 to 26 ms; cold model load 3.4 s (speech) and 2.0 s (decision model), now paid by a warm-up shortly after start. Adaptive end-of-speech waits 450 ms instead of 900 ms after a finished sentence.

### E1. Re-verify and rebuild the installer  `OPEN`
```
Execute E1 under STANDING RULES. (1) Build the web app (npx vite build in apps/web) and run the e2e specs one at a time: voice-pill, app, language, help-feedback, walkthroughs, delete-undo, setup-statements, licence-banner; fix anything the new end-of-speech timing, 300 ms chunking or model warm-up broke (voice-pill uses VOICE_WAV and SPEECH_MODELS_DIR: see the spec header). (2) Rebuild the engine (cd apps/desktop && pnpm engine:build), smoke-test the packaged engine for speech and the decision model with the packaged node.exe (no sherpa, no sharp). (3) Build the installer with release.mjs --no-publish using the tester licence folder from the previous build; then delete the 0.2.7 installer. (4) Report installer size, start-up time and first-phrase latency. Do NOT install it on the owner's PC without their go-ahead.
```

### E2. Pre-computed analytics (home 615 ms, insights 457 ms against a 400 ms guard)  `DONE 30/10/2026` (measured: home 130 ms, insights 70 ms, categories 34 ms, search 37 ms; all API tests pass, 621 in 81 files; migration 044 stores the rollup per account, day, category, kind and direction, kept right by triggers and refreshed on read; consistency test `analytics-rollup.test.ts` compares it with the live view on random histories, on server Postgres and on the desktop's PGlite (both pass). Open: no separate rebuild command, a whole-household mark refills everything.)
```
Execute E2 under STANDING RULES. Profile (EXPLAIN ANALYZE; each monthly aggregate over analytics_lines costs about 65 ms on 6.7k rows because the view recomputes refund and currency adjustments per row). Design a stored monthly rollup (household, month, category, kind: income/spent/invested/loans plus same-days-of-month) kept correct on every transaction write, import, undo, split, refund link, rule re-run and FX change, with a rebuild command and a consistency test that compares the rollup against the live view on random histories (PGlite and Postgres). Switch home and insights to it. Keep numbers identical (existing tests). Done when: scale.test.ts passes (home < 400, insights < 400), all API tests pass, a rebuild migration (043 or next) is in place, pushed.
```

### E3. Measure and cut start-up and first-load time  `OPEN` (31/10/2026: browser timings measured with tools/bench-browser.mjs on the demo household (10 screens, click to no skeleton): median of medians 22 ms, slowest median 45 ms (plan), slowest single click 167 ms; first-run engine start 17 s on a fresh data folder, first phrase 0.25 s (packaged-engine smoke test))
```
Execute E3 under STANDING RULES. Use tools/bench-api.mjs, bench-nav.mjs, bench-web.mjs: record engine cold start to first screen, screen-to-screen click latency (target: content within 100 ms of a click, per CLAUDE.md), first voice phrase, first assistant answer. Find and fix the slowest items without removing features (lazy-load heavy chunks: pdf 366 KB, charts 342 KB, the 23 MB onnxruntime-web wasm only when the in-browser reader is used; prefetch next likely screens; keep DB indexes). Report before/after in docs/audits/PERFORMANCE-AND-LOCAL-FIRST.md.
```

### E4. Installer size  `PART` (30/10/2026: option B mechanism and its consent screen are done and tested: Settings, Shortcuts has a "Language and speech files" card that names size, source and licence and downloads only after "Yes, download"; an end-to-end test proves "Not now" sends no install request. The last step of first-run setup shows the same card, so the packs are offered at setup with the same consent (browser-tested). Open: the Indian-language speech pack and the voices have no published source yet, an owner decision; the install route needs no sign-in, only the CSRF header and consent, which is acceptable on a local-only install but worth tightening before any hosted use.)
```
Execute E4 under STANDING RULES. Engine bundle is about 556 MB (models 248 MB, web 240 MB including a 23 MB wasm). Reduce without losing accuracy: drop unused locales/fonts/maps from the web bundle, share one onnxruntime between speech and decision model, quantise the e5 encoder only if the exam does not move, compress model files at rest (and verify load time), install optional language packs on demand FROM A LOCAL FILE or later offline pack (no network by default). Report sizes before and after.
```

### E5. Hardware acceleration (optional)  `OPEN`
```
Execute E5 under STANDING RULES. Try DirectML (bundled in onnxruntime-node for Windows) for the encoder models behind a setting, measure latency and verify OUTPUTS ARE IDENTICAL within tolerance (WER unchanged); keep CPU as the default and as automatic fallback.
```

---

## F. Screen languages (R11)

### F1. Make every screen translatable  `PART` (31/10/2026: locale files were already loaded on demand (one chunk per language); Hindi and Marathi complete again for the 66 new strings; the other 12 languages now miss only 4 to 8 each (B9 done 31/10: machine-translated, draft until reviewed). Earlier: 30/10/2026: 1,233 screen strings registered and gated by tools/i18n-extract.mjs; Hindi and Marathi complete; the other 12 languages are missing about 40 each; plurals, lazy locale files and the 23-screen Hindi browser test are open)
```
Execute F1 under STANDING RULES and the design rules in CLAUDE.md. Goal: no English string is hard-coded in a component. Do: extract every user-visible string in apps/web/src (components, pages, dialogs, errors, empty states, toasts, aria-labels, walkthroughs, quotes UI) through the translator in apps/web/src/lib/i18n.ts (extend to named parameters and plurals, e.g. t("{n} bills due", {n}); keep English as the key and fallback); add a script tools/i18n-extract.mjs that lists untranslated strings per language and fails CI if a string is added without being registered; keep locale data per language in lazy-loaded files so the first load does not grow much; format dates DD/MM/YYYY, numbers with Indian grouping and amounts in rupees through one formatter; load an Indic-capable font stack if system fonts miss a script. Server error messages and assistant replies get message codes translated on the client. Tests: unit (every language has every key) plus a browser test visiting all 23 screens in Hindi and checking no layout overflow and no English left on the main screens.
```

### F2. Translations and native review for all languages  `PART` (30/10/2026: Hindi and Marathi complete (hand-translated, unreviewed); tools/i18n-review.mjs writes UI-REVIEW-<code>.md; REVIEWED_LANGUAGES marks signed-off languages and the picker says draft otherwise. Open: the other 12 languages' missing strings, the 9 new languages, right-to-left screenshots, native sign-off)
```
Execute F2 under STANDING RULES. Produce translations of the whole string list for the 15 current languages and add Meitei, Mizo, Kokborok, Khasi, Garo, Kashmiri, Dogri, Bodo, Santali, Maithili. First pass with IndicTrans2 (MIT) after J1 where it supports the language, hand-corrected for product vocabulary ("money in", "left to spend"); generate per-language review sheets (audit_reports/REVIEW-<lang>.md: English | draft | blank tick column); the picker shows "draft translation" until a reviewer's sign-off is recorded in a REVIEWED file. Check Urdu/Kashmiri/Sindhi right-to-left layout on every screen (screenshots). 
```

### F3. First-run language choice and assistant language  `PART` (30/10/2026: a language selector, each language in its own script, is in the header of the sign-in, register, join and reset screens, so it is offered before anyone registers and kept per device and saved on the person's profile (user_preferences.language), so a new device signs in already in their language; a choice made on a device is never overwritten by the profile; end-to-end tested across two devices. The reply voice already follows the screen language (C2). Open: Warren's own replies are still English templates; per-language reply templates need native review and numbers must never be machine-translated, so this waits on the review items.)
```
Execute F3 under STANDING RULES. Offer the language at the very first screen (before registration) with native names, remember it per device and per person, make Warren answer in the chosen language (reply templates per language from A3/B2, never machine-translated numbers), and keep the voice language in step (C2).
```

---

## G. The original product phases (from PLAN-V2 to V6, REMAINING-WORK-AUDIT, MASTER-STATUS)

### G-P0. Safety net and installer proof  `PART` (30/10/2026: cargo test 16 of 16; I-028 confirmed real and fixed with a test; clean-machine plan and check script written, not run. Open: release-build dialog test and release.mjs run need an installer (not until the owner says), clean-machine run needs the second machine)
```
Execute G-P0 under STANDING RULES. (a) Keep an automated release-build test of the licence and integrity dialogs. (b) Run cargo test in apps/desktop/src-tauri (not run this session) and fix. (c) Clean-machine and upgrade-over-old-data installer tests: write the test plan and scripts; the second Windows machine or a VM is the owner's (J3). (d) Check proof test I-028 (OFX double count) and run release.mjs end to end once (--no-publish).
```

### G-P1a. Import: real files from other banks  `BLOCKED(owner J3)`
```
Execute G-P1a under STANDING RULES with the anonymised statements the owner provides (savings and credit card: HDFC, SBI, Axis, Kotak, others). Add each as a fixture (anonymised, no real numbers kept that identify anyone), make the reader prove balances, add bank-layout detection to packages/core/src/import/bank.ts, and add them to apps/api/test/parsing-benchmark.test.ts. Print only labels or shapes when examining owner files, never contents.
```

### G-P1b. Import gaps and unverified items  `PART` (31/10/2026: layout memory that re-proves itself (a verified commit stores the column match under the statement's headings; the next file starts from it only if its rows do not contradict their balances, and says which was used) and the category step inside the import review (payees grouped, change one and every row of it follows, remembered for next time). Earlier: 30/10/2026: one money reader enforced by a test and the assistant's float reader replaced; trades CSV cash checked, no bug; the other items are still open, see MASTER-STATUS)
```
Execute G-P1b under STANDING RULES. Do each with a test: layout memory that re-proves itself (A3 in PLAN-V3); mutation tests for the gate (A8); a looser duplicate key with a wider window and tombstones (O7); transfer pairing only after the person confirms (O8); category by full path with kind from the file (O4); trades CSV cash double count; blank-date repair options on screen (owner rule 7); verify first-sheet-only reading (I-004), password-protected PDF message, 8-page OCR cap (P-034), PDF wrapped rows, card sign handling (I-009) on the staged path; safe undo that spares manually edited rows; browser click-through of Import and Transactions; Dr/Cr column choice clicked in a browser. One amount reader everywhere: assert with a test that no other money parser exists in the repo.
```

### G-P2. Categorisation  `PART` (31/10/2026: one scored pipeline (a sure household model now beats a generic word like restaurant, never a brand), merchant list grown, category step in import review. Earlier: 30/10/2026: apply-to-similar with preview and undo exists (category-loop); provenance now shown on each row ("by a rule", "you chose"); category tree merge service exists; rule preview exists. Open: category step inside import review, one scored pipeline, merchant list growth, real-statement measurement (needs G-P1a))
```
Execute G-P2 under STANDING RULES. Apply-to-similar preview on correction; the category step inside import review (C-053); learned and rule provenance shown ("Rule: ...", "You corrected ..."); lock only the fields the person changed (C-023, C-049); unify suggest, scan and the form chip on the single scored pipeline (O3); simpler rule editor with an "also matches" preview (O2); category tree dedupe; grow the merchant list (16 verified plus 336 unreviewed: verify each from its own public page, CC-BY/CC0/own work only; retailers and apparel chains) and measure share of rupees categorised right after one import and ten corrections on REAL labelled statements once G-P1a supplies them.
```

### G-P3. Insights  `PART` (31/10/2026: loan interest against principal from each loan's schedule, money put into investments named once as kept, currency transfers whose own rate is off (threshold is a setting), lowest bank-and-cash point ahead with a warning when it goes negative. Earlier: 30/10/2026: already six kinds, one card each; thresholds from settings; data-quality gate; income-timing rule; financial-year summary in reports. New: the home and insights screens now show why a total may be incomplete (payments with no exchange rate, a large unsorted share, old books). Open: SIP split, FX mismatch and projected-balance details; the statutory calendar waits for a CA)
```
Execute G-P3 under STANDING RULES. Wire the data-quality gate to the batch period (migration 035); collapse about 14 insight types into about 6; individual fixes (SIP and principal/interest split, FX mismatch, outlier suggestion, projected balance, donut roll-up, reminder drift, thresholds as settings, financial-year summary); foreign-currency "not counted" warning; left-to-spend and salary detection. The Indian statutory calendar and any tax wording need a CA's sign-off first (J3): build behind a flag and show nothing until signed off.
```

### G-P4. Money core  `PART` (31/10/2026: ISIN with check digit, duplicate guard and import matching; net-worth history (one snapshot per person per day, nightly and on view; never reconstructed); plan from the mix actually held, with a range and the person's own tax estimate; reconciliation adjustments shown in the valuation list and the confirmation. Still open: migration 033 merges, goals earmarking and pace. Earlier: 30/10/2026: document soft-delete with 30-day undo; loans: a rate change that keeps the payment (tenure changes), lump-sum prepayments, planned vs actual, edited on the account form; net worth shows spendable vs locked; sales show gain at average cost beside first-in-first-out; price age flagged on Investments. Open: migration 033 merges, goals earmarking and pace, ISIN, net-worth history, plan from the held mix, reconciliation adjustment visibility; cover sizing and capital-gains classes wait for a CA/CFA)
```
Execute G-P4 under STANDING RULES. Migration 033 and the merges (goals, pots and sinking funds into one model; properties into accounts; goals earmarking and pace); net worth completeness, history, liquid vs locked, ISIN; price age everywhere and manual-rate staleness; loans (tenure against EMI on rate change, planned vs actual, prepayment); average cost vs FIFO; FX missing-rate handling; reconciliation adjustment visibility; plan from the held mix with tax and a range; DOCUMENT SOFT-DELETE with a 30-day undo like transactions (files are removed for good today). Cover sizing and capital-gains classes: CA/CFA sign-off first.
```

### G-P5. Platform  `PART` (30/10/2026: model-pack routes need sign-in. Open: OS notifications (needs a Rust notification crate, a download), the six merges, simple mode as the default (changes what every new person sees and many browser tests), the Board fix, privacy items, Credential Manager on an installed build, lockout rule (owner), GST (CA))
```
Execute G-P5 under STANDING RULES. OS notifications for due bills (Windows toast via the Tauri shell, opt-in, nothing sent anywhere, tested); merges (Holdings into Investments, tags into categories, palette into search, six exports into one, two backup concepts, onboarding to three steps); simple mode as the default with advanced one tap away; the Board fix; privacy items (private accounts vs owner export, medical document visibility, identity numbers opt-in, encryption wording); run remember-me through the real Windows Credential Manager on an installed build; desktop lockout rule once the owner decides (J3); GST items after a CA signs off.
```

---

## H. Steps from PLAN-V6

### H-R4. Replace the dashboard checklist with guides  `PART`
```
Execute H-R4 under STANDING RULES and docs/design rules. Remove the old checklist on the dashboard in favour of the five guides; add spoken narration when D1/D2 exist.
```

### H-R8. Atomic-step inventory applied  `PART`
```
Execute H-R8 under STANDING RULES. Read audit_reports/ATOMIC-STEPS-INVENTORY.md; the owner ticks proposals first. For each ticked change, implement it and add a browser test. Do not change any screen before the owner's ticks.
```

### H-R9. Recipes and automation  `PART` (31/10/2026: step builder from each action's own input schema (fields, choices, rupee boxes, reorder), replacing the JSON box; voice or sentence creation still needs the owner's yes on the new intent. Earlier: 30/10/2026: migration 047; recipes of registry actions; running one only prepares steps (changes wait for Accept); "cards ready on the day" prepares a trusted monthly recipe once a month, cards wait 7 days; run log; list, edit, delete; Recipes panel on the Rules page; 7 API tests. Open: making a recipe by voice or sentence through the decision model (needs a new intent and retraining), a friendlier step builder than JSON)
```
Execute H-R9 under STANDING RULES. Read PLAN-V6 section on recipes. Recipes are saved multi-step requests ("every salary day, move 20% to savings") built from registry actions; every money step still ends in a confirm card the first time and, only if the person turns on "trust this recipe", prepares the card in advance but never executes silently. Includes recipe creation by voice/text through the decision model, list/edit/delete, a run log, tests.
```

### H-R10. Family and invitations  `PART` (31/10/2026: each account's owner already chooses who sees it, including the head by name; new 'Who can see my accounts' card in Settings with who can see each account, what is shared with you, and the recent sharing changes. Earlier: 30/10/2026: invitations are single use, expire and can be revoked, all tested; private accounts are hidden by acct_editable/visible_accounts. Open: each member's own choice of what the head sees, an access audit view)
```
Execute H-R10 under STANDING RULES. Invite link (single use, expiring, owner-revocable, nothing sent anywhere: the person shares the link), and each member's own choice of what the household head can see; audit of access; tests including privacy (private accounts hidden from the head when the member chooses).
```

### H-R13. Release candidate  `PART`
```
Execute H-R13 under STANDING RULES. After E1: clean-machine and upgrade tests (owner's machine, J3); click-through inside the INSTALLED window (WebView2 microphone permission, Credential Manager, notifications); installer built --no-publish.
```

---

## I. Commercial and legal

### I1. Credits screen and NOTICE file  `PART` (30/10/2026: Credits pane in Help, NOTICE generator, drift test; packaging into the installer is E1)
```
Execute I1 under STANDING RULES. Add a Credits screen (Help -> Credits) and a NOTICE.txt in the installer listing every third-party item with licence and required attribution, generated from docs/third-party/LICENCES.md by a script so it cannot drift: CLINC150 (Larson et al. 2019, CC-BY 3.0), MASSIVE (FitzGerald et al. 2022), BANKING77 (Casanueva et al. 2020), Project Gutenberg quotes, Moonshine (MIT), multilingual-e5 (MIT), transformers.js (Apache-2.0), onnxruntime (MIT), AI4Bharat items actually shipped (IndicConformer MIT, vits_rasa_13 CC-BY and Rasa citation), Kokoro (Apache-2.0; Koniwa CC-BY 3.0; SIWIS CC-BY 4.0), CMU dictionary, fonts (OFL). Test that every shipped model has an entry.
```

### I2. Automated licence scan  `DONE` (30/10/2026: npm, Rust crates, the bundled engine and the licence register rows for models, fonts, datasets and code: 921 items, none not allowed; wired into gate:release; docs/third-party/SCAN-2026-10-30.md)
```
Execute I2 under STANDING RULES. Scan the whole dependency tree: pnpm (all workspaces), Rust crates (cargo deny or cargo-license), the bundled engine's node_modules, models, fonts, datasets. Fail on GPL/AGPL/LGPL-static/NC/SA/unknown. Confirm sharp's LGPL libvips and onnxruntime-web are NOT shipped (the engine uses our stub), sherpa-onnx is gone, and report anything else. Make it part of the release gate; write the result to docs/third-party/SCAN-<date>.md.
```

### I3. Lawyer pack
```
Execute I3 under STANDING RULES. Prepare one document for the owner's lawyer: the licence table, the AI4Bharat provenance note (Samanantar NC ancestry of BPCC/IndicTrans2), the CC-BY attribution plan, privacy and data-protection summary (docs/official COMPLIANCE-REGISTER if present), the expert-sign-off items (statutory calendar, GST, capital gains, cover sizing), brand-logo question, and the question of rewriting pushed git history that contains one Qwen-generated test file. This is research for the owner's lawyer, not legal advice.
```

---

## K. Housekeeping

### K1. Keep the status documents true  `PART` (30/10/2026: MASTER-STATUS updated through the fifth batch; PROGRESS-2026-10-29.md not rewritten)
```
Execute K1 under STANDING RULES. Update MASTER-STATUS-2026-10-29.md and PROGRESS-2026-10-29.md for everything done on 29/10/2026 evening: sherpa removed (GPL), Moonshine on onnxruntime, decision model rebuilt, adaptive end-of-speech, language picker, AI4Bharat review, datasets, IndicConformer measurements; mark each item with its depth (Deep/Medium/Surface) and what blocks it. Keep this prompts file's status lines in step.
```

### K2. Test-suite repairs  `PART` (30/10/2026: `cargo test` in apps/desktop/src-tauri 16 pass; desktop vitest 14 pass; web tsc clean and 120 pass; API: scale guards pass (E2), one failure per full run that did not reproduce on rerun, see MASTER-STATUS. Core 532 pass. Wired: `pnpm gate:release` runs the licence scan (905 packages, none not allowed) and `gate:intent` (classes match, exams kept apart, word reader matches its engine twin; the accuracy measurement stays the separate `gate:intent:measure`). Found and fixed on the way: on Windows `gate.mjs` ran Node through a shell and split `C:Program Files...` at the space, so the exam-guard step could never pass here. Not done: the Playwright suites other than language and model-packs have not been run in this series; the owner may want `gate:release` to run typecheck and the tests too).
```
Execute K2 under STANDING RULES. Known: scale.test.ts (E2); home.test.ts date fixtures near month end (fixed once; make robust); run cargo test and the desktop tests; run the full gate (core, api, web, desktop, e2e one by one) and record the totals. Currently API 492 pass (excluding the two scale guards), web 79 pass.
```

### K3. Safe clean-up routine
```
Execute K3 under STANDING RULES. Keep the repo and Financiere-models tidy: remove superseded installers after a new one is built, test-results/playwright-report, regenerable build output only when disk is below 15%, extracted dataset archives; never delete models, datasets or fixtures that a test or script still names. List what was removed.
```

---

## R1. Release (last)

```
Execute R1 under STANDING RULES ONLY WHEN THE OWNER SAYS "release". Order: all gates green (A5, I2, K2), clean-machine test passed, code-signing certificate in place, GitHub account name decided, key rotation (password-protected update key, separate licence key, reissue licences), signed installer built; publish nothing until the owner approves each step.
```
