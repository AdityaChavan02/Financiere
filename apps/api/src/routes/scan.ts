/**
 * Helping a scanned document land in the right place. The photo is read on the person's own device; this route
 * receives only the few fields that were read (a payee, an amount, a date) and answers with what the books already
 * know: which account it most likely belongs to, which category, and whether the same payment is already recorded,
 * so a receipt is attached to the payment instead of being counted twice.
 */
import { cleanPayee, IsoDateString, judgeDuplicate, payeeSimilarity, safeBigInt } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../app.js";
import { loadRules, pickCategory } from "../rules-service.js";

const Body = z.object({
  kind: z.enum(["receipt", "invoice", "bill", "policy", "lease", "payslip"]),
  /** who it was with, as read */
  payee: z.string().trim().max(200).default(""),
  /** a positive amount in minor units */
  amountMinor: z.string().max(20).optional(),
  date: IsoDateString.optional(),
  direction: z.enum(["out", "in"]).default("out"),
  mode: z.enum(["upi", "card", "cash", "other"]).optional(),
  last4: z
    .string()
    .regex(/^\d{4}$/)
    .optional(),
  policyNo: z.string().trim().max(40).optional(),
});

interface AccountRow {
  id: string;
  name: string;
  kind: string;
  last4: string;
  currency: string;
  last_used: string | null;
}

