# Third-party licence register

Rule: everything built or bundled into Financiere must be free to use, sell and bundle. Allowed: MIT, Apache-2.0, BSD, ISC, CC0, public domain, CC-BY (with the attribution shown), OFL fonts, our own work. Not allowed: GPL, AGPL, CC-BY-NC, "research only", paid or metered services, or anything whose licence was not read on its own page.

An item goes in this table **before** it is added to the product, with the page the licence was read on. "Status" is one of: **in product** (already shipped or bundled), **chosen** (will be used, licence read), **candidate** (not yet added; read the licence again on the day it is added), **excluded** (must not be used, and why).

This is engineering research for the owner's lawyer, not legal advice. A lawyer confirms the list before the product is sold.

| Item | Used for | Licence | Status | Notes |
|------|----------|---------|--------|-------|
| Wikidata (public data) | Brand and merchant names | CC0 | in product | `data/merchants/wikidata-india-consumer.json`, fetched with `tools/merchants/fetch-wikidata.mjs` |
| Brands we typed ourselves | Merchant dictionary | Own work | in product | A brand is added only after its own page was read; never from memory |
| `@e965/xlsx` | Reading Excel statements | Apache-2.0 | in product | Re-check the exact fork licence at release |
| sherpa-onnx-node 1.13.8 (and sherpa-onnx-win-x64) | Runs the speech model on this computer | Apache-2.0 (LICENSE read at github.com/k2-fsa/sherpa-onnx, 29/10/2026) | **removed** (29/10/2026; see the 29/10 table: its compiled library contains GPL espeak-ng) | Was optional; without it the pill offers typing. 2.0.x was not used: the repository's package-age rule (3 days) did not allow it yet |
| Silero VAD | Voice activity detection | MIT (LICENSE read at github.com/snakers4/silero-vad, 29/10/2026) | downloaded, not shipped | The pill currently ends a phrase with its own loudness-based detector; Silero is kept for a later, better pause detector |
| Moonshine tiny, English, int8 | Speech to text (English) | MIT: the README says models are MIT in every size and language except legacy non-English non-streaming models (Moonshine Community License, non-commercial), read 29/10/2026 | **not used** (the int8 files; the full-precision files are the 29/10 row "Moonshine tiny ONNX") | `apps/api/src/speech.ts`; only the English model is used. The int8 files scored 80% and are not used. 40 of 40 test requests right, slowest 176 ms |
| Whisper base (multilingual, int8) | Possible Hindi and Marathi recognition | MIT (LICENSE read at github.com/openai/whisper, 29/10/2026) | downloaded, not shipped | Not measured on Hindi or Marathi: no recording of either was available. Slower and no better than Moonshine on English (about 600 ms) |
| AI4Bharat IndicConformer 600M | Indian-language speech to text | MIT | candidate | Voice, languages step R7 |
| Kokoro-82M | English voice out | Apache-2.0 | candidate | Voice, step R7 |
| Indic Parler-TTS | Indian-language voice out | Apache-2.0 | candidate | Voice, step R7; check the training data statement |
| Chatterbox | Voice out | MIT | candidate | Voice, step R7 |
| ModernBERT, DeBERTa-v3, mmBERT, e5, bge-m3, IndicBERTv2, SetFit, fastText | Decision model backbones | MIT or Apache-2.0 | candidate | Chosen only after a benchmark on our own data |
| DeepOpen / Laya | Decision model SDK | Apache-2.0 | candidate | Python/PyTorch; published scores are not proof for our data |
| Fish Audio weights | Voice | not commercially free | excluded | |
| F5-TTS weights | Voice | not commercially free | excluded | |
| MMS | Speech | CC-BY-NC | excluded | Non-commercial |
| Seamless | Speech | CC-BY-NC | excluded | Non-commercial |
| PyMuPDF | PDF reading | AGPL | excluded | |
| IndicF5 | Indian voice out | lineage unclear | excluded | Until the lineage is clear |
| Piper (current) | Voice out | GPL | excluded | |
| TEN VAD | Voice activity | extra conditions | excluded | |
| JEV | Voice | hosted service | excluded | |
| Any cloud AI service | Optional assistant | metered | deferred | Kept in the plan only; never on by default |

Every row marked **candidate** or **chosen** needs, on the day it is added: the link to the page the licence was read on, the version, and a line saying whether attribution must be shown in the product.

## Added 29/10/2026

