# Auto-categorisation: where it runs, where it did not, and what changed (1/11/2026)

Auto-categorisation is the product's main promise: nobody should have to say twice what a payment was for. This audit lists every place a
payment gets, keeps or loses a category, what each did before today, and what it does now.

## How the app decides (unchanged, in order of trust)

1. What this household chose before for the same payee (`learned`)
2. The household's own rules (`rule`)
3. The built-in dictionary of Indian merchants, billers and statement words (`dictionary`)
4. The household's own history model, only when it is sure (`model`)
5. The category tree's own long words (`keyword`)

Money direction always wins (an income category is never given to money going out). A category the person chose is theirs: nothing
automatic ever overwrites it. Unsure means blank.

## Why only one payment changed in your screenshot

Two causes, both fixed.

1. **Choosing a category taught the app but did not move the other payments.** The app remembered "Seth Tarachand Ramna is Health" for
   *future* lines and had an endpoint to preview "also change the others?", but nothing on screen used it. So the three other existing
   payments stayed blank until someone ticked them by hand.
2. **The same payee could be remembered under two names.** A person paid over UPI/IMPS/NEFT is keyed `p-name`; the same name on a card
   or plain line is keyed `name`. A choice made under one was not found under the other. The three UPI lines and the card-machine
   line in the screenshot already shared one key, but a plain or POS line for the same name would not have.

## Every entry point

| # | Where a category is set or could be | Before | Now |
|---|---|---|---|
| 1 | Statement import (including the setup wizard, QIF, other formats) | Full categoriser | Unchanged. Plus: what the person taught in the review step also reaches payments already in the books |
| 2 | **Choosing a category on one payment** (list, edit form, Warren's "move that to...", voice) | Learned for the future; that one row changed | **Every other payment to the same payee follows**, in one step, with an Undo. Marked "same payee". Anything the person chose themselves stays |
| 3 | **Choosing for several at once** (tick boxes, the "Needs a category" worklist) | Learned; only the ticked rows changed | Same carry as #2 |
| 4 | **"Yes, that suggestion is right"** (confirm) | Learned only | Same carry |
| 5 | **Adding a payment by hand, by Warren or by voice with no category** | Only the household's rules ran, then blank | The full categoriser runs: learned, rules, dictionary, history |
| 6 | **Adding a payment and choosing a category** | Stored, but not learned | Learned, and the rest of the payee follows |
| 7 | **Editing a payee or memo** | Nothing | Looked at again, unless the person chose the category |
| 8 | Receipt, bill and policy scan: the suggested category | Rules, then a plain text match on history | The full categoriser, and the screen says which (your earlier choice, a rule, the usual for this payee, a guess) |
| 9 | "Needs a category" worklist suggestions | Built-in list only | Everything the app knows, so a payee you already taught is not suggested again |
| 10 | Payments already in the books and still blank | Only "Apply rules" | **"Categorise the rest"** button: the full categoriser over everything blank |
| 11 | Household rules | Run on blank rows | Unchanged |
| 12 | Transfers, refunds, splits, valuation postings | Left alone by design | Unchanged: a transfer is not spending, a split has no single category, a refund follows its original |

The switch is in Settings, Household, Money rules ("When I choose a category, put the same payee there too"), on by default.

## A quality problem found on the way

The household history model (step 4) read the *whole bank line* for each payment, so it learned the payee's bank code, UPI handle and
reference digits (for example `HDFC0000001`, `@YBL`). Many unrelated payees share those, so it confidently guessed a category for a
stranger. It now reads only the payee's name. This also matters for imports, which use the same model.

## Not built yet (ideas, in the order I would do them)

1. **Merchant default category.** The Merchants list could carry a default category, so naming a merchant once categorises every line
   that resolves to it, across people and years.
2. **Confirm all guesses.** One button to accept every "Guess" at once, for the payees that are plainly right.
3. **Why this category.** A line of explanation under each category chip (the sentence the categoriser already writes: "You put Seth
   Tarachand Ramna here before").
4. **Payee aliases.** "SETH TARACHAND" and "S T RAMNA" as one payee when the person says so.
5. **Split suggestions** for big mixed bills (a supermarket total that is groceries and household), from the scanned receipt lines.
6. **Bank-feed and SMS lines** (when they exist) should go through the same entry point as #5.
7. **A weekly note** in Warren: "12 payments were categorised for you this week; 2 are guesses".

## Honest limits

- The synthetic test corpus for the categoriser is optimistic (its own header says so). No accuracy percentage on real statements has
  been measured; that needs real anonymised statements from the family's banks.
- The carry only follows payees the app can name. A line that names nobody (a bare reference number) has no payee to follow.
- A choice made for a payee that really is two things (a shop that is sometimes groceries, sometimes a pharmacy) will carry too; the
  Undo is there for that, and the payments the person chose themselves are never moved.
