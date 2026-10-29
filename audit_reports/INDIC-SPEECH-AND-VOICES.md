# Indian-language speech and voices: what is free to sell, what was checked

Written 2026-10-29. Rule: MIT, Apache-2.0, BSD, ISC, CC0, CC-BY or public domain only. Anything from a model card is unverified until the licence page itself was read.

## The finding that changed the plan

The sherpa-onnx library we shipped for speech-to-text has **espeak-ng (GPL-3.0-or-later) compiled into it**. Seen by reading the DLL strings (`espeak_Initialize`, `espeak_TextToPhonemes`). That broke the never-GPL rule even for English speech. Decision (owner, 29/10/2026): drop sherpa and run models directly on **onnxruntime (MIT)** through transformers.js (Apache-2.0). Done and committed: Moonshine tiny English scores 40/40 on the test phrases, and the packaged engine runs without sherpa or sharp.

Consequence for voices: any text-to-speech route that uses espeak-ng or the `phonemizer` package (kokoro-js, Piper, sherpa TTS) is out. Text must be turned into sounds by code we write ourselves.

## Speech to text (Hindi, Marathi)

| Model | Licence | Languages | Format | Status |
|---|---|---|---|---|
| IndicConformer 600M (AI4Bharat) | MIT (model card) | 22 incl. Hindi and Marathi; Hindi 13.2% word errors on Vaani | ONNX, 12 quantised variants | **Best candidate. Gated**: needs a logged-in Hugging Face account that accepts the terms. Not downloaded. Owner action below |
| Dolphin base (DataoceanAI) | Apache-2.0 | Hindi OK (about 15-16% character errors measured); Marathi poor (19-25%) | ONNX, needs filter-bank features | Hindi beta candidate; not wired in |
| Whisper-small Marathi fine-tunes (community) | Apache-2.0 tags | Marathi | PyTorch, needs conversion | Unverified authors; not used |
| Indic wav2vec Hindi aligner (parseh) | Apache-2.0 tag | Hindi alignment only | ONNX | Not a recogniser |

## Voices (text to speech)

| Model | Licence | Languages | Status |
|---|---|---|---|
| Kokoro-82M | **Apache-2.0** (model card read) | English, Hindi (voices hf_alpha, hf_beta, hm_omega, hm_psi, all graded C) | Usable on onnxruntime **only with our own text-to-sound code** for Hindi (Devanagari is nearly phonetic) and English (CMU dictionary). Not built yet |
| Indic Parler-TTS (AI4Bharat) | Apache-2.0 | Hindi, Marathi and 19 more | 0.9B parameters (3.6 GB at fp32) and gated. Too heavy for the installer |
| IndicF5 (AI4Bharat) | MIT tag | 11 languages incl. Hindi, Marathi | 0.4B, gated, needs a reference voice and terms about cloning. Too heavy |
| MarathiNaad-TTS (abhishekdaygavhane) | Apache-2.0 claimed | Marathi | **Unverified, not used.** The card says Tacotron-2 with a 120 MB model; the file is 325 MB with a StyleTTS-style config. Author unknown, no dataset named, LICENSE file missing |
| Piper Hindi voices | pratham and priyamvada are CC-BY-NC-SA (excluded); rohan unread | Hindi | Piper itself needs espeak-ng. Out |

No free Marathi voice with a checkable licence was found. Marathi replies stay on screen as text until one is.

## What the owner needs to do

1. Log in at huggingface.co, accept the terms on `ai4bharat/indic-conformer-600m-multilingual` (MIT), and give me the downloaded `assets` folder or a read token. I will not log in or create accounts for you. Then I measure Hindi and Marathi on real FLEURS speech and decide.
2. Two native speakers (one Hindi, one Marathi) to read 40 phrases each so recognition is measured on real voices, not machine ones.

## What is built next (no owner input needed)

