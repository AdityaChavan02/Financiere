# Continuation prompt (written 30/10/2026): paste this into a new session

You are continuing development of **Financiere**, a personal money app that runs on the owner's own computer. Read this
whole prompt, then the files it names, before changing anything. Do not trust memory of earlier sessions; trust the repo.

## 1. Where things are

- Repository: `C:\Users\Aditya\Desktop\Financiere` (branch `accuracy-import-gate`; remote `origin` is the owner's private
  GitHub). **Never push to `main`.** Commit and push to `accuracy-import-gate` only when a piece is tested.
- Models and data (not in git): `Financiere-models` (copied to `D:\HARDDRIVE\WORK\Financiere-models` on 30/10; the
  original on C: is removed only after the copy is verified; see section 4). The D: drive is a **Seagate USB drive**.
- Plan and phases: `docs/NEXT-PROMPTS.md` (every ID, with its status line). Read it first.
- Standing rules (also in `docs/NEXT-PROMPTS.md`, section 0): sell-safe licences only (MIT, Apache-2.0, BSD, ISC, CC0,
  CC-BY with attribution, public domain, our own work); never GPL, AGPL, NC, SA, Llama, or untagged; log every component in
  `docs/third-party/LICENCES.md`; personal data encrypted and never sent; dates DD/MM/YYYY; no publishing or release without the
  owner's word.
- Decisions the owner has made: `docs/DECISIONS-LOG.md`. Measured errors and fixes: `audit_reports/ERRORS-AND-IMPROVEMENTS.md`.
  Master status: `audit_reports/MASTER-STATUS-2026-10-29.md` (dated update at the end, 30/10).

## 2. The rules this owner has set (do not break them)

1. **Release and installer build only after the owner says "okay" or "release".** Until then do not mention them.
2. **Test on Docker first** (web platform), then bundle when everything works. Stack: `deploy/docker-compose.yml`
   with `deploy/.env` (already exists, git-ignored; never overwrite it, it holds the field-encryption key). Start:
   `docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build`. Smoke test: web on
   `http://localhost:3200`, `/api/health`, `/api/models/packs`. Old containers from 28/10 (`financer-*-1`, `financer-design-*`,
   `financer-e2e-*`, `financer-db-dev`) are still running; ask the owner before stopping them.
3. **Work on everything that is ours to do; keep owner, lawyer and other-people items for last** and list them as decisions.
4. **Deleting files, stopping processes, and downloading** need the owner's explicit yes in chat (the auto-permission check
   has refused a process stop and a bulk copy before). Downloads go to D:. Clean up temporary download files when done.
5. **Exams are frozen.** Never edit gold, gold2, gold3 or gold-hg to raise a score. The exam guard
   (`tools/intent/exam-guard.mjs`) must pass. Any new exam is written before the claim it supports (rule in
   `docs/DATA-QUALITY.md`). Batch 7 and batch 8 were chosen partly from earlier exam misses; say so when reporting.
6. **Honest numbers only.** Report coverage beside accuracy. Say when a number is biased or small. Never claim a gate is
   met when it is not.
7. Windows shell: write patch scripts to a file with the Write tool, then run them. Inline `node -e` with `\n` inside a string
   has broken `train.mjs` twice (a real newline inside a string literal). Check with `node --check` after every edit.
8. Background work: start it with `nohup` or a background shell, and watch it with a Monitor filtered on a result line.
   Do not sleep-poll. Check `tasklist` for stuck processes; a `robocopy` in list mode on a USB drive can take hours.

## 3. Measured state (30/10/2026; fast training run, bar 0.6 unless stated)

| Measure | Result | Target | Status |
|---|---|---|---|
| English gold (exam 1, frozen) | 93.1% raw, answered 78% at 99.0% right | 95% raw, 97% right | not met |
| gold2 (exam 2) | 94.1% raw | — | **biased** (used to choose batch 7) |
| gold3 (exam 3, fresh after the rule) | 91.7% raw, answered 84% at 97.6% right; 0 of 41 out-of-scope acted on | 95% raw | not met; the honest number to report |
| Hinglish exam (batch 1) | 62.1% raw, answered 31% at 92.4% right | gate + native review | not met; Hinglish stays **off** |
| Safety (100 manipulative/out-of-scope) | no money or data change | none | met (`apps/api/test/safety-hundred.test.ts`) |
| Speech out English (round trip) | 0% word errors (12 sentences) | — | measured |
| Speech out Hindi (round trip) | 4.7% word errors (hm_psi) | — | measured; native listening pending |
| Voices Marathi (vits_rasa_13) | 2.5% word errors, both speakers (12 sentences) | — | not shipped |
| API tests | 603 of 605 pass; 2 fail: home 649 ms and insights 486 ms vs 400 ms (E2) | all pass | not met |
| Web tests | 91 pass | — | met |
| Licence scan | 905 packages clean; sherpa copies deleted (owner approved) | none disallowed | met |
| Docker | stack builds and runs; web 200; health ok; pack list served | smoke | met |

Latest commits on `accuracy-import-gate`: `d4a366d` (Hinglish batch 1 measured), `5e39d19` (batch 8), `96fd69c` (F1 string
registry), `187b5ad` (option B model packs), `74dac0e`, `d00e76c`, `93e6885`, `23b877c`, `420690a`, `5bac319`, `29cb2c3`.

## 4. The move to D: (in progress when this prompt was written)

- `Financiere-models` was copied with robocopy to `D:\HARDDRIVE\WORK\Financiere-models`: 8,485 folders, 82,972 files,
  23.354 GB, 0 failed (log `C:\Users\Aditya\AppData\Local\Temp\robocopy-models.log`).
