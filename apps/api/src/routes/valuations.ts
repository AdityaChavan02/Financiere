/**
 * Valuations, reconciliation and loan schedules for an account.
 *
 *  - Accounts with no register (property, vehicle, other assets and liabilities) are worth their latest
 *    valuation. Recording one is the whole "transaction".
 *  - Accounts with a register are reconciled: "on 31 March the statement says X". If the ledger
 *    disagrees, an adjusting transaction closes the gap so the balance matches, and it is kept out of
 *    income and spending. Redoing the same date replaces the earlier adjustment, so it is repeatable.
 */
import {
  amortize,
  IsoDateString,
  MinorString,
  safeBigInt,
  todayIn,
  Uuid,
  VALUATION_KIND_SET,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { withTransaction } from "../db.js";
import { badRequest, notFound } from "../errors.js";
import { accountValueAsOf } from "../investments-service.js";

const ValuationInput = z.object({
  valuedOn: IsoDateString,
  /** The balance on that date, signed like every balance: a liability is negative. */
  amountMinor: MinorString,
  note: z.string().trim().max(200).default(""),
});

export async function valuationRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  /** The account, if it is in this household and this person may see (or change) its data. */
  async function ownAccount(householdId: string, id: string, userId: string, edit = false) {
    const { rows } = await pool.query<{
      id: string;
      kind: string;
      currency: string;
      opening_date: string;
      opening_balance_minor: string;
      details: Record<string, unknown>;
    }>(
      `SELECT id, kind, trim(currency) AS currency, to_char(opening_date,'YYYY-MM-DD') AS opening_date,
              opening_balance_minor::text, details
         FROM accounts WHERE id = $1 AND household_id = $2
          AND ${edit ? "acct_editable" : "acct_visible"}(id, $3)`,
      [id, householdId, userId],
    );
    const a = rows[0];
    if (!a) throw notFound("Account not found");
    return a;
  }

  app.get<{ Params: { id: string } }>("/:id/valuations", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    await ownAccount(a.householdId, id, a.userId);
    const { rows } = await pool.query(
      `SELECT v.id, to_char(v.valued_on,'YYYY-MM-DD') AS "valuedOn", v.amount_minor::text AS "amountMinor", v.note,
              (SELECT sum(t.amount_minor)::text FROM transactions t
                WHERE t.account_id = v.account_id AND t.posted_on = v.valued_on AND t.kind = 'reconciliation') AS "adjustmentMinor"
         FROM account_valuations v WHERE v.account_id = $1 ORDER BY v.valued_on DESC LIMIT 500`,
      [id],
    );
    return { valuations: rows };
  });

  app.post<{ Params: { id: string } }>("/:id/valuations", async (request, reply) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const input = ValuationInput.parse(request.body);
    const acct = await ownAccount(a.householdId, id, a.userId, true);
    const target = safeBigInt(input.amountMinor);
    if (target === null) throw badRequest("Invalid amount");
    if (input.valuedOn < acct.opening_date) throw badRequest("That date is before the account was opened");

    const out = await withTransaction(pool, async (db) => {
      let adjustment = 0n;
      if (!VALUATION_KIND_SET.has(acct.kind)) {
        // replace an earlier adjustment for the same date so reconciling twice is a no-op
        await db.query(
          "DELETE FROM transactions WHERE account_id = $1 AND posted_on = $2 AND kind = 'reconciliation'",
          [id, input.valuedOn],
        );
        const hasTrades = await db.query("SELECT 1 FROM trades WHERE account_id = $1 LIMIT 1", [id]);
        const cur = hasTrades.rowCount
          ? { rows: [{ bal: (await accountValueAsOf(db, a.householdId, id, input.valuedOn)).toString() }] }
          : await db.query<{ bal: string }>(
              `SELECT (a.opening_balance_minor + COALESCE(sum(t.amount_minor), 0))::text AS bal
             FROM accounts a LEFT JOIN transactions t ON t.account_id = a.id AND t.posted_on <= $2
            WHERE a.id = $1 GROUP BY a.id`,
              [id, input.valuedOn],
            );
        const current = BigInt(cur.rows[0]?.bal ?? "0");
        adjustment = target - current;
        if (adjustment !== 0n) {
          await db.query(
            `INSERT INTO transactions (household_id, account_id, posted_on, amount_minor, payee, memo, kind, excluded,
                                       user_modified, created_by)
             VALUES ($1,$2,$3,$4,'Balance adjustment',$5,'reconciliation',true,true,$6)`,
            [
              a.householdId,
              id,
              input.valuedOn,
              adjustment.toString(),
              input.note || "Reconciled to statement balance",
              a.userId,
            ],
          );
        }
      }
      const v = await db.query<{ id: string }>(
        `INSERT INTO account_valuations (household_id, account_id, valued_on, amount_minor, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (account_id, valued_on) DO UPDATE SET amount_minor = EXCLUDED.amount_minor, note = EXCLUDED.note
         RETURNING id`,
        [a.householdId, id, input.valuedOn, input.amountMinor, input.note, a.userId],
      );
      return { id: v.rows[0]?.id as string, adjustmentMinor: adjustment.toString() };
    });
    await audit(pool, request, "account.valuation", "account", id, {
      on: input.valuedOn,
      adjustment: out.adjustmentMinor,
    });
    return reply.status(201).send(out);
  });

  app.delete<{ Params: { id: string; valuationId: string } }>(
    "/:id/valuations/:valuationId",
    async (request) => {
      const a = requireWriter(request);
      const id = Uuid.parse(request.params.id);
      const vid = Uuid.parse(request.params.valuationId);
      await ownAccount(a.householdId, id, a.userId, true);
      const res = await pool.query(
        "DELETE FROM account_valuations WHERE id = $1 AND account_id = $2 AND household_id = $3",
        [vid, id, a.householdId],
      );
      if (!res.rowCount) throw notFound("Valuation not found");
      await audit(pool, request, "account.valuation_delete", "account", id);
      return { ok: true };
    },
  );

  /** Loan repayment schedule built from the account's terms. */
  app.get<{ Params: { id: string } }>("/:id/loan", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const acct = await ownAccount(a.householdId, id, a.userId);
    if (acct.kind !== "loan") throw badRequest("This account is not a loan");
    const d = acct.details as {
      rateBp?: number;
      termMonths?: number;
      startDate?: string;
      originalPrincipalMinor?: string;
      rateChanges?: { from: string; rateBp: number }[];
      onRateChange?: "keep-term" | "keep-payment";
      prepayments?: { on: string; amountMinor: string; effect?: "shorter-term" | "lower-payment" }[];
    };
    const bal = await pool.query<{ b: string }>(
      "SELECT balance_minor::text AS b FROM account_balances WHERE account_id = $1",
      [id],
    );
    const outstanding = -BigInt(bal.rows[0]?.b ?? "0"); // a loan balance is stored negative
    const principal = d.originalPrincipalMinor ? BigInt(d.originalPrincipalMinor) : outstanding;
    if (d.rateBp === undefined || !d.termMonths || principal <= 0n) {
      return { complete: false, outstandingMinor: outstanding > 0n ? outstanding.toString() : "0" };
    }
    const startDate = d.startDate ?? acct.opening_date;
    const s = amortize({
      principalMinor: principal,
      rateBp: d.rateBp,
      termMonths: d.termMonths,
      startDate,
      rateChanges: d.rateChanges,
      onRateChange: d.onRateChange,
      prepayments: (d.prepayments ?? []).map((p) => ({ on: p.on, amountMinor: BigInt(p.amountMinor), effect: p.effect })),
    });
    const today = todayIn(a.settings.timezone);
    const planned = [...s.instalments].reverse().find((i) => i.date <= today);
    return {
      complete: true,
      currency: acct.currency,
      monthlyPaymentMinor: s.firstPaymentMinor.toString(),
      totalInterestMinor: s.totalInterestMinor.toString(),
      totalPaidMinor: s.totalPaidMinor.toString(),
      payoffDate: s.payoffDate,
      outstandingMinor: outstanding > 0n ? outstanding.toString() : "0",
      plannedBalanceMinor: (planned ? planned.balanceMinor : principal).toString(),
      // planned against actual: positive means more is still owed than the schedule says there should be
      behindByMinor: (outstanding - (planned ? planned.balanceMinor : principal)).toString(),
      instalmentsPaid: planned?.n ?? 0,
      instalments: s.instalments.map((i) => ({
        n: i.n,
        date: i.date,
        paymentMinor: i.paymentMinor.toString(),
        interestMinor: i.interestMinor.toString(),
        principalMinor: i.principalMinor.toString(),
        balanceMinor: i.balanceMinor.toString(),
        prepaymentMinor: i.prepaymentMinor.toString(),
      })),
    };
  });
}
