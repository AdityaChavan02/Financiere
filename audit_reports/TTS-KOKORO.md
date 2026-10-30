# Speech out with Kokoro-82M: round trip, voices, speed (prompt D1)

Written 30/10/2026. Scope: English and Hindi voices made by Kokoro-82M (Apache-2.0) from text by our own phonemizers
(`apps/api/src/tts/`). No espeak-ng, phonemizer or other GPL code.

## How it is measured

`tools/asr/tts_roundtrip.mts` speaks each of 12 sentences per language, writes the WAV to `Financiere-models/tts-roundtrip/`,
listens to it with the shipped speech engine (`loadSpeech`: Moonshine for English, IndicConformer for Hindi), and scores
the words and characters heard against the sentence meant. Before scoring, punctuation is removed, nukta is removed and
case is folded; digits the listener writes are spelt out in words (so "450" counts as "four hundred and fifty").

- The sentences are product phrases (money in, bills, budgets). They are written by hand and contain no digits.
- Twelve sentences is about 70 words per language. One word is about 1.4 percentage points. Differences of one or two
  words are noise; treat only larger gaps as real.
- The listener is not perfect on real speech either (IndicConformer's measured Hindi word error is 5.1% on FLEURS,
  `docs/INDIC-SPEECH-AND-VOICES.md`). So a round-trip error is an upper bound on the voice's own error.

## Results (corrected code, 30/10/2026)

| Language | Voice | Word errors | Character errors | Audio | Synthesis per sentence | Time / audio |
|---|---|---|---|---|---|---|
| English | af_heart | 0.0% | 0.0% | 35.8 s | 6.0 s | 2.0 |
| English | bf_emma | 0.0% | 0.0% | 39.0 s | 6.7 s | 2.1 |
| English | af_bella | 1.1% | 0.5% | 38.5 s | 6.5 s | 2.0 |
| English | am_michael | 1.1% | 0.5% | 40.9 s | 7.0 s | 2.1 |
| Hindi | hm_psi | 4.7% | 2.2% | 43.4 s | 7.5 s | 2.1 |
| Hindi | hm_omega | 4.7% | 2.5% | 43.4 s | 7.5 s | 2.1 |
| Hindi | hf_beta | 7.1% | 4.3% | 39.0 s | 6.7 s | 2.1 |
| Hindi | hf_alpha | 9.4% | 4.3% | 42.8 s | 7.6 s | 2.1 |

Defaults chosen from this table: **af_heart** (English, ties at zero with bf_emma; kept as the first choice) and
**hm_psi** (Hindi, lowest character error). The Hindi order in `kokoro.ts` follows the table.

### How the numbers moved while the code was fixed (Hindi, hf_alpha, same 12 sentences)

| Stage | Word errors | Character errors | What changed |
|---|---|---|---|
| Start of D1 | 5.9% | 3.7% | rules as first written |
| Schwa before a consonant cluster dropped, plus a hand-written exception for नमस्ते and नमस्कार | 5.9% | 2.8% | "तनख्वाह" now heard as "तन्ख्वाह" (a legal spelling of the same sound) instead of "तनकख्ह" |
| Full stop no longer lost (see below) | 9.4% | 4.3% | "चुनें" heard as "चुने" in one sentence; the full stop changes how the sentence ends |

The third row is a real regression for this voice on this set: a full stop at the end of a sentence now reaches the
model, and the default Hindi voice then clips the last word of one sentence. It is why the Hindi voice choice was made on
the corrected code rather than on the earlier numbers.

English numbers before the dictionary fix (12.5% word errors) are not comparable: the dictionary was never used, so
every English word was spelt by letter rules. The 0% above is the first English measurement with the dictionary.

## Bugs found while measuring

1. **The English dictionary was never used.** CMUdict words are upper case; the lookup used lower case. Every word fell
   back to letter rules, so the first English check was testing spelling-to-sound, not the dictionary. Fixed in
   `parseDictionary` and covered by a test.
2. **The danda (।) was dropped silently.** It is inside the Devanagari character range, so it was read as a word with no
   sound. Sentences ended with no pause. Fixed and tested (`phonemizeHindi` keeps the danda as a full stop).
3. **Sounds longer than the model's 510-symbol window were cut off silently.** `kokoro.ts` now splits text into sentences
   and chunks; a chunk longer than the window is refused rather than truncated.
4. **ɭ (ळ) is not in Kokoro's vocabulary**, so it was dropped. ळ is now spoken as `l`.

Symbol check: every symbol the phonemizers can emit is in Kokoro's 115-symbol vocabulary (a unit test reads the model's
`tokenizer.json`), except ɭ, fixed above.

## Hindi sound probes (single words, 30/10/2026)

Two substitutions were tried on single words and heard back: ड़ (retroflex flap) rendered as ɾ, and the nasal vowel
rendered as a plain n. Neither helped: ड़ words came back as ज or ब under both versions, and the nasal change added a
wrong word. The base phonemes are kept. These sounds need a native listener (J2) before they are judged.

## Speed: the first-audio budget is not met

D1 asks for first audio in under 400 ms for a one-sentence reply. Measured warm on this machine (AMD Ryzen 7 5800H, CPU
only, quantised model):

- Synthesis runs at about 1.8 to 2.3 times real time (for example 7.6 s of audio took 14.2 s), and does not improve with
  thread count (default, 4, 8 and 16 threads tested).
- A three-second sentence therefore takes about six seconds before its first sound. The 400 ms budget is not met.
- Streaming (`Kokoro.stream`) plays the first sentence as soon as it is made, so a long reply starts sooner than it
  finishes, but the first sentence still takes seconds.
- Only the 8-bit model (`model_quantized.onnx`, 92 MB) is on disk. The fp16 model is 163 MB and the fp32 326 MB, by the
  model card. Downloading either needs your approval under the standing rules; it is the next thing to measure.
- The background dev server and the desktop engine were idle during these measurements (total CPU 12 to 18%).

## What is in the product now

- `apps/api/src/tts/`: `kokoro.ts` (model, chunks, streaming, voice list), `phonemize-en.ts`, `phonemize-hi.ts`,
  `speak.ts` (the `POST /api/speech/speak` route and `GET /api/speech/voices`; masked or account-number sentences are
  removed before speaking; the text is never logged), `wav.ts`.
- Settings: "Speak replies" switch, off by default, disabled when no voice is installed; an English and a Hindi voice
  choice. Replies are read in the Voice pill when the screen is English or Hindi.
- Tests: `apps/api/test/tts-phonemize.test.ts` (24 tests), `apps/api/test/tts-speak.test.ts` (11 tests),
  `apps/web/src/lib/voice-replies.test.ts` (6 tests).

## Not done

- **Native listening** of the Hindi voices (J2 owner action). Nothing here replaces that.
- **The 400 ms first-audio budget** (see above).
- **A browser test** of the switch and playback. D4 owns the browser tests for speech out.
- **Packaging**: the speech route needs the Kokoro folder and CMUdict in the installed engine's models. That belongs to
  E1 and E4 and is not done.

## Licences and credits

See `docs/third-party/LICENCES.md` (rows added 30/10/2026): CMUdict (BSD-style), the Kokoro voice files (Apache-2.0),
and the attributions Koniwa (CC-BY 3.0) and SIWIS (CC-BY 4.0) that the 29/10/2026 model-card reading lists for training
data. The folder README read today gives Apache-2.0 only; re-read the model card before release (I1).
