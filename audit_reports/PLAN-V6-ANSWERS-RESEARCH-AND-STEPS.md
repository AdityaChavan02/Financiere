# Plan v6: the owner's answers, the research, the new features, and the revised steps

Written 2026-10-29. Builds on PLAN-V5 (read it first). Where V6 and V5 differ, V6 wins. Nothing here is built yet.
Facts marked **read** were read from the repository, model card or licence file itself during this session. **reported**
means a secondary source said it. **unknown** means not found. A repository's licence is NOT the licence of its model
weights; both are listed where they differ.

## 1. The owner's answers (recorded as decisions)

| # | Decision |
|---|---|
| 1 | Statements: no limit on count, 50 MB per file, a warning above 10 files |
| 2 | File types: every type the app reads today, parsed with the best accuracy achievable; check whether the libraries are right or whether to build our own on top of one (the owner suggests Rust) |
| 3 | An unidentified account: group by bank and type, show "please check", never merge by bank alone |
| 4 | Show the account number ending (last 4), and also record the other details the statement prints (customer ID, bank contact number, branch and so on). A newer statement for the same account must not duplicate them: compare, update only what changed, do nothing if it is the same |
| 5 | Merge steps 4 and 5; drop "what to keep track of" |
| 6 | Preview panel shows the proper preview for each choice, and is wider |
| 7 | Walkthroughs: the first five are budget, add an account, import a statement, categorise, reminder. Shown once at first launch, then available from the Help button in the sidebar. Plan the rest, and the best number to show, from user psychology |
| 8 | Help: a Help button in the sidebar and a Help icon in the top bar, with a form to send questions, feature suggestions, improvements and errors straight to us, recorded on our side. The same suggestion route is available inside Warren (the assistant) |
| 9 | Voice is offered at first launch, then remembered; the app works fully without it; changes made by voice are seen happening in the main area in real time |
| 10 | Voice languages: English, then Hindi and Marathi, then every major Indian language people need from every state |
| 11 | Open models, each language measured before it is switched on; asks whether a voice-activity pipeline is needed and for the best-in-class speech-to-speech and voice models; a "whisper pill" at the bottom of the screen with a live neon-green waveform and the words as they are heard, Ctrl+Space to start dictation, Enter to send |
| 12 | One voice at first, with a choice of voice types and tones (male, female, both): reassuring yet energetic, human |
| 13 | Cloud AI (reasoning, voice, decision models) is allowed if the person turns it on in Settings; everything is built to work locally first |
| 14 | Quotes: public domain only (trust comes first) |
| 15 | Tone: respectful and warm, first name only, positive reinforcement, small humour that is relevant to what the person is dealing with at that moment, never generic app jokes |
| 16 | A language's voice is enabled at 95% or more of test phrases understood and zero wrong money actions. Every money action needs the person's approval. When several actions are pending, one preview window lists them: change one or all, accept all, none, or each |
| 17 | The decision model must beat plain rules clearly on a held-out set, say "not sure" instead of guessing, and reach 98% or better on real, tested benchmarks, never fabricated |
| 18 | At least 8 first-time test users from the owner's father's circle and friends; the owner arranges sessions |
| 19 | Automations: list them, score effort saved, then build the easiest with the highest value first (section 7) |
| 20 | Family: the head of a household may set things up for other members, on the same computer or network; if invited by link, the member chooses what the head sees |
| 21 | Recipes by voice and ready-made sentences first, a simple form second |
| 22 | Money rule (strict): voice, recipes and models never create, change or delete a transaction or move money without the person's confirm |
| 23 | Do NOT exclude Fish Audio and JEV on principle: find better open, commercially free options with top accuracy and low latency (done in section 3; they remain excluded only because of licence terms) |
| 24 | The executing assistant may add open-licence fonts, icons and models after logging them in the register |
| 25 | Legal review is postponed |
| 26 | Licence for testers: not an obstacle now, but no code theft. Later: a website where a person buys, and a time-bound licence is issued automatically with the download; subscription; cloud option or a licensed local installer for one PC; family plan up to 4 including the head, then per user (design in section 6) |
| 27 | Languages: Hindi and Marathi first, then every major Indian language |
| 28 | Order of work unchanged |

