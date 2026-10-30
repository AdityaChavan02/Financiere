# Voices for 13 Indian languages: vits_rasa_13 exported and measured (prompt D2)

Written 30/10/2026. Model: `ai4bharat/vits_rasa_13`, CC BY 4.0 (model card read 30/10/2026). Terms accepted by the owner
on 30/10/2026. Files: `Financiere-models/vits_rasa_13/` (not in git). Export and checks: `tools/tts/export_vits_onnx.py`,
`tools/tts/check_vits_onnx.py`. Round trip: `tools/asr/vits_roundtrip.mts`.

**Status: exported and measured in Marathi. Not shipped.** Owner's native listening is still needed before any voice is
switched on (D2 rule). Nothing is in the product yet.

## What the model is

- VITS: one network turns characters into sound, with a learned duration model and a HiFi-GAN decoder. 24 kHz output.
- Input is characters, not phonemes. The tokenizer lower-cases the text, keeps only characters in its vocabulary, and puts
  a blank (0) before, between and after the ids. Its `phonemize` flag is stored but never used, and nothing in the code
  calls espeak-ng. So no GPL dependency.
- Languages on the card (13): Assamese, Bengali, Bodo, Dogri, Kannada, Maithili, Malayalam, Marathi, Nepali, Punjabi,
  Sanskrit, Tamil, Telugu. **Hindi is not one of them**; Hindi keeps Kokoro (D1).
- 20 speakers: ASM_F 0, ASM_M 1, BEN_F 2, BEN_M 3, BRX_F 4, BRX_M 5, DOI_F 6, DOI_M 7, KAN_F 8, KAN_M 9, MAI_M 10, MAL_F 11,
  MAR_F 12, MAR_M 13, NEP_F 14, PAN_F 15, PAN_M 16, SAN_M 17, TAM_F 18, TEL_F 19. The default style is ALEXA (0).

## Export

- The model draws random noise inside its forward pass. The exported graph keeps that random step, so each run sounds
  slightly different, as the original does.
- The exporter warned that some branches depend on input length. That is why the check below runs several lengths.
- Export: PyTorch 2.11 (CUDA build, CPU used), ONNX opset 17, `dynamo=False`, dynamic token and sample axes. The output
  is `Financiere-models/vits_rasa_13/onnx/vits_rasa_13.onnx`.

### Check against PyTorch (zero-noise copy, so that the outputs must match exactly)

Every random draw was replaced by zeros in both PyTorch and the exported graph. The outputs were then compared at four
lengths:

| Input tokens | Speaker | PyTorch samples | ONNX samples | Largest difference |
|---|---|---|---|---|
| 9 | 12 (MAR_F) | 11,264 | 11,264 | 3.5e-05 |
| 41 | 13 (MAR_M) | 40,960 | 40,960 | 1.8e-05 |
| 121 | 2 (BEN_F) | 185,856 | 185,856 | 4.0e-05 |
| 301 | 16 (PAN_M) | 274,944 | 274,944 | 5.5e-05 |

Result: **PASS** (worst difference 5.5e-05; the threshold was 1e-3). The check graph was deleted; it is never shipped.

## Round trip: Marathi, 12 new sentences per speaker

Scored like the Kokoro round trip (`audit_reports/TTS-KOKORO.md`): digits spelt out, punctuation removed, case folded.
Listener: the shipped speech engine (IndicConformer, Marathi). The 12 sentences are not used anywhere else.

| Speaker | Word errors | Character errors | Audio | Synthesis per sentence | Time / audio |
|---|---|---|---|---|---|
| MAR_F (12) | 2.5% | 0.8% | 32.9 s | 1.12 s | 0.41 |
| MAR_M (13) | 2.5% | 1.0% | 32.3 s | 1.08 s | 0.40 |

Errors that remain (each is one word; both speakers): "वीसशे" heard as "विशे" (speaker 12); "का?" heard without the question mark, which the listener does not write, so it is not an error; "देय" heard as "दे" or "दि"; "महिन्याचा" heard as "त्या महिन्याचा" (speaker 12).

## How to read these numbers

- **Small set.** Twelve sentences, about 75 words per speaker. One word is about 1.3 points. The result shows the voice
  works; it does not rank speakers finely.
- **Different listener and language from the Kokoro numbers.** Do not compare the 2.5% here with Kokoro's Hindi 4.7%.
- **One run of random noise.** Each sentence was spoken once. A second run would give a different reading.
- **Speed.** About 1.1 s to make a sentence of about 2.7 s. That is not under the 400 ms first-audio budget either; the
  same limit as Kokoro (`audit_reports/ERRORS-AND-IMPROVEMENTS.md`, O-05).

## Not yet done

- Owner's native listening of the Marathi and the other voices (D2 rule). Until then the voice is off.
- The other 11 languages: Assamese, Bengali, Bodo, Dogri, Kannada, Maithili, Malayalam, Nepali, Punjabi, Sanskrit, Tamil,
  Telugu are not measured. The round-trip script takes any language with a loaded speech model; the sentences must be
  written in each language by a native speaker first.
- A faster or smaller export (fp16) was not tried for this model. Speed is measured for fp32 only.
- Packaging into the installer (E1, E4).

## Licence and credit

Model card citation: "VITS TTS for Indian Languages", Ashwin Sankar, 2024, Hugging Face (CC BY 4.0). The Rasa dataset paper
(Varadhan, Sankar, Raju, Khapra, INTERSPEECH 2024) is listed in our 29/10/2026 notes from the AI4Bharat cards, not on this
model card; it is cited because those notes say so and it should be confirmed before release. Credit added to
`docs/third-party/credits.json`; the NOTICE and the Credits pane are regenerated from it.
