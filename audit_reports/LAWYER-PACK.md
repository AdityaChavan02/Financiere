# Lawyer pack: what the product uses, what is open, what needs a decision

Written 30/10/2026 for the owner's lawyer (prompt I3). **This is research for the lawyer, not legal advice.** Every item
below links to the file it came from, so the lawyer can check the source rather than trust a summary.

## 1. The product in one paragraph

Financiere is a personal money app that runs on the person's own computer. Speech recognition, the intent model and the
voices all run locally on onnxruntime. Nothing is sent to a cloud AI service. The app keeps the household's accounts,
transactions and documents on this computer, encrypted at rest. Anything that changes money waits for the person's tap
on a confirm card.

## 2. Licences of what ships and what was used to build it

| What | Licence | Where recorded |
|---|---|---|
| 905 of 907 packages in the Node and Rust dependency tree | MIT, Apache-2.0, BSD, ISC, Zlib, CC0, Unicode-3.0, CDLA-Permissive-2.0, MPL-2.0 (file-level), and other permissive licences | `docs/third-party/SCAN-2026-10-30.md` (the scan tool: `tools/licences/scan.mjs`) |
| Speech model (English) Moonshine tiny | MIT | `docs/third-party/LICENCES.md` |
| Speech model (Indian languages) IndicConformer | MIT (model card) | `docs/third-party/LICENCES.md` |
| Decision model encoder multilingual-e5-small | MIT | `docs/third-party/LICENCES.md` |
| Voices: Kokoro-82M and its 8 voice files | Apache-2.0 with the model; training-data credits to Koniwa (CC BY 3.0) and SIWIS (CC BY 4.0), from the 29/10 reading of the model card | `docs/third-party/LICENCES.md`, `audit_reports/TTS-KOKORO.md` |
| Voices: vits_rasa_13 (not yet shipped) | CC BY 4.0, with attribution | `audit_reports/TTS-VITS-RASA.md` |
| CMU Pronouncing Dictionary | BSD-style, no non-commercial clause | `docs/third-party/LICENCES.md` |
| Public-domain quotations (Project Gutenberg) | Public domain | `docs/third-party/LICENCES.md` |
| Training sentences: CLINC150, MASSIVE, BANKING77 | CC BY 3.0 / CC BY 4.0 / CC BY 4.0, with attribution | `docs/third-party/credits.json` |
| Translation of training sentences: IndicTrans2 (model) and IndicTransToolkit (build tool) | MIT | `docs/third-party/LICENCES.md` |
| Build-time tools for the voice export: onnx (Apache-2.0), onnxruntime (MIT), soundfile (BSD-3-Clause) | as stated | `docs/third-party/LICENCES.md` |

The notice that goes with the installer is generated from one file, `docs/third-party/credits.json`, and a test fails if a
component marked as shipped, in code or used as training data has no credit (`apps/api/test/licence-notice.test.ts`).

## 3. Open licence questions (for the lawyer to decide or confirm)

1. **Stale build output containing GPL code.** The old installer `Financiere_0.2.7_x64-setup.exe` (built 29/10/2026, in
   the repository folder, not tracked by git) and a leftover build folder contain `sherpa-onnx-node`. Its native library
   carries espeak-ng (GPL-3.0-or-later). The current source does not use it, and the current engine copy is clean. The
   licence scan now fails on the leftover copies. **Decision for the owner:** delete both (recommended). Listed as a
   decision in section 6.
2. **IndicTrans2 and the Samanantar question.** Its training data BPCC lists its Samanantar-derived part as CC0, while the
   standalone `samanantar` dataset is tagged CC-BY-NC. The model is MIT and AI4Bharat says commercial use is welcome.
   Source: `audit_reports/AI4BHARAT-RESOURCES.md`, the paragraph on BPCC. Used here only to produce extra training
   sentences, which can be regenerated with another model. **Question for the lawyer:** is an NC-licensed ancestor in a
   model's training data a problem for a sold product, when the model's own licence is MIT?
3. **Two packages not fully read.** `@e965/xlsx` (a fork): its exact licence is to be re-checked at release. The `onnx`
   Python tool: read (Apache-2.0). The 5 MPL-2.0 Rust crates are used unmodified, as the file-level rule allows; the
   lawyer should confirm that reading.