## 2. Research findings

### 2.1 DeepOpen (the repository the owner pointed to)
- **read:** github.com/deepopen-com/deepopen, Apache-2.0, 3,085 stars, last push 23 Oct 2026. A Python SDK and training
  framework for non-autoregressive "System 1" decisions: it picks labels, scores and probabilities over text or JSON and does
  not generate free text. Built on the Laya family. Published results: BANKING77 94.12% (single model, best of three seeds,
  three-seed mean 94.04%) and CLINC150 98.02% (an ensemble of four encoders, in-scope intents only). The authors themselves
  warn that probabilities must be validated on your own data and that predictions can be wrong.
- **What it means for us:** useful as a framework and as a training recipe for our own closed set of about 60 actions plus
  "none of these". Banking intents are close to our need. Its published scores are on other datasets, so they prove nothing
  about our commands: our bar (98%+ on our own held-out set, honest "not sure") is measured on our data only.
- **Cost:** Python and PyTorch. It cannot be bundled in the Node app as is. Plan: use it to TRAIN and evaluate, then export the
  chosen model to ONNX and run it with onnxruntime (MIT, **read**) inside the engine.
- **Alternatives to compare in the same experiment** (all licences **read** on the model or repository page): Laya English
  (Apache-2.0) and Laya multilingual (Apache-2.0), ModernBERT-large (Apache-2.0), DeBERTa-v3-large (MIT), mmBERT-base (MIT),
  multilingual-e5-small (MIT), bge-m3 (MIT), IndicBERT v2 (MIT), SetFit (Apache-2.0, few-shot), sentence-transformers
  (Apache-2.0), fastText (MIT, tiny and fast). The winner is whichever scores highest on our held-out set within memory and
  latency limits, not whichever is newest.

### 2.2 Voice: a cascade is the right design, and a voice-activity detector is needed
Yes, a voice-activity detector (VAD) is needed: it decides when speech starts and ends, so silence is never sent to the
recogniser, the pill can stop by itself, and the waveform and "listening" state are accurate. Push-to-talk (Ctrl+Space) stays
the control; the VAD makes it clean.

Candidates, licences read from the pages (code licence | weights licence):

| Job | Candidate | Licence | Notes |
|---|---|---|---|
| Runtime for all three jobs | **sherpa-onnx** (k2-fsa) | Apache-2.0 | 15.5k stars, active daily. Runs speech recognition, VAD and text to speech on the computer, with Node.js, Rust, C++ and WebAssembly bindings: it fits our Node engine and Tauri shell. Which exact Indian-language models it can load must be tested |
| VAD | **Silero VAD** | MIT | Standard choice; also in sherpa-onnx. For the browser, ricky0123/vad is ISC |
| VAD (not chosen) | TEN VAD | Apache-2.0 **with additional conditions** | Not used until the extra conditions are read and cleared |
| English recognition | **Moonshine** streaming models | MIT (all streaming models; only legacy non-English non-streaming models are non-commercial) | Built for very low latency; **read** in its LICENSE |
| English recognition | Whisper large-v3-turbo / large-v3 via whisper.cpp or faster-whisper | MIT (turbo) / Apache-2.0 (large-v3 tag) | Very accurate, heavier; whisper.cpp MIT, faster-whisper MIT |
| English recognition | NVIDIA Parakeet v3 | CC-BY-4.0 | Allowed with attribution; covers 25 European languages, not Indian |
| **Hindi, Marathi and other Indian recognition** | **AI4Bharat IndicConformer 600M multilingual** | MIT (model); repo IndicConformerASR MIT | 22 languages. Size, speed and whether it runs through ONNX or sherpa-onnx are unknown: first thing to test |
| Hindi recognition fallback | vasista22/whisper-hindi-large-v2 | Apache-2.0 | A Hindi Whisper fine-tune |
| English voice | **Kokoro-82M** | Apache-2.0 (weights and code) | Tiny, fast, natural English; 10.8M downloads |
| Indian-language voice | **Indic Parler-TTS** (AI4Bharat) | Apache-2.0 | Covers Hindi, Marathi, Tamil, Bengali, Gujarati, Kannada, Malayalam, Odia, Punjabi and more; you control the voice by describing it in words (gender, tone, pace), which matches the "reassuring yet energetic, male or female" request. Speed on a laptop unknown |
| Indian-language voice | Indic-TTS (AI4Bharat) | MIT | Older VITS models; lighter |
| Indian-language voice | **IndicF5** | Model page says MIT; the repository has no licence file; it is built on F5-TTS whose original weights are **CC-BY-NC-4.0** | **Unconfirmed. Do not use until the lineage is cleared** |
| Expressive multilingual voice | Chatterbox (Resemble AI) | MIT (code and weights) | Includes Hindi among 23 languages, emotion control; cloning a voice needs the speaker's consent |
| True speech-to-speech | Kyutai Moshi | Apache-2.0 code, CC-BY-4.0 weights | **English and French only**. No open speech-to-speech model for Hindi or Marathi was found |
| Voice-agent frameworks | Pipecat (BSD-2), LiveKit Agents (Apache-2.0) | | Useful for the optional cloud mode; unnecessary for the local one |
| Excluded | Fish Audio weights, F5-TTS weights, Meta MMS, Seamless M4T | CC-BY-NC-4.0 or non-commercial | Not allowed. Fish Audio's paid licence is a cost |
| Excluded for now | Piper (current repo GPL-3.0; the archived one MIT) | | Use only if the exact version's licence is read as MIT |
| Excluded | PyMuPDF | AGPL-3.0 | Would force the product's source open |

