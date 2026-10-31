# Decisions and approvals only the owner can give

Written 30/10/2026 at the end of the long run. Everything else that could be done without these has been done or is listed as open in `docs/NEXT-PROMPTS.md`. Each item says what it unblocks and what I would do on a yes.

## A. Product decisions

| # | Decision | What I did meanwhile | If you say yes / which way |
|---|---|---|---|
| D1 | **Automatic transfer pairing.** At import and nightly, matching legs are written as a *pending* pair that is already kept out of spending and can be confirmed or rejected (a rejection is remembered). The prompt says "only after the person confirms". Counting a pending pair as spending until then would double count. | Left as it is. | Say "keep" (no work) or "count as spending until confirmed" (I change the analytics rule and its tests). |
| D2 | **Simple mode as the default for a new person.** Today it is off until someone turns it on. Making it the default hides investments, business books, rules and tags from every new household and changes what many browser tests expect. | Not changed. | Say yes: I switch the default, keep "advanced" one tap away, update the browser tests and run them. |
| D3 | **Deleted rows stay deleted on re-import.** I built this (migration 046): a transaction you delete from a file import is not brought back when the same statement is imported again, and the import says how many were left out. Undoing the delete forgets it. | Built and tested. | Keep, or tell me to make re-import bring deleted rows back (then I remove it). |
| D4 | **Deleted documents are kept 30 days.** The row and its encrypted file stay (hidden) for 30 days so a delete can be undone; household erasure removes them too. The privacy wording should say so. | Built and tested; the delete dialog now says "put it back for 30 days". | Keep, or choose a shorter window. |
| D5 | **The six merges and the migration 033 model changes** (goals, pots and sinking funds into one; properties into accounts; holdings into investments; tags into categories; palette into search; six exports into one; two backup concepts into one; onboarding to three steps). These change navigation and data shape for every person. | Not started. | Say which, in what order; each is a separate change with its own browser tests. |
| D6 | **Making a recipe by speaking or typing a sentence** needs a new intent in the decision model (new phrasings, retrain, new exam). Recipes can be made today in a JSON builder on the Rules page. | Built the recipes themselves. | Say yes and I add the intent and the sentence-to-steps step. |
| D7 | **Desktop lockout rule** (what happens after wrong passwords on the installed app). | Not built. | Tell me the rule. |
| D8 | **Notifications.** Windows toast for due bills needs a Rust notification crate to be fetched with cargo (a download). | Not started. | Yes to the download, and I build it opt-in, local only, tested. |

## B. Downloads and anything that deletes or stops things (each needs your explicit yes)

| # | Item | Size / effect | Unblocks |
|---|---|---|---|
| B1 | IndicConformer (speech to text, all languages) in the engine, plus the int8 versions | the model is already on D: (about 2.4 GB fp32); quantising writes new files | C1 to C4 |
| B2 | Other speech models to compare: IndicConformer 120M per language (gated), IndicWav2Vec, Whisper large-v3 | several GB | C4.8 |
| B3 | Read-speech test sets (FLEURS full test, Common Voice CC0, Kathbath slices) | up to a few GB each | C3, C4.1 |
| B4 | Rasa slice or SYSPIN for Gujarati, Odia and Urdu voices | one language slice, GB-scale; days of compute | D3 |
| B5 | A faster Kokoro model variant | small | D1.1 |
| B6 | AI4Bharat sets with no licence tag (IndicSentiment, IndicXNLI, indic-instruct, Svarah) for negatives and names | GB-scale | B4 |
| B7 | `Financiere-models\hf-token.txt`: delete it now that downloads are done | one file | security |
| B8 | Clear regenerable output (`test-results`, `playwright-report`, old `target` folders) | frees disk | K3 |
| B9 | Translating the other 12 languages' missing screen strings (about 45 each) with IndicTrans2. The model is on D:, but the Python environment that ran it before (`venv-gpu`) is gone: this needs `pip install transformers IndicTransToolkit` (MIT, a download of a few hundred MB) into a venv | download, then about 20 minutes on the CPU | F2 |

## C. People, machines and paperwork

