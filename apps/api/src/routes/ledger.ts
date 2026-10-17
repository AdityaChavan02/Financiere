/**
 * The family ledger: properties (and who pays what), holdings (gold, bonds, deposits with a daily rate),
 * insurance policies, sinking funds, and money owed to or by the household.
 *
 * These are household-wide records not tied to a bank account, so account privacy does not apply; role does
 * (viewers read, everyone else writes). All amounts are integer minor units, serialised as strings. Holding
 * quantities are integer thousandths so value arithmetic is exact.
 */
import {
  IsoDateString,
  MinorString,
  type PropertyGrowth,
  propertyEquityMinor,
  propertyGrowth,
  todayIn,
  Uuid,
} from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, notFound } from "../errors.js";
import {
  HoldingInput,
  NonNegative,
  Note,
  PendingInput,
  PolicyInput,
  Positive,
  PropertyInput,
  SinkingFundInput,
} from "../ledger-schemas.js";
import { visiblePersonIds } from "../people-access.js";
import { syncPolicyBill } from "../policy-bill-service.js";
import { maintainHousehold } from "../recurring-service.js";

type Kind = "text" | "date" | "money" | "int" | "uuid";
type Spec = Record<string, { col: string; kind: Kind }>;

// ---------------------------------------------------------------- entity definitions
const PROPERTY = {
  table: "properties",
  fields: {
    name: { col: "name", kind: "text" },
    kind: { col: "kind", kind: "text" },
    address: { col: "address", kind: "text" },
    personId: { col: "person_id", kind: "uuid" },
    /** the account that already carries this property's value: not counted twice in net worth */
    accountId: { col: "account_id", kind: "uuid" },
    /** the loan that finances it */
    loanAccountId: { col: "loan_account_id", kind: "uuid" },
    purchasedOn: { col: "purchased_on", kind: "date" },
    purchaseMinor: { col: "purchase_minor", kind: "money" },
    valueMinor: { col: "value_minor", kind: "money" },
    valueOn: { col: "value_on", kind: "date" },
    currency: { col: "currency", kind: "text" },
    notes: { col: "notes", kind: "text" },
  } satisfies Spec,
  schema: PropertyInput,
};

const HOLDING = {
  table: "holdings",
  fields: {
    name: { col: "name", kind: "text" },
    kind: { col: "kind", kind: "text" },
    quantityMilli: { col: "quantity_milli", kind: "money" },
    unit: { col: "unit", kind: "text" },
    rateKey: { col: "rate_key", kind: "text" },
    unitRateMinor: { col: "unit_rate_minor", kind: "money" },
    purchaseMinor: { col: "purchase_minor", kind: "money" },
    purchasedOn: { col: "purchased_on", kind: "date" },
    maturesOn: { col: "matures_on", kind: "date" },
    status: { col: "status", kind: "text" },
    statusNote: { col: "status_note", kind: "text" },
    statusOn: { col: "status_on", kind: "date" },
    soldMinor: { col: "sold_minor", kind: "money" },
    personId: { col: "person_id", kind: "uuid" },
    location: { col: "location", kind: "text" },
    currency: { col: "currency", kind: "text" },
    notes: { col: "notes", kind: "text" },
  } satisfies Spec,
  schema: HoldingInput,
};

const POLICY = {
  table: "policies",
  fields: {
    name: { col: "name", kind: "text" },
    insurer: { col: "insurer", kind: "text" },
    policyNo: { col: "policy_no", kind: "text" },
    kind: { col: "kind", kind: "text" },
    personId: { col: "person_id", kind: "uuid" },
    coverMinor: { col: "cover_minor", kind: "money" },
    premiumMinor: { col: "premium_minor", kind: "money" },
    frequency: { col: "frequency", kind: "text" },
    nextDueOn: { col: "next_due_on", kind: "date" },
    startsOn: { col: "starts_on", kind: "date" },
    endsOn: { col: "ends_on", kind: "date" },
    status: { col: "status", kind: "text" },
    nominee: { col: "nominee", kind: "text" },
    currency: { col: "currency", kind: "text" },
    notes: { col: "notes", kind: "text" },
  } satisfies Spec,
  schema: PolicyInput,
};

const FUND = {
  table: "sinking_funds",
  fields: {
    name: { col: "name", kind: "text" },
    targetMinor: { col: "target_minor", kind: "money" },
    targetOn: { col: "target_on", kind: "date" },
    status: { col: "status", kind: "text" },
    currency: { col: "currency", kind: "text" },
    notes: { col: "notes", kind: "text" },
  } satisfies Spec,
  schema: SinkingFundInput,
};

