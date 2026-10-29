# Plan v5: setup, guided walkthroughs, voice control and automation for non-technical people

Written 2026-10-29. Supersedes the ordering in PLAN-V4 where they overlap (V4 keeps the language and voice research).
Nothing here is built yet. Section 9 is the instruction set for the executing assistant (Haiku 5.5). Section 10 is the list of
questions the owner must answer before the steps that depend on them begin.

## 0. Rules that apply to every step

1. **Commercially free, no exceptions.** Everything we build or bundle must be free to use, sell and bundle, with no fee and no
   revenue condition.
   - Allowed: MIT, Apache-2.0, BSD, ISC, CC0, CC-BY (attribution kept), SIL OFL fonts, public domain, and what we write ourselves.
   - Not allowed: GPL and AGPL (they would force the product's source open), CC-BY-NC and any "non-commercial" or
     "research only" licence, CC-BY-SA for anything we ship inside the product, paid or metered cloud APIs, and any model whose
     licence we have not read on its own page.
   - Every dependency, model, font, icon set, voice and quote goes into a licence register (`docs/third-party/LICENCES.md`) with
     its licence, version, URL and the date it was read. A thing not in the register is not shipped.
2. **Accuracy first.** Nothing that touches money is guessed. Numbers, dates and balances stay in plain, tested code. A model may
   choose among options; it may never produce an amount. Below its confidence threshold a model says "not sure" and asks.
3. **No shortcuts.** "No errors" means the function is built properly and its logic is robust. It never means a feature was
   removed, hidden or faked to make a test pass. If something cannot be built to that standard, stop and report why.
4. **Voice and automation never move money.** They may open screens, search, read, draft and set reminders. Anything that
   changes balances, deletes data or sends data out is shown on screen and needs a deliberate tap.
5. **Local first.** Audio, statements and household data stay on the computer. No cloud service is called unless the owner has
   chosen it and the person has agreed on screen.
6. **Every automation can be seen, edited, paused and undone** in plain words by the person who benefits from it.

## 1. The evidence on people with low technical literacy

What was checked (search results read during this session; full papers were not all read):

| Finding | Source and strength |
|---|---|
| Text-free interfaces (pictures plus voice) were preferred by illiterate and semi-literate users over text interfaces, and let people finish tasks without outside help. Needs also included a consistent help feature. | Medhi, Sagar and Toyama, "Text-Free User Interfaces for Illiterate and Semiliterate Users", Information Technologies and International Development 4(1), 2007. Peer reviewed. Small ethnographic study in Bangalore. |
| In a 58-person banking study in India, a spoken-dialogue interface was faster and needed less help; a graphical interface had the highest task completion. Text interfaces were unusable for first-time low-literacy users and error-prone for literate but novice users. | Medhi et al., CHI 2009, and the later ACM ToCHI article. Peer reviewed. Sample is small and mostly low-literacy, not "low-tech but literate". |
| Fear of fraud was the top barrier to digital finance in a rural India survey (35%), ahead of poor connectivity (30%) and low digital literacy (25%). People learn mostly through WhatsApp forwards and family, not official campaigns. | FindiBANKIT Rural Digitisation Survey 2024-25 as reported in a press summary. Secondary; the original report was not read. |
| Higher digital literacy goes with more trust and less fear of transaction errors; localised guidance and trust-building are repeatedly named as gaps. | A rural Tamil Nadu study and grey literature found through search. Weak to moderate. |
| Product tours can overload new people, who often hunt for the skip button; help offered when someone is trying to do the thing works better than a tour at the start. | Practitioner essays only. No controlled study was found. Treated as a hypothesis to test in our own usability sessions. |

What this means for the product (design principles derived from the evidence, to be tested with real people):
1. **Picture, voice and short words together** for the key tasks; never text alone.
2. **Help at the moment of the task**, one step at a time, not a tour at the start.
3. **Fear is the main barrier.** Show what the app will and will not do ("This only reads your statement. It cannot move money.")
   at the point of fear, in plain words.
4. **Do it for them, then let them check.** Prefer "we set this up; here it is" over "fill in this form".
5. **Always a way back**: undo, and a visible "ask someone to help" path (a trusted-helper mode, see 7.5).
6. **Test with real people.** The evidence is thin for our exact audience. Every principle is a hypothesis until a usability
   session with first-time, low-technical-literacy users confirms it.

## 2. The owner's setup requirements, restated as testable requirements

| # | Requirement from the owner | Testable form |
|---|---|---|
| 2.1 | Step 3 accepts as many statements as the person wants | Upload 10 mixed files at once (xlsx, xls, csv, pdf where supported); all appear in a list below the box; none is lost; the limit, if any, is stated |
| 2.2 | Each statement is mapped to its account automatically, shown under the box so the person can see it was done right | Under every file: bank, account type, account number ending (masked), period, number of rows, and a status (Read OK, Needs a look, Cannot read). The person is never asked to point at columns |
| 2.3 | Several statements for the same account are grouped under one account | Two files with the same account number end up under one account row; their periods are shown and gaps or overlaps are named |
| 2.4 | Column checking happens in the backend, with no manual step | Layout and amount-sign detection run on the server, for every file, with the arithmetic proof. The columns screen appears only when a file fails, as "Needs a look" |
| 2.5 | The preview side shows real numbers per account | For each account: opening balance, closing balance, total in, total out, row count, period, and the last few transactions, all computed from the files |
| 2.6 | The bottom line is not hidden on laptop screens | At 1366x768, 1280x720 and 1536x864, and at 125% and 150% scaling, every line of the page can be reached by scrolling; checked by an automated browser test with screenshots |
| 2.7 | Merge steps 4 and 5; drop "what would you like to keep track of" | One combined step; saved progress from the old six-step flow still loads |
| 2.8 | The preview on each step is a real preview of the product | Choosing "keep it simple" shows the simple layout; choosing a theme shows that theme; choosing goals shows those goals; each preview renders the real components with sample data, not an edited picture |
| 2.9 | More quotes, no repeats | At least 150 quotes; a person never sees the same one twice until all are shown; each quote's source is verified and its licence cleared (see question 14) |
| 2.10 | The last step shows a "getting ready to launch" animation | A short animation (under 6 seconds, skippable), which respects the system "reduce motion" setting |
| 2.11 | The checklist at the top leads to a guided walkthrough | "Set a budget" opens the Budgets page and walks the person through it (see 3) |

## 3. Guided walkthroughs with a voice

Behaviour:
- A small box next to the next button to press, a soft highlight on that button, and a spoken sentence. The walkthrough waits for
  the person to actually press it. When they do, it moves to the next step. It never presses anything for them.
- The person can pause, repeat the sentence, skip, or turn the voice off, at any time. Closing it loses nothing.
- Each walkthrough is data (a list of steps with the element to point at, the sentence, and the event that completes the step),
  not code, so every language and every new walkthrough is the same engine.
- Narration is spoken by a voice that is free to use and sell (section 8). Preferred: sentences are rendered to audio files at
  build time and shipped, so nothing runs on the person's computer except playback; a local text-to-speech engine is the
  fallback for text the app writes at run time (names, amounts).
- Walkthroughs to build first: set a budget, add an account, import a statement, categorise a payee, set a reminder.

Safety: a walkthrough only points. It cannot press, type or submit.

## 4. Voice commands and the decision model

Pipeline: microphone (push to talk) -> speech to text on the computer -> **intent reader** (rules first) -> **decision model**
only when the rules are not sure -> **action catalogue** (the same list the typed assistant uses, about 60 actions today in
`apps/api/src/actions/catalog.ts`) -> a plain confirmation card showing exactly what will happen -> the person taps Confirm ->
result shown and optionally spoken.

Example: "Set an alert for the electricity bill, remind me three days before." becomes
`reminder.create { subject: electricity bill, daysBefore: 3 }`, shown as "Remind you 3 days before the electricity bill
(due on the 14th)", with Confirm and Change.

Rules:
1. **The model only chooses.** It picks one action from a closed list (or "none of these"), and fills slots from fixed lists.
   Free text never becomes a command. Text from bank statements or merchants is never given to the model as instructions
   (prompt injection through a narration like "ignore previous instructions" must be impossible by construction).
2. **Numbers, dates and names are read by code**, then shown back for confirmation.
3. **Confidence gates:** below the threshold the app asks a clarifying question or shows the options. It never guesses.
4. **Candidate model: Laya** (Apache-2.0 on its model page; about 421M parameters; needs fine-tuning; weak beyond about 20 options).
   It is a candidate, not a decision: step 13 runs a measured experiment against plain rules and adopts it only if it wins
   on accuracy and fits in memory on a normal laptop. JEV is a hosted API and is excluded by rule 5 and rule 1.
5. Speech to text candidates: Whisper-class models (MIT, reported) and AI4Bharat Indic models (licences per checkpoint must be
   read). Languages are enabled one at a time, each only after its measured word error rate on our own command phrases passes
   a bar set before testing (see question 16).

## 5. The atomic-step inventory and the "should this be on screen?" test

Method (step 14 produces the inventory; this is the method it must follow):
1. List every screen, button, field, toggle and menu in the app (from routes, pages and forms in `apps/web/src`), and every
   action in the catalogue. One row per smallest step a person does, for example "choose the due date of a reminder".
2. For each row, answer five questions, in writing:
   - Can the app work this out without asking? (from the statement, the date, earlier choices, the household)
   - If yes, what does it do automatically and how does the person **see** what it did?
   - Can a person **change** it afterwards, and where? (If not, the answer to "remove the UI" is no.)
   - How often is it changed? (If rarely, move it behind an "Adjust" link; if never, remove the control but keep the rule visible.)
   - What goes wrong if the automation is wrong, and how is that caught? (money-affecting means never silent)
3. Decide per row: **Automate and hide** (only if visible result + easy edit), **Automate and show** (default filled, easy edit),
   **Ask** (the app cannot know), or **Keep as is**. No control is removed unless its edit path exists elsewhere and has a test.
4. The result is a table in `audit_reports/ATOMIC-STEPS.md` that the owner reviews before any screen is changed.

Starting seeds already known from the catalogue: create account, set an account's value, record a transaction, split a
transaction, apply rules, create a category, tag or merchant, create a rule from a payee, set a budget, move or copy a budget,
create a goal and add to it, create a recurring item, mark a bill paid or skip it, confirm a transfer, set a price, record a
trade. Many of these have defaults the app already knows (category from the payee, budget from past months, recurring from
repeats, transfer matches, price date), which is where automation pays most.

## 6. Automation that a non-technical person can live with

Principles:
1. **Autopilot with a receipt.** The app does the routine thing (categorise, match a transfer, remind before a bill) and shows a
   plain "Done for you" list the person can glance at weekly: what was done, with a one-tap Undo.
2. **Recipes in plain words, not workflows.** The person never sees triggers, conditions or nodes. They see sentences such as
   "Remind me 3 days before the electricity bill", "Tell me if I spend more than I usually do on food", "Move 10% of my salary to
   savings each month" (that last one is a suggestion only; moving money is never automatic). Recipes are created by voice, by
   choosing a ready-made sentence, or by accepting a suggestion the app makes after it notices a pattern.
3. **Safe by default, powerful if asked.** Defaults are on for reminders and notices; anything that could surprise ("auto-mark bill
   paid") is off until the person turns it on and sees an example.
4. **One place to see them all** ("What the app is doing for you") with on, off and delete. Words only; no jargon, no tables.
5. **Trusted-helper mode.** A family member can sit with the person and set things up; the person sees what was set. (An
   outsider cannot, and nothing leaves the computer.)
6. **No spreadsheets, no formulas, no files** in any path a beginner meets. Import is "drop your statement here".
7. **Plain language at 6th-grade reading level in every language**, tested by reading each screen aloud to a person.
8. **Explain the fear before it appears**: next to anything that touches a statement, one line: what the app reads, what it never does.
9. Workflow engines are not shown to people. Internally, recipes are stored as simple rules (trigger, filter, action) in the
   database and run by the existing job runner; no third-party workflow product is bundled.

## 7. Delivery order

1. Setup (section 2) -> 2. Walkthrough engine and the budget walkthrough (3) -> 3. Voice input and the confirm card (4) ->
4. Atomic inventory and decisions (5) -> 5. Recipes and "Done for you" (6) -> 6. Decision-model experiment -> 7. Languages
(PLAN-V4) -> 8. Usability sessions with real people throughout, not at the end.

## 8. Licence register for candidates (verified or not)

| Item | Licence | Status | Note |
|---|---|---|---|
| Laya (English) | Apache-2.0 | Read on its model page (verified) | Multilingual checkpoint is a different base model; read its card separately |
| IndicTrans2 weights | MIT | Read in its paper and Hugging Face tags (verified) | Training data is mixed CC0 and CC-BY-4.0; keep attribution; used at build time only |
| Whisper family | MIT | Reported by secondary sources; read OpenAI's repository LICENCE before use | Offline; Indian-language accuracy must be measured |
| Kokoro TTS | Apache-2.0 | Reported by secondary sources; read its repository and each voice's licence before use | Indian-language coverage unknown |
| Piper TTS | MIT (archived repo) or GPL-3.0 (current repo), sources disagree | **Excluded until read from the repository.** If GPL, it is not allowed | |
| Fish Audio weights | CC-BY-NC-SA-4.0 | **Excluded.** Non-commercial | A paid licence exists but is a cost |
| AI4Bharat speech models | Unknown per checkpoint | Read each model card before use | |
| JEV | Hosted API | **Excluded** | Sends text out; usage fees |
| Quotes | Varies | Use public-domain text, our own lines, or short attributed quotes whose use we have cleared; see question 14 | |
| Icons, fonts | Varies | Allowed only if MIT, Apache, OFL or CC0 | Noto fonts are OFL |

## 9. Instructions for the executing assistant (Haiku 5.5)

### 9.0 Rules for every step (read before starting; repeat in your head at every step)

- Work on branch `accuracy-import-gate`. Run `git status` first. Commit after every step with a clear message and the
  Co-Authored-By line. Push after every commit. Never push to `main`.
- Read the files named in the step completely before changing anything. Read `CLAUDE.md`-style notes in `audit_reports/CONTINUATION-PROMPT.md`.
- Never write a regular expression with backslashes through a shell heredoc or `node -e`. Use the editor tool, and scan edited
  files for control characters.
- Never remove a feature to make a test pass. If you cannot make something correct, stop and write down why.
- For every step, do all of: (a) build it, (b) write the tests named in the step, (c) run core, API, web and desktop checks
  (`audit_reports/CONTINUATION-PROMPT.md` lists the commands), (d) run the real-statement check described in 9.1, (e) run the
  security and privacy checks in 9.2, (f) try to break it on purpose (the "break it" list in the step), (g) write what you
  verified and what you did NOT verify in the commit message, (h) open the app in the browser (`node tools/dev-browser.mjs`)
  and click through the change at 1366x768, and describe what you saw.
- Do not claim done unless a test or a run shows it. Report honestly.
- Do not add any dependency, model, font or voice without adding it to `docs/third-party/LICENCES.md` after reading its
  licence on its own page. If the licence is not MIT, Apache-2.0, BSD, ISC, CC0, CC-BY, or OFL, do not use it.
- Stop and ask the owner when a step says "ask". Do not decide owner questions yourself.

### 9.1 The real-statement check (run it after any change to import, setup or categorisation)

Run the owner's statement files through the analyzer using a throwaway script (do not commit the script or the files): all must
read with zero issues; those that verified before must still verify. Print counts only, never narrations or names.

### 9.2 Security and privacy checks (run for every step that touches data, audio, models or automation)

1. No audio, statement text or amount leaves the computer. Search the code for network calls added by the step.
2. No new route skips `requireAuth` or `requireWriter`; a viewer cannot cause a write; another household's data is unreachable
   (extend `test/tenancy-settings.test.ts` style tests when a route is added).
3. Untrusted text (narrations, payees, file names, spreadsheet cells) is never executed, never used as a command, never put into
   a model prompt as an instruction, and is escaped when displayed.
4. Uploaded files: size limit, type check by content not name, no path traversal in names, nothing executed.
5. Anything money-affecting needs an explicit confirm and is written to the audit log.
6. Secrets and keys are never logged or committed.

### 9.3 The steps

**Step S0. Baseline.** Goal: know the starting state. Do: run all checks; list failures; do nothing else. Done when: a table of
test counts is in the commit message. Break it: none.

**Step S1. Backend statement intake (many files, no manual columns).**
Files to read: `apps/api/src/routes/importing.ts`, `apps/api/src/routes/staging.ts`, `apps/api/src/spreadsheet.ts`,
`packages/core/src/import/analyze.ts`, `gate.ts`, `continuity.ts`.
Build: a new route `POST /api/import/intake` that takes several files (multipart), and for each file returns: filename, file
kind, detected bank (name list is for labelling only, never for reading the layout), detected account type, the account number
ending if printed (masked, last 4 characters only), period, row count, opening and closing balance, `proof` (verified,
unverified or broken from `gateStatement`), the layout the reader inferred, the row issues with their options, and a stable
`fileId`. Nothing is written to the database. Keep the parsed table server-side in a short-lived store keyed by `fileId`
(15 minutes, per household, deleted on commit or expiry) so the browser does not re-upload.
Tests: 10 mixed files in one request; one corrupt file returns "cannot read" for that file only; a 200 MB file is refused with a
message; a file named `../../x.xlsx` is handled safely; another household cannot read a `fileId`.
Break it: zero files; 1000 files (reject above a stated limit); duplicate files; same file twice; password-protected file.
Done when: all tests pass and the real-statement check passes.

**Step S2. Account matching and grouping.**
Build: a pure function in core `matchStatementsToAccounts(statements, existingAccounts)` that groups statements by (bank,
account number ending, account type) and proposes either an existing account or a new one. Two statements with the same ending
and bank are one account. Statements with no account number are grouped by bank and type and flagged "please check".
Never merge two accounts on bank alone when endings differ. Continuity between statements of one account is computed with
`statementContinuity`.
Tests: 15 real ICICI files collapse to one account; two different endings stay two accounts; unknown bank stays unlabelled; a
credit card statement is not merged with a savings account.
Break it: endings that collide by chance across banks; endings missing in some files of an account.

**Step S3. Setup step 3 rewrite (multi-upload, list, per-account preview).**
Files to read: `apps/web/src/pages/Onboarding.tsx`, `apps/web/src/components/RowIssues.tsx`.
Build: drop zone accepting many files; under it a list, one row per file, with bank, type, ending, period, rows, status chip,
and a remove button; grouped by account; per account a card with opening and closing balance, totals and the last five
transactions. A file that needs a look expands inline with the row-issue choices; a file that cannot be read says why and
what to do. No columns screen unless the person opens "Adjust" for a file. Everything is computed by S1 and S2. The final
"Create account and import" commits all files through `POST /api/import/commit` per account after the gate, in one go,
with a clear result per file.
Tests: component tests for the list and the states; a browser test at 1366x768 uploading 3 files; a test that a refused file
does not block the others; a test that nothing is written before the final button.
Break it: remove a file mid-way; upload while another upload is running; upload the same file twice.

**Step S4. Setup layout on laptop screens.**
Find why the last line is hidden (`lg:h-dvh lg:overflow-hidden` on the page and fixed heights in the two panels). Fix so that the
page scrolls normally when content is taller than the window, and the footer text is always reachable.
Tests: browser tests at 1366x768, 1280x720, 1536x864 and with the browser zoom at 125% and 150%; a screenshot check that
the bottom line is visible after scrolling; no horizontal scroll at 360px width.

**Step S5. Merge steps 4 and 5.** Read the step definitions and `saveSetup`. Combine "what to track" and the following step into
one, remove the "what to keep track of" question, keep the data the old step saved if it still has a use, and migrate saved
progress so someone mid-setup on the old flow does not lose choices. Tests: old saved state loads; step count and progress
bar are correct; every answer still reaches the profile.

**Step S6. Real previews per step.** The right-hand panel renders the real home components with sample data, driven by the
choices made so far: simple vs full mode, theme, goals, update style, accounts. Choosing "keep it simple" must change the
preview to the simple layout. Once statements are imported, the preview uses the person's real numbers. Tests: a test per
choice that the preview component receives the matching props; a browser test that toggling simple changes visible elements.

**Step S7. Quotes.** Build the rotation: at least 150 quotes in a data file with author, source, year and licence note; a person
sees each once before any repeats (store the seen list in local storage; fall back if unavailable). Source rules: public-domain
works, short attributed quotes whose use is cleared (ask, question 14), or lines we write. Verify every quote's wording and
attribution against a primary source; leave out any you cannot verify. Tests: no repeat within a cycle; every record has a
verified source; none is empty.

**Step S8. Launch animation.** A short, skippable animation on the last step. Respect `prefers-reduced-motion` (show a still
state instead). Accessible: announced to screen readers, no flashing above three times per second. Tests: reduced-motion test;
the animation never blocks the final button.

**Step S9. Checklist to walkthrough.** Each item in the six-item list links to its walkthrough (S10) and shows done or not done
from real data (a budget exists, an account exists). Tests: item state follows data.

**Step S10. Walkthrough engine.** Build a small engine: a step list (target element selector via a `data-tour` attribute,
text, optional audio file, completion event), a spotlight and tooltip with focus management and keyboard support, pause,
repeat, skip, resume where left off, and a rule that it only observes and never clicks. Steps are data files per walkthrough
and per language. Tests: a step completes only on the real event; the target missing shows a safe fallback message, never a
crash; keyboard-only and screen-reader use work; a walkthrough cannot submit a form.

**Step S11. Budget walkthrough and narration.** Write the budget walkthrough (click Add budget, choose a category, type an
amount, save) in plain words, each step one short sentence. Narration: choose the voice and approach only after the owner
answers questions 9 to 12 and the licence register entry exists. Pre-render audio files if allowed; otherwise use the local
engine. Tests: every step has text, and audio where the voice is on; the walkthrough completes on a fresh household.

**Step S12. Voice input (push to talk, local).** Add the microphone button and the permission flow in the desktop shell and the
browser. Run speech to text locally with the model chosen under question 10. Show the recognised text for the person to
confirm or fix. Tests: a recorded test set of command phrases per enabled language with a stated word-error-rate bar
(question 16); no network call during recognition (assert in a test); permission denied is handled with a clear message.

**Step S13. Intent layer, decision model experiment, confirm card.** First build the rule-based intent reader for the
action list, then the confirm card. Then run the Laya experiment: build a labelled set of at least 300 command phrases per
language across the action list plus "none of these", fine-tune on part, measure on the rest against the rules. Adopt only if
it is more accurate and fits in memory and time on a typical laptop; otherwise record the result and keep the rules. Safety
tests: prompt-injection phrases in narrations never reach the model as instructions; every executed action came from the closed
list; money actions always require the confirm tap; the audit log records them.

**Step S14. Atomic-step inventory.** Produce `audit_reports/ATOMIC-STEPS.md` using the method in section 5, for every page and
every action. Stop and ask the owner to review before S15. No screen is changed in this step.

**Step S15. Simplify the screens from the reviewed inventory.** Only rows the owner approved. For each removed control, first
build and test its replacement path (the automation and its edit path), keep the old control behind "Adjust" for one release,
then remove. Tests: every automated value is visible and editable; undo works; nothing money-affecting became silent.

**Step S16. Recipes and "Done for you".** Build the recipe store (a simple rule: trigger, filter, action, with a plain-words
sentence), the job runner hook, the plain-words list screen with on, off, delete, and the weekly "Done for you" receipt with
Undo. Voice and ready-made sentences create recipes through the confirm card. Tests: a reminder recipe fires on the right day;
it is visible and editable; turning it off stops it; recipes never write money.

**Step S17. Low-technical-literacy mode and usability sessions.** Polish simple mode: larger text, icons with words, voice on
by default offer, help always visible, no jargon. Write a usability test script (tasks: import a statement, set a budget,
set a reminder by voice) and run it with real first-time users (owner arranges, question 18). Fix what they struggle with.
Record time on task, help requested and errors.

**Step S18. Languages.** Follow PLAN-V4 section 1 after S10 to S13, so walkthrough and voice text are translatable from the
start.

**Step S19. Security and privacy review.** Walk through 9.2 for the whole of S1 to S18. Add tests for anything not covered.
Write `docs/SECURITY-REVIEW.md` with what was checked and what was not.

**Step S20. Final accuracy and release candidate.** Run every check, the real-statement check, and the browser click-through of
every changed screen at 1366x768. Build the installer with `--no-publish`. Do not publish; the owner decides.

## 10. Questions the owner must answer

The default in brackets is my recommendation; answer "default" to accept it.

Setup
1. How many statements may be uploaded at once, and in total? [no limit on count; 50 MB per file; warn above 30 files]
2. Which file types in step 3? [Excel, CSV and text-layer PDF; scanned PDFs and photos stay on the Scan page]
3. If a statement's account cannot be identified, what should happen? [group by bank and type, show "please check", never merge by bank alone]
4. May the app read the account number ending from the statement and show it masked? [yes, last 4 only]
5. Which step replaces "what to keep track of"? [drop it; merge into the next step as one]

Walkthroughs and voice
6. Which walkthroughs first, in order? [budget, add an account, import a statement, categorise, reminder]
7. Is the voice on by default in walkthroughs, or offered? [offered on first launch, remembered after]
8. Should the app work without any voice (text only)? [yes, voice is always optional]
9. Which languages for narration and commands at launch? [English, then Hindi and Marathi]
10. Are you willing to use fully open speech models only (Whisper-class for listening, an open voice for speaking), accepting that Indian-language quality must be measured before each language is switched on? [yes]
11. Narration audio: pre-rendered files shipped in the installer (bigger download, consistent voice, no engine at run time), or generated on the computer (smaller, more variable)? [pre-rendered for fixed sentences, local engine only for names and amounts]
12. Should the voice be a single friendly voice or a choice of voices? [one voice per language at first]
13. Is cloud speech ever allowed, with the person's consent, for better accuracy? [no]

Content
14. Quotes: may I use only public-domain quotes and lines we write, or also short attributed quotes by living authors, which carry some copyright risk? [public domain and our own lines only]
15. Tone: formal "aap" or friendly "tum" in Hindi and equivalents, and a first-name greeting? [respectful and warm, first name only]

Quality
16. What accuracy bar must a language pass before voice is enabled for it? [at least 95% of test command phrases understood correctly, and 0 wrong money actions in the test set]
17. What accuracy bar for the decision model to replace plain rules? [must beat rules on a held-out set by a clear margin and answer "not sure" instead of guessing]
18. Who are the first real test users (first-time, low technical literacy), how many, and where? [at least 8 people across ages, from your father's circle and friends; I write the script, you arrange the sessions]

Automation
19. Which automations are safe to turn on by default? [reminders and notices only; nothing that changes money or data]
20. Should a family helper be able to set things up for the person? [yes, on the same computer only, nothing sent out]
21. Are recipes created only by voice and ready-made sentences, or also by a simple form? [voice and ready-made sentences first; a simple form second]
22. What is the strictest rule for money? [voice, recipes and the model can never create, change or delete a transaction or move money without a tap on a confirm card]

Licences and process
23. Do you accept the licence rule in section 0, which excludes GPL, non-commercial and paid or metered services, including Fish Audio's open weights and JEV? [yes]
24. May the executing assistant add open-licence fonts, icons and models after logging them in the register? [yes, with the register entry]
25. Is a lawyer's review of the licence register required before a public release? [yes]
26. Should the installer carry a licence per named person, or should I plan to remove the licence check for private builds? [per named person for now]
27. Which language comes first after English? [Hindi]
28. Anything in your list that you want done in a different order? [the order in section 7]