Recommended design (a cascade, because it is the only one that covers Indian languages):
microphone -> VAD (Silero) -> streaming recognition (Moonshine for English, IndicConformer for Indian languages, run through
sherpa-onnx or onnxruntime) -> intent reader -> action preview -> approval -> result -> optional spoken reply (Kokoro for
English, Indic Parler-TTS for Indian languages). A "speech-to-speech" model is not needed for commands; it only matters for
open conversation, where the owner's cloud option (decision 13) covers it.

Latency targets (targets to be measured, not claims): speech start detected under 50 ms; first partial words under 300 ms;
intent under 50 ms; first spoken audio under 400 ms on a typical laptop. If a model misses its target on typical hardware it
is not used on that hardware.

Narration (decision 11 asked for a recommendation): **pre-render every fixed sentence at build time and ship the audio files**,
and use the local voice engine only for text that changes (names, amounts, dates). Why: a fixed sentence rendered once can be
reviewed by a native speaker and always sounds the same, plays instantly with no engine running, and does not depend on the
person's computer speed. Cost: a larger installer (voice files are small compared to the 160 MB engine). Languages are
added by adding files.

### 2.3 Statement parsing: is the library the problem? No. Should we write our own? Partly.
Measured on this machine (largest real file, 1,336 transactions, 451 KB .xls): reading the file takes about 0.2 s and
the full analysis (layout, rows, balance proof) about 0.15 s. Speed is not a problem, and a faster language cannot improve
accuracy: our accuracy comes from the arithmetic proof of the balance column and from the test suite, not from the library.
So rewriting the core in Rust now would cost months and add no accuracy.

What the search found (licences **read**): calamine (Rust, MIT, 2.5k stars) reads xlsx and xls fast and is a good optional
replacement for the spreadsheet reader if a profile ever shows a need; rust-csv (Unlicense) for text files; SheetJS
(Apache-2.0; our reader is a maintained fork) and ExcelJS (MIT) are the JavaScript options; pdf.js (Apache-2.0), pdfplumber
(MIT, Python), tabula-java (MIT), pdfminer.six (MIT), docling (MIT, heavy machine-learning table detector) for PDFs; Tesseract
and PaddleOCR and RapidOCR (all Apache-2.0) for scans; casparser (MIT) for mutual-fund CAS statements. No strong open-source
parser for Indian bank statements was found, so ours is ahead on proof and on the generator-based test suite.

