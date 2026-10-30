# Voices for Gujarati, Odia and Urdu: options and what each needs (prompt D3)

Written 30/10/2026. **No training has been started and no compute figure below is measured.** The owner must approve any
multi-day job before it starts (D3 rule). This note records what is known, what is not, and what each option requires.

## The gap

- Hindi: Kokoro (D1), measured round trip 4.7% word errors, owner listening pending.
- Marathi, Bengali, Assamese, Bodo, Dogri, Kannada, Maithili, Malayalam, Nepali, Punjabi, Sanskrit, Tamil, Telugu: vits_rasa_13
  (D2), Marathi measured 2.5% word errors for both speakers; the others not measured.
- **Gujarati, Odia and Urdu: no voice.** They are not on the vits_rasa_13 card and Kokoro has no voice for them.

## Options

### A. Fine-tune an existing small model on the Rasa dataset (one language slice)

- What: continue training vits_rasa_13 (CC BY 4.0) on a single language's recordings from the Rasa dataset. Rasa is listed
  as CC-BY 4.0 with 22 languages; the card and the notes record its full size as 276 GB, so it cannot be downloaded whole.
- Requirements: the owner's acceptance of the Rasa dataset terms on Hugging Face (not yet done, not in J1); download of one
  language slice only; a GPU (the RTX 3050 laptop GPU has 4 GB, which constrains batch size); the training code.
- Unknowns to measure first: slice size for Gujarati, Odia and Urdu; whether Urdu and Odia are in Rasa at all (not confirmed
  here); training time per hour of audio on this GPU.
- Risk: vits_rasa_13 has no Gujarati, Odia or Urdu speaker in its 20 IDs, so a new speaker must be added to the model.

### B. Train on SYSPIN (CC BY, read the terms first)

- What: a free CC BY speech dataset; the note in NEXT-PROMPTS says read the terms page first.
- Not checked in this session: the terms, the languages it covers, and the size. **Action:** read the terms page (no download)
  and record the result in `docs/third-party/LICENCES.md` before anything else.

### C. Public voices with a clear licence, if any exist

- Not searched in this session. Any candidate needs its licence read on its own page, per the standing rules.

## Recommendation

1. Read the SYSPIN terms and the Rasa dataset's per-language sizes (no download). Record both.
2. Ask the owner for the decision on Option A (it needs the Rasa terms accepted, a GPU run of unknown length, and approval).
3. Until then, Gujarati, Odia and Urdu replies stay as text. The app already does this: replies are spoken only in English
   and Hindi (`replyVoiceLanguage` in `apps/web/src/lib/voice.ts`), and the server refuses a voice for the wrong language.

## Decisions for the owner

- Accept the Rasa dataset terms on Hugging Face (needed for Option A).
- Approve (or refuse) a training run of unknown length on the laptop GPU.