- A list-mode comparison of the original against the copy was still running after hours on the USB drive. A stale list scan of
  `AppData\Local\Packages` (started 10:01) is still running with no output and must be stopped (ask the owner first).
- **Next:** confirm the two totals match; ask the owner to confirm the USB drive will always be connected (the app's models would
  fail without it); only then delete the original on C: and make a junction at the old path. The repository itself has not
  moved; the owner decides that. Original C: space freed only after deletion.

## 5. Open items for you, in priority order (only ones that are ours)

1. **E2 (speed).** Home 649 ms and insights 486 ms against a 400 ms budget (`apps/api/test/scale.test.ts`). Cause found:
   the analytics view `analytics_lines` (`apps/api/migrations/023_connections.sql`) re-reads all transactions and refund
   links on every query, whatever the date range. Fix with a careful rewrite or a monthly rollup, verified by the existing
   API tests and a consistency test. Do this before the release gate.
2. **A1 (accuracy).** 95% raw on a fresh exam. gold3 is at 91.7% (bar 0.6). Next: write a **gold4** exam (not looked at), then
   more phrasings for weak intents, measured with the fast run, and the GPU fine-tune of e5-small (see
   `audit_reports/DECISION-MODEL.md`). Report the gold4 number only.
3. **B2 Hinglish.** Batch 1 is at 62.1%. Options: more phrasings, native review first (`audit_reports/REVIEW-hi.md`,
   `REVIEW-mr.md`; a Hinglish review sheet is still to be generated with `tools/intent/review-sheet.mjs`). Hinglish stays off
   until it passes its gate and a native reviewer signs.
4. **Option B in the app (E4).** The model-pack download API exists and is tested (`apps/api/src/models/`). Still to build: the
   web consent screen in Settings and the first-run step, showing size and source, with a clear yes. Packs with a published
   source: decision-model encoder and English speech. The Indian-language speech pack and the voices are **not published**;
   hosting them is the owner's decision.
5. **F3 (first-run language choice)** and **F1** (string registry is done: `tools/i18n-extract.mjs`; the layout check in
   Hindi on each screen is not).
6. **K2 (gate).** Run `cargo test` in `apps/desktop/src-tauri` and the desktop tests; they have not been run in this series.
   Wire the licence scan and `pnpm gate:intent` into the release check (not the installer build).
7. **D4 (speech out UX).** Barge-in on tap is done; spoken confirmation of cards is not.
8. **C4 and C3.** Word-error table per language (300+ utterances, public sets) and the Sindhi diagnosis.
9. **G-series and H-series** from `docs/NEXT-PROMPTS.md` (import gaps, money core migration 033, insights, recipes, family
   invitations). Several need expert sign-off first (CA or CFA): mark those as blocked, do not guess tax rules.
10. **K1.** Keep `MASTER-STATUS` and `NEXT-PROMPTS` status lines true after every item.

## 6. Owner and lawyer items (keep these for last; present them as decisions)

- Native speakers: review of Hindi, Marathi and Hinglish phrasings; translation samples; UI drafts; recording of phrases
  (`docs/voice-recording/`, consent in `consent-draft.md`).
- Lawyer: `audit_reports/LAWYER-PACK.md`. Questions include the Samanantar (NC) ancestry of IndicTrans2's data, recording
  consent (DPDP Act 2023), the Qwen-generated file in the git history, and the Rasa dataset terms.
- Accept terms on Hugging Face where needed: `ai4bharat/Rasa` (for Gujarati, Odia, Urdu voices, one language slice only),
  `ai4bharat/IndicBERT-v3-270M` (optional), `ai4bharat/IndicVoices` and `ai4bharat/Kathbath` (large, only if a slice is needed).
  Already accepted: `ai4bharat/indictrans2-en-indic-1B`, `ai4bharat/vits_rasa_13`, `ai4bharat/indic-conformer-600m-multilingual`.
- Owner decisions: delete the old installer if any remains; whether the Indian-language speech pack is hosted and by whom;
  whether models ship in the installer or download at setup (option B is chosen; the hosting is not); the logo; expert sign-offs.
- Release, installer build, code-signing certificate, GitHub account name, key rotation, clean-machine install test: **only when
  the owner says so**.

## 7. How to verify a change (run these before every commit)

- API: `cd apps/api && npx tsc --noEmit && npx vitest run <the files you touched>` (full run takes ~20 min; it needs the
  Postgres at 127.0.0.1:55433, and the scale test is known to fail until E2 is done).
- Web: `cd apps/web && npx tsc --noEmit -p tsconfig.json && npx vitest run`.
- Intent: `node tools/intent/exam-guard.mjs`; measurement `node tools/intent/train.mjs <models> <cache> <clinc> <none> --strict --fast`
  (about 5 minutes; `--fast` writes nothing).
- Strings: `node tools/i18n-extract.mjs`. Licences: `node tools/licences/scan.mjs`.
- Docker: see section 2, rule 2.
- Commit message style: what changed, the measured numbers, what is still open. End with the Co-Authored-By line used so far.

## 8. Do not

- Claim 95% or any gate met without a measured number on an unseen exam.
- Edit an exam to raise a score, or copy an exam sentence into training (the guard will refuse it).
- Print or commit the Hugging Face token (`Financiere-models/hf-token.txt`).
- Publish, sign, release or install an installer on the owner's PC without the owner's word.
- Delete files or stop processes without the owner's yes.
