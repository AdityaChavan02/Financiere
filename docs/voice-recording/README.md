# Voice recordings from real people: plan, consent and what to send back

Written 30/10/2026. The sentence lists are in this folder: `phrases-en.md`, `phrases-hi.md`, `phrases-mr.md`. The source is
`phrases.json`; change that file and run `node tools/voice/make-phrase-lists.mjs`.

## What each language gets

- **102 read lines** per language, in ten groups: money in and out, questions to the assistant, requests and commands,
  amounts and dates, bills, names and shops, everyday talk, the same kind of sentence said in different moods, short
  paragraphs, and tricky sounds.
- **10 spontaneous prompts** per language. The speaker answers in their own words; nothing is read.
- Every fourth read line is marked **M**: measure only. It is read, transcribed and scored, and never used to train a
  model. The others are **T**: for training. The split is fixed so that no score is ever a test on training data.

Total per speaker: about 20 minutes.

## Why this list is built this way

- **Real speech is what the product lacks.** The measured numbers so far come from text-to-speech round trips and public
  read speech. Neither has the pauses, mumbling, fast speech or family talk of real use. Native speakers reading and
  answering are the cheapest way to get that.
- **Reading is not enough.** Read speech is clean and flat. The spontaneous prompts give real hesitation, corrections
  and sentences nobody wrote down, which is what the assistant hears.
- **Variety matters more than volume.** A speaker of 60 with a village accent and a speaker of 25 with a city accent
  teach different things. The variety targets below matter more than the number of lines.
- **Money vocabulary is in the lists on purpose**: lakh, crore, paise, EMI, instalment, pot, rupees. Dialect words and
  kitchen-table talk are not in the lists yet; add them as a second list once the first is in.

## Variety targets (per language)

| Axis | Target | Why |
|---|---|---|
| Speakers | at least 6, from more than one family or household | a single voice teaches a single voice |
| Age | a mix of 18 to 30, 31 to 50, and over 50 | older and younger voices differ |
| Gender | both, self-described | pitch and speaking style |
| Region | at least two regions per language | accents and local words |
| Native or second language | both, labelled | second-language speech is common in use |
| Device | a phone and a laptop microphone, both if possible | the assistant hears both |
| Room | a quiet room, and one with a fan or street noise | real rooms are not silent |
| Speed | normal, then once fast | the assistant must keep up with quick speech |

Speakers under 18 are not recorded. Do not record anyone who has not signed the consent form below.

## How to record (one page to give to everyone)

1. Use a quiet room. Sit about 15 to 20 cm from the microphone. Turn off notifications.
2. Record each line as its own file. Name it `<speaker code>_<ID>.wav`, for example `S07_HI-004.wav`.
3. Use WAV, 16-bit, 44.1 kHz or 48 kHz if the device allows it. Phones: a voice-memo app that exports WAV, or a `.m4a`
   file that can be converted.
4. Start with the first line as a level check. If the file clips (the waveform is flat at the top) or has someone else
   talking, record it again.
5. Read each line the way you would say it to the assistant, not in the voice of a news reader. Say numbers the way you
   normally say them. If you read a line differently from the text, leave it; do not correct yourself.
6. For the spontaneous prompts, answer out loud in your own words. Use invented numbers and invented names.
7. Fill in the speaker sheet below and send the folder back.

**Speaker sheet** (one per person; no names in the audio file names or the sheet):

| Field | Example |
|---|---|
| Speaker code | S07 |
| Age band | 31 to 50 |
| Gender (self-described) | |
| Region or town where most of life was spent | |
| First language and other languages | |
| Device used for each part | Phone, laptop |
| Room | quiet / fan / street noise |
| Date | 30/10/2026 (DD/MM/YYYY) |
| Anything read differently from the text | line IDs, if any |

## Consent, privacy and the law (read before anything is recorded)

A voice is personal data. A recording can also be used to recognise a person, which makes it biometric data in many
rules. None of this is legal advice. The owner's lawyer must check the form and the handling before the first recording
(item I3 in `docs/NEXT-PROMPTS.md`).

Before anyone records:

- **Written, informed consent** for each person, in their own language. The form must say: what is recorded (their
  voice, reading and answering the listed lines); why (to train and test speech recognition and voices for this product);
  who sees it (the owner's team, and nobody else); how long it is kept; that they can withdraw at any time and their
  recordings are then deleted; and that the recordings are not sold on their own.
- **Consent for each use, separately.** Training the product is one use. Sharing a dataset publicly, or selling it, is
  another and needs its own consent. Do not assume the first covers the second.
- **Storage.** Recordings are kept encrypted on the owner's computer, outside the code repository. Nothing is uploaded to
  a cloud service. The speaker sheet holds no names, phone numbers or addresses.
- **Nothing from these recordings is shown to a user** and the product never keeps the audio it hears. That rule is about
  the product; these files are a separate, consented data set.
- **Reference to the rules.** The owner's compliance register (`docs/official/COMPLIANCE-REGISTER.md` in the GlobalERP
  repository) and the speech-data rules in this repository must be read first; the consent wording and the storage plan
  need the lawyer's sign-off.

A draft consent text is in `consent-draft.md`. It is a starting point for the lawyer, not a finished form.

## What to send back, and what happens next

- The WAV files, the speaker sheets, and a list of any lines that were not read as written.
- Nothing is used until the consent forms for those speakers are on file.
- Each speaker's recordings are checked for clipping, background voices and silence before they are used.
- Measurement (M) lines are scored with the shipped speech engine, per language and per speaker group, and reported
  with the number of speakers and lines, so that a small sample is not mistaken for a large one.

## My view on the idea

Asking people to read and answer these lines is the right next step, and the lists are a good start. Three things would
make the data stronger, and two would make it weaker if ignored:

1. **Add the spontaneous answers from the start.** They are the most useful part for the assistant, and the easiest to
   skip.
2. **Keep the M lines out of every training run, from the first recording.** Otherwise the score is not a test. Once
   a line is trained on it can never be used to measure again.
3. **Get the consent form right before the first recording.** A recording made without consent cannot be used at all,
   and cannot be fixed afterwards.

The weaker points: reading lists favour careful speakers; a few hundred lines will not cover every word people say; and
one owner's household is not a representative sample. The variety table exists to reduce that, not to remove it.

The same plan works for other people: give them this folder, the recording guide, and a consent form. Each speaker
should record the whole list, not a part of it, so that the M split is the same for everyone.
