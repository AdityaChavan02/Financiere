# Sure audit 009 — import formats, exports, restore

## import.rb (831), transaction/trade/account/category/merchant/rule imports, mint/qif/ynab/actual/pdf imports, import/preflight.rb, import/*_mapping.rb → `import_sessions`, `import_batches.format`, `packages/core/src/formats.ts`
- **Why**: people arrive with years of history in other tools and files; every format that works
  unattended removes a week of manual entry.
- **How (Sure)**:
  - `Import` is an STI base: upload → generate rows (CSV column mapping with signage convention and
    date format) → *mappings* steps (accounts, categories, tags, account types) → `publish` as a
    background job; `Preflight` checks before publishing; rows kept in `import_rows`; revert job.
  - QIF is parsed by a 600-line class: account blocks, `!Type` sections, investment actions, splits,
    opening balances, date-format detection, optional adjustment of an opening anchor.
  - Mint/YNAB/Actual are CSVs with known headers mapped to the same row shape; PDF import extracts
    text and asks an LLM provider to structure it.
- **Financer**:
  - One neutral staged shape (`Staged`) and pure readers in core: QIF, OFX/QFX (SGML and XML, FITID),
    Mint, YNAB, Actual, a PDF text-layer statement reader, and CSVs of trades, accounts, categories,
    merchants and rules. The file's type is **detected from its content**.
  - A file is staged server-side and nothing is written until the person has seen the review screen:
    counts, date range, in and out, which names need an account decision, categories that would be
    created, transfers found, and every warning (ambiguous day/month order, split totals that do
    not add up, unreadable rows).
  - **Safety against double work**: the session is claimed in the same transaction as the import (a
    double click cannot import twice); rows de-duplicate on the bank's own id (OFX FITID) or on the
    same content key the statement import uses, so re-importing a file, or the same data from another
    format, adds nothing; the whole import is one transaction and one undoable batch (transactions and
    trades).
  - QIF specifics: hierarchical categories (`Food:Dining` -> parent/child), `[Account]` transfers
    left as ordinary rows that the transfer matcher pairs, splits kept only when they add up, opening
    balance used when creating the account, investment actions to trades with commission, income
    actions to transactions, Quicken's apostrophe year.
  - PDF: dated lines with amounts; with a running balance each amount's direction comes from how the
    balance moved. Always flagged "check every row". Scans and photos need OCR (separate step).
  - Trades import refuses a sale of units that were never bought, listing the date.
  - Rules travel **by name** (category/merchant/tag/account names), so a rules file works on another
    install; the same applies to export.
  - Templates for each record type are downloadable.
- **Not carried over (and why)**:
  - Per-row editing of staged rows in the browser: the review is a summary plus warnings; fixing a
    file and re-uploading is faster for a few hundred rows. A row grid can follow if it is missed.
  - AI structuring of PDFs: arrives with the assistant/OCR steps; the deterministic reader is used.
  - Opening-anchor adjustment ("will_adjust_opening_anchor"): the account's opening balance is set
    from the file only when the account is created by the import.

## family/data_exporter.rb (907), data_importer.rb (1,662), sure_import.rb, family_export.rb, archived_export.rb → `backup-service.ts`, `routes/backup.ts`
- **Why**: leave, migrate or recover. Sure exports NDJSON of every record and re-imports it, remapping ids
  (a 1,662-line importer), with archived exports downloadable later.
- **Financer**:
  - One **sealed file**: gzip + AES-256-GCM under a key derived from the owner's passphrase (scrypt).
    Identity fields are written in the clear *inside* that seal and re-encrypted with the target
    install's own key, so a backup never depends on the old server's key. Documents and receipts are
    included (opt out) and re-sealed on restore.
  - **Restore keeps every id**, so no remapping code exists to get wrong, links between records and the
    binding of encrypted files to their records stay intact, and the loader is a single generic
    `INSERT ... FROM jsonb_populate_recordset` per table in foreign-key order (derived from the live
    schema, not hand-listed).
  - Restore is allowed only into an install with no people yet (a safe disaster-recovery path, not a
    merge). Closed accounting periods are reopened while loading and closed again after.
  - Derived data (account totals, holdings, analytics) is rebuilt by triggers and a refresh, not trusted
    from the file. Tested end to end: backup, restore into a database with a different key, same logins,
    same balances, identity field readable, document downloads.
- **Not carried over**: merging a backup into a non-empty install; audit history (a new install starts
  its own log and records the restore).
- **Round-trip exports added**: accounts, categories, merchants, rules (by name), trades as CSV and
  transactions as QIF, alongside the existing CSV/XLSX/JSON.
