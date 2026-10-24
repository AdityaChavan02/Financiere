/**
 * Builds the Financiere user guide: docs/guide/Financiere-User-Guide.html (one self-contained file), and a PDF
 * of it when Microsoft Edge is present.  node docs/guide/build-guide.mjs
 *
 * Written from the person's side: what each screen shows, where every figure comes from, how it is worked out
 * and why. The rules quoted here are the ones in the code (packages/core, apps/api); see
 * docs/audits/CALCULATION-AUDIT-2026-10-21.md for how they were checked.
 */
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { flow } from "./flow.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const VERSION = "0.1 (preview for audit)";
const DATE = "21 October 2026";

const S = (id, text, kind) => ({ id, text, kind });
const src = (id, text) => S(id, text, "source");
const step = (id, text) => S(id, text, "step");
const rule = (id, text) => S(id, text, "rule");
const res = (id, text) => S(id, text, "result");

/** A section of the guide. status: "complete" | "beta" */
const sections = [];
const part = (group, title) => sections.push({ group, title, type: "part" });
const section = (s) => sections.push({ type: "section", ...s });

// =============================================================== 1. Start
part("Start", "Getting started");

section({
  id: "install",
  title: "Install and first start",
  status: "beta",
  what: "One installer puts Financiere on a Windows computer. There is nothing else to set up: no database, no server, no settings.",
  from: [
    "The installer copies the app into your user folder and adds it to the Start menu.",
    "On first start the app creates its data folder, <code>%APPDATA%\\Financiere</code>, with your database, your documents and a random encryption key made on this computer.",
    "You create your household and your sign-in. From then on, the app opens straight to your money.",
  ],
  why: "Your data stays on this computer. Nothing leaves it unless you choose to (for example, an optional assistant model), apart from a check on GitHub for a newer version, which carries no personal data.",
  flow: {
    title: "From installer to your first screen",
    rows: [
      [src("a", "Run the installer")],
      [step("b", "App copied to your user folder, Start-menu entry added")],
      [step("c", "First start: data folder, database and encryption key created on this computer")],
      [rule("d", "Is there a household yet?")],
      [step("e", "No: create your household and sign-in"), step("f", "Yes: sign in")],
      [res("g", "Home: your money this month")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e", "no"],
      ["d", "f", "yes"],
      ["e", "g"],
      ["f", "g"],
    ],
  },
  limits: [
    "Preview build: Windows may warn that the publisher is unknown until the installer is code-signed. Choose “More info”, then “Run anyway”.",
    "Uninstalling keeps your data folder; installing again (or a newer version) opens the same books.",
    "Keep a backup (Settings, Backup). With no copy on a server, a lost computer without a backup means lost data.",
  ],
});

section({
  id: "household",
  title: "Your household, people and access",
  status: "complete",
  what: "A household is the family's shared books. Each person signs in separately and sees the accounts shared with the household plus their own.",
  from: [
    "The first person to sign up becomes the owner. Others join by invitation, as an admin, a member (can change things) or a viewer (can only look).",
    "Every account is either shared with the household or kept private by its owner, who can share it with one person.",
  ],
  why: "Every total on every screen counts only the accounts the person looking may see, so a private account never leaks into someone else's figures.",
  flow: {
    title: "Which accounts a person's figures include",
    rows: [
      [src("a", "All the household's accounts")],
      [
        rule("b", "Shared with the household?"),
        rule("c", "Owned by this person?"),
        rule("d", "Shared with this person?"),
      ],
      [res("e", "Counted in this person's totals")],
    ],
    edges: [
      ["a", "b"],
      ["a", "c"],
      ["a", "d"],
      ["b", "e", "yes"],
      ["c", "e", "yes"],
      ["d", "e", "yes"],
    ],
  },
});

// =============================================================== 2. The ledger
part("The ledger", "Money in, money out");

section({
  id: "accounts",
  title: "Accounts and balances",
  status: "complete",
  what: "Every bank account, card, wallet, loan, investment account and property you track, with its balance today.",
  from: [
    "You give the opening balance and the date it was true.",
    "Every transaction in the account adds to it (money in) or takes from it (money out).",
    "Money owed (a loan, a card's outstanding, an overdraft) is a negative balance.",
    "For accounts without a register (a property, a vehicle, a fund you only value), the latest value you recorded is the balance.",
  ],
  calc: [
    ["Balance", "Opening balance + every transaction in the account"],
    ["Valued account", "The latest value recorded on or before today"],
  ],
  why: "This is the figure to tie to the bank statement: if the opening balance and every line are right, the balance is right.",
  flow: {
    title: "How an account's balance is formed",
    rows: [
      [src("a", "Opening balance and its date"), src("b", "Transactions: imported, scanned or typed")],
      [step("c", "Add them together, money out as negative")],
      [rule("d", "Valued account (property, vehicle)?")],
      [res("e", "Balance on the Accounts screen"), res("f", "Latest recorded value")],
    ],
    edges: [
      ["a", "c"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e", "no"],
      ["d", "f", "yes"],
    ],
  },
});

section({
  id: "import",
  title: "Bringing transactions in",
  status: "complete",
  what: "Import a bank statement (CSV, Excel, PDF with text, OFX, QIF, or exports from Mint, YNAB and Actual), or add a transaction by hand.",
  from: [
    "You choose the account; the app reads dates, descriptions and amounts and shows them for review before anything is saved.",
    "A line already in the books (same date, amount and description) is recognised and skipped, so importing the same file twice adds nothing.",
    "Each new line is given a category by your learned choices first, then by your rules.",
  ],
  why: "Nothing is saved without your review, and a repeat import can never double your spending.",
  flow: {
    title: "From a statement to the ledger",
    rows: [
      [src("a", "Bank statement file"), src("b", "Typed by hand")],
      [step("c", "Read dates, descriptions, amounts")],
      [rule("d", "Already in the books?")],
      [step("e", "Skip it"), step("f", "Category: your earlier choices, then your rules")],
      [step("g", "You review and confirm")],
      [res("h", "Transactions in the account")],
    ],
    edges: [
      ["a", "c"],
      ["b", "f"],
      ["c", "d"],
      ["d", "e", "yes"],
      ["d", "f", "no"],
      ["f", "g"],
      ["g", "h"],
    ],
  },
});

section({
  id: "scan",
  title: "Scan a document",
  status: "beta",
  what: "Take a photo or a PDF of a receipt, bill, payslip or statement; the app reads it on this computer and proposes the transaction or record.",
  from: [
    "The text is read on this device by an on-device reading model; nothing is uploaded.",
    "Amounts, dates and the payee are proposed; you check and confirm.",
    "A receipt that matches a transaction already in the books is flagged as a repeat.",
  ],
  why: "Reading on the device keeps the document private; your confirmation keeps the books right.",
  flow: {
    title: "From a photo to a confirmed entry",
    rows: [
      [src("a", "Photo or PDF")],
      [step("b", "Read on this computer")],
      [step("c", "Amount, date and payee proposed")],
      [rule("d", "Matches an existing transaction?")],
      [step("e", "Flagged as a repeat"), step("f", "You check and confirm")],
      [res("g", "Transaction (and the document kept)")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e", "yes"],
      ["d", "f", "no"],
      ["f", "g"],
    ],
  },
  limits: ["Reading quality depends on the photo. Always check the amount before confirming."],
});

section({
  id: "categories",
  title: "Categories, rules and “Needs a category”",
  status: "complete",
  what: "Every transaction belongs to a category (Groceries, Fuel, Salary…). Categories nest: Restaurants sits under Food & dining.",
  from: [
    "A transaction with no category shows a “Needs a category” label. Click it to open a searchable list and pick one.",
    "Rules give categories automatically, by payee, amount, account or words in the description, in the order you set.",
    "When you correct a category during setup or import, the app remembers it for that payee next time.",
  ],
  why: "Categories drive budgets and reports. Spending with no category still counts as spent, and is taken off “Left to spend”.",
  flow: {
    title: "How a transaction gets its category",
    rows: [
      [src("a", "New transaction")],
      [rule("b", "A choice you made before for this payee?")],
      [rule("c", "A rule that matches?")],
      [step("d", "Shown as “Needs a category”")],
      [step("e", "You pick from the searchable list")],
      [res("f", "Category set (and kept by rules from then on)")],
    ],
    edges: [
      ["a", "b"],
      ["b", "f", "yes"],
      ["b", "c", "no"],
      ["c", "f", "yes"],
      ["c", "d", "no"],
      ["d", "e"],
      ["e", "f"],
    ],
  },
});

section({
  id: "transfers",
  title: "Transfers, splits and refunds",
  status: "complete",
  what: "Three things that would distort totals if they were treated as ordinary spending.",
  from: [
    "<b>Transfer</b>: money moving between your own accounts (paying the card from savings). Both sides are linked and left out of income and spending.",
    "<b>Split</b>: one payment covering several categories (a supermarket bill with groceries and fuel). The parts must add up to the whole.",
    "<b>Refund</b>: money back for an earlier purchase. Linked to the purchase, it reduces that purchase, in its month and category, and is not income.",
  ],
  calc: [
    ["Purchase after refund", "Purchase − linked refunds (never below zero)"],
    ["Split parts", "Sum of the parts = the payment, each in its own category"],
  ],
  why: "Paying your own card is not spending, and a returned item was never really spent.",
  flow: {
    title: "What counts as income and spending",
    rows: [
      [src("a", "A transaction")],
      [rule("b", "Between your own accounts?")],
      [step("c", "Transfer: left out of income and spending"), rule("d", "Split into parts?")],
      [step("e", "Each part counts in its own category"), rule("f", "A refund linked to a purchase?")],
      [step("g", "Reduces that purchase"), res("h", "Counts as money in or out")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c", "yes"],
      ["b", "d", "no"],
      ["d", "e", "yes"],
      ["d", "f", "no"],
      ["f", "g", "yes"],
      ["f", "h", "no"],
    ],
  },
});

section({
  id: "fx",
  title: "Foreign currencies",
  status: "complete",
  what: "Accounts can be in any currency; every total is shown in the household's currency.",
  from: [
    "You enter a rate (for example, 1 USD = 83.00 INR) for a date, or switch on daily rates from the European Central Bank.",
    "A transaction uses the rate of its own day, or the latest earlier rate within 30 days (a setting); a balance uses today's.",
    "A rate entered either way round is used either way round.",
  ],
  calc: [["In household currency", "Amount × rate, rounded to the paisa"]],
  why: "With no rate, the amount is left out of the totals rather than guessed; net worth says how many accounts were left out.",
  flow: {
    title: "Converting a foreign amount",
    rows: [
      [src("a", "Amount in USD (or any currency)"), src("b", "Rates you entered or fetched")],
      [rule("c", "A rate on that day, or within 30 days before?")],
      [step("d", "Amount × rate, rounded to the paisa"), step("e", "Left out, never guessed")],
      [res("f", "Counted in rupee totals"), res("g", "Shown as “no rate yet”")],
    ],
    edges: [
      ["a", "c"],
      ["b", "c"],
      ["c", "d", "yes"],
      ["c", "e", "no"],
      ["d", "f"],
      ["e", "g"],
    ],
  },
});

// =============================================================== 3. This month
part("This month", "Where you stand");

section({
  id: "home",
  title: "Home: received, spent, kept",
  status: "complete",
  what: "The month so far, from the 1st to today, in the household's currency.",
  from: [
    "Every transaction in the accounts you may see, from the 1st of the month to today.",
    "Transfers between your own accounts are left out; linked refunds reduce their purchase.",
  ],
  calc: [
    ["Received", "All money in this month (excluding transfers and linked refunds)"],
    ["Spent", "All money out this month (excluding transfers), less linked refunds"],
    ["Invested", "Money out marked as an investment contribution (part of Spent)"],
    ["Kept", "Received − (Spent − Invested)"],
    [
      "Compared with last month",
      "Last month up to the same day, so a part-month is never set against a whole one",
    ],
  ],
  why: "Money put into investments is saved, not spent, so “Kept” adds it back. A loan instalment is counted as spent in full.",
  flow: {
    title: "This month's money on the home screen",
    rows: [
      [src("a", "Transactions from the 1st to today")],
      [step("b", "Leave out transfers; net linked refunds; convert foreign amounts")],
      [step("c", "Money in"), step("d", "Money out")],
      [res("e", "Received"), res("f", "Spent"), rule("g", "Investments added back")],
      [res("h", "Kept = Received − (Spent − Invested)")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["b", "d"],
      ["c", "e"],
      ["d", "f"],
      ["d", "g"],
      ["e", "h"],
      ["g", "h"],
    ],
  },
});

section({
  id: "left",
  title: "Left to spend",
  status: "complete",
  what: "What you can still spend this month without breaking a budget or missing a bill.",
  from: [
    "<b>With budgets</b>: what each budget still has free, after its spending and its bills still to pay, less everything spent with no category.",
    "<b>Without budgets</b>: what came in, less what went out, less bills still to pay this month.",
    "Optionally (a setting), money you have promised to pay someone this month is held back too.",
  ],
  calc: [
    ["With budgets", "Σ (budget + carried in − spent − bills due) − spending with no category"],
    ["Without budgets", "Received − Spent − bills still to pay this month"],
  ],
  why: "Spending without a category is real money gone, even before you sort it, so it is taken off straight away.",
  flow: {
    title: "How “Left to spend” is worked out",
    rows: [
      [rule("a", "Has the household set budgets this month?")],
      [step("b", "Each budget: available − spent − bills due"), step("c", "Received − Spent")],
      [step("d", "Add the budgets up"), step("e", "Less bills still to pay")],
      [step("f", "Less spending with no category")],
      [rule("g", "Hold back promised payments? (setting)")],
      [res("h", "Left to spend")],
    ],
    edges: [
      ["a", "b", "yes"],
      ["a", "c", "no"],
      ["b", "d"],
      ["c", "e"],
      ["d", "f"],
      ["f", "g"],
      ["e", "g"],
      ["g", "h"],
    ],
  },
});

section({
  id: "budgets",
  title: "Budgets",
  status: "complete",
  what: "A monthly amount per category, with what is spent, what is held for bills and what is free.",
  from: [
    "Spending counts against the nearest budget up the category tree: Restaurants counts against Food & dining if Restaurants has no budget of its own.",
    "Refunds reduce the budget they belong to; a budget never shows less than zero spent.",
    "Bills still to pay this month are held against their category's budget.",
    "With rollover switched on, money not used carries into next month; overspending does not carry as a debt.",
  ],
  calc: [
    ["Available", "Budget + carried in"],
    ["Remaining", "Available − spent"],
    ["Free", "Remaining − bills still to pay"],
    ["Status", "Over if remaining or free is below zero; Watch from 85% used; else OK"],
    ["Per day", "Free ÷ days left in the month, today included"],
    ["Typical month", "Median of the previous six months' spending in the category"],
  ],
  why: "Holding bills against their budget stops you spending money already promised; the median ignores one unusual month.",
  flow: {
    title: "One budget line",
    rows: [
      [src("a", "Budget for the month"), src("b", "Unused money from last month (rollover)")],
      [step("c", "Available")],
      [src("d", "Spending in this category and the ones under it"), src("e", "Bills due this month in it")],
      [step("f", "Remaining = Available − Spent"), step("g", "Free = Remaining − Bills")],
      [rule("h", "Below zero? 85% used?")],
      [res("i", "Over · Watch · OK, and a daily amount")],
    ],
    edges: [
      ["a", "c"],
      ["b", "c"],
      ["c", "f"],
      ["d", "f"],
      ["f", "g"],
      ["e", "g"],
      ["g", "h"],
      ["h", "i"],
    ],
  },
});

section({
  id: "bills",
  title: "Bills and recurring payments",
  status: "complete",
  what: "Rent, utilities, subscriptions, EMIs and expected income, with what is due in the next 7, 30 and 60 days.",
  from: [
    "You add a bill, or the app suggests one when it sees the same payee on a regular schedule.",
    "Each due date becomes an occurrence; a matching payment marks it paid.",
    "An occurrence past its date and not paid is overdue, and counts as owed now.",
  ],
  calc: [["Monthly cost", "Amount × payments a year ÷ 12 (weekly = 52, quarterly = 4…)"]],
  why: "Seeing what is coming before it lands is what keeps “Left to spend” honest.",
  flow: {
    title: "From a bill to “coming up”",
    rows: [
      [src("a", "Bill you added"), src("b", "Regular payee the app noticed")],
      [step("c", "Due dates for the coming months")],
      [rule("d", "A matching payment arrived?")],
      [step("e", "Marked paid"), rule("f", "Date passed?")],
      [res("g", "Overdue"), res("h", "Coming up in 7 · 30 · 60 days")],
    ],
    edges: [
      ["a", "c"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e", "yes"],
      ["d", "f", "no"],
      ["f", "g", "yes"],
      ["f", "h", "no"],
    ],
  },
});

// =============================================================== 4. Plan
part("Plan ahead", "Goals and the plan");

section({
  id: "goals",
  title: "Goals and savings pots",
  status: "complete",
  what: "A target amount, by a date if you like, backed by one or more of your accounts.",
  from: [
    "You link accounts to a goal. A goal can claim a fixed amount of an account (an earmark) or whatever is left after other goals' earmarks.",
    "If earmarks on one account add up to more than its balance, each is reduced in proportion.",
    "Pace is the money that went into the linked accounts over the last 90 days, per month.",
  ],
  calc: [
    ["Progress", "What the linked accounts hold for this goal + what was already used from it"],
    ["Percent", "Progress ÷ target (100% only when fully reached)"],
    ["Needed per month", "What is left ÷ months to the target date"],
    ["On track", "Needed per month ≤ pace"],
  ],
  why: "Several goals can share one savings account without counting the same rupee twice.",
  flow: {
    title: "How a goal's progress is measured",
    rows: [
      [src("a", "Linked accounts' balances"), src("b", "Earmarks of other goals on them")],
      [step("c", "This goal's share (earmark, or what is left)")],
      [step("d", "Progress and percent of target")],
      [step("e", "Needed per month to the date"), step("f", "Pace: last 90 days ÷ 3")],
      [rule("g", "Needed ≤ pace?")],
      [res("h", "On track · Behind · Reached")],
    ],
    edges: [
      ["a", "c"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e"],
      ["d", "f"],
      ["e", "g"],
      ["f", "g"],
      ["g", "h"],
    ],
  },
});

section({
  id: "plan",
  title: "The plan and projections",
  status: "complete",
  what: "Where your money could be in the years ahead, a suggested mix of cash, debt, gold and equity, and when you could be independent.",
  from: [
    "Today's investments and savings, and what you put aside each month.",
    "Assumptions you can change: inflation (6% by default), the return of each asset class, how fast saving grows each year, and the share you would spend each year once independent.",
  ],
  calc: [
    ["Each month", "Pot × (1 + monthly return) + this month's saving"],
    ["Monthly return", "(1 + yearly return)^(1/12) − 1"],
    ["In today's money", "Future value ÷ (1 + inflation)^years"],
    ["Independence target", "Yearly spending at that time ÷ the share spent each year"],
  ],
  why: "Showing both future and today's money keeps inflation visible.",
  flow: {
    title: "How a projection is built",
    rows: [
      [
        src("a", "Today's investments and savings"),
        src("b", "Monthly saving, stepped up yearly"),
        src("c", "Your assumptions"),
      ],
      [step("d", "Grow month by month at the blended return")],
      [step("e", "Future value"), step("f", "Same in today's money (less inflation)")],
      [res("g", "Projection, suggested mix, years to independence")],
    ],
    edges: [
      ["a", "d"],
      ["b", "d"],
      ["c", "d"],
      ["d", "e"],
      ["e", "f"],
      ["e", "g"],
      ["f", "g"],
    ],
  },
  limits: [
    "A projection is an estimate from the assumptions shown, not a promise. Change them to see the range.",
  ],
});

// =============================================================== 5. Wealth
part("What you own", "Wealth");

section({
  id: "networth",
  title: "Net worth",
  status: "complete",
  what: "Everything you own less everything you owe, today, in the household's currency.",
  from: [
    "Every account you may see (not archived, not excluded from reports): a positive balance is an asset, a negative one is owed.",
    "Gold, silver, bonds and deposits: quantity × the latest rate you recorded.",
    "Properties at their latest value; a property already tracked as an account is not counted twice.",
    "Foreign balances at the latest rate within 30 days; without a rate they are left out and counted.",
  ],
  calc: [
    ["Assets", "Positive account balances + holdings + properties"],
    ["Owed", "Negative balances (loans, cards, overdrafts)"],
    ["Net worth", "Assets − Owed"],
  ],
  why: "The sign decides, not the kind of account: a credit card paid more than was spent is money the bank owes you.",
  flow: {
    title: "How net worth is added up",
    rows: [
      [src("a", "Account balances"), src("b", "Gold, bonds, deposits"), src("c", "Properties")],
      [
        step("d", "Convert to the household currency"),
        step("e", "Quantity × latest rate"),
        rule("f", "Already an account?"),
      ],
      [rule("g", "Balance positive?")],
      [step("h", "Asset"), step("i", "Owed")],
      [res("j", "Net worth = assets − owed")],
    ],
    edges: [
      ["a", "d"],
      ["b", "e"],
      ["c", "f"],
      ["d", "g"],
      ["e", "h"],
      ["f", "h", "no"],
      ["g", "h", "yes"],
      ["g", "i", "no"],
      ["h", "j"],
      ["i", "j"],
    ],
  },
});

section({
  id: "investments",
  title: "Investments",
  status: "complete",
  what: "Shares, funds, ETFs and other securities: what you hold, what it cost, what it is worth, the return and the gains.",
  from: [
    "Trades you enter or import (buys, sells, fees), and splits and bonuses.",
    "Prices you record; with none, the last trade price.",
  ],
  calc: [
    ["Value", "Units × latest price"],
    ["Cost", "Average cost of the units still held (fees included)"],
    ["Unrealised gain", "Value − cost"],
    ["Realised gain", "Sale proceeds − cost of the units sold, oldest first (first in, first out)"],
    ["Long-term", "Held more than 12 months (listed shares, equity funds, ETFs) or 24 months (others)"],
    [
      "Annual return",
      "XIRR: the yearly rate that matches the money you put in and took out with today's value",
    ],
  ],
  why: "First-in-first-out is the method used for Indian capital gains; each lot keeps its own cost and holding period.",
  flow: {
    title: "From trades to gains and return",
    rows: [
      [src("a", "Buys and sells"), src("b", "Splits and bonuses"), src("c", "Prices")],
      [step("d", "Units and cost of each lot")],
      [step("e", "Value = units × price"), step("f", "A sale uses the oldest lots first")],
      [res("g", "Unrealised gain"), rule("h", "Held more than 12 / 24 months?")],
      [res("i", "Short-term or long-term gain"), res("j", "Annual return (XIRR)")],
    ],
    edges: [
      ["a", "d"],
      ["b", "d"],
      ["c", "e"],
      ["d", "e"],
      ["d", "f"],
      ["e", "g"],
      ["f", "h"],
      ["h", "i"],
      ["e", "j"],
    ],
  },
  limits: [
    "Gains are indicative: grandfathering of 31 January 2018 values and the special rules for some debt funds are not applied. Have a CA check a tax return.",
    "Prices are what you record; there is no live market feed.",
  ],
});

section({
  id: "loans",
  title: "Loans and EMIs",
  status: "complete",
  what: "A loan's instalment, its schedule, what each payment is interest and what is principal, and what is still owed.",
  from: [
    "The amount borrowed, the yearly rate, the term and the start date; later rate changes for floating loans.",
  ],
  calc: [
    ["EMI", "P × r × (1 + r)^n ÷ ((1 + r)^n − 1), with r = yearly rate ÷ 12 and n = months"],
    ["Each month's interest", "Outstanding × r, rounded to the paisa"],
    ["Principal repaid", "EMI − interest; the last instalment clears what is left exactly"],
    ["Rate change", "The EMI is worked out again over the months left"],
  ],
  why: "The same method a lender uses, so the schedule matches the bank's.",
  flow: {
    title: "One month of a loan",
    rows: [
      [src("a", "Outstanding at the start of the month"), src("b", "Yearly rate ÷ 12")],
      [step("c", "Interest = outstanding × monthly rate")],
      [step("d", "Principal = EMI − interest")],
      [res("e", "Outstanding falls by the principal")],
    ],
    edges: [
      ["a", "c"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e"],
    ],
  },
});

section({
  id: "property",
  title: "Properties, holdings and policies",
  status: "complete",
  what: "Homes, land and vehicles; gold, silver, bonds and deposits; insurance policies with their premiums and renewal dates.",
  from: [
    "Values you record over time; for gold and the like, the quantity and the day's rate.",
    "A loan linked to a property, for the equity you hold in it.",
  ],
  calc: [
    ["Equity", "Value − what is still owed on its loan"],
    ["Growth per year", "(Latest value ÷ first value)^(365 ÷ days) − 1, after at least 90 days"],
  ],
  why: "Values are the ones you enter, so the figures are only as current as the last value recorded.",
  flow: {
    title: "A property's figures",
    rows: [
      [src("a", "Values you recorded"), src("b", "Linked loan's balance")],
      [step("c", "Latest value"), step("d", "Growth since the first value")],
      [res("e", "Equity = value − loan"), res("f", "Change in a year, growth per year")],
    ],
    edges: [
      ["a", "c"],
      ["a", "d"],
      ["b", "e"],
      ["c", "e"],
      ["d", "f"],
    ],
  },
});

// =============================================================== 6. Understand
part("Understand", "Reports, insights and the assistant");

section({
  id: "reports",
  title: "Reports",
  status: "complete",
  what: "Money in and out month by month, the financial year (April to March by default), spending by category and payee, and net worth over time.",
  from: [
    "The same lines as the home screen, so a month on a report always equals that month on the home screen.",
  ],
  calc: [
    ["Each month", "Income, spending, invested, loan instalments, kept"],
    ["Financial year", "The 12 months from the month the household chose, with the year before beside it"],
  ],
  why: "One set of rules for every screen, so figures never disagree between them.",
  flow: {
    title: "Where report figures come from",
    rows: [
      [src("a", "Transactions (transfers out, refunds netted, foreign converted)")],
      [step("b", "Grouped by month, category or payee")],
      [res("c", "Monthly cash flow"), res("d", "Financial year"), res("e", "By category and payee")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["b", "d"],
      ["b", "e"],
    ],
  },
});

section({
  id: "insights",
  title: "Insights and alerts",
  status: "complete",
  what: "Short notes that need your attention: a budget running hot, a bill overdue, unusual spending, a price rise on a subscription.",
  from: [
    "Each insight comes from the same figures as the screens, and shows the evidence behind it.",
    "Month comparisons wait until the 7th of the month (a setting), so a few days are never compared with a whole month.",
  ],
  why: "An insight you can check is one you can trust.",
  flow: {
    title: "From figures to an insight",
    rows: [
      [src("a", "Budgets, bills, spending, goals")],
      [rule("b", "Crosses a threshold you set?")],
      [res("c", "Insight with its evidence"), res("d", "Alert on the bell")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c", "yes"],
      ["b", "d", "yes"],
    ],
  },
});

section({
  id: "assistant",
  title: "The assistant",
  status: "beta",
  what: "Ask about your money in plain words, or ask it to do something (add a bill, recategorise payments).",
  from: [
    "Common questions are answered by the app itself, from your records.",
    "With your consent, a language model you configure can be used; the screen lists exactly what it is sent.",
    "Anything that would change your records is only a proposal until you confirm it.",
  ],
  why: "The assistant can explain and suggest, but never changes your books on its own.",
  flow: {
    title: "A question to the assistant",
    rows: [
      [src("a", "Your question")],
      [step("b", "Looks up your records")],
      [rule("c", "Would it change anything?")],
      [res("d", "Answer"), step("e", "Proposal")],
      [res("f", "Done, only after you confirm")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["c", "d", "no"],
      ["c", "e", "yes"],
      ["e", "f"],
    ],
  },
});

// =============================================================== 7. Family and business
part("Family and business", "Records beyond money");

section({
  id: "family",
  title: "Family and documents",
  status: "complete",
  what: "People in the family, their identity details and documents (passport, PAN, policies, deeds), linked to accounts and properties.",
  from: ["Details and files you add. Identity numbers and every file are encrypted on this computer."],
  why: "Everything a family needs in an emergency, in one private place.",
  flow: {
    title: "Keeping a document",
    rows: [
      [src("a", "A file and its details")],
      [step("b", "Type checked from the file itself")],
      [step("c", "Encrypted and stored on this computer")],
      [res("d", "Under the person, account or property it belongs to")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["c", "d"],
    ],
  },
});

section({
  id: "books",
  title: "Business books",
  status: "beta",
  what: "For a small business: invoices with GST, payments, a ledger, profit and loss, a balance sheet and a GST summary.",
  from: ["Invoices and payments you record; each posts the double entries for you."],
  calc: [
    ["Line", "Quantity × price; tax on each line, rounded to the paisa"],
    ["Within the state", "Tax split equally into CGST and SGST"],
    ["Between states", "All of it IGST"],
    [
      "Rates offered",
      "0, 5, 18 and 40% (GST 2.0, from 22 September 2025), 12 and 28% for older invoices, 0.25 and 3% special rates",
    ],
  ],
  why: "Every invoice books its own entries, so the ledger always balances.",
  flow: {
    title: "From an invoice to the books",
    rows: [
      [src("a", "Invoice lines and the customer's state")],
      [step("b", "Line amounts and tax")],
      [rule("c", "Same state as the business?")],
      [step("d", "CGST + SGST"), step("e", "IGST")],
      [res("f", "Invoice, ledger entries, GST summary")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["c", "d", "yes"],
      ["c", "e", "no"],
      ["d", "f"],
      ["e", "f"],
    ],
  },
  limits: ["Have a CA review the GST summary before filing."],
});

section({
  id: "board",
  title: "Board",
  status: "beta",
  what: "A free-form canvas to lay out ideas, plans and notes next to live figures.",
  from: ["Notes and shapes you place; live cards read the same figures as the screens."],
  why: "Some planning is easier to see than to list.",
  flow: {
    title: "A board",
    rows: [[src("a", "Notes and shapes")], [step("b", "Live figure cards")], [res("c", "Saved board")]],
    edges: [
      ["a", "b"],
      ["b", "c"],
    ],
  },
});

// =============================================================== 8. Safety
part("Safety", "Your data");

section({
  id: "security",
  title: "Security, privacy and backup",
  status: "complete",
  what: "How your data is kept safe on this computer, and how to keep a copy.",
  from: [
    "Your password is stored only as a slow, salted hash (Argon2id); a second step (an authenticator code or a passkey) can be added.",
    "Identity numbers and every document are encrypted (AES-256) with a key made on this computer.",
    "A backup is one file, sealed with a passphrase you choose; it restores on any install of the app.",
    "Every change that matters is written to an audit log you can read.",
  ],
  why: "No server holds a copy of your books, so the backup is yours to keep.",
  flow: {
    title: "Making and restoring a backup",
    rows: [
      [src("a", "Your household's records and documents")],
      [step("b", "Sealed with your passphrase")],
      [res("c", "Backup file you keep")],
      [step("d", "Restore: passphrase checked, every link checked to stay inside the backup")],
      [res("e", "Your books, exactly as they were")],
    ],
    edges: [
      ["a", "b"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e"],
    ],
  },
});

// =============================================================== the overview
const overview = flow({
  title: "Financiere in one picture: from what you bring in to what you see",
  width: 1000,
  bands: [
    { row: 0, label: "You bring in" },
    { row: 1, label: "The ledger" },
    { row: 2, label: "The rules" },
    { row: 3, label: "The figures" },
    { row: 4, label: "You see" },
    { row: 5, label: "You keep" },
  ],
  rows: [
    [
      src("i1", "Bank statements"),
      src("i2", "Scanned receipts and bills"),
      src("i3", "Entries by hand"),
      src("i4", "Rates, prices and values"),
    ],
    [
      step("l1", "Accounts with opening balances"),
      step("l2", "Transactions"),
      step("l3", "Bills, goals, budgets"),
    ],
    [
      rule("r1", "Categories and rules"),
      rule("r2", "Transfers, splits, refunds"),
      rule("r3", "Currency conversion"),
      rule("r4", "Who may see which account"),
    ],
    [
      step("f1", "Balances"),
      step("f2", "Month: received, spent, kept"),
      step("f3", "Budgets and left to spend"),
      step("f4", "Goals, investments, net worth"),
    ],
    [
      res("o1", "Home"),
      res("o2", "Budgets"),
      res("o3", "Reports"),
      res("o4", "Plan and goals"),
      res("o5", "Wealth"),
    ],
    [src("k1", "Exports"), src("k2", "Encrypted backup"), src("k3", "Documents")],
  ],
  bandArrows: true,
  boxMax: 210,
});

// =============================================================== page
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const badge = (status) =>
  status === "complete"
    ? `<span class="badge ok"><i></i>Complete</span>`
    : `<span class="badge beta"><i></i>Beta · under development</span>`;

let n = 0;
let partNo = 0;
const toc = [];
const body = [];
for (const s of sections) {
  if (s.type === "part") {
    partNo++;
    n = 0;
    toc.push(`<li class="toc-part"><span>${partNo}</span>${esc(s.title)}</li>`);
    body.push(
      `<header class="part" id="part-${partNo}"><p class="eyebrow">Part ${partNo} · ${esc(s.group)}</p><h2>${esc(s.title)}</h2></header>`,
    );
    continue;
  }
  n++;
  const num = `${partNo}.${n}`;
  toc.push(
    `<li><a href="#${s.id}"><span>${num}</span>${esc(s.title)}<b class="dot ${s.status === "complete" ? "ok" : "beta"}" aria-label="${s.status}"></b></a></li>`,
  );
  body.push(`<section class="topic" id="${s.id}">
  <div class="topic-head"><p class="num">${num}</p><h3>${esc(s.title)}</h3>${badge(s.status)}</div>
  <p class="lead">${s.what}</p>
  <div class="cols">
    <div>
      <h4>Where it comes from</h4>
      <ul>${s.from.map((f) => `<li>${f}</li>`).join("")}</ul>
    </div>
    <div>
      ${
        s.calc
          ? `<h4>How it is calculated</h4><table class="calc"><tbody>${s.calc
              .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
              .join("")}</tbody></table>`
          : ""
      }
      <h4>Why</h4><p>${s.why}</p>
      ${s.limits ? `<div class="note"><h4>Good to know</h4><ul>${s.limits.map((l) => `<li>${l}</li>`).join("")}</ul></div>` : ""}
    </div>
  </div>
  <div class="chart">${flow(s.flow)}</div>
</section>`);
}

const statusRows = sections
  .filter((s) => s.type === "section")
  .map((s) => `<tr><td><a href="#${s.id}">${esc(s.title)}</a></td><td>${badge(s.status)}</td></tr>`)
  .join("");

const html = `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Financiere User Guide</title>
<meta name="description" content="How Financiere works: where every figure comes from, how it is calculated and why.">
<style>
  :root {
    --paper: #fafaf8; --card: #ffffff; --ink: #171715; --muted: #5a5a54; --line: #e3e3dd; --quiet: #f1f1ec;
    --brand: #0b7a57; --brand-soft: #e3f1ea; --brand-ink: #064e37;
    --amber: #b7791f; --amber-soft: #fbf3db; --amber-ink: #5c3d06;
  }
  * { box-sizing: border-box; }
  html { background: var(--paper); }
  body { margin: 0; color: var(--ink); background: var(--paper);
    font: 15px/1.6 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif;
    -webkit-font-smoothing: antialiased; }
  a { color: inherit; }
  code { font: 13px/1 "Cascadia Mono", Consolas, monospace; background: var(--quiet); padding: 2px 5px; border-radius: 4px; }
  .page { max-width: 1080px; margin: 0 auto; padding: 0 32px; }

  /* cover */
  .cover { min-height: 100vh; display: grid; grid-template-rows: auto 1fr auto; padding: 48px 0; }
  .brandmark { display: flex; align-items: center; gap: 12px; font-weight: 600; font-size: 18px; }
  .brandmark svg { width: 40px; height: 40px; }
  .cover-main { align-self: center; max-width: 720px; }
  .cover h1 { font-size: 56px; line-height: 1.05; letter-spacing: -0.02em; margin: 0 0 20px; font-weight: 600; }
  .cover .sub { font-size: 20px; color: var(--muted); margin: 0 0 32px; max-width: 34ch; }
  .legend { display: flex; flex-wrap: wrap; gap: 24px; font-size: 14px; color: var(--muted); }
  .cover-foot { display: flex; justify-content: space-between; color: var(--muted); font-size: 13px; border-top: 1px solid var(--line); padding-top: 16px; }

  /* badges */
  .badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; padding: 3px 10px;
    border-radius: 999px; white-space: nowrap; }
  .badge i { width: 7px; height: 7px; border-radius: 50%; display: inline-block; }
  .badge.ok { background: var(--brand-soft); color: var(--brand-ink); } .badge.ok i { background: var(--brand); }
  .badge.beta { background: var(--amber-soft); color: var(--amber-ink); } .badge.beta i { background: var(--amber); }
  .dot { width: 8px; height: 8px; border-radius: 50%; margin-left: auto; flex: none; }
  .dot.ok { background: var(--brand); } .dot.beta { background: var(--amber); }

  /* contents */
  .contents { padding: 64px 0; border-top: 1px solid var(--line); }
  .contents h2, .overview h2, .status h2 { font-size: 28px; margin: 0 0 8px; font-weight: 600; letter-spacing: -0.01em; }
  .intro { color: var(--muted); margin: 0 0 32px; max-width: 64ch; }
  .toc { list-style: none; padding: 0; margin: 0; columns: 2; column-gap: 48px; }
  .toc li { break-inside: avoid; }
  .toc-part { display: flex; gap: 12px; font-weight: 600; margin: 20px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .toc a { display: flex; align-items: center; gap: 12px; text-decoration: none; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .toc a:hover { color: var(--brand); }
  .toc span { color: var(--muted); font-variant-numeric: tabular-nums; min-width: 28px; }

  .overview, .status { padding: 64px 0; border-top: 1px solid var(--line); }
  .status table { width: 100%; border-collapse: collapse; }
  .status td { padding: 10px 0; border-bottom: 1px solid var(--line); }
  .status td:last-child { text-align: right; }
  .status a { text-decoration: none; }

  /* parts and topics */
  .part { padding: 80px 0 24px; border-top: 1px solid var(--line); }
  .eyebrow { margin: 0 0 6px; font-size: 13px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--brand); }
  .part h2 { font-size: 36px; margin: 0; font-weight: 600; letter-spacing: -0.015em; }
  .topic { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 28px 28px 24px; margin: 24px 0; }
  .topic-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .topic-head .num { margin: 0; color: var(--muted); font-variant-numeric: tabular-nums; font-size: 15px; }
  .topic h3 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.01em; }
  .topic-head .badge { margin-left: auto; }
  .lead { font-size: 17px; margin: 12px 0 20px; max-width: 70ch; }
  .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 32px; align-items: start; }
  h4 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 20px 0 8px; font-weight: 600; }
  .cols > div > h4:first-child { margin-top: 0; }
  ul { margin: 0; padding-left: 18px; } li { margin: 4px 0; }
  .calc { width: 100%; border-collapse: collapse; font-size: 14px; }
  .calc th { text-align: left; font-weight: 600; padding: 8px 12px 8px 0; vertical-align: top; width: 34%; border-bottom: 1px solid var(--line); }
  .calc td { padding: 8px 0; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
  .note { margin-top: 16px; background: var(--amber-soft); border-radius: 8px; padding: 4px 16px 12px; color: var(--amber-ink); }
  .note h4 { color: var(--amber-ink); }
  .flow { margin: 0; }
  .chart { margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--line); }
  .chart .flow svg { max-width: 760px; display: block; margin: 0 auto; }
  .flow figcaption { font-size: 12px; color: var(--muted); text-align: center; margin-top: 8px; }
  .overview .flow { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
  .key { display: flex; flex-wrap: wrap; gap: 20px; font-size: 13px; color: var(--muted); margin: 0 0 20px; }
  .key b { display: inline-block; width: 18px; height: 12px; border-radius: 3px; vertical-align: -1px; margin-right: 6px; }
  footer.end { padding: 48px 0 64px; color: var(--muted); font-size: 13px; border-top: 1px solid var(--line); margin-top: 48px; }

  @media (max-width: 820px) { .cols { grid-template-columns: 1fr; } .toc { columns: 1; } .cover h1 { font-size: 40px; } .page { padding: 0 16px; } }
  @media print {
    @page { size: A4; margin: 14mm 12mm; }
    html, body { background: #fff; }
    body { font-size: 11.5pt; }
    .page { padding: 0; max-width: none; }
    .cover { min-height: 260mm; padding: 0; }
    .contents, .overview, .status, .part { break-before: page; border-top: 0; padding-top: 0; }
    .topic { break-inside: avoid; border-color: #ddd; }
    .part { padding-bottom: 8px; }
    a { text-decoration: none; }
  }
</style>
</head>
<body>
<div class="page">
  <section class="cover">
    <div class="brandmark"><svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#171715"/><path d="M18 20h28M18 32h20M18 44h12" stroke="#fafaf8" stroke-width="5" stroke-linecap="round"/><circle cx="46" cy="44" r="7" fill="#e8b33a"/></svg>Financiere</div>
    <div class="cover-main">
      <p class="eyebrow">User guide</p>
      <h1>How your money is counted</h1>
      <p class="sub">Where every figure comes from, how it is worked out, and why. One page per part of the app.</p>
      <div class="legend">${badge("complete")} built and in use&nbsp;&nbsp;&nbsp;${badge("beta")} works, still being finished</div>
    </div>
    <div class="cover-foot"><span>Version ${esc(VERSION)}</span><span>${esc(DATE)}</span></div>
  </section>

  <section class="contents">
    <h2>Contents</h2>
    <p class="intro">Start with the picture of the whole app, then read any part on its own. Every part follows the same order: what it shows, where it comes from, how it is calculated, and why.</p>
    <ol class="toc">
      <li><a href="#overview"><span>—</span>The whole app in one picture</a></li>
      <li><a href="#status"><span>—</span>What is complete and what is in beta</a></li>
      ${toc.join("\n      ")}
    </ol>
  </section>

  <section class="overview" id="overview">
    <h2>The whole app in one picture</h2>
    <p class="intro">Everything you bring in becomes a line in the ledger. A small set of rules decides what each line means, and the same figures feed every screen, so the screens never disagree.</p>
    <div class="key"><span><b style="background:#f1f1ec;border:1px solid #c9c9c0"></b>What you bring in</span><span><b style="background:#fff;border:1.4px solid #171715"></b>What the app does</span><span><b style="background:#fbf3db;border:1px solid #b7791f"></b>A rule that decides</span><span><b style="background:#e3f1ea;border:1px solid #0b7a57"></b>What you see</span></div>
    ${overview}
  </section>

  <section class="status" id="status">
    <h2>What is complete and what is in beta</h2>
    <p class="intro">Complete parts are built and in everyday use. The money figures (balances, the month on the home screen, budgets, left to spend, reports, net worth and investment gains) were checked against a hand-worked example and against real data, figure by figure. Beta parts work, but are still being finished; check their results.</p>
    <table><tbody>${statusRows}</tbody></table>
  </section>

  ${body.join("\n")}

  <footer class="end">
    <p>Financiere · version ${esc(VERSION)} · ${esc(DATE)}. Rules described here are the ones the app runs; the calculation audit that checked them is kept with the source.</p>
    <p>This guide explains how figures are derived. It is not tax or investment advice.</p>
  </footer>
</div>
</body>
</html>
`;

const out = join(here, "Financiere-User-Guide.html");
writeFileSync(out, html, "utf8");
console.log("wrote", out);

const edge = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
if (edge) {
  const pdf = join(here, "Financiere-User-Guide.pdf");
  execFileSync(
    edge,
    [
      "--headless",
      "--disable-gpu",
      "--no-pdf-header-footer",
      `--print-to-pdf=${pdf}`,
      `file:///${out.replace(/\\/g, "/")}`,
    ],
    { stdio: "ignore" },
  );
  console.log("wrote", pdf);
}
