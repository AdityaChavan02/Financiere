# Bank logos

The small coloured marks shown in front of a bank's name (the setup screen's bank list and the account cards) are the files in `apps/web/public/banks/`, 24 banks.

## Where they came from

The collection `auraveni/global-bank-logos` on GitHub (MIT licence, "Copyright (c) 2026 Bank Logos Collection"), folder `assets/bank/indian-bank/`, fetched on 2026-10-23. The files were checked before use: plain vector paths, no scripts, no event handlers, no embedded images, no external references.

A second collection, `harshitkushwahh/indian-bank-logos` (MIT for code, "logo assets remain property of respective banks"), was looked at and not used.

## What the licence does and does not cover

- The MIT licence covers the copyright in that collection: it lets this product copy and ship the files.
- It does **not** give any right in the banks' trademarks. The logos remain the property of the banks. Nothing in this repository can grant that, and neither collection claims to.
- Banks do defend their marks against third-party apps: PNC and TD Bank both sued Plaid over bank logos shown in its login screens (TD settled; the PNC case was not decided on the claims).

## How they are used, to stay on the defensible side

- Only to identify which bank an account is with, at icon size, directly beside the bank's own name.
- Never as this product's branding, never implying that a bank endorses, partners with or is connected to Financiere.
- A name the app does not recognise shows no logo, rather than a wrong one.

## Before selling

Ask the lawyer to confirm this use, or to approve removing it. Removal is deliberately small: delete `apps/web/public/banks/` and make `bankLogo()` in `apps/web/src/lib/banks.ts` return `null`; every screen then shows the bank name alone.
