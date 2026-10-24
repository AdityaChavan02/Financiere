<p align="center">
  <img src="docs/assets/banner.png" alt="Financiere: your family's money, counted right" width="100%">
</p>

<p align="center">
  Accounts, budgets, bills, goals and investments in one calm place.<br>
  Every figure explained, and every byte kept on your own computer.
</p>

<p align="center">
  <a href="https://github.com/AdityaChavan02/Financiere/releases/latest"><img src="https://img.shields.io/badge/Download_for_Windows-0b7a57?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows"></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.1.0_preview-171715" alt="Version 0.1.0 preview">
  <img src="https://img.shields.io/badge/platform-Windows_10_and_11-171715" alt="Windows 10 and 11">
  <img src="https://img.shields.io/badge/data-stays_on_your_computer-0b7a57" alt="Data stays on your computer">
  <img src="https://img.shields.io/badge/licence-proprietary-171715" alt="Proprietary licence">
</p>

---

## What it is

Financiere is a personal and family finance app. It keeps your accounts, spending, bills, goals, investments, property and important documents together, and shows you three things without effort: what is left to spend this month, what needs your attention, and whether your money is heading where you want it to.

It is built for Indian households: rupees with lakh and crore grouping, the April to March financial year, GST for small businesses, and the everyday ways Indian banks write their statements.

Two ideas shaped it.

- **Your data stays with you.** Your books are never sent to a server. The database lives in a folder on your computer, and the app works without an internet connection. The one thing it contacts is GitHub, to check whether a newer version exists; that check carries no personal data.
- **The numbers have to be right.** Every figure is worked out by one set of rules, shared by every screen, and checked against a hand worked example. The user guide shows where each figure comes from and why.

