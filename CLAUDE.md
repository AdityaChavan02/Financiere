# Financiere — project instructions

## Design: read these before any UI/UX work

Before planning, building or reviewing any screen, component, chart or flow, read:

1. `docs/design/CLAUDE-UX.md`: the 30 laws, state coverage, accessibility baseline, ethics, audit procedure.
2. `docs/design/claude-uiux-guide.md`: the working sequence (build / audit / critique) and the 129 bundled checklists. Select the smallest matching set; mark the rest not applicable.
3. `docs/design/DESIGN-SYSTEM.md`: this product's decisions (purpose, colour meaning, type, spacing, radius, motion, cards, navigation, charts). The design is final; extend it, do not replace it. It wins over generic taste where they differ.

Rules that follow from them:
- No raw colours, font sizes, spacing or radii in components: use the tokens in `apps/web/src/index.css`.
- Colour carries meaning, never decoration: green is money in, red is only for something wrong (overdue, over budget, negative balance), ordinary spending is neutral ink. Never colour alone; always a word or icon with it.
- A screen has one dominant thing. Count the emphasised elements; more than one per region is a defect.
- Every data screen has default, loading (skeleton shaped like the content), empty (first use), no-results, error and stale states.
- `node tools/design-audit.mjs` and the design checks in `apps/web/e2e/design.spec.ts` must pass.

## Project appendix (per CLAUDE-UX.md section 15)

Product: Financiere, personal, family and small-business money. Primary users: households in India managing accounts, bills, budgets, goals, policies, property and investments; a person who is not a finance professional.
Platforms: desktop first (Windows installer, Tauri 2), then tablet and phone. Accessibility target: WCAG 2.2 AA.
Performance: a screen shows its content within 100 ms of a click once the app is open.
Critical journeys: add a transaction; see what is left to spend; import a statement; scan a bill; confirm a suggestion; set up (first run).
Domain vocabulary: say "money in / money out", "left to spend", "bills to pay"; never "ledger", "reconcile", "transaction kind".
Approved deviations: none yet.

## Next steps: prompts for everything still open

`docs/NEXT-PROMPTS.md` holds a ready prompt for every remaining item (accuracy, speech, voices, languages, speed, product phases, release) with its standing rules, owner dependencies and "done when" tests. When the owner says "execute prompt <ID>", read that file and do exactly that prompt; when finished, update the status docs, commit and push, and say which ID is next and what only the owner can do first.
