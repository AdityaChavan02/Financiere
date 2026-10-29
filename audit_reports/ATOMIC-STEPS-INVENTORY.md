# Atomic-step inventory (R8), first pass, 29/10/2026

For your review. **No screen has been changed because of this document.** A step is one thing a person must do: a click, a choice, a field they must fill, a file they must pick. Counts come from the browser tests that walk each flow for real (`apps/web/e2e/*.spec.ts`), so they are what a person does today, not what the design says. Flows I have not walked yet are listed at the end as "to measure".

The rule for every proposal is the plan's: **deep inside, simple outside**. A proposal removes a step the person carries by making the system carry it, never by hiding something the person needs to decide.

## 1. First run (register and guided setup)

| Today | Steps |
|-------|-------|
| Register | 4 fields (household name, your name, email, password) and 1 click |
| Welcome animation | 0 (skippable with 1 click) |
| Setup, 5 steps | at most 1 click each; every step can be skipped |
| Banks step | choose banks and, for each, the kinds of account: 2 or more clicks per bank |
| Statements step | choose files: 1 action for any number of files; then per account: check the name (0 to 1 edit) and, only when the statement does not say it, the bank and the kind (0 to 2 choices) |
| About you | all optional: goal (1), tone (1), areas (0 to 6) |
| Finish | 1 click |

Proposals (none applied):
- **Banks step before statements is now optional work.** The statements step already reads the bank, the kind and the account number from the files. The banks step only helps when a file does not say. Candidate: drop the banks step from the default path and ask only for the missing fact, on the account card. Saves 2 or more clicks per bank. *Risk:* people who have no statement yet lose the place to say which banks they use; keep it reachable from the dashboard.
- **"About you"** is already one screen. Candidate: collapse the six tracked areas into the first guide the person chooses on the dashboard. Saves up to 6 clicks.

## 2. Add an account by hand (Accounts page)

Open Accounts (1), Add account (1), then Name, Bank or provider, Balance on the start date (3 fields; Last four digits and the kind are optional), Add (1). **About 6 actions.**

Proposals:
- **Balance on the start date**: a statement already gives it. When the account is created from an import the person types nothing (this is already true in setup). Candidate: offer "Create it from a statement" as the first choice on the empty Accounts page. Saves 3 fields for anyone who has a statement.
- **Bank or provider** could be a pick-list with the bank logos already used in setup. Saves typing and removes spelling differences between accounts.

## 3. Import one statement (Import page)

Account (2 clicks to open the list and pick), choose file (1), Review rows (1), Import (1). **5 actions**, plus the column matching when the file is unusual.

Proposals:
- **Account**: the statement says which account it is (bank, kind, last four). Candidate: pick the account automatically when exactly one fits, and ask only when none or several fit. Saves 2 clicks in the common case. The setup grouping code (`groupStatements`) already does this.
- **Review rows then Import**: two clicks where the first only moves to a screen that shows what will happen. Candidate: show the review under the file as soon as it is read, so only "Import" remains. Saves 1 click. *Keep:* the proof that balances add up must stay visible before the button.
- **Many files**: the Import page takes up to 10 files one at a time; setup takes any number at once. Candidate: the same multi-file screen on both.

## 4. Sort one transaction into a category

Open Transactions (1), open the row (1), open the category list (1), pick (1), save (0 to 1). **About 4 actions** per transaction.

Proposals:
- Offer the category in the row itself (1 click to pick) and apply it to the same shop's other rows with one tick. Saves 2 clicks per transaction and the repeat work for every later one.
- The "Needs a category" list (already built) should be the first thing on the Categories page when it is not empty.

## 5. Set a budget (Plan page)

Open Plan (1), choose the category (1), type an amount (1 field), confirm (0 to 1). **About 4 actions** for the first budget.

Proposal: pre-fill the amount with the last three months' average for that category and let the person only confirm or change it. Saves the typing and removes the question "how much?" which is what stops people.

## 6. Add a bill

Open Bills (1), Add (1), name, amount, due day (3 fields), frequency (1), save (1). **About 7 actions.**

Proposals:
- Detect repeating payments in imported statements and offer them as bills with the name, amount and day already filled ("Looks like a monthly payment: Broadband ₹1,000 on the 5th. Add it?"). The recurring-detection code exists for the home screen; reusing it saves all 7 actions for most bills.

## 7. Write to us, and the voice pill

Help icon (1), Write to us (1), kind (1), message (1 field), Save (1): **5 actions**. By Warren: say or type "suggestion: ..." (1), Accept (1): **2 actions**. The voice pill is open with 1 key press.

No change proposed.

## To measure before the next review

Transfers between accounts; refunds; reminders and the bell; goals and pots; investments; business books; people and documents; scanning a receipt; export and backup; sign-in with two-step verification; inviting a family member. Each will be walked in the browser and counted the same way.

## How to decide

Tick the proposals you want and I will build them one at a time, each with its browser test, starting with the ones that remove the most steps for the most people: 3 (pick the account automatically), 4 (category in the row, apply to the same shop), 6 (bills found from statements), 1 (banks step out of the default path).