<p align="center">
  <img src="docs/assets/dashboard.png" alt="The Financiere dashboard" width="92%">
  <br><em>The dashboard: what you have, what you spent, and what is left, in one view. (A fictional family's data.)</em>
</p>

## Download

**[Download the Windows installer](https://github.com/AdityaChavan02/Financiere/releases/latest)** (about 160 MB)

1. Download `Financiere_0.1.0_x64-setup.exe` from the latest release.
2. Run it. There is nothing to configure, no database to install and no account to make.
3. Open Financiere from the Start menu and create your household.

That is all. The installer carries everything the app needs, including the models that read photos of receipts, so nothing is downloaded later.

| | |
|---|---|
| **Works on** | Windows 10 and 11, 64 bit. If a Windows 10 machine lacks Microsoft's WebView2 component, the installer fetches it once, which needs internet that one time. |
| **Where your data lives** | `%APPDATA%\Financiere` (your database, your documents and your encryption key) |
| **Uninstalling** | Removes the app and keeps your data folder, so installing again opens the same books |
| **Backup** | Settings, then Backup makes one sealed file with a passphrase you choose |

> **A preview release.** Until the installer is code signed, Windows may say "unknown publisher". Choose `More info`, then `Run anyway`. Because no server holds a copy of your books, keep a backup somewhere safe.

New to the app? Start with the **[user guide](docs/guide/Financiere-User-Guide.pdf)**. It shows, with a flow chart for every part, where each number comes from.

## A look around

<table>
  <tr>
    <td width="50%"><img src="docs/assets/transactions.png" alt="Transactions"><br><em>Transactions: search, filter, and fix a category with one click.</em></td>
    <td width="50%"><img src="docs/assets/plan.png" alt="The plan"><br><em>The plan: researched strategies, the mix you aim for, and what to expect.</em></td>
  </tr>
  <tr>
    <td><img src="docs/assets/reports.png" alt="Reports"><br><em>Reports: money in and out by month and by category.</em></td>
    <td><img src="docs/assets/investments.png" alt="Investments"><br><em>Investments: what you hold, your gains and your return.</em></td>
  </tr>
  <tr>
    <td><img src="docs/assets/insights.png" alt="Insights"><br><em>Insights: what stands out, with the evidence beside it.</em></td>
    <td><img src="docs/assets/dashboard-dark.png" alt="Dark mode"><br><em>Light and dark, and thirteen colour themes.</em></td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/phone.png" alt="Phone layout" width="26%">
  <br><em>The same screens, laid out for a phone.</em>
</p>

## Features

Each part is marked **Available** (built, in everyday use, and its figures checked) or **Beta** (works, still being finished). The user guide marks them the same way.

### Available now

| Area | What you can do |
|---|---|
| **Accounts** | Bank accounts, cards, cash, loans, investment accounts, property and vehicles, each with its balance. Money you owe is kept as a negative balance. |
| **Transactions** | Add, search, filter and edit. Split one payment across categories. Transfers between your own accounts are matched and left out of spending. A refund is linked to the purchase it undoes. |
| **Bringing data in** | Bank statements as CSV, Excel (new and old), PDF with text, OFX and QIF, plus exports from Mint, YNAB and Actual. You review everything before it is saved. Importing the same file twice adds nothing, and an import can be undone. |
| **Categories and rules** | A tree of about 280 categories with icons. Rules that name payees and amounts. The app remembers your own choices. A transaction with no category shows a `Needs a category` label that opens a searchable list. |
| **This month** | Received, spent, kept and left to spend, compared with the same days last month. A coming up view of the next 7, 30 and 60 days. |
| **Budgets** | A budget per category, with unused money rolling into next month, a daily amount you can spend, and a clear status. Bills still to pay are held against their budget. |
| **Bills and recurring payments** | Rent, utilities, subscriptions, EMIs and expected income. Overdue items are flagged, and price rises on subscriptions are noticed. |
| **Goals** | Targets with dates, backed by one or more of your accounts, divided into pots. Sinking funds for known future costs. Money owed to you and by you. |
| **The plan** | Seven researched strategies, or your own. A roadmap from one month to seventy five years, shown in today's money and in future money, with every assumption visible and editable. |
| **Wealth** | Net worth across accounts, gold, silver, bonds, deposits and property. Foreign currency accounts at the rate you set. Loans with their full schedule. Insurance policies and their renewal dates. |
| **Investments** | Holdings, cost, value and gain. Capital gains worked out oldest purchase first, split into short term and long term. Your yearly return. |
| **Reports** | Money in and out by month, the financial year, spending by category and payee, a cash flow chart, and print or save as PDF. Exports as CSV, Excel, JSON and QIF. |
| **Family and documents** | People with identity details kept encrypted, and documents stored encrypted, linked to a person, account or property. Accounts can be shared with the household or kept private. |
| **Insights and alerts** | Short notes on what stands out, each with the evidence behind it. A bell for bills due, expiring documents and goals that need attention. |
| **Security** | Authenticator app codes, passkeys, single sign on, API keys, and a sealed backup you can restore on any copy of the app. An audit log of every change that matters. |
| **Everyday comfort** | Search everything with `Ctrl K`. Light and dark. Thirteen colour themes. Works with the keyboard and screen readers. A layout for phones. |

### Beta

These parts work but are still being finished.

| Part | What it does | What is left |
|---|---|---|
| **Windows installer** | One file that installs everything and sets up the data folder on first start. | Code signing, Windows notifications, start with Windows |
| **Automatic updates** | Checks for a signed update a few seconds after opening, shows what changed, and asks before installing; makes a safety copy of your database first. | Not yet carried through a real version-to-version update |
| **Scan a document** | Photograph or upload a receipt, bill, payslip or statement. It is read on your computer and entered only after you check it. | Always check the amount. Reading quality depends on the photo. |
| **Assistant (Warren)** | Ask about your money in plain words. Built in answers need no internet. A language model can be added, with a clear list of what it would be sent. Changes are only proposals until you confirm. | Streaming replies, a cost meter, voice |
| **Business books** | Invoices with GST, payments, a ledger, profit and loss, a balance sheet and a GST summary. | Review by an accountant before you file. Tax reports and reminders. |
| **Board** | A free form canvas for plans and notes, next to live figures. | One editor at a time, no image export |
| **Guided setup** | A short first run that picks your banks, areas to track and favourite categories. | Testing with real people |

### Roadmap

What is planned, and what each item is meant to achieve. The full list is in [docs/ROADMAP.md](docs/ROADMAP.md).

| Planned | What it is meant to accomplish |
|---|---|
| **Code signing** | Remove the "unknown publisher" warning when installing. |
| **Sync between devices** | Desktop, tablet and phone share one set of books over the internet, while the data stays on your own devices. |
| **Phone and tablet apps** | The same screens in a native app, reading the synced data. |
| **Live prices** | Shares, mutual funds and gold at today's price, so investment values stay current without typing. |
| **Bank connections** | Bring transactions in automatically, with your consent. |
| **Email and push alerts** | Tell you when a bill is due or a figure needs attention, even when the app is closed. |
| **Scheduled reports** | A monthly summary that arrives on its own. |
| **Speech** | Ask a question out loud and hear the answer. |
| **Smarter categories** | Fewer `Needs a category` labels, as the app learns your payees. |
| **Tax guidance** | Show how much of each limit (80C, 80D, NPS) is used, without giving advice. |
| **Per person budgets** | Private budgets for each person, beside the shared one. |

## How the numbers are worked out

One rule set feeds every screen, so the dashboard, the budgets and the reports can never disagree.

- Money is stored as whole units of the smallest coin (paise, cents). There is no floating point in any amount.
- A transfer between your own accounts is not spending. A refund reduces the purchase it belongs to, in the same month and category.
- Foreign amounts use the rate on the day, or the latest earlier rate you set. With no rate, an amount is left out and said so, never guessed.
- Left to spend is what your budgets still have free, after bills still to pay and after anything spent without a category.
- A hand worked household, with every figure computed on paper first, runs as a test on every change (`apps/api/test/ca-worked-example.test.ts`). The audit that found and fixed nine errors is in [docs/audits](docs/audits/CALCULATION-AUDIT-2026-10-21.md).

## Privacy and security

- **Local first.** The database, your documents and your encryption key are in one folder on your computer. Nothing is uploaded.
- **Encrypted at rest.** Identity numbers and every document are encrypted with AES 256 GCM, using a key made on your computer.
- **Strong sign in.** Passwords are stored only as Argon2id hashes. Authenticator codes, passkeys and single sign on are supported. Sign in attempts are limited per client and per account.
- **Reading photos stays on the device.** Receipts are read by a model that runs inside the app. No third party is contacted.
- **Private accounts are private.** They are hidden by the database itself, from everyone but their owner and the people they are shared with.
- **A careful backup path.** A backup restores only into itself: every link must point inside the backup, so a crafted file cannot reach another household.

Details and the full audit: [docs/SECURITY.md](docs/SECURITY.md) and [docs/audits](docs/audits/SECURITY-AUDIT-2026-10-19.md).

## For developers

### What it is made of

| Layer | Technology |
|---|---|
| Domain logic | TypeScript package with no input or output (`packages/core`) |
| API | Fastify 5, PostgreSQL SQL migrations, Zod validation, Argon2id, WebAuthn, OpenID Connect |
| Screens | React 19, Vite, Tailwind 4, Radix, React Query, Recharts, React Flow |
| Database in the app | PGlite (PostgreSQL compiled to WebAssembly), the same SQL as the server |
| Database on a server | PostgreSQL 18 with pgvector |
| Windows shell | Tauri 2 (Rust) around a local engine on Node |
| Reading photos | PaddleOCR PP OCRv6 through ONNX Runtime Web, three accuracy levels |
| Tests | Vitest, Playwright and axe for accessibility |

### One codebase, two ways to run

| | Windows app | Server stack |
|---|---|---|
| Database | PGlite inside the app | PostgreSQL in a container |
| Data lives in | `%APPDATA%\Financiere` | a Docker volume |
| Started by | the app window | `docker compose up` |

The engine runs the unchanged API. The whole API test suite also runs on PGlite (`TEST_DB=pglite`), so the two cannot drift apart. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Repository layout

```
apps/api        the API, its migrations and its tests
apps/web        the screens and the browser tests
apps/desktop    the Windows app: Tauri shell, local engine, installer build
packages/core   the rules: money, budgets, loans, goals, investments, invoices
deploy          the server option: Dockerfile, nginx, docker compose
docs            user guide, design system, architecture, audits, research, roadmap
tools           benchmarks, the design check, the README picture scripts
```

### Run it from source

You need Node 22 or newer and pnpm 10.

```
pnpm install
pnpm --filter @financer/web ocr:models        # downloads the reading models once, checked by hash
pnpm dev:api                                  # the API; needs a PostgreSQL and DATABASE_URL set
pnpm dev:web                                  # the screens
```

### Build the Windows installer

You also need Rust and the Visual Studio C++ build tools.

```
pnpm --filter @financer/web build
pnpm --filter @financer/desktop build
```

The installer appears in `apps/desktop/src-tauri/target/release/bundle/nsis`. More in [apps/desktop/README.md](apps/desktop/README.md).

### Run the server stack

```
python deploy/make_env.py
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

Then open `http://127.0.0.1:3200`. `FINANCER_REGISTRATION` in `deploy/.env` decides who can sign up: `first` (a private install), `open` or `closed`.

### Tests

```
pnpm --filter @financer/core test             # 261 tests
pnpm --filter @financer/api test              # 339 tests, needs PostgreSQL (or TEST_DB=pglite)
pnpm --filter @financer/web test              # 39 tests
pnpm --filter @financer/web e2e               # 46 browser tests, including accessibility and design rules
pnpm lint && pnpm typecheck
```

### Speed

Years of history open as fast as a month. On a household with 63,000 transactions the home screen answers in about 45 ms, and the insights and category screens in about 30 ms. The scale test (`apps/api/test/scale.test.ts`) holds those screens to a budget on every run. Details in [docs/audits](docs/audits/PERFORMANCE-AND-LOCAL-FIRST.md).

## Documentation

| | |
|---|---|
| [User guide](docs/guide/Financiere-User-Guide.pdf) | How every part works, with a flow chart for each |
| [Design system](docs/design/DESIGN-SYSTEM.md) | Colours, type, spacing, motion and the rules behind them |
| [Architecture](docs/ARCHITECTURE.md) | How the pieces fit |
| [Security](docs/SECURITY.md) | How your data is protected |
| [Audits](docs/audits) | The calculation, security and speed audits |
| [Research](docs/research) | Why the reading engine and the plan strategies were chosen |
| [Roadmap](docs/ROADMAP.md) | What is built, in beta and planned |

## Licence and notices

Financiere is proprietary software. See [LICENSE](LICENSE). The installer carries only compiled code, never the source; downloading and running the app does not grant any right to its source, and the source is not published.

The plan strategies are general education, not investment advice. The capital gains figures are indicative and should be reviewed by an accountant before a tax return is filed. "Financiere" is a working name and has not been cleared as a trademark. See [docs/PROVENANCE.md](docs/PROVENANCE.md).

<p align="center"><em>Built so a family can see where it stands, and trust the number it is looking at.</em></p>