| # | Item | Unblocks |
|---|---|---|
| C1 | A Hindi speaker and a Marathi speaker (40 phrases each, `tools/voice/record-phrases.html`) | speech tests on real voices, Hindi voice listening |
| C2 | Native reviewers: `audit_reports/UI-REVIEW-hi.md`, `UI-REVIEW-mr.md` (screen text), `REVIEW-hi.md`, `REVIEW-mr.md`, `REVIEW-hg.md` (intent phrasings), `TRANSLATION-SAMPLES.md` | switching any language on |
| C3 | Anonymised statements from HDFC, SBI, Axis and Kotak (savings and card) | G-P1a, G-P2 measurement |
| C4 | A CA or CFA | tax calendar, GST, capital-gains classes, cover sizing |
| C5 | A second Windows machine or VM | `docs/CLEAN-MACHINE-TEST.md` |
| C6 | Code-signing certificate, GitHub account name for the updater URL, where feedback goes | release |
| C7 | Brand-logo decision with counsel; lawyer hour on the provenance note; whether to rewrite git history that holds one Qwen-generated test file | `audit_reports/LAWYER-PACK.md` |
| C8 | A person other than the author writes the third Hinglish exam | the Hinglish gate |

## D. The installer (last, as you said)

The installer is built at the very end with `--no-publish`: I will rebuild the engine, run the packaged-engine smoke test, build the installer and report size, start-up time and first-phrase time. I will **not** install it on this computer, sign it, publish it or rotate keys without your word. Release (R1) happens only when you say "release".

## E. Do this first: three leftover processes of mine

Stopping a process needs your yes, and the permission check refused me. They are all mine, all harmless (local only, throw-away data), and they block the installer build:

| PID | What it is |
|---|---|
| 46328 | the packaged engine from my first smoke test (its folder is locked, so the engine folder cannot be rebuilt) |
| 47860 | the small Node script that started it and is waiting for it |
| 49856 | a private API on port 3341 used for the latency benchmark (database `financer_a1`) |

Say "stop them" and I stop exactly these three, rebuild the engine folder and finish the installer (`--no-publish`, your licence bundled, not installed anywhere). Or stop them yourself (Task Manager, or restart the computer) and tell me.

## F. Your answers on 31/10/2026 and where each one stands

You said "you have yes from my side, I will follow your recommendation" and "keep simple mode off by default, with a checkbox". Recorded here so nothing depends on memory:

| # | Your answer | Done / what is left |
|---|---|---|
| D2 | Simple mode stays **off** for a new person, with a checkbox to switch it on | Already true: off by default, a switch in Settings, a checkbox in first-run setup. Nothing to change. |
| D1, D3, D4 | My recommendation: keep (a pending pair stays out of spending; deleted rows stay deleted on re-import; documents kept 30 days) | Kept as built. |
| D5 | My recommendation: do the merges **after** the full testing pass, not before. They change the data shape for every household. | Not started. Order when you say go: palette into search, six exports into one, two backups into one, onboarding to three steps (screens only); then migration 033 (goals/pots/sinking funds, properties into accounts, holdings into investments, tags into categories), each on its own with a data-migration test. |
| D6 | My recommendation: yes, later. A recipe made by saying a sentence needs a new intent and a retrain. | Not started. The recipe step builder (no JSON) is done. |
| D7 | My recommendation for the lockout rule: after 5 wrong passwords wait 30 seconds, doubling each time up to 15 minutes; never wipe data. | Not built: it needs your yes on the rule itself. |
| D8, B9 | Your yes covered the notifications crate and the Python packages for the 12 languages. | **Done.** B9: 12 languages translated (all but 4 to 8 strings each), draft until reviewed. D8: done without a crate, through the browser notification (opt-in, app open); closed-app reminders still need the desktop shell. |
| B1 to B6 | Model and dataset downloads | Not done in this run. |
| E | The three leftover test processes | Stopped with your yes. |

## G. 31/10/2026 evening: what the "do everything" run did and did not do

- D7 lockout: built as recommended (5 wrong in a row, 30 s doubling to 15 min, never wipes). Say if you want other numbers.
- D5 merges: palette into search, exports into one place, one backup, Holdings as a tab: done. Onboarding to three steps, migration 033 and the three data merges: not done (see MASTER-STATUS).
- Tax estimate, statutory calendar rows and cover sizing: done as Claude's desk review (`audit_reports/PROFESSIONAL-REVIEWS-2026-10-31.md`). **The tax estimate is off by default.** Turning it on for everyone is your call, ideally after a CA reads `capitalGains.ts`.
- Still only you: native reviewers, recorded phrases, real bank statements, a second Windows machine, certificate and accounts, lawyer hour, the Hinglish exam by someone else, the deletions (B7, B8, old installer) and the word "release".