4. **Kokoro's training-data credits.** The folder README (read 30/10/2026) says Apache-2.0 only. The Koniwa and SIWIS
   attributions come from the 29/10/2026 model-card reading and are to be re-read before release.
5. **vits_rasa_13 citation.** The model card cites Ashwin Sankar, 2024 ("VITS TTS for Indian Languages"). The Rasa dataset
   paper (Varadhan, Sankar, Raju, Khapra, INTERSPEECH 2024) is in our notes, not on the card. Confirm before release.
6. **Git history.** One Qwen-generated test file was pushed earlier (`docs/NEXT-PROMPTS.md`, I3). **Question:** rewrite the
   pushed history to remove it, or leave it and record it? The rewrite is destructive and needs the owner's decision.

## 4. Personal data and biometrics

- **In the product:** household data stays on the computer, encrypted at rest; masked on screen; never logged or sent. Audio
  the app hears is never stored or logged. Spoken replies never read out masked personal data (`apps/api/src/tts/speak.ts`).
- **Learning from corrections (A4):** when a person corrects Warren, that sentence is stored locally as a training example.
  Stored on the computer, never uploaded. **Question:** is this personal data under the law we must meet, and how must it
  be disclosed and erased? (The erase path exists in the design; its wording needs review.)
- **Recordings for training (D1, J2):** voices of people who read sentences in their own language. A voice can identify a
  person, so this may be biometric data under some rules. Draft consent: `docs/voice-recording/consent-draft.md`. Rules:
  written consent for each use; no one under 18; encrypted storage outside the repository; deletion on request; a separate
  consent before any public release or sale of the recordings. **Questions for the lawyer:** the DPDP Act 2023 (India)
  consent and purpose wording; whether a voice in a training set needs the stricter biometric wording; retention periods.
- **Children:** the product is for adults managing household money. Recordings exclude under-18s.

## 5. AI features

- No cloud AI is used in the product. The assistant decides from a local model and fixed rules. Anything that would act
  on money waits for the person's tap.
- A safety guard refuses requests to switch the rules off, to send data out, or to empty the household
  (`apps/api/src/agent/guard.ts`). Its test list is kept in `apps/api/test/intent-gate.test.ts`.
- The owner's compliance register and its AI scope rule (item R2) are in the GlobalERP repository, not in this one. The
  lawyer should read that register against this product.

## 6. Decisions that are the owner's (not the lawyer's)

| Decision | Recommendation | Why it matters |
|---|---|---|
| Delete the old 0.2.7 installer and the leftover build folder containing sherpa | Delete both; a fresh build will be clean | The licence scan fails until they are gone. Deleting files is the owner's call |
| Accept the Hindi and Marathi intent data as drafts until native review | Keep them off until reviewed | `audit_reports/REVIEW-hi.md`, `REVIEW-mr.md` |
| Native listening of the voices before any is switched on | Do it before release | D1 and D2 rules |
| Rewrite pushed history to remove the Qwen-generated file | Ask the lawyer first | Destructive; shared history |
| Publish or sell the recordings | No, unless a separate consent is signed | Section 4 |
| Brand logo | Counsel to decide | Owner's brand question (I3) |
| Expert sign-offs: statutory calendar, GST, capital gains, cover sizing | A CA or CFA signs off before the feature is on. Claude's desk review, sources and the one-sitting checklist for the CA are in `audit_reports/PROFESSIONAL-REVIEWS-2026-10-31.md`; the tax estimate ships switched off | G-P3, G-P4, G-P5 in `docs/NEXT-PROMPTS.md` |
| Counsel's positions on sections 3 and 4 | Claude's proposed positions, for the lawyer to confirm or reject, are in section B of `audit_reports/PROFESSIONAL-REVIEWS-2026-10-31.md` | I3 |

## 7. What the lawyer does not need to read

Generated files (`docs/third-party/NOTICE.txt`, `apps/web/src/lib/credits-data.ts`) are copies of `credits.json`. Their
accuracy is tested. The scan report is regenerated by `node tools/licences/scan.mjs --out docs/third-party/SCAN-<date>.md`.
