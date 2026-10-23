# Roadmap

What is built, what is still being finished (beta), and what is planned, with what each is meant to accomplish. The long build log that used to live here is in git history (before commit "Tidy the repository").

## Built

Household and people with roles and private accounts; accounts, balances and loans; transactions with splits, transfers and refunds; statement import (CSV, Excel, PDF with text, OFX, QIF, Mint, YNAB, Actual); categories, rules and learned choices; foreign currencies; the home screen (received, spent, kept, left to spend); budgets with rollover; bills and recurring payments; goals and savings pots; the plan and projections with researched templates; net worth, investments (first in first out gains, annual return), properties, holdings and policies; reports, insights and alerts; family records and encrypted documents; security (authenticator codes, passkeys, single sign-on, API keys, sealed backups). See `docs/guide` for how each figure is derived.

## Beta

| Item | What is left |
|---|---|
| Windows installer and app | Code signing, automatic updates, Windows notifications, start with Windows |
| Scan a document | Always check the amount; reading quality depends on the photo |
| Assistant (Warren) and its memories | Streaming replies, a cost meter, voice |
| Business books and GST | Review by an accountant before filing; tax reports and reminders |
| Board | One editor at a time; no image export |
| Guided setup | Real-user testing |

## Planned

| Item | What it is meant to accomplish |
|---|---|
| Automatic updates | Every installed copy checks for a signed update, shows what changed, and installs it, with a safety copy of the database first |
| Code signing | Remove the "unknown publisher" warning on install |
| Sync between devices | Desktop, tablet and phone share one set of books over the internet while the data stays on the person's own devices |
| Mobile and tablet apps | The same screens in a native shell, reading from the synced data |
| Live prices (mutual funds, shares, gold) | Replace typed prices so investment values stay current without effort |
| Bank connections | Bring in transactions automatically, with the person's consent |
| Email and push alerts | Reach the person when a bill is due or a figure needs attention, not only inside the app |
| Scheduled reports | A monthly summary delivered on its own |
| Speech in and out | Ask and listen to answers hands free |
| Learned categories, deeper | Fewer "Needs a category" labels as the app learns each person's payees |
| Duplicate pending payments, merged | Keep a pending payment and its posted version as one |
| Per-person budgets | Private budgets for each person, beside the shared one |
| Tax guidance (80C, 80D, NPS) | Show how much of each limit is used, without giving advice |
| Reset financial data | Start again without removing the household |
| Hosted option and billing | A server version for people who want it, with payments switched on |

## Not planned

Personalised investment advice (it needs a regulated adviser in India). The plan shows generic mixes, and every figure is an editable assumption.

## Flags that stay

"Financiere" may collide with an existing trademark, and the clean-room status against the Sure project still needs a lawyer's confirmation before any public release. The repository is under AGPL-3.0, which requires publishing the source of any modified version offered to users over a network; confirm that is what is wanted before selling.
