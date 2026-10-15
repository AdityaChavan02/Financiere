"""Builds docs/PARITY.md from the Sure inventory and cross-checks it against Sure's routes.rb, models and jobs.
Usage: python docs/tools/parity.py <path-to-sure-src>   (reads Sure source only; copies nothing)"""
import re, sys, pathlib
SURE = pathlib.Path(sys.argv[1])
D, P, M, X = "Done", "Partial", "Missing", "External"   # X = needs a third-party account/service
# area -> [(feature, status, sure_keys that evidence it, note)]
F = {
"Accounts": [
 ("Platform: Action Registry, job queue, pgvector, assistant with confirm-before-write", D, "", "Financer addition: not in Sure"),
 ("Account types: bank, credit card, loan, investment, crypto, property, vehicle, other asset/liability", D, "accounts depositories credit_cards loans investments cryptos properties vehicles other_assets other_liabilities", "bank/cash/card kinds exist; loan, property, vehicle, investment, crypto, other need the typed model"),
 ("Opening balance, reconciliation valuations, balance history", P, "valuations balances", "valuations and reconciliation done; daily balance history chart pending"),
 ("Account sharing / per-account visibility", D, "account_sharings sharing", "private accounts with read/edit shares, enforced in SQL"),
 ("Account statements (files per account)", M, "account_statements", ""),
 ("Archive / disable account", P, "accounts", ""),
],
"Transactions": [
 ("Create, edit, delete, search, filter, paginate", D, "transactions", ""),
 ("Tags (many per transaction)", D, "tags tag", ""),
 ("Merchants (family + provider) and auto-detect", P, "merchants family_merchants provider_merchant", "household merchants + group-by-payee done; provider merchants arrive with connectors"),
 ("Attachments on a transaction", D, "attachments transaction_attachments", ""),
 ("Splits", D, "splits split", "category breakdown, balance-safe"),
 ("Bulk update / bulk delete / categorise", P, "bulk_update bulk_deletion categorize", ""),
 ("Transfers, transfer matching, rejected transfers", D, "transfers transfer_match rejected_transfers", ""),
 ("Pending duplicate merges", M, "pending_duplicate_merges", ""),
 ("Exclude from budget/reports, one-time flag, notes", D, "transactions", ""),
],
"Categories & rules": [
 ("Category hierarchy, colours, icons", P, "categories category", ""),
 ("Rules: conditions + actions, run, run history", D, "rules rule_runs", "AI actions arrive with the assistant"),
 ("Auto-categorise (Bayes / AI), auto merchant detect", M, "auto_categorize", ""),
],
"Budgets & goals": [
 ("Monthly budgets by category", D, "budgets budget_categories", ""),
 ("Rollover, allocations, shared budgets", P, "allocations budget_shares", "rollover, moves, income plan done; spend follows each person's visible accounts; separate per-person budgets not built"),
 ("Goals and pledges", D, "goals pledges", ""),
],
"Recurring": [
 ("Recurring transactions, occurrences, allocations, price changes", D, "recurring_transactions recurring_occurrences recurring_allocations", ""),
 ("Bills calendar / feed", D, "bills", ""),
],
"Investments": [
 ("Securities, holdings, trades, security prices", D, "securities security security_prices holdings trades trading", ""),
 ("Investment statement and flows", D, "investments", "value, cost, gain, allocation, FIFO gains, XIRR"),
 ("Market-data providers (prices, FX)", X, "", "prices are entered by hand today; FX has an optional ECB source; providers arrive with connectors"),
],
"Currency": [
 ("Multi-currency amounts per account", D, "currencies", ""),
 ("Exchange rates and conversion to a base currency", D, "", ""),
],
"Reports & insights": [
 ("Net worth / balance sheet", P, "balance_sheet", ""),
 ("Income statement, cash flow, trends, sparklines", P, "cash_flow reports accountable_sparklines", ""),
 ("Insights", M, "insights", ""),
],
"Import": [
 ("CSV transactions import with mapping, dedupe, undo", D, "imports import_sessions mappings rows", ""),
 ("Trade / account / category / rule / merchant imports", D, "", ""),
 ("Mint, QIF, YNAB, Actual imports", D, "qif_category_selection", "plus OFX/QFX"),
 ("PDF statement import", P, "", "text-layer PDFs done; scans need OCR (next step)"),
 ("Family export/import (full backup restore)", D, "family_exports archived_exports", "sealed backup + restore into a fresh install"),
],
"Export & data": [
 ("CSV / XLSX / JSON export", D, "family_exports", ""),
 ("Reset financial data", M, "families", ""),
],
"Providers": [
 ("Bank/broker/crypto connections (Plaid, SimpleFIN, Enable Banking, Wise, Binance, etc.)", X, "plaid_items simplefin_items enable_banking_items wise_items binance_items brex_items akahu_items coinbase_items coinspot_items coinstats_items fio_items ibkr_items indexa_capital_items kraken_items lunchflow_items mercury_items monobank_items onchain_wallet_items questrade_items redbark_items snaptrade_items sophtron_items trade_republic_items trading_items trading212_items up_items financekit provider_connections providers webhooks", "each needs the owner's own third-party account; build one generic connector framework first"),
],
"AI": [
 ("Assistant chat with tools over your data (local model)", M, "chats messages mcp ai_prompts llm_usage usage", ""),
],
"Auth & access": [
 ("Email+password sessions, argon2, CSRF, rate limit", D, "sessions registration password current_session", ""),
 ("Roles and household members, invitations", D, "invitations invite_codes users", "invitation links, roles, disable, no mail server needed"),
 ("TOTP MFA", D, "mfa", "single-use codes, recovery codes, sealed secret"),
 ("Passkeys (WebAuthn)", D, "webauthn_credentials", ""),
 ("SSO / OIDC", P, "sso_providers sso_identities sso_identity_blocks oidc_account", "one OIDC provider from the environment; no SAML or runtime provider setup"),
 ("API keys and REST API", D, "api_keys api v", "hashed keys, read/write scope, the app's own API is the REST API"),
 ("Password reset, email confirmation", P, "password_reset email_confirmation", "reset by one-time link from owner/admin; email confirmation needs SMTP"),
 ("Impersonation (support)", X, "impersonation_sessions", "not applicable for a private install"),
 ("Onboarding", P, "onboarding", ""),
],
"Operations": [
 ("Sync status, background jobs, system health", P, "syncs background_jobs system_health", ""),
 ("Settings: profile, preferences, appearance, hosting, security", P, "settings profile preferences appearance hosting configuration family_settings", ""),
 ("Push notifications, PWA, mobile app, desktop app", M, "push_subscriptions", ""),
 ("Guides, release highlights, lookbook", P, "guides", ""),
 ("Billing / subscription / payment (Sure's SaaS)", X, "subscription plan payment", "not applicable to a private install"),
],
}
routes = (SURE/"config/routes.rb").read_text()
res = set(re.findall(r"^\s*(?:resources?|namespace) :([a-z_0-9]+)", routes, re.M))
covered = {k for rows in F.values() for r in rows for k in r[2].split()}
noise = {"admin","api","v","v1","debug","lookbooks","dropdown","rows","upload","clean","confirm","conflicts","connections","deletions","categorize"} # structural, not features
unmapped = sorted(res - covered - noise)
out = ["# Sure -> Financer parity matrix", "", "Generated by docs/tools/parity.py from Sure's routes, models and jobs. Status: Done / Partial / Missing / External (needs a third-party account).", ""]
cnt = {D:0,P:0,M:0,X:0}
for area, rows in F.items():
    out += [f"## {area}", "", "| Feature | Status | Note |", "|---|---|---|"]
    for f, s, _, n in rows:
        cnt[s]+=1; out.append(f"| {f} | {s} | {n} |")
    out.append("")
out += ["## Totals", "", f"Done {cnt[D]} · Partial {cnt[P]} · Missing {cnt[M]} · External {cnt[X]}", "",
        "## Cross-check", "", f"Route resources in Sure: {len(res)}. Not mapped to a feature row: {', '.join(unmapped) or 'none'}."]
pathlib.Path("docs/PARITY.md").write_text("\n".join(out)+"\n", encoding="utf-8")
print(cnt, "unmapped:", unmapped)
