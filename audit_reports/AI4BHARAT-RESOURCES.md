# AI4Bharat: what exists, what we may sell with, what to unlock

Researched 2026-10-29 from the Hugging Face API (every repo's licence tag and gated flag) and the cards of the ones that matter. AI4Bharat (IIT Madras, funded in part by Bhashini) lists **145 models and 92 datasets**. Their homepage says all of it is open source for industry and startups to use; the licence that actually binds is the one on each repo. A card's licence is the owner's statement, not legal advice: a lawyer confirms before general availability.

## Licence census (public listing)

| | Models (145) | Datasets (92) |
|---|---|---|
| MIT | 78 | 10 |
| Apache-2.0 | 4 | 8 |
| CC-BY 4.0 (attribution needed) | 3 | 29 |
| CC0 | 0 | 2 |
| **No licence tag (do not use until the page is read)** | 40 | 28 |
| **CC-BY-NC / NC-SA (not for sale)** | 1 | 8 |
| **CC-BY-SA (share-alike: avoid)** | 0 | 4 |
| **GPL-3.0** | 4 (sarvam_*bhili*) | 0 |
| **Llama-2 licence (conditions: avoid)** | 15 (Airavata, romansetu_*) | 0 |

Never used: samanantar, IndicParaphrase, IndicWikiBio, IndicHeadlineGeneration, IndicQuestionGeneration, IndicSentenceSummarization, indic-alpaca-eval, indic-seamless (all NC); indic-arc-challenge, ai2_arc-hi, indic-biggenbench, Rural_Women_Bhojpuri (SA); the four sarvam_* models (GPL); Airavata and romansetu (Llama 2); anything with no licence tag (IndicCorpV2, Svarah, IndicSentiment, IndicBART family, the vits-hi-* voices) until its page is read.

## What the product can use (MIT / Apache / CC-BY / CC0)

| Need | AI4Bharat item | Licence | Gated | Verdict |
|---|---|---|---|---|
| Speech to text, 22 languages | indic-conformer-600m-multilingual | MIT | yes, **accepted** | In use (measured, see below) |
| Smaller per-language speech models | indicconformer_stt_<lang>_hybrid_ctc_rnnt_large, 22 repos, 120M parameters each | MIT | yes | Later: NeMo format, would need ONNX export |
| Translate our English training sentences into 22 languages | indictrans2-en-indic-1B, -dist-200M (also indic-en, indic-indic) | MIT | yes | **Needed now** |
| Parallel text (English with 22 languages) | BPCC: mined/back-translated CC0; human subsets CC0 and CC-BY; MASSIVE and NLLB-seed inside | CC0 / CC-BY 4.0 (page read) | yes | Useful for quality checks and extra phrasing |
| Voices, 13 languages (Assamese, Bengali, Bodo, Dogri, Kannada, Maithili, Malayalam, Marathi, Nepali, Punjabi, Sanskrit, Tamil, Telugu) | vits_rasa_13, 40M parameters | CC-BY 4.0 | yes | **Needed for voices.** Hindi, Gujarati, Odia, Urdu are not in it |
| Studio speech to train more voices (22 languages, 1,145 h, one female and one male each) | Rasa | CC-BY 4.0 | yes | Source for Hindi, Gujarati, Odia, Urdu voices later |
| Read speech for measuring and fine-tuning | Kathbath (1,684 h), Shrutilipi (6,400 h), IndicVoices (23.7K h, 745 GB), IndicVoices-R | CC-BY 4.0 | yes | Download only the languages and amounts needed |
| Language identification | IndicLID-FTN, IndicLID-BERT | MIT | no | Candidate (card empty: read the files) |
| Roman to native script (Hinglish) | IndicXlit | MIT | no | Candidate (card empty) |
| Better text encoder for Indian languages | IndicBERT-v3-270M, -1B | MIT | yes | Benchmark against e5-small |
| Named entities (people, places) in Indian languages | IndicNER, naamapadam (CC0) | MIT / CC0 | mixed | Possible, for slot filling |
| Big Indian-language text | sangraha (CC-BY), IndicCorpV2 (no tag) | CC-BY 4.0 | no | Only if we pre-train something |

## One thing for the lawyer's hour

BPCC's page lists the Samanantar-derived mined data as CC0, while the standalone `samanantar` dataset is tagged CC-BY-NC. IndicTrans2 (MIT) was trained on BPCC. The weights are MIT and AI4Bharat states commercial use is welcome, so this is a provenance question, not a known problem; still, it is the one place an NC-licensed ancestor could be argued. Translations produced by IndicTrans2 are used here only as extra training sentences, never as the exam, and can be regenerated with another model if that ever matters.

## Measured (IndicConformer 600M, CTC, FLEURS test speech, 60 to 150 utterances each)

Hindi 5.1% word errors, Marathi 6.4%, Bengali 5.7%, Telugu 6.6%, Tamil 12.7%; the rest are in `Financiere-models/fleurs-more/results.jsonl` as they finish.
