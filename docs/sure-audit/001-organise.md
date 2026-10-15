# Sure audit 001 — organising transactions (tags, merchants, flags, splits, attachments)

Method: for each Sure file, record why it exists, how it is built (schema, logic, jobs, API), and what
Financer does with it. Sure source is read only; Financer's code is written from the behaviour described here.

## app/models/tag.rb, tagging.rb → `tags`, `transaction_tags` (migration 007)
- **Why**: free-form labels across categories ("Trip 2026"), many per transaction.
- **How**: `tags(family_id, name, color)` unique per family; `taggings` is a polymorphic join
  (taggable_type/id) so tags could attach to other records. Colour is a `#rrggbb` validated string from a
  fixed palette. A synthetic "Untagged" filter uses an opaque sentinel (`__untagged__`) so no real tag can
  collide with it. `replace_and_destroy!` re-points taggings to a replacement then deletes.
- **Financer**: unique index on `lower(name)` (Sure only had case-sensitive uniqueness, so "Travel" and
  "travel" could both exist). Plain join table (nothing else is taggable). The sentinel is the literal
  `none` query value. `DELETE /api/tags/:id?moveTo=` is replace_and_destroy, in one transaction, without
  duplicating links.

## app/models/merchant.rb, family_merchant.rb, provider_merchant.rb, family_merchant_association.rb → `merchants`
- **Why**: a merchant is the place behind a payee string. Family merchants are user-owned; provider
  merchants come from bank feeds, are shared across families, and carry a logo/website.
- **How**: single-table inheritance (`type`); unique (family_id, name) for family merchants and
  (source, name) / (provider_merchant_id, source) for provider ones. `find_or_create_with_name` survives a
  concurrent create by catching the unique violation inside a savepoint. `convert_to_family_merchant_for`
  copies a provider merchant into the family and re-points only that family's transactions, first marking
  those entries `user_modified` so a later sync does not revert it (issue #1977). `unlink_from_family`
  nulls the link and records it in `family_merchant_associations` (a 30-day "recently unlinked" list).
  Logos are generated from a website URL through BrandFetch.
- **Financer**: household merchants only for now (no bank feeds yet, so no provider merchants and no
  association table). Creation relies on the unique index (409 on duplicate).
  `POST /api/merchants/from-payees` creates merchants from payees that repeat (2 or more) and links the
  matching unlinked transactions — a deterministic stand-in for Sure's AI auto-detect; idempotent. Logos
  from a third-party CDN are deliberately not fetched: a private ledger should not leak merchant names to a
  CDN. **Gap carried to the connector phase**: provider merchants and unlink tracking.

## app/models/transaction.rb (kind, flags) → `transactions.kind`, `excluded`, `notes`, `user_modified`, `in_analytics`
- **Why**: not every movement of money should count as spending. Sure encodes this as `kind` (standard,
  funds_movement, cc_payment, loan_payment, one_time, investment_contribution) with `BUDGET_EXCLUDED_KINDS`,
  plus an entry-level `excluded` flag.
- **How**: `kind` is an enum column; analytics queries repeat the kind filter in many places.
  `user_modified` + `locked_attributes` stop provider syncs overwriting manual edits.
- **Financer**: transfers stay `is_transfer`; `kind` carries one_time / cc_payment / loan_payment /
  investment_contribution. A stored generated column **`in_analytics`**
  (`NOT is_transfer AND NOT excluded AND kind <> 'one_time'`) is the single predicate, and the
  **`analytics_lines` view** is the single source every report reads, so dashboard, budgets and future
  reports cannot disagree. Balances still include excluded and one-time rows (the money moved).
  `user_modified` is set on any manual edit and rules never re-categorise such rows.

## app/models/transaction/splittable.rb → `transaction_splits`, `is_split`
- **Why**: one receipt, several categories.
- **How (Sure)**: creates child entries with `parent_entry_id` and excludes the parent. Children are real
  entries, so balance maths must remember to ignore one side.
- **Financer (different on purpose)**: parts are allocations in `transaction_splits`, never ledger rows;
  the parent keeps the one real movement, so account balances and `account_totals` cannot double count.
  Deferred constraint triggers force the parts to sum to the transaction at commit, and also block editing
  the amount of a split transaction.

## Transaction attachments (`has_many_attached` in transaction.rb, transaction_attachments_controller.rb) → `transaction_attachments`
- **Why**: keep the receipt with the transaction.
- **How (Sure)**: Active Storage; at most 10 files of 10 MB each, JPEG/PNG/GIF/WebP/PDF, family-scoped access.
- **Financer**: same limits, but the file type is decided from bytes (magic numbers), contents are encrypted
  at rest (AES-256-GCM, AAD bound to the attachment id), served with `nosniff` and `no-store`, the count is
  enforced under a row lock so concurrent uploads cannot exceed the cap, and the blob is removed if the
  database insert fails.

## Not carried over yet (with reason)
- `exchange_rate` in `transactions.extra`: arrives with the multi-currency step.
- Pending-transaction flags per provider (`PENDING_PROVIDERS`): belongs to the connector framework.
- `investment_activity_label`: arrives with investments.