1. Kokoro on onnxruntime: English first (CMU dictionary to Kokoro's sound symbols, checked by speaking then transcribing it back with Moonshine), then Hindi with a Devanagari rule set.
2. Hindi speech via Dolphin on onnxruntime as a labelled beta.
3. Widen the decision model's phrasing data (see DECISION-MODEL.md); the current gate numbers are in `intent-head.json` and `tools/intent/train.mjs` output.

## Free speech datasets (read 29/10/2026; licence tags from each dataset's Hugging Face or official page)

| Dataset | Licence | What it is | Access | Use |
|---|---|---|---|---|
| Common Voice Hindi, Marathi (Mozilla) | CC0 per Mozilla; the Hugging Face copies carry no licence tag, so **read the licence on the Mozilla Data Collective page before use** | Crowdsourced read speech | Free | Fine-tuning and measurement; best fit |
| FLEURS (Google) | CC-BY 4.0 (tag read) | Read speech, 102 languages | Open | Measurement (already used) |
| IndicVoices (AI4Bharat) | CC-BY 4.0 (tag and AIKosh page read); a second AIKosh entry says CC BY-ND, so use only the CC-BY copy | 22 languages, conversational | Gated: free account + accept | Fine-tuning, measurement |
| IndicVoices-R | CC-BY 4.0 (tag read) | Cleaned speech for voices | Gated | Voice training |
| Kathbath | CC-BY 4.0 (tag read) | 12 languages, read speech, about 1,684 h | Gated | Fine-tuning, measurement |
| Shrutilipi | CC-BY 4.0 (tag read) | All India Radio, 12 languages, 6,400+ h | Gated | Fine-tuning (broadcast voices) |
| SYSPIN (IISc) | CC-BY 4.0 (page read); terms page not yet read | 920 h studio TTS speech, 9 languages, 18 speakers | Download form | Training a voice |
| Bhashini / Bhasha Daan (government) | Stated policy: CC BY 4.0 with attribution; release may be delayed | Government citizen-contributed data | Not checked | Check each release |
| LDC-IL | Mixed: some commercial under an undertaking, some research-only | Government linguistic corpora | Not checked | Only items marked CC-BY |
| Svarah, Vistaar | **No licence found** | Accent benchmark, benchmark suite | Gated | Do not use until a licence is read |

Attribution lines for every CC-BY item must appear in the product's credits screen.

## Screen languages (built 2026-10-29)

`apps/web/src/lib/i18n.ts` and `locales.ts`: a picker under Settings, Appearance; the choice is kept on the device; English is the fallback for anything untranslated; Urdu is right to left. 15 languages: English, Hindi, Marathi, Bengali, Telugu, Tamil, Gujarati, Kannada, Malayalam, Odia, Punjabi, Assamese, Urdu, Konkani, Nepali (every state's main language except Manipur, Mizoram, Tripura and Meghalaya's regional ones). So far only the sidebar, section names and 17 common words are translated (45 strings); the rest of the screens still show English. **Drafted by us, not checked by native speakers**; the picker says so. Still to add with native translators: Meitei, Mizo, Kokborok, Khasi, Garo, Kashmiri, Dogri, Bodo, Santali, Maithili. Test: `language.spec.ts` (click-through in Edge) and `i18n.test.ts` (every language has every string).

## IndicConformer download (checked 2026-10-29)

`Financiere-models/indic-conformer` holds 503 files (1.0 GB) with 4 unfinished `.incomplete` files: the download was not complete when checked. The token file next to it must be deleted by the owner once it finishes.

## CORRECTION 2026-10-29 (night): the word-error table above was too optimistic

`tools/asr/eval_indic.py` removed punctuation with the pattern `[^\w\s]`. In Python that pattern also deletes the combining vowel
signs of Indian scripts (Devanagari matras, the virama and their equivalents), so every word was chopped into fragments before
the errors were counted. Counting fragments instead of words makes the error rate look lower. The TypeScript scorer
(`tools/asr/eval_engine.mts`) keeps those signs and gives the honest figure: **Hindi 10.3% word errors, 4.2% character errors**
on the first 100 FLEURS utterances, with the model's full-precision files, where the Python table said 5.1% / 3.1%.
The scorer is fixed (`eval_indic.py` now removes only punctuation and symbols). **Every Indian-script row in the earlier table
(Hindi, Marathi, Bengali, Telugu, Tamil, Gujarati, Kannada, Malayalam, Odia, Punjabi, Assamese, Urdu, Nepali) must be treated
as an underestimate until it has been re-measured**; the re-measured table follows below when finished. Sindhi (204.8%) was a
separate failure (a script mismatch) and is unaffected.
The English figure (Moonshine, 40 of 40) is unaffected: English has no combining marks.

Compression test of the encoder (2.4 GB at full precision): dynamic 8-bit quantisation of everything raised Hindi errors from
5.1% to 6.4% (Python scorer, same clips); a gentler recipe (matrix multiplications only, per channel) produced a model that the
engine cannot read (100% errors). So the installer will not ship an 8-bit encoder until a recipe passes the 0.3-point rule.
