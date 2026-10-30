# Errors and improvements: the running sheet

Kept by hand. Newest entries at the top of each section. Every number here is copied from a log or a test run, with the
run named. An item moves to "Fixed" only when a test or a measurement shows it. Owner actions are in the last section.

Last updated: 30/10/2026 (evening): E2 closed (O-08 moved to F-20; the brand lookup is F-21). Before that: 30/10/2026 (D1 speech out, committed in `29cb2c3`; then the fp16 check, the credits and notice work (I1), and the recording lists, which are not yet committed at the time of writing).

## A. Open: errors not solved

| ID | Area | What is wrong | Evidence | What is needed |
|---|---|---|---|---|
| O-01 | Hindi voice | "किए" is heard as "कियए": a y-sound is inserted between the vowels | Round trip, hf_alpha, 30/10 (sentence 0) | Native listening (J2). Not changed: the probe below gave no reason to |
| O-02 | Hindi voice | Retroflex flap ड़ is heard as ज or ब ("पड़ा" → "पजए", "बड़ा" → "बजए") | Probe on single words, 30/10: both ɾ and base versions fail | Native listening; a different voice or a different sound for ड़ |
| O-03 | Hindi voice | Nasal vowel in "हैं" is often lost ("बचाए ह"); "कहीं" comes back as "कही न" | Round trip and probe, 30/10 | Native listening; a test of nasal coda variants with more words |
| O-04 | Hindi voice | The full stop added for the danda makes the default voice clip "चुनें" to "चुने". hf_alpha went from 5.9% to 9.4% word errors | Round trip, 30/10: stages in `audit_reports/TTS-KOKORO.md` | Chosen default is now hm_psi (4.7%). The clipping cause is not known |
| O-05 | Speed | First audio under 400 ms not met: 8-bit model takes about 5.3 s for 2.8 s of audio | Probe, 30/10, warm, 3 runs | A faster model that keeps quality (see O-06) or shorter first chunks |
| O-06 | Speed, fp16 model | fp16 model (163 MB) is fast (1.5 s for 3.2 s audio) but wrong: English word errors 26.7%, Hindi 62.4%, and the Hindi clip for sentence 0 is completely silent | Round trip with `KOKORO_MODEL=model_fp16.onnx`, 30/10 | Unknown cause (probably fp16 arithmetic on the CPU). Not fixed. fp16 rejected for now |
| O-07 | Tests | `feedback.test.ts`: "suggestion: ..." message is not routed to feedback.submit. It also fails with my speech route removed, so it was already failing | API suite, 30/10 | Owner's agent routing is affected; to investigate |
| O-09 | Measurement | The round trip has 12 sentences per language, about 70 words. One word is about 1.4 points, so small gaps are noise | `audit_reports/TTS-KOKORO.md` | A larger set: the recording lists in `docs/voice-recording/` |
| O-10 | Measurement | The listener is not a perfect reference. Its own word error on real Hindi speech is 5.1% (FLEURS), so part of any round-trip error is the listener's | `docs/INDIC-SPEECH-AND-VOICES.md` | Real recordings from native speakers (J2) |
| O-11 | Measurement | "तनख्वाह" heard as "तन्ख्वाह" is scored as an error, though it is a legal spelling | Round trip, 30/10 | Spelling-variant table in the scorer |
| O-12 | Speech out | Speak replies is not in the installed app: the voice folders are not packaged | `apps/desktop` build not changed | E1 and E4 |
| O-13 | Licence | Koniwa (CC BY 3.0) and SIWIS (CC BY 4.0) credits come from the 29/10 model-card reading. The folder README today says Apache-2.0 only | `docs/third-party/LICENCES.md` | Re-read the Kokoro model card before release (I1) |
| O-18 | Credits screen | The credit lines and names on the Credits screen are English only; they are not yet run through the translator (rule F1) | `apps/web/src/components/HelpCenter.tsx`, `credits-data.ts` | Translate the credit lines, or keep them in English as legal text (owner's decision) |
| O-19 | Recording lists | The Hindi and Marathi sentences were written by me, not by a native speaker | `docs/voice-recording/phrases.json` | Native review of all 102 lines per language before anyone reads them aloud |
| O-20 | Recording lists | Consent wording is a draft; it has not been checked by a lawyer or translated | `docs/voice-recording/consent-draft.md` | Lawyer (I3) and native translation before the first recording |
| O-15 | Docs | Fixed on 30/10: the docs said B1 and D2 were blocked on the terms. The owner had accepted them, the model files were already in place, and the translations had been run on 29/10 | `docs/NEXT-PROMPTS.md`, `docs/third-party/LICENCES.md` | Closed: both rows corrected |
| F-20 | `scale.test.ts`: home and insights each over the 400 ms guard for a 40,000-row household (was O-08, 1324 ms and 1120 ms on a loaded machine) | Stored rollup (migration 044, `9e341a7`), then a brand lookup that scanned every spelling for every payment (`9e13e56`). Median wall time: home 489 → 79 ms, insights 533 → 56 ms; full JSON identical before and after | `scale.test.ts` passes in both full API runs; `analytics-rollup.test.ts`; `MASTER-STATUS` update 30/10 (evening) |
| F-21 | Insights rules spent most of their CPU in `findMerchant` (about 1.1 s across the profiled requests) | Spellings indexed by first word; prefix spellings always checked; ties resolved in the original order | `merchantDictionary.test.ts`: 2,000 generated narrations agree with the whole-table scan; core suite 532 pass |
| F-18 | D2 voices could not be used: the model was not in ONNX form and had not been measured | Exported with `tools/tts/export_vits_onnx.py`; checked against PyTorch with all random draws zeroed at four lengths (`tools/tts/check_vits_onnx.py`, PASS); Marathi round trip with `tools/asr/vits_roundtrip.mts`: 2.5% word errors for both speakers | `TTS-VITS-RASA.md` |
| F-19 | Toolkit licence unread (O-23) | MIT, read from the installed package; dependency MIT | `LICENCES.md` |
| F-17 | B1 provenance (was O-21) | The input builder is in the repo (`tools/intent/export-for-translation.mjs`, commit 8ef886f). Rebuilt with 30 per intent, the output is byte-identical to the input used on 29/10 | `cmp` check, 30/10 | Closed. Command: `node tools/intent/export-for-translation.mjs <out.json> 30` |
| O-22 | B1 quality | Translations are unreviewed. Visible stiffness in samples: "कृपया नीतियों को स्क्रीन करें" ("screen" kept as a literal), and some English words kept in Devanagari | `audit_reports/TRANSLATION-SAMPLES.md` | Native review of the samples before any translation is used for training |
| O-24 | D2 | Exported and measured in Marathi (see F-18). Still open: 11 other languages not measured; owner listening; the vits model's speed (about 1.1 s per sentence) is above the 400 ms budget | `audit_reports/TTS-VITS-RASA.md` | Native sentences for each language, then measure each; decide the speed question with O-05 |
| O-25 | Disk | C: has 33.8 GB free of 475 GB; D: has 1.65 TB free. The models folder (about 45 GB) and the user profile's AppData (158 GB) are the largest items | `du` and drive survey, 30/10 | Move the models and data to D:, not the programs; see the disk note |
| O-16 | Working tree | `tools/intent/translate.py` has an uncommitted change from before this session. Not ours to commit | `git status`, 30/10 | Owner or the session that made it |
| O-17 | Environment | Dev web server and desktop engine started on 29/10 are still running. They are the owner's and were not stopped | Process list, 30/10 | None needed unless the owner wants them stopped |

## B. Fixed or improved (D1 speech out)

| ID | What was wrong or missing | Fix | Evidence |
|---|---|---|---|
| F-01 | English dictionary never used: CMUdict words are upper case, the lookup was lower case, so every word was spelt by letter rules | Keys lowered in `parseDictionary`; test added | `tts-phonemize.test.ts`; English WER went from 12.5% (letter rules, old scorer) to 0% |
| F-02 | Hindi danda (।) silently dropped, so sentences ended with no pause | Danda excluded from the Devanagari run; kept as a full stop | Unit test "turns the danda into a full stop" |
| F-03 | Text longer than the model's 510 symbols was cut off with no warning | Sentence and chunk splitting; a chunk over the limit is refused, never cut | `kokoro.ts`; `speak` and `stream` |
| F-04 | ɭ (ळ) missing from Kokoro's vocabulary, so the sound vanished | ळ written as `l` | Unit test over all symbols against `tokenizer.json` |
| F-05 | Hindi schwa before a cluster kept ("तनख्वाह" heard as "तनकख्ह") | Schwa dropped before a cluster that is not the last sound; hand-written exceptions for नमस्ते and नमस्कार | CER 3.7% → 2.8% on the first 12-sentence set |
| F-06 | A voice from the wrong language could be used silently | Refused with a message (400) | `tts-speak.test.ts` |
| F-07 | Speaking would read masked card or account numbers | Sentences with two or more mask characters or eight or more digits are removed before speaking; the text is not logged | `speakable` tests |
| F-08 | Two stale licence rows (sherpa-onnx "in product", Moonshine int8 "in product") | Sherpa row marked removed, int8 row marked not used | `docs/third-party/LICENCES.md` |
| F-09 | Scorer counted the listener's digits as errors ("450" for "four hundred and fifty") | Digits spelt out before scoring; sentences use no ambiguous numbers | `tts_roundtrip.mts` |
| F-10 | Hindi voice choice made on a single default voice | Four voices measured; hm_psi chosen (lowest character error) | `TTS-KOKORO.md` table |
| F-11 | Voices not selectable | Settings choice per language; server refuses a voice from the wrong language | `VoiceSettings.tsx`, `voice.ts` |
| F-12 | Speak replies had no switch | Switch in Settings, off by default, disabled when no voice is installed | `VoiceSettings.tsx`, web test |
| F-13 | Speed improved 3.5× by a faster model file, approved for download | fp16 downloaded and measured; rejected because of O-06 (quality), not adopted | Probe and round trip, 30/10 |
| F-14 | Credits and the notice were missing (I1) | `docs/third-party/credits.json` is the single source; `tools/licences/notice.mjs` writes `NOTICE.txt` and the Credits screen data; a Credits pane in Help; a test fails if a row marked in product, in code or training data has no credit, if a credit matches no row, if a copyleft or non-commercial licence is credited, or if the generated files drift | `licence-notice.test.ts` (7 tests) and the web suite (91 tests) pass |
| F-15 | Stale licence rows (sherpa, Moonshine int8) | Rows corrected (the sherpa row says removed; the int8 row says not used) | The licence test reads the corrected rows |
| F-16 | No recording plan or sentence lists | Lists written in English, Hindi and Marathi (102 read lines each, with 10 spontaneous prompts), a generator, a variety plan, a recording guide, a consent draft, and a test (8 tests) | `docs/voice-recording/`, `voice-phrases.test.ts` |

## C. Improvements tried and not kept

| ID | Idea | Result | Decision |
|---|---|---|---|
| R-01 | Replace retroflex flap ड़ with plain ɾ | Single-word probe: no better (see O-02) | Kept base |
| R-02 | Nasal vowel written as a plain n | Single-word probe: added a wrong word (see O-03) | Kept base |
| R-03 | Thread count 4, 8, 16 for speed | No change (1.8–2.3× real time at every count) | Default kept |
| R-04 | fp16 model for speed | 3.5× faster, but silent Hindi and 26.7% English errors (O-06) | Not adopted |
| R-05 | Schwa dropped before every cluster | Also dropped the schwa in नमस्ते (test caught it) | Exceptions added instead |

## D. Owner actions and links

**Done 30/10/2026:** the owner accepted both terms. Both repos were checked with the token (HTTP 200; the token was not printed). The two file sets in section D were downloaded to `Financiere-models/indictrans2-en-indic-1B` and `Financiere-models/vits_rasa_13`. Sizes match the listing exactly; the IndicTrans2 safetensors header is consistent with the file length. The SHA-256 could not be compared: the API returned the expected hash masked. `pytorch_model.bin` was not downloaded.

**Accept the terms (J1), logged in while signed in to Hugging Face (already done):**

- https://huggingface.co/ai4bharat/indictrans2-en-indic-1B  (MIT; gated: auto-approval after accepting)
- https://huggingface.co/ai4bharat/vits_rasa_13  (CC-BY 4.0; gated: auto-approval after accepting)

**Downloads that follow, and their sizes (from the Hugging Face file listing, 30/10/2026):**

| Model | Files | Size | Used by |
|---|---|---|---|
| indictrans2-en-indic-1B | `model.safetensors` 4,462,265,272 bytes; `dict.SRC.json` 645,314; `dict.TGT.json` 3,390,440; `model.SRC` 759,425; `model.TGT` 3,256,903; `config.json`, `generation_config.json`, `special_tokens_map.json`, `tokenizer_config.json`, `configuration_indictrans.py`, `modeling_indictrans.py`, `tokenization_indictrans.py`, `LICENSE`, `README.md` (small) | about 4.47 GB | B1 (translation of training sentences) |
| vits_rasa_13 | `model.safetensors` 160,708,568; `vocab.json` 17,178; `config.json` 1,918; `configuration_vits.py`, `modeling_vits.py`, `tokenization_vits.py`, `tokenizer_config.json`, `special_tokens_map.json`, `README.md` (small) | about 0.16 GB | D2 (voices in 13 languages) |

Do not download the duplicate `pytorch_model.bin` (4,462,423,929 bytes) in indictrans2: the safetensors file is enough.

**Kokoro fp16 (approved and downloaded, then rejected):** `https://huggingface.co/onnx-community/Kokoro-82M-ONNX/resolve/main/onnx/model_fp16.onnx`, 163,227,585 bytes. The repo is not gated. It is kept at `Financiere-models/kokoro/onnx/model_fp16.onnx` only for further tests, and is not used by the app.

**Other owner items still open:** native speakers for the phrase lists (section E), the code-signing and release items (R1), and a lawyer's look at recording consent (I3).