| Item | Used for | Licence | Status | Notes |
|------|----------|---------|--------|-------|
| Project Gutenberg texts: Franklin (The Way to Wealth, Autobiography), Bacon (Essays), Marcus Aurelius (Meditations, Casaubon 1634), Epictetus (Enchiridion, Higginson), Confucius (Analects, Legge), Kabir (Songs of Kabir, Tagore), Tagore (Gitanjali), Thoreau (Walden), Smiles (Self-Help), Adam Smith (The Wealth of Nations), Emerson (Essays: First Series), Aesop, Proverbs (King James Version) | The 170 or more sayings shown in setup | Public domain: every author died before 1930 and every translation was published before 1930, so they are free in India and the USA | in product | Each saying is a sentence taken by `tools/quotes/build.mjs` from the text itself and found there word for word. The link on each quote opens the Gutenberg page of its text |
| Windows text-to-speech voices (David, Zira) | Making test speech for the accuracy test only | Part of Windows; the recordings are used for testing and are not shipped | testing only | `tools/voice/make-test-speech.ps1` |
| CLINC150 (clinc/oos-eval) | Measuring and training the decision model (human-written requests, out-of-scope examples) | CC-BY 3.0 (LICENSE file in the repository read); attribution to Larson et al., "An Evaluation Dataset for Intent Classification and Out-of-Scope Prediction", 2019 | measurement now; ships only as training data after attribution is added | https://github.com/clinc/oos-eval |
| multilingual-e5-small (intfloat, ONNX 8-bit copy by Xenova) | Sentence embeddings for the decision model | MIT (original model card read 29/10/2026) | in product | 118 MB; runs through transformers.js (Apache-2.0) |
| Dolphin multilingual speech model | Hindi speech to text (measured about 15-16% character errors on FLEURS) | Apache-2.0 | candidate (Hindi beta only) | Marathi is not good enough to ship |
| FLEURS speech set | Measuring Hindi and Marathi recognition only | CC-BY 4.0 | testing only | Never shipped |
| sherpa-onnx-node | (was) running speech-to-text | Apache-2.0, **but its compiled library contains espeak-ng (GPL-3.0-or-later)**, found 29/10/2026 by reading the DLL strings (espeak_Initialize, espeak_TextToPhonemes) | **removed** | Replaced by transformers.js on onnxruntime. Never reintroduce a prebuilt sherpa-onnx |
| @huggingface/transformers 4.3.0 | Runs speech and decision models locally | Apache-2.0 | in product | Its hard import of `sharp` is satisfied by an empty stand-in written by us (`build-engine.mjs`) |
| onnxruntime-node 1.30.0 | Neural-network runtime | MIT | in product | Only the Windows x64 binaries are bundled |
| sharp (libvips) | (not shipped) | Apache-2.0 for sharp, LGPL-3.0 for the bundled libvips | **excluded** | Never copied into the installer |
| Moonshine tiny ONNX (onnx-community/moonshine-tiny-ONNX) | English speech to text, full-precision files | MIT (model card read 29/10/2026) | in product | 100% on the 40-phrase test; the int8 files scored 80% and are not used |
| Kokoro-82M (hexgrad) | Voices, English and Hindi | Apache-2.0 (model card read 29/10/2026; folder README read 30/10/2026); trained on permissive data, CC-BY attribution for Koniwa and SIWIS sets | in code, not shipped (D1) | Only with our own text-to-sound code: its usual phonemizers use espeak-ng (GPL). Round trip measured 30/10/2026 (`audit_reports/TTS-KOKORO.md`) |
| IndicConformer 600M (ai4bharat) | Hindi and Marathi speech to text | MIT (model card read 29/10/2026) | candidate, blocked | Gated: owner must accept terms on Hugging Face |
| Indic Parler-TTS, IndicF5 (ai4bharat) | Hindi and Marathi voices | Apache-2.0 / MIT tags | rejected for size | 0.9B and 0.4B parameters, gated |
| MarathiNaad-TTS | Marathi voice | Apache-2.0 claimed, card inconsistent | **not used** | Provenance cannot be verified |
| espeak-ng, phonemizer, Piper | Phonemes for voices | GPL-3.0 | **excluded** | Also excludes sherpa-onnx prebuilt and kokoro-js |
| MASSIVE (Amazon Science) | "Not our job" examples in English, Hindi, Bengali, Tamil, Telugu, Kannada, Malayalam, Urdu for the decision model | CC-BY 4.0 (LICENSE file in the dataset read 29/10/2026); attribution: FitzGerald et al., "MASSIVE: A 1M-Example Multilingual Natural Language Understanding Dataset with 51 Typologically-Diverse Languages", 2022 | training data | Its own test split is never trained on. Attribution goes on the credits screen |
| BANKING77 (PolyAI) | Bank-support requests taught as "not ours" | CC-BY 4.0 (dataset card read 29/10/2026); attribution: Casanueva et al., "Efficient Intent Detection with Dual Sentence Encoders", 2020 | training data | English |
| IndicConformer 600M (ai4bharat), all 22 language heads | Speech to text | MIT (model card read); download verified complete 29/10/2026: 404 files, 2.56 GB, every file the right size | measured, not yet shipped | fp32 is 2.4 GB; must be quantised before it goes in the installer |
| FLEURS, 14 more Indian languages | Measuring recognition only | CC-BY 4.0 | testing only | Never shipped |
| IndicTrans2 (ai4bharat) | Translates our English training sentences into the other languages (training data only) | MIT (model card read) | training data (B1); translations made 29/10/2026, 22 languages, about 2,350 kept per language | Terms accepted by the owner 30/10/2026; model files downloaded and checked for structure (`model.safetensors` 4,462,265,272 bytes, data ends at the file's end). Translations are not reviewed yet: `audit_reports/TRANSLATION-SAMPLES.md` |
| IndicTransToolkit (ai4bharat) | Pre- and post-processing for IndicTrans2 at build time (v1.1.1) | MIT (LICENSE file in the installed package read 30/10/2026, copyright Varun Gumma); its dependency indic_nlp_library_itt 0.1.1 is MIT (copyright Anoop Kunchukuttan) | build-time only | Not in the product. Translations are data; the toolkit's code does not ship |
| AI4Bharat catalogue review (145 models, 92 datasets) | Choosing what may be used | Per repo: MIT, Apache-2.0, CC-BY 4.0, CC0 usable; NC, SA, GPL, Llama-2 and untagged excluded | reviewed 29/10/2026 | `audit_reports/AI4BHARAT-RESOURCES.md` |
| vits_rasa_13, Rasa (ai4bharat) | Voices in 13 Indian languages | CC-BY 4.0 (cards read 29/10/2026); cite Varadhan, Sankar, Raju, Khapra, INTERSPEECH 2024 | in code, not shipped (D2): exported to ONNX and measured in Marathi, 30/10/2026 | Tokenizer works on characters; no espeak-ng in its code path (checked 30/10/2026). Model 160,708,568 bytes. Round trip and export check in `audit_reports/TTS-VITS-RASA.md`. Owner's listening required before it is switched on |
| BPCC (ai4bharat) | Parallel English and Indian-language text | CC0 for mined and most human subsets, CC-BY 4.0 for Wiki and Daily (page read) | candidate, gated | Samanantar provenance note in the AI4Bharat doc |
| IndicVoices, Kathbath, Shrutilipi (ai4bharat) | Speech data | CC-BY 4.0 (cards read) | candidate, gated | Large; download by language |

## Added 30/10/2026 (speech out, prompt D1)

| Item | Used for | Licence | Status | Notes |
|------|----------|---------|--------|-------|
| CMU Pronouncing Dictionary (cmudict.dict, 135,166 entries) | English pronunciations for the voice | BSD-style: Copyright (C) Carnegie Mellon University, redistribution in source or binary form with the notice and disclaimer (licence file read 30/10/2026; no non-commercial clause) | in code, not shipped | `apps/api/src/tts/phonemize-en.ts`; a word it lacks is spelt by letter rules |
| Kokoro voice files, 8 (af_heart, af_bella, am_michael, bf_emma; hf_alpha, hf_beta, hm_omega, hm_psi) | Voices for `kokoro.ts` | Apache-2.0 with the model (folder README read 30/10/2026: `license: apache-2.0`) | in code, not shipped | Credit required for the training data: Koniwa (CC-BY 3.0) and SIWIS (CC-BY 4.0), as listed on the 29/10/2026 model-card reading; re-read before release (I1 credits) |
| Our own English and Hindi text-to-sound code (`apps/api/src/tts/phonemize-en.ts`, `phonemize-hi.ts`) | Turning text into sounds for Kokoro | Own work | in code | No espeak-ng, phonemizer or other GPL code used |
| onnx 1.23.2, onnxruntime 1.31.1 (Python), soundfile (Python) | Exporting vits_rasa_13 to ONNX and checking it (build-time, GPU venv only) | onnxruntime MIT and soundfile BSD-3-Clause (package metadata read 30/10/2026); onnx Apache-2.0 (licence file read 30/10/2026) | build-time only | Not in the product. The exported model is data; the export code does not ship |