const PENDING = {
  table: "pending_items",
  fields: {
    direction: { col: "direction", kind: "text" },
    counterparty: { col: "counterparty", kind: "text" },
    personId: { col: "person_id", kind: "uuid" },
    description: { col: "description", kind: "text" },
    amountMinor: { col: "amount_minor", kind: "money" },
    dueOn: { col: "due_on", kind: "date" },
    status: { col: "status", kind: "text" },
    currency: { col: "currency", kind: "text" },
  } satisfies Spec,
  schema: PendingInput,
};

// ---------------------------------------------------------------- helpers
const camel = (spec: Spec) => Object.entries(spec);

function selectList(spec: Spec, alias = ""): string {
  const p = alias ? `${alias}.` : "";
  return [
    `${p}id`,
    ...camel(spec).map(([, f]) => {
      if (f.kind === "money") return `${p}${f.col}::text AS ${f.col}`;
      if (f.kind === "date") return `to_char(${p}${f.col},'YYYY-MM-DD') AS ${f.col}`;
      if (f.col === "currency") return `trim(${p}currency) AS currency`;
      return `${p}${f.col}`;
    }),
  ].join(", ");
}

function shape(spec: Spec, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { id: row.id };
  for (const [key, f] of camel(spec)) out[key] = row[f.col] ?? null;
  return out;
}

const CAST: Record<Kind, string> = {
  text: "",
  date: "::date",
  money: "::bigint",
  int: "::int",
  uuid: "::uuid",
};