Where accuracy can still improve (this is the real work):
1. **PDF statements** (the weakest area). Use text-with-position extraction (pdf.js or pdfplumber-style) and rebuild rows by
   position, then run the same balance proof. Compare the options on real PDFs from several banks before choosing. Docling can
   be a benchmark baseline but is heavy to bundle.
2. **More real files from more banks**, each added to the test set. This beats any library change.
3. **Header details** (account number, customer ID, branch, contact) read by label and value, with tests per bank.
4. **A parsing benchmark**: for every file type, a fixed set of real or realistic files, measuring exact-match of every row
   and of the balance proof. A candidate library or our own code is adopted only if it scores higher on this set.
5. If a speed need appears (very large files), put calamine behind the same interface and compare, still measured by the same
   benchmark. "Blaze" in the owner's message is not a tool I could identify: ask (question R2-3).

## 3. New features, specified

### 3.1 Help button, help icon and feedback form
- A Help item in the sidebar and a Help icon in the top bar. It opens the Help Centre (exists: `HelpCenter.tsx`) with: the
  guided walkthroughs (replay any of them), the questions and answers, and **a form** with a type (question, suggestion,
  improvement, error), a message, an optional screenshot the person chooses to attach, and the app version and screen (no
  financial data attached unless the person ticks a clear box).
- **Where it goes:** to us, and recorded on our side. Decision needed: where our side lives (question R2-5). Until then the
  form stores the message locally with a "waiting to send" mark and the person is told so honestly; nothing is sent without
  the person pressing Send. When a server exists, a signed request carries it.
- **Warren** (the assistant) can open the same form: the person says "I want to suggest something", Warren drafts the text, and
  the person confirms before sending.
- Security: size limits, no HTML, rate limit, the message is data not instructions, the attachment is checked by content.

### 3.2 The voice pill
- A rounded pill at the bottom centre of every screen. Idle: a microphone. Listening (Ctrl+Space, or the microphone): a
  neon-green waveform drawn from the live microphone level (Web Audio analyser, 60 frames a second, no library needed), and
  the words appearing as they are recognised. Enter sends; Esc cancels; speaking pauses (the VAD) end the phrase.
- The person always sees what was heard, can fix the text by typing, and then sees an **action preview** (3.3). Changes made
  by voice appear in the main area as they happen (the screen updates when the person approves each action).
- Ctrl+Space conflicts with the input-method switch on some Windows setups and with editors; the key must be changeable in
  Settings, and the pill always works by click.
- Works without a microphone, without voice models and offline; voice is always optional and the whole app works without it.