export async function scanRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  app.post("/api/scan/suggest", async (request) => {
    const a = requireAuth(request);
    const b = Body.parse(request.body);
    const amount = b.amountMinor ? safeBigInt(b.amountMinor) : null;
    const signed = amount === null ? null : b.direction === "in" ? amount : -amount;

    // ---- the account it most likely belongs to
    const accts = await pool.query<AccountRow>(
      `SELECT a.id, a.name, a.kind, a.last4, trim(a.currency) AS currency,
              (SELECT to_char(max(t.posted_on),'YYYY-MM-DD') FROM transactions t WHERE t.account_id = a.id) AS last_used
         FROM accounts a
        WHERE a.household_id = $1 AND NOT a.archived AND acct_editable(a.id, $2)
          AND a.kind IN ('bank','cash','credit_card')`,
      [a.householdId, a.userId],
    );
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
    const ranked = accts.rows
      .map((r) => {
        let score = 0;
        const why: string[] = [];
        if (b.last4 && r.last4 === b.last4) {
          score += 10;
          why.push(`ends in ${r.last4}`);
        }
        if (b.mode === "cash" && r.kind === "cash") {
          score += 6;
          why.push("cash account");
        }
        if (b.mode === "card" && r.kind === "credit_card") {
          score += 3;
          why.push("card account");
        }
        if ((b.mode === "upi" || !b.mode) && r.kind === "bank") score += 2;
        if (r.last_used && r.last_used >= cutoff) score += 1;
        return {
          id: r.id,
          name: r.name,
          kind: r.kind,
          last4: r.last4,
          currency: r.currency,
          score,
          reason: why.join(", "),
        };
      })
      .sort((x, y) => y.score - x.score || x.name.localeCompare(y.name))
      .slice(0, 4);

    // ---- the category the household's own rules, or its own history, would choose
    let category: { id: string; name: string; source: "rule" | "history" } | null = null;
    if (b.payee) {
      const rules = await loadRules(pool, a.householdId);
      const id = pickCategory(rules, b.payee, "", signed ?? 0n, {
        postedOn: b.date ?? "",
        accountId: ranked[0]?.id ?? "",
      });
      if (id) {
        const c = await pool.query<{ name: string }>(
          "SELECT name FROM categories WHERE id = $1 AND household_id = $2",
          [id, a.householdId],
        );
        if (c.rows[0]) category = { id, name: c.rows[0].name, source: "rule" };
      }
      if (!category) {
        const key = cleanPayee(b.payee).toLowerCase();
        if (key.length >= 3) {
          const h = await pool.query<{ id: string; name: string }>(
            `SELECT c.id, c.name FROM transactions t JOIN categories c ON c.id = t.category_id
              WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) AND lower(t.payee) LIKE $3
              GROUP BY c.id, c.name ORDER BY count(*) DESC, max(t.posted_on) DESC LIMIT 1`,
            [a.householdId, a.userId, `%${key.replace(/[\\%_]/g, (m) => `\\${m}`)}%`],
          );
          if (h.rows[0]) category = { id: h.rows[0].id, name: h.rows[0].name, source: "history" };
        }
      }
    }

    // ---- is this payment already in the books?
    const matches: {
      id: string;
      postedOn: string;
      payee: string;
      amountMinor: string;
      accountId: string;
      accountName: string;
      state: string;
      strong: boolean;
      reason: string;
      hasAttachment: boolean;
    }[] = [];
    if (signed !== null && b.date && ["receipt", "invoice", "payslip", "bill"].includes(b.kind)) {
      const window = a.settings.importDuplicateDays + 3;
      const near = await pool.query<{
        id: string;
        posted_on: string;
        payee: string;
        memo: string;
        amount: string;
        account_id: string;
        account_name: string;
        state: string;
        attachments: number;
      }>(
        `SELECT t.id, to_char(t.posted_on,'YYYY-MM-DD') AS posted_on, t.payee, t.memo, t.amount_minor::text AS amount,
                t.account_id, ac.name AS account_name, t.state,
                (SELECT count(*)::int FROM transaction_attachments x WHERE x.transaction_id = t.id) AS attachments
           FROM transactions t JOIN accounts ac ON ac.id = t.account_id
          WHERE t.household_id = $1 AND ($2::uuid IS NULL OR t.account_id IS NULL OR t.account_id IN (SELECT visible_accounts($2::uuid))) AND NOT t.is_transfer
            AND t.amount_minor = $3::bigint AND abs(t.posted_on - $4::date) <= $5::int
          ORDER BY abs(t.posted_on - $4::date), t.posted_on DESC LIMIT 8`,
        [a.householdId, a.userId, signed.toString(), b.date, window],
      );
      for (const r of near.rows) {
        const v = judgeDuplicate(
          { text: b.payee, date: b.date, amountMinor: signed },
          { text: `${r.payee} ${r.memo}`, date: r.posted_on, amountMinor: signed },
          window,
        );
        if (!v) continue;
        matches.push({
          id: r.id,
          postedOn: r.posted_on,
          payee: r.payee,
          amountMinor: r.amount,
          accountId: r.account_id,
          accountName: r.account_name,
          state: r.state,
          strong: v.strong || r.state === "pending",
          reason: r.state === "pending" ? "a pending payment of the same amount" : v.reason,
          hasAttachment: r.attachments > 0,
        });
      }
    }

    // ---- a bill, subscription or policy already tracked
    let series: { id: string; name: string; amountMinor: string; kind: string }[] = [];
    if (b.kind === "bill" && b.payee) {
      const s = await pool.query<{ id: string; name: string; payee: string; amount: string; kind: string }>(
        `SELECT id, name, payee, amount_minor::text AS amount, kind FROM recurring_series
          WHERE household_id = $1 AND status = 'active' AND ($2::uuid IS NULL OR account_id IS NULL OR account_id IN (SELECT visible_accounts($2::uuid)))`,
        [a.householdId, a.userId],
      );
      series = s.rows
        .filter((r) => payeeSimilarity(b.payee, `${r.name} ${r.payee}`) >= 0.5)
        .map((r) => ({ id: r.id, name: r.name, amountMinor: r.amount, kind: r.kind }))
        .slice(0, 3);
    }
    let policy: { id: string; name: string } | null = null;
    if (b.kind === "policy" && b.policyNo) {
      const p = await pool.query<{ id: string; name: string }>(
        "SELECT id, name FROM policies WHERE household_id = $1 AND upper(policy_no) = upper($2) LIMIT 1",
        [a.householdId, b.policyNo],
      );
      policy = p.rows[0] ?? null;
    }

    return {
      accounts: ranked,
      category,
      matches: matches.slice(0, 5),
      series,
      policy,
      cleanPayee: b.payee ? cleanPayee(b.payee) : "",
    };
  });
}