export async function ledgerRoutes(app: FastifyInstance): Promise<void> {
  const { pool } = app;

  async function assertPeople(householdId: string, ids: (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (wanted.length === 0) return;
    const { rows } = await pool.query(
      "SELECT id FROM people WHERE household_id = $1 AND id = ANY($2::uuid[])",
      [householdId, wanted],
    );
    if (rows.length !== wanted.length) throw badRequest("That person is not in this household");
  }

  async function assertAccount(householdId: string, userId: string, id: string | null | undefined) {
    if (!id) return;
    const { rowCount } = await pool.query(
      "SELECT 1 FROM accounts WHERE id = $1 AND household_id = $2 AND ($3::uuid IS NULL OR id IS NULL OR id IN (SELECT visible_accounts($3::uuid)))",
      [id, householdId, userId],
    );
    if (!rowCount) throw badRequest("That account does not exist");
  }

  /** What a person tells us about a property's price and worth becomes points on its history. */
  async function recordPropertyValues(
    id: string,
    householdId: string,
    body: {
      purchasedOn?: string | null;
      purchaseMinor?: string | null;
      valueMinor?: string | null;
      valueOn?: string | null;
    },
    today: string,
  ) {
    const put = (on: string, minor: string, source: string) =>
      pool.query(
        `INSERT INTO property_values (household_id, property_id, valued_on, value_minor, source)
         SELECT $1, p.id, $3::date, $4::bigint, $5 FROM properties p WHERE p.id = $2 AND p.household_id = $1
         ON CONFLICT (property_id, valued_on) DO UPDATE SET value_minor = EXCLUDED.value_minor`,
        [householdId, id, on, minor, source],
      );
    if (body.purchasedOn && body.purchaseMinor) await put(body.purchasedOn, body.purchaseMinor, "purchase");
    if (body.valueMinor) await put(body.valueOn ?? today, body.valueMinor, "estimate");
  }

  /** The columns and values for an insert or update, from a validated body. */
  function columns(spec: Spec, body: Record<string, unknown>, startAt: number) {
    const cols: string[] = [];
    const vals: unknown[] = [];
    for (const [key, f] of camel(spec)) {
      if (!(key in body) || body[key] === undefined) continue;
      cols.push(f.col);
      vals.push(body[key]);
    }
    return { cols, vals, placeholders: cols.map((c, i) => `$${startAt + i}${CAST[specKind(spec, c)]}`) };
  }
  const specKind = (spec: Spec, col: string): Kind =>
    camel(spec).find(([, f]) => f.col === col)?.[1].kind ?? "text";

  async function create(
    table: string,
    spec: Spec,
    householdId: string,
    currency: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    const withCurrency = { ...body, currency: body.currency ?? currency };
    const { cols, vals, placeholders } = columns(spec, withCurrency, 2);
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO ${table} (household_id, ${cols.join(", ")}) VALUES ($1, ${placeholders.join(", ")}) RETURNING id`,
      [householdId, ...vals],
    );
    return rows[0]?.id as string;
  }

  async function update(
    table: string,
    spec: Spec,
    householdId: string,
    id: string,
    body: Record<string, unknown>,
  ) {
    const { cols, vals, placeholders } = columns(spec, body, 3);
    if (cols.length === 0) throw badRequest("Nothing to change");
    const sets = cols.map((c, i) => `${c} = ${placeholders[i]}`).join(", ");
    const { rowCount } = await pool.query(`UPDATE ${table} SET ${sets} WHERE id = $1 AND household_id = $2`, [
      id,
      householdId,
      ...vals,
    ]);
    if (!rowCount) throw notFound("That item");
  }

  async function remove(table: string, householdId: string, id: string) {
    const { rowCount } = await pool.query(`DELETE FROM ${table} WHERE id = $1 AND household_id = $2`, [
      id,
      householdId,
    ]);
    if (!rowCount) throw notFound("That item");
  }

  /** Quantity is accepted as people write it and stored in thousandths. */
  const toMilli = (body: Record<string, unknown>) => {
    if (typeof body.quantity === "number") {
      body.quantityMilli = String(Math.round(body.quantity * 1000));
      body.quantity = undefined;
    }
    return body;
  };

  const IdParam = z.object({ id: Uuid });

  // ================================================================ properties
  app.get("/api/ledger/properties", async (request) => {
    const a = requireAuth(request);
    const visible = await visiblePersonIds(pool, a);
    const { rows } = await pool.query(
      `SELECT ${selectList(PROPERTY.fields)},
              (SELECT count(*) FROM documents d
                WHERE d.property_id = properties.id AND ($2::uuid IS NULL OR d.account_id IS NULL OR d.account_id IN (SELECT visible_accounts($2::uuid)))
                  AND ($3::uuid[] IS NULL OR (d.person_id IS NULL AND d.doc_type <> 'identity')
                       OR d.person_id = ANY($3::uuid[])))::int AS documents
         FROM properties WHERE household_id = $1 ORDER BY lower(name)`,
      [a.householdId, a.userId, visible === "all" ? null : visible],
    );
    const ids = rows.map((r) => r.id as string);
    const costs = ids.length
      ? (
          await pool.query(
            `SELECT c.id, c.property_id, c.label, c.amount_minor::text, c.frequency, c.direction,
                    c.payer_person_id, p.name AS payer
               FROM property_costs c LEFT JOIN people p ON p.id = c.payer_person_id
              WHERE c.property_id = ANY($1::uuid[]) ORDER BY c.direction, lower(c.label)`,
            [ids],
          )
        ).rows
      : [];
    // value history and the loan balance for each property
    const history = ids.length
      ? (
          await pool.query<{ property_id: string; valued_on: string; value: string }>(
            `SELECT property_id, to_char(valued_on,'YYYY-MM-DD') AS valued_on, value_minor::text AS value
               FROM property_values WHERE property_id = ANY($1::uuid[]) ORDER BY valued_on`,
            [ids],
          )
        ).rows
      : [];
    const loans = new Map(
      (
        await pool.query<{ id: string; name: string; balance: string }>(
          `SELECT a.id, a.name, b.balance_minor::text AS balance
             FROM accounts a JOIN account_balances b ON b.account_id = a.id
            WHERE a.household_id = $1 AND ($2::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($2::uuid)))`,
          [a.householdId, a.userId],
        )
      ).rows.map((l) => [l.id, l]),
    );
    const per: Record<string, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1, one_off: 0 };
    return {
      properties: rows.map((r) => {
        const mine = costs.filter((c) => c.property_id === r.id);
        const points = history
          .filter((h) => h.property_id === r.id)
          .map((h) => ({ on: h.valued_on, valueMinor: BigInt(h.value) }));
        const growth: PropertyGrowth = propertyGrowth(points);
        const loan = r.loan_account_id ? loans.get(r.loan_account_id as string) : undefined;
        const equity = propertyEquityMinor(
          r.value_minor ? BigInt(r.value_minor as string) : null,
          loan ? BigInt(loan.balance) : null,
        );
        const yearly = (dir: string) =>
          mine
            .filter((c) => c.direction === dir)
            .reduce((s, c) => s + BigInt(c.amount_minor) * BigInt(per[c.frequency] ?? 0), 0n);
        return {
          ...shape(PROPERTY.fields, r),
          documents: r.documents,
          loan: loan
            ? {
                accountId: loan.id,
                name: loan.name,
                owedMinor: (BigInt(loan.balance) < 0n ? -BigInt(loan.balance) : 0n).toString(),
              }
            : null,
          equityMinor: equity === null ? null : equity.toString(),
          growth: {
            totalChangePct: growth.totalChangePct,
            yearChangePct: growth.yearChangePct,
            perYearPct: growth.perYearPct,
            first: growth.first
              ? { on: growth.first.on, valueMinor: growth.first.valueMinor.toString() }
              : null,
          },
          history: points.slice(-24).map((p) => ({ on: p.on, valueMinor: p.valueMinor.toString() })),
          costs: mine.map((c) => ({
            id: c.id,
            label: c.label,
            amountMinor: c.amount_minor,
            frequency: c.frequency,
            direction: c.direction,
            payerPersonId: c.payer_person_id,
            payer: c.payer,
          })),
          yearlyCostMinor: yearly("pay").toString(),
          yearlyIncomeMinor: yearly("receive").toString(),
        };
      }),
    };
  });

  app.post("/api/ledger/properties", async (request, reply) => {
    const a = requireWriter(request);
    const body = PROPERTY.schema.parse(request.body);
    await assertPeople(a.householdId, [body.personId]);
    await assertAccount(a.householdId, a.userId, body.accountId);
    await assertAccount(a.householdId, a.userId, body.loanAccountId);
    const id = await create(PROPERTY.table, PROPERTY.fields, a.householdId, a.currency, body);
    await recordPropertyValues(id, a.householdId, body, todayIn(a.settings.timezone));
    await audit(pool, request, "property.create", "property", id);
    return reply.code(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/api/ledger/properties/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const body = PROPERTY.schema.partial().parse(request.body);
    await assertPeople(a.householdId, [body.personId]);
    await assertAccount(a.householdId, a.userId, body.accountId);
    await assertAccount(a.householdId, a.userId, body.loanAccountId);
    await update(PROPERTY.table, PROPERTY.fields, a.householdId, id, body);
    await recordPropertyValues(id, a.householdId, body, todayIn(a.settings.timezone));
    await audit(pool, request, "property.update", "property", id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/ledger/properties/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    await remove(PROPERTY.table, a.householdId, id);
    await audit(pool, request, "property.delete", "property", id);
    return { ok: true };
  });

  // value history: a new estimate or valuation, which also becomes the property's current worth
  const LATEST = `UPDATE properties p SET value_minor = v.value_minor, value_on = v.valued_on
         FROM (SELECT value_minor, valued_on FROM property_values WHERE property_id = $1 ORDER BY valued_on DESC LIMIT 1) v
        WHERE p.id = $1 AND p.household_id = $2`;

  app.post<{ Params: { id: string } }>("/api/ledger/properties/:id/values", async (request, reply) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const b = z
      .object({
        valuedOn: IsoDateString,
        valueMinor: MinorString,
        source: z.enum(["estimate", "valuation", "sale"]).default("estimate"),
        note: z.string().trim().max(200).default(""),
      })
      .parse(request.body);
    const owned = await pool.query("SELECT 1 FROM properties WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!owned.rowCount) throw notFound("That property");
    await pool.query(
      `INSERT INTO property_values (household_id, property_id, valued_on, value_minor, source, note)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (property_id, valued_on)
         DO UPDATE SET value_minor = EXCLUDED.value_minor, source = EXCLUDED.source, note = EXCLUDED.note`,
      [a.householdId, id, b.valuedOn, b.valueMinor, b.source, b.note],
    );
    await pool.query(LATEST, [id, a.householdId]);
    await audit(pool, request, "property.value", "property", id, { on: b.valuedOn });
    return reply.code(201).send({ ok: true });
  });

  app.delete<{ Params: { id: string; valueId: string } }>(
    "/api/ledger/properties/:id/values/:valueId",
    async (request) => {
      const a = requireWriter(request);
      const { id } = IdParam.parse({ id: request.params.id });
      const valueId = Uuid.parse(request.params.valueId);
      const res = await pool.query(
        "DELETE FROM property_values WHERE id = $1 AND property_id = $2 AND household_id = $3",
        [valueId, id, a.householdId],
      );
      if (!res.rowCount) throw notFound("That value");
      await pool.query(LATEST, [id, a.householdId]);
      await audit(pool, request, "property.value.delete", "property", id);
      return { ok: true };
    },
  );

  const CostInput = z.object({
    label: z.string().trim().min(1).max(100),
    amountMinor: Positive,
    frequency: z.enum(["monthly", "quarterly", "semiannual", "annual", "one_off"]).default("monthly"),
    payerPersonId: Uuid.nullable().default(null),
    direction: z.enum(["pay", "receive"]).default("pay"),
  });
  app.post<{ Params: { id: string } }>("/api/ledger/properties/:id/costs", async (request, reply) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const b = CostInput.parse(request.body);
    await assertPeople(a.householdId, [b.payerPersonId]);
    const owned = await pool.query("SELECT 1 FROM properties WHERE id = $1 AND household_id = $2", [
      id,
      a.householdId,
    ]);
    if (!owned.rowCount) throw notFound("That property");
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO property_costs (property_id, label, amount_minor, frequency, payer_person_id, direction)
       VALUES ($1, $2, $3::bigint, $4, $5, $6) RETURNING id`,
      [id, b.label, b.amountMinor, b.frequency, b.payerPersonId, b.direction],
    );
    await audit(pool, request, "property.cost.add", "property", id);
    return reply.code(201).send({ id: rows[0]?.id });
  });
  app.delete<{ Params: { id: string } }>("/api/ledger/property-costs/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const { rowCount } = await pool.query(
      `DELETE FROM property_costs c USING properties p
        WHERE c.id = $1 AND c.property_id = p.id AND p.household_id = $2`,
      [id, a.householdId],
    );
    if (!rowCount) throw notFound("That cost");
    return { ok: true };
  });

  // ================================================================ holdings
  const rateNow = async (householdId: string, today: string) => {
    const { rows } = await pool.query<{ rate_key: string; rate_minor: string; on_date: string }>(
      `SELECT DISTINCT ON (rate_key) rate_key, rate_minor::text, to_char(on_date,'YYYY-MM-DD') AS on_date
         FROM holding_rates WHERE household_id = $1 AND on_date <= $2::date
        ORDER BY rate_key, on_date DESC`,
      [householdId, today],
    );
    return new Map(rows.map((r) => [r.rate_key, r]));
  };

  app.get("/api/ledger/holdings", async (request) => {
    const a = requireAuth(request);
    const today = todayIn(a.settings.timezone);
    const [{ rows }, rates] = await Promise.all([
      pool.query(
        `SELECT ${selectList(HOLDING.fields)} FROM holdings WHERE household_id = $1 ORDER BY status = 'held' DESC, lower(name)`,
        [a.householdId],
      ),
      rateNow(a.householdId, today),
    ]);
    let value = 0n;
    let cost = 0n;
    const out = rows.map((r) => {
      const qty = BigInt(r.quantity_milli as string);
      const key = (r.rate_key as string) ?? "";
      const fromKey = key ? rates.get(key) : undefined;
      const rate = fromKey
        ? BigInt(fromKey.rate_minor)
        : r.unit_rate_minor
          ? BigInt(r.unit_rate_minor as string)
          : null;
      const current = rate === null ? null : (qty * rate + 500n) / 1000n;
      const live = r.status === "held" || r.status === "pledged";
      // totals are in the household currency; items in another currency are listed but not added in
      const home = r.currency === a.currency;
      if (live && home && current !== null) value += current;
      if (live && home && r.purchase_minor) cost += BigInt(r.purchase_minor as string);
      return {
        ...shape(HOLDING.fields, r),
        quantity: Number(qty) / 1000,
        rateMinor: rate?.toString() ?? null,
        rateOn: fromKey?.on_date ?? null,
        valueMinor: current?.toString() ?? null,
      };
    });
    return {
      currency: a.currency,
      holdings: out,
      totals: {
        valueMinor: value.toString(),
        costMinor: cost.toString(),
        gainMinor: (value - cost).toString(),
      },
      rates: [...rates.values()].map((r) => ({
        rateKey: r.rate_key,
        rateMinor: r.rate_minor,
        onDate: r.on_date,
      })),
    };
  });

  app.post("/api/ledger/holdings", async (request, reply) => {
    const a = requireWriter(request);
    const body = toMilli(HOLDING.schema.parse(request.body));
    await assertPeople(a.householdId, [body.personId as string | null]);
    const id = await create(HOLDING.table, HOLDING.fields, a.householdId, a.currency, body);
    await audit(pool, request, "holding.create", "holding", id);
    return reply.code(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/api/ledger/holdings/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const body = toMilli(HOLDING.schema.partial().parse(request.body));
    await assertPeople(a.householdId, [body.personId as string | null | undefined]);
    await update(HOLDING.table, HOLDING.fields, a.householdId, id, body);
    await audit(pool, request, "holding.update", "holding", id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/ledger/holdings/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    await remove(HOLDING.table, a.householdId, id);
    await audit(pool, request, "holding.delete", "holding", id);
    return { ok: true };
  });

  /** One rate updates every holding that uses the key (all gold in 24k, all silver, ...). */
  app.put("/api/ledger/holding-rates", async (request) => {
    const a = requireWriter(request);
    const b0 = z
      .object({
        rateKey: z.string().trim().min(1).max(40),
        onDate: IsoDateString.optional(),
        rateMinor: NonNegative,
      })
      .parse(request.body);
    const b = { ...b0, onDate: b0.onDate ?? todayIn(a.settings.timezone) };
    await pool.query(
      `INSERT INTO holding_rates (household_id, rate_key, on_date, rate_minor) VALUES ($1, $2, $3::date, $4::bigint)
       ON CONFLICT (household_id, rate_key, on_date) DO UPDATE SET rate_minor = EXCLUDED.rate_minor`,
      [a.householdId, b.rateKey, b.onDate, b.rateMinor],
    );
    await audit(pool, request, "holding.rate", "holding_rate", b.rateKey, { on: b.onDate });
    return { ok: true };
  });

  // ================================================================ policies
  app.get("/api/ledger/policies", async (request) => {
    const a = requireAuth(request);
    const { rows } = await pool.query(
      `SELECT ${selectList(POLICY.fields)},
              (SELECT s.id FROM recurring_series s WHERE s.policy_id = policies.id AND s.status IN ('active','paused') LIMIT 1) AS bill_id
         FROM policies WHERE household_id = $1
        ORDER BY status = 'active' DESC, next_due_on NULLS LAST, lower(name)`,
      [a.householdId],
    );
    const per: Record<string, number> = { monthly: 12, quarterly: 4, semiannual: 2, annual: 1, single: 0 };
    let yearly = 0n;
    let cover = 0n;
    const out = rows.map((r) => {
      const annual = r.premium_minor
        ? BigInt(r.premium_minor as string) * BigInt(per[r.frequency as string] ?? 0)
        : 0n;
      if (r.status === "active" && r.currency === a.currency) {
        yearly += annual;
        if (r.cover_minor) cover += BigInt(r.cover_minor as string);
      }
      return { ...shape(POLICY.fields, r), annualPremiumMinor: annual.toString(), billId: r.bill_id ?? null };
    });
    return {
      currency: a.currency,
      policies: out,
      totals: { annualPremiumMinor: yearly.toString(), coverMinor: cover.toString() },
    };
  });

  app.post("/api/ledger/policies", async (request, reply) => {
    const a = requireWriter(request);
    const body = POLICY.schema.parse(request.body);
    await assertPeople(a.householdId, [body.personId]);
    const id = await create(POLICY.table, POLICY.fields, a.householdId, a.currency, body);
    // its premium becomes a bill, so it is tracked, matched to the payment and closed when paid
    await syncPolicyBill(pool, a.householdId, id, a.settings, todayIn(a.settings.timezone));
    await maintainHousehold(pool, a.householdId, todayIn(a.settings.timezone));
    await audit(pool, request, "policy.create", "policy", id);
    return reply.code(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/api/ledger/policies/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const body = POLICY.schema.partial().parse(request.body);
    await assertPeople(a.householdId, [body.personId]);
    await update(POLICY.table, POLICY.fields, a.householdId, id, body);
    // the bill follows the policy: a new premium, date or status changes it too
    await syncPolicyBill(pool, a.householdId, id, a.settings, todayIn(a.settings.timezone));
    await audit(pool, request, "policy.update", "policy", id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/ledger/policies/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    // the bill goes with the policy
    await pool.query(
      "UPDATE recurring_series SET status = 'cancelled', cancelled_on = $3 WHERE policy_id = $1 AND household_id = $2 AND status <> 'cancelled'",
      [id, a.householdId, todayIn(a.settings.timezone)],
    );
    await pool.query(
      `DELETE FROM recurring_occurrences o USING recurring_series s
        WHERE o.series_id = s.id AND s.policy_id = $1 AND s.household_id = $2 AND o.status = 'scheduled'
          AND NOT EXISTS (SELECT 1 FROM recurring_allocations x WHERE x.occurrence_id = o.id)`,
      [id, a.householdId],
    );
    await remove(POLICY.table, a.householdId, id);
    await audit(pool, request, "policy.delete", "policy", id);
    return { ok: true };
  });

  // ================================================================ sinking funds
  app.get("/api/ledger/sinking-funds", async (request) => {
    const a = requireAuth(request);
    const today = todayIn(a.settings.timezone);
    const { rows } = await pool.query(
      `SELECT ${selectList(FUND.fields, "f")},
              COALESCE((SELECT sum(amount_minor) FROM sinking_contributions c WHERE c.fund_id = f.id), 0)::text AS saved
         FROM sinking_funds f WHERE f.household_id = $1
        ORDER BY f.status = 'active' DESC, f.target_on NULLS LAST, lower(f.name)`,
      [a.householdId],
    );
    return {
      currency: a.currency,
      funds: rows.map((r) => {
        const target = BigInt(r.target_minor as string);
        const saved = BigInt(r.saved as string);
        const remaining = target > saved ? target - saved : 0n;
        let monthly: bigint | null = null;
        if (r.target_on && r.status === "active") {
          const [ty, tm] = (r.target_on as string).split("-").map(Number) as [number, number];
          const [cy, cm] = today.split("-").map(Number) as [number, number];
          const months = Math.max(1, (ty - cy) * 12 + (tm - cm));
          monthly = (remaining + BigInt(months) - 1n) / BigInt(months);
        }
        return {
          ...shape(FUND.fields, r),
          savedMinor: saved.toString(),
          remainingMinor: remaining.toString(),
          percent: target > 0n ? Math.min(100, Number((saved * 1000n) / target) / 10) : 0,
          monthlyNeededMinor: monthly?.toString() ?? null,
        };
      }),
    };
  });

  app.post("/api/ledger/sinking-funds", async (request, reply) => {
    const a = requireWriter(request);
    const body = FUND.schema.parse(request.body);
    const id = await create(FUND.table, FUND.fields, a.householdId, a.currency, body);
    await audit(pool, request, "sinking_fund.create", "sinking_fund", id);
    return reply.code(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/api/ledger/sinking-funds/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const body = FUND.schema.partial().parse(request.body);
    await update(FUND.table, FUND.fields, a.householdId, id, body);
    await audit(pool, request, "sinking_fund.update", "sinking_fund", id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/ledger/sinking-funds/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    await remove(FUND.table, a.householdId, id);
    await audit(pool, request, "sinking_fund.delete", "sinking_fund", id);
    return { ok: true };
  });

  /** Money set aside (positive) or taken back out (negative). */
  app.post<{ Params: { id: string } }>(
    "/api/ledger/sinking-funds/:id/contributions",
    async (request, reply) => {
      const a = requireWriter(request);
      const { id } = IdParam.parse(request.params);
      const b0 = z
        .object({
          amountMinor: MinorString.refine((s) => BigInt(s) !== 0n, "Amount cannot be zero"),
          onDate: IsoDateString.optional(),
          note: Note(200).default(""),
        })
        .parse(request.body);
      const b = { ...b0, onDate: b0.onDate ?? todayIn(a.settings.timezone) };
      const client = await pool.connect();
      let contributionId: string | undefined;
      try {
        await client.query("BEGIN");
        // lock the fund so two simultaneous withdrawals cannot both pass the balance check
        const locked = await client.query(
          "SELECT 1 FROM sinking_funds WHERE id = $1 AND household_id = $2 FOR UPDATE",
          [id, a.householdId],
        );
        if (!locked.rowCount) throw notFound("That fund");
        const fund = await client.query<{ saved: string }>(
          "SELECT COALESCE(sum(amount_minor), 0)::text AS saved FROM sinking_contributions WHERE fund_id = $1",
          [id],
        );
        if (BigInt(fund.rows[0]?.saved ?? "0") + BigInt(b.amountMinor) < 0n)
          throw badRequest("That would take out more than is in the fund");
        const ins = await client.query<{ id: string }>(
          `INSERT INTO sinking_contributions (fund_id, on_date, amount_minor, note)
           VALUES ($1, $2::date, $3::bigint, $4) RETURNING id`,
          [id, b.onDate, b.amountMinor, b.note],
        );
        contributionId = ins.rows[0]?.id;
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
      await audit(pool, request, "sinking_fund.contribute", "sinking_fund", id, { amount: b.amountMinor });
      return reply.code(201).send({ id: contributionId });
    },
  );

  // ================================================================ pending receivable / payable
  app.get("/api/ledger/pending", async (request) => {
    const a = requireAuth(request);
    const today = todayIn(a.settings.timezone);
    const { rows } = await pool.query(
      `SELECT ${selectList(PENDING.fields, "i")},
              COALESCE((SELECT sum(amount_minor) FROM pending_settlements s WHERE s.item_id = i.id), 0)::text AS settled
         FROM pending_items i WHERE i.household_id = $1
        ORDER BY i.status = 'open' DESC, i.due_on NULLS LAST, lower(i.counterparty)`,
      [a.householdId],
    );
    let receivable = 0n;
    let payable = 0n;
    const items = rows.map((r) => {
      const outstanding = BigInt(r.amount_minor as string) - BigInt(r.settled as string);
      const open = r.status === "open";
      if (open && r.currency === a.currency) {
        if (r.direction === "receivable") receivable += outstanding;
        else payable += outstanding;
      }
      return {
        ...shape(PENDING.fields, r),
        settledMinor: r.settled,
        outstandingMinor: outstanding.toString(),
        overdue: open && !!r.due_on && (r.due_on as string) < today,
      };
    });
    return {
      currency: a.currency,
      items,
      totals: { receivableMinor: receivable.toString(), payableMinor: payable.toString() },
    };
  });

  app.post("/api/ledger/pending", async (request, reply) => {
    const a = requireWriter(request);
    const body = PENDING.schema.parse(request.body);
    await assertPeople(a.householdId, [body.personId]);
    const id = await create(PENDING.table, PENDING.fields, a.householdId, a.currency, body);
    await audit(pool, request, "pending.create", "pending_item", id);
    return reply.code(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/api/ledger/pending/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const body = PENDING.schema.partial().parse(request.body);
    await assertPeople(a.householdId, [body.personId]);
    await update(PENDING.table, PENDING.fields, a.householdId, id, body);
    await audit(pool, request, "pending.update", "pending_item", id, { fields: Object.keys(body) });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/ledger/pending/:id", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    await remove(PENDING.table, a.householdId, id);
    await audit(pool, request, "pending.delete", "pending_item", id);
    return { ok: true };
  });

  /** Record a part or full payment. When it is fully paid the item closes itself. */
  app.post<{ Params: { id: string } }>("/api/ledger/pending/:id/settle", async (request) => {
    const a = requireWriter(request);
    const { id } = IdParam.parse(request.params);
    const b0 = z
      .object({
        amountMinor: Positive,
        onDate: IsoDateString.optional(),
        note: Note(200).default(""),
      })
      .parse(request.body);
    const b = { ...b0, onDate: b0.onDate ?? todayIn(a.settings.timezone) };
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const cur = await client.query<{ amount: string; settled: string; status: string }>(
        `SELECT i.amount_minor::text AS amount, i.status,
                COALESCE((SELECT sum(amount_minor) FROM pending_settlements s WHERE s.item_id = i.id), 0)::text AS settled
           FROM pending_items i WHERE i.id = $1 AND i.household_id = $2 FOR UPDATE`,
        [id, a.householdId],
      );
      const row = cur.rows[0];
      if (!row) throw notFound("That item");
      if (row.status !== "open") throw badRequest("This one is already closed");
      const outstanding = BigInt(row.amount) - BigInt(row.settled);
      if (BigInt(b.amountMinor) > outstanding)
        throw badRequest("That is more than what is still outstanding");
      await client.query(
        `INSERT INTO pending_settlements (item_id, on_date, amount_minor, note) VALUES ($1, $2::date, $3::bigint, $4)`,
        [id, b.onDate, b.amountMinor, b.note],
      );
      if (BigInt(b.amountMinor) === outstanding)
        await client.query("UPDATE pending_items SET status = 'settled' WHERE id = $1", [id]);
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    await audit(pool, request, "pending.settle", "pending_item", id, { amount: b.amountMinor });
    return { ok: true };
  });
}