### 3.3 The action preview window (money actions)
One modal list of every pending action: for each, a plain sentence ("Add a bill: Electricity, about 1,800 a month, remind 3
days before"), its details, and Change, Accept, Reject. Buttons: Accept all, Reject all. Nothing runs until accepted. Money
actions (create, change or delete a transaction, move money, set an account value) always appear here, even if there is one,
and are written to the audit log. Non-money actions (open a screen, search, read aloud, set a reminder) may run with a single
tap.

### 3.4 Walkthroughs
Number and size, from how people take in new tasks (general findings from working-memory and goal-progress research, not
searched in this session, to be confirmed in our sessions): people hold about four chunks at once, so **at most five steps per
walkthrough**, one task each, ending in a visible result; a visible "step 2 of 5" progress and an early, small win keep
people going; a person should be able to stop and resume. First launch: the five requested, in this order, about 90 seconds
each, under eight minutes in total, skippable, remembered, all replayable from Help. The rest are offered later, one at a time,
when the person first opens that area, never all at once.

Draft step lists (field and button names are the real labels found in the app; the executing assistant must re-read each page
before building and correct anything that has changed):

1. **Set a budget** (Budgets). (1) "This is where you decide how much to spend in each area this month." Point: the page title.
   (2) Press **Add budget**. (3) Choose a **Category** (placeholder "Choose a category"). (4) Type the **Amount for the month**.
   (5) Save, and see the budget appear with its bar. Optional sixth: **Copy** last month's budgets.
2. **Add an account** (Accounts). (1) "Accounts are your bank accounts, cards and wallets." (2) Press the add button. (3) Choose
   the **Type** and **Bank or provider**. (4) **Name** it; **Last 4 digits** if you like. (5) **Balance on the start date** and
   **Start date** (with "If you add a statement, we work this out for you"). Save.
3. **Import a statement** (Import). (1) "Drop your statement here. We read it; we never change your bank." (2) Drop the file.
   (3) See the account it was matched to, the period and the number of rows. (4) If a row needs a decision, choose one of the
   options. (5) Press Import and see the confirmation with "adds up to the paisa".
4. **Categorise** (Categories and Transactions). (1) "Some payments have no category yet." (2) Open the **Needs a category** list.
   (3) Pick a category for the biggest payee. (4) See all matching payments change at once. (5) "Next time this payee comes in,
   it is filed for you."
5. **Set a reminder** (Bills). (1) "Never miss a bill." (2) Press the add button under **Add a bill or subscription**. (3) **Name**
   ("Netflix, Electricity, Rent"), **Usual amount**, **How often**, **Day of the month**. (4) Choose how many days before to be
   reminded. (5) Save and see it under **Coming up**.

Later walkthroughs (offered when the person first visits that area), roughly in order of value: 6 add a transaction by hand,
7 read the home screen, 8 set a savings goal, 9 split a transaction, 10 use Warren and voice, 11 see reports, 12 invite a family
member, 13 back up and export, 14 investments and net worth, 15 loans. Total about 15; the first five are the only ones
shown without being asked.

### 3.5 Account details read from statements, without duplicates
- Banks print more than the table: customer ID, name, address, branch, IFSC or MICR, the bank's contact number, email, account
  number (masked by the bank). Extract these by label and value from the area above the table (the same area bank detection
  now reads), classify each, and store them against the account.
- Storage: a new table (a new numbered migration, additive) of account details: account, field, value (encrypted with the
  existing field key), first seen, last seen, source statement. On each new statement for the same account: compare; if a
  value is the same, only "last seen" moves; if it changed, store the new value and keep the old as history; nothing is
  duplicated. Display masked; "show" requires a deliberate tap. Deleted with the account.
- Privacy: customer IDs and phone numbers are personal data. They stay on the computer, are encrypted at rest, are never
  sent in feedback, and are never given to a model or the cloud unless the person has turned cloud on and a clear notice
  says so.

## 4. Family accounts (decision 20)
The product already has households, roles and per-account visibility. Extend, do not replace: the **head** creates an
invitation link; a member who accepts chooses which of their accounts the head can see (private, or shared with the
household); on the same computer or on the same network a head may help a member set up, and the member sees exactly what
was done. Nothing is sent to a server in the local product. Each action by a head on behalf of a member is in the audit log.

## 5. Licensing and subscriptions (decision 26), designed so no choice is locked in
- **Testing phase:** the licence is bundled per named person with a long expiry; testers never see a prompt. Done.
- **Later:** the licence file gains `expiresAt` and `seats` (additive; the signature check stays). The app reads the expiry
  offline and warns before it ends; renewal is a new licence file fetched when the person is online and signed in on the
  website, or applied automatically by the app if the owner chooses an online check. A grace period avoids locking someone out
  by mistake. Family plan: up to 4 seats including the head, then per user. Cloud tier: the server enforces access, which is the
  only protection that cannot be copied.
- **Code theft:** a locally installed program cannot be made impossible to copy; the engine is minified, files are
  integrity-checked and the licence is signed, which stops casual copying and tampering. Real protection for the paid
  product is the licence plus, for the cloud tier, running the server side ourselves. The repository stays private.
- **Key rotation** (still the last step before a public release) invalidates issued licences; plan it before the first
  customer licence is issued, not after.

## 6. Automation catalogue (decision 19): effort saved, value, difficulty, risk
Scores 1 to 5 (5 = most). "Effort saved" is the steps and thinking the person no longer does. Order shown is the order I
recommend building.

| # | Automation | Effort saved | Value | Difficulty | Risk | Status |
|---|---|---|---|---|---|---|
| 1 | Match each statement to its account without being asked | 5 | 5 | 3 | Low | Plan S1 to S3 |
| 2 | Work out the opening balance from the statement | 5 | 5 | 1 | Low | Done |
| 3 | Check columns, signs and arithmetic in the backend, no manual column step | 5 | 5 | 2 | Low | Mostly done; S1 |
| 4 | Fix unreadable rows by a choice, not by editing the file | 4 | 5 | 2 | Low | Done |
| 5 | Categorise known payees, learn from corrections | 5 | 5 | 2 | Low | Done; widen merchants |
| 6 | Remind a few days before a bill, found from repeated payments | 4 | 5 | 1 | Low | Parts exist (bills, recurring); finish |
| 7 | Offer to add a subscription when a payment repeats | 4 | 4 | 1 | Low | Exists (recurring.detect); surface it |
| 8 | Suggest next month's budget from the last three months | 4 | 5 | 2 | Low | Copy exists; add the suggestion |
| 9 | Record account details from the statement, no duplicates | 3 | 4 | 2 | Medium (personal data) | Plan 3.5 |
| 10 | Notice a missing month of statements and say so | 3 | 4 | 1 | Low | Continuity exists; surface it |
| 11 | Pair transfers between own accounts (confirm first) | 3 | 4 | 2 | Medium | Matching exists; confirm gate open |
| 12 | Spot duplicates and refunds | 3 | 4 | 2 | Low | Exists |
| 13 | Watch the Downloads folder and offer to import a new statement file | 5 | 5 | 3 | Medium (folder permission) | New; ask permission, never automatic |
| 14 | Weekly "done for you" receipt with undo | 3 | 4 | 2 | Low | New |
| 15 | Voice: set a reminder, add a bill, open a screen | 4 | 5 | 4 | Medium | Plan S12 to S16 |
| 16 | Early warning when spending in an area passes the usual | 3 | 4 | 3 | Low | Insights exist; add the alert |
| 17 | Remind to back up | 2 | 3 | 1 | Low | New |
| 18 | Rename messy merchant names | 2 | 3 | 2 | Low | Exists in part |
| 19 | Tax and document reminders | 3 | 3 | 3 | High (needs CA sign-off) | Later |
| 20 | Anything that moves or changes money | n/a | n/a | n/a | **Never automatic** | Excluded by rule |

Best first batch (low effort, high value, low risk): 6, 7, 8, 10, 14, then 1 to 3 as part of the setup rewrite, then 13.

## 7. Evidence for non-technical users (carried from V5, plus what this round added)
Peer-reviewed work (Medhi, Sagar and Toyama 2007; Medhi et al., CHI 2009 and ACM ToCHI) supports pictures plus voice, one
step at a time, and help at the moment of the task. The India rural survey reporting fear of fraud as the top barrier is a
press summary (secondary). No study of "can read but low technical confidence" users was found; our own sessions with the
eight first-time users are the test. Each principle stays a hypothesis until a session confirms it.

## 8. Licence register additions (to `docs/third-party/LICENCES.md` when used)
Silero VAD (MIT), sherpa-onnx (Apache-2.0), onnxruntime (MIT), Moonshine streaming (MIT), Whisper large-v3-turbo (MIT) or
large-v3 (Apache-2.0), IndicConformer 600M (MIT), Kokoro-82M (Apache-2.0), Indic Parler-TTS (Apache-2.0), Laya (Apache-2.0),
DeepOpen (Apache-2.0), plus any backbone chosen by the experiment. Each entry records the exact version, URL, the licence
text read, and the date. Excluded list: Fish Audio weights, F5-TTS weights, MMS, Seamless, PyMuPDF, IndicF5 (until cleared),
Piper current repo (GPL), TEN VAD (until its extra conditions are cleared).

## 9. Revised steps for the executing assistant (Haiku 5.5)
All rules in PLAN-V5 section 9.0 to 9.2 still apply. These steps replace or add to V5's S1 to S20. Each ends with: tests
written and run, the real-statement check, the security checks, an attempt to break it, a click-through in the browser at
1366x768 (`node tools/dev-browser.mjs`), a commit and push, and an honest note of what was not verified.

**R0. Parsing benchmark first (before changing any parser).** Build `packages/core/test/benchmarks`: a manifest of statement
files (the owner's real ones are NOT committed; use generated ones plus any anonymised files the owner provides) with the
expected rows, and a script that reports exact-match per row and the balance proof for each reader. Run it on the current
code. Record the baseline in `audit_reports/PARSING-BENCHMARK.md`. Do not replace any library until a candidate beats this
baseline on this set. Candidates to try, only if a gap appears: calamine behind the same interface; for PDFs, pdf.js
position-based row building versus a pdfplumber-style approach versus docling as a reference.

**R1. Statement intake with account details (S1 and S2 plus 3.5).** Do S1 and S2 from V5, and extend intake to return the
printed details by label and value. Add the additive migration for account details with the compare-and-update rule: same
value, no change except "last seen"; changed value, new current value and the old kept as history; never a duplicate row.
Tests: the same statement twice leaves one row per field; a changed phone number updates and keeps history; two statements
of one account merge, two accounts stay separate; values are encrypted in the database (read the raw column in a test and
confirm it is not plain text); none of it appears in logs or errors.

**R2. Setup rewrite (S3 to S9 plus the preview panel).** Multi-file step with the per-file list under the box, account
mapping, per-account preview numbers, no manual column step, "Needs a look" inline, warning above 10 files, 50 MB per file.
Make the preview panel wider (about 45% of the width on laptops, minimum 520 px) and real per step. Merge steps 4 and 5.
Fix the hidden bottom line on laptop screens (test 1366x768, 1280x720, 1536x864, zoom 125% and 150%). Public-domain
quotes only (150 or more, each source verified; leave out any that cannot be verified). Skippable launch animation.

**R3. Help, feedback and Warren suggestions (3.1).** Build the Help item, top-bar icon, Help Centre sections, the form, and
local storage with an honest "waiting to send" state. Add the Warren action "send a suggestion" through the action catalogue
with a confirm card. Tests: form validation, size limits, no HTML injection, rate limit, a viewer role can send feedback but
cannot change data, nothing is sent without the person pressing Send, the Warren path needs the confirm.

**R4. Walkthrough engine and the first five walkthroughs (S10, S11 with 3.4).** Build the engine, then the five, each at
most five steps, each completing only on the real event. Offered once at first launch, remembered, replayable from Help.
Narration: pre-rendered audio per fixed sentence (R7 supplies the voice); text-only when voice is off or missing.

**R5. Voice pill and input (S12 with 3.2).** The pill, the waveform from the live microphone level, live transcript, Ctrl+Space
(configurable), Enter, Esc, the VAD, local recognition. Tests: a recorded phrase set per language with the 95% bar; no network
call during recognition (assert in a test); denied permission handled; the pill works with the microphone absent.

**R6. Action preview and the intent layer (S13, 3.3).** Rule-based intent reader first, then the preview window with per-item
and all-at-once controls, then the decision-model experiment (2.1) with a labelled set of at least 300 phrases per language
across the action list plus "none of these", a held-out split fixed before training, and a report with confusion matrices.
Adopt a model only if it beats the rules on the held-out set, reaches 98% or better there, and says "not sure" instead of
guessing. Safety tests: injected text in narrations never becomes a command; only closed-list actions run; money actions
always reach the preview; the audit log records them.

**R7. Voices.** Choose, after listening tests with native speakers: Kokoro (English) and Indic Parler-TTS (Indian languages),
with a voice description for "reassuring yet energetic", male, female or both. Pre-render the fixed sentences at build time;
use the local engine only for variable text. Log each model in the register after reading its page. Do not use IndicF5 or
any model with a non-commercial lineage.

**R8. Atomic-step inventory (S14) and simplification (S15).** As V5. The owner reviews the inventory before any screen changes.

**R9. Recipes and the automation batch (S16 plus catalogue 6).** Build items 6, 7, 8, 10 and 14 of the catalogue first, then
the recipe store and the plain-words list. Reminders by voice and by ready-made sentence.

**R10. Family and invitations (4).** Extend household roles with the invite link and the member's choice of what the head
sees. Tests: tenancy (no household reaches another), a member's private accounts stay private until shared, a head's actions
on behalf of a member are logged.

**R11. Languages (V4 section 1).** After R4 to R7, so walkthrough and voice text are translatable from the start. Hindi and
Marathi first, then the other major languages state by state; each language ships only after native review and its voice
bar.

**R12. Licence design (5).** Add `expiresAt` and `seats` to the licence format (additive, signature unchanged), the expiry
warning and grace period in the shell, and tests with signed fixtures. Do not build the website or payments; that is a later
decision.

**R13. Security, accuracy and release candidate (S19, S20).** Full review against V5 9.2, the parsing benchmark again, every
test suite, a browser click-through of every changed screen, an installer built with `--no-publish`. The owner decides
whether to publish.

## 10. Questions still needing the owner (round 2; defaults in brackets)

R2-1. The first five walkthroughs are fixed. May the rest be offered one at a time when a person first opens that area, never
all at once? [yes]
R2-2. First-launch tour length: all five in one sitting (about eight minutes), or one at a time on separate days? [one sitting,
skippable, resumable]
R2-3. What did you mean by "blaze" for the faster language? [I could not identify it; Rust or Zig are the usual choices, but
measurement shows speed is not the issue]
R2-4. May I treat accuracy on files as the main goal and keep the reader in TypeScript unless the benchmark shows a gap? [yes]
R2-5. Where do feedback messages go ("sent directly to us")? Options: your email; a small server you run; a hosted form
service. A server or hosted service is a running cost and an outside party. [a small server you run, later; until then stored
locally and clearly marked as not yet sent]
R2-6. May feedback include a screenshot or app version only if the person ticks a box? [yes, never financial data unless
ticked]
R2-7. The recording of bank contact numbers, customer IDs and branch details is personal data. Confirm: encrypted on the
computer, masked on screen, never sent anywhere or given to a model unless cloud is on and the person is told. [yes]
R2-8. Ctrl+Space can clash with the Windows input-method switch (common for Hindi and Marathi keyboards). Default to Ctrl+Space
as asked, with a Settings option to change it? [yes]
R2-9. Is the voice pill shown for everyone, or only after the person turns voice on at first launch? [only after turning voice
on; a small microphone button otherwise]
R2-10. For cloud AI (decision 13): bring-your-own-key only (the person pastes their own key; we never see it), or also keys we
provide? [bring your own key only, stored encrypted on the computer]
R2-11. Voice choice: which voice types do you want available first, and should the same voice speak every language? [one
reassuring voice per language, male and female options, chosen after listening tests]
R2-12. Folder watching (catalogue item 13): may the desktop app ask once for permission to watch the Downloads folder and offer
to import new statements? It never imports without a tap. [yes, off by default, one permission prompt]
R2-13. Family: may a head see a member's balances only for accounts the member shares, and see "who set what" in a log? [yes]
R2-14. Which Indian languages after Hindi and Marathi, and in what order? [Bengali, Tamil, Telugu, Gujarati, Kannada,
Malayalam, Punjabi, Odia, Assamese, Urdu]
R2-15. Test sessions: where, and may I prepare a consent sheet (recording, what is kept, right to stop)? [yes, written consent
before any session; no recordings without it]
R2-16. The licence: should testers get a 1-year licence, so the expiry path is exercised before real customers? [yes]
R2-17. Is Hindi review by a native speaker who understands money available in your circle? [please say who]
R2-18. Anything you want built before setup rewrite begins? [no; start with R0 and R1, then R2]


> **Update 29/10/2026:** the owner answered section 10 (all defaults accepted, with overrides). See `audit_reports/DECISIONS-2026-10-29.md`. Licence register: `docs/third-party/LICENCES.md`.
