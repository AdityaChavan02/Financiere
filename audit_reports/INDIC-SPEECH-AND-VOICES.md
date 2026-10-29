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
