import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;

/** multipart body with a file and any extra text fields */
function form(fields: Record<string, string>, file?: { name: string; data: Buffer | string }) {
  const boundary = "----fncrtest";
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      typeof file.data === "string" ? Buffer.from(file.data) : file.data,
      Buffer.from("\r\n"),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    body: Buffer.concat(parts),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-financer-csrf": "1" },
  };
}

async function stage(
  client: Client,
  name: string,
  data: string | Buffer,
  fields: Record<string, string> = {},
) {
  const f = form(fields, { name, data });
  const res = await app.inject({
    method: "POST",
    url: "/api/import/stage",
    headers: { ...f.headers, cookie: client.cookie },
    payload: f.body,
  });
  return { res, json: () => JSON.parse(res.body) as StageJson };
}
interface StageJson {
  sessionId: string;
  summary: {
    format: string;
    counts: Record<string, number>;
    rows: { date: string; payee: string; amountMinor: string; account: string }[];
    rowsTruncated: boolean;
    warnings: string[];
    accountNames: { name: string }[];
    newCategories: string[];
    [k: string]: unknown;
  };
  error: { message: string };
  [k: string]: unknown;
}
async function commit(client: Client, id: string, body: object) {
  return client.req("POST", `/api/import/sessions/${id}/commit`, body);
}
const count = async (sql: string, params: unknown[] = []) =>
  Number((await app.pool.query(sql, params)).rows[0]?.n);

/** Import fixes from G-P1b, in their own file: the staging route allows 20 uploads a minute per client, and this app starts its own count. */
beforeAll(async () => {
  ({ app, close } = await freshApp());
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "Asha",
    email: "asha@example.com",
    password: "correct-horse-battery",
  });
});
afterAll(async () => close());

describe("undoing an import (G-P1b)", () => {
  it("keeps a row the person corrected since the import, and removes the rest", async () => {
    const acct = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", { name: "Undo keep", kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" }),
    ).account.id;
    const st = await stage(c, "undo.ofx", `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>INR<BANKACCTFROM><ACCTID>7766554433<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260210<TRNAMT>-100.00<FITID>U-1<NAME>SHOP ONE</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260211<TRNAMT>-200.00<FITID>U-2<NAME>SHOP TWO</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`);
    const name = st.json().summary.accountNames[0]?.name ?? "";
    const done = await commit(c, st.json().sessionId, { accountMap: { [name]: { accountId: acct } } });
    const batch = c.json<{ batchId: string }>(done).batchId;
    const rows = await app.pool.query("SELECT id, payee FROM transactions WHERE import_batch_id = $1 ORDER BY payee", [batch]);
    expect(rows.rowCount).toBe(2);
    const edited = await c.req("PATCH", `/api/transactions/${rows.rows[0]?.id}`, { notes: "my own note" });
    expect(edited.statusCode).toBe(200);
    const undone = c.json<{ removed: number; kept: number }>(await c.req("DELETE", `/api/import/batches/${batch}`));
    expect(undone).toEqual({ removed: 1, kept: 1 });
    const left = await app.pool.query("SELECT payee, notes FROM transactions WHERE account_id = $1", [acct]);
    expect(left.rows).toEqual([{ payee: "SHOP ONE", notes: "my own note" }]);
  });
});

describe("a row the person deleted stays deleted when the file is imported again (G-P1b)", () => {
  const file = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>INR<BANKACCTFROM><ACCTID>5544332211<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260301<TRNAMT>-111.00<FITID>T-1<NAME>KEEP ME</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260302<TRNAMT>-222.00<FITID>T-2<NAME>DELETE ME</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

  it("leaves a deleted row out of a re-import and says so; undoing the delete lets it count as already there", async () => {
    const acct = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", { name: "Tombstone", kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" }),
    ).account.id;
    const first = await stage(c, "t.ofx", file);
    const name = first.json().summary.accountNames[0]?.name ?? "";
    const map = { accountMap: { [name]: { accountId: acct } } };
    expect(c.json<{ transactions: number }>(await commit(c, first.json().sessionId, map)).transactions).toBe(2);
    const gone = (await app.pool.query("SELECT id FROM transactions WHERE account_id = $1 AND payee = 'DELETE ME'", [acct])).rows[0]?.id as string;
    const del = c.json<{ undoId: string }>(await c.req("DELETE", `/api/transactions/${gone}`));

    const again = await stage(c, "t2.ofx", file);
    const r2 = c.json<{ transactions: number; duplicates: number; deletedEarlier: number }>(await commit(c, again.json().sessionId, map));
    expect(r2).toMatchObject({ transactions: 0, deletedEarlier: 1 });
    expect(await count("SELECT count(*)::int AS n FROM transactions WHERE account_id = $1", [acct])).toBe(1);

    expect((await c.req("POST", "/api/transactions/undo-delete", { undoId: del.undoId })).statusCode).toBe(200);
    const third = await stage(c, "t3.ofx", file);
    const r3 = c.json<{ transactions: number; deletedEarlier: number }>(await commit(c, third.json().sessionId, map));
    expect(r3).toMatchObject({ transactions: 0, deletedEarlier: 0 });
    expect(await count("SELECT count(*)::int AS n FROM transactions WHERE account_id = $1", [acct])).toBe(2);
  });
});

describe("category paths (G-P1b)", () => {
  it("finds a category by its place in the tree: two categories with the same last name under different parents stay two", async () => {
    const csv = [
      "Date,Description,Original Description,Amount,Transaction Type,Category,Account Name,Labels,Notes",
      "2/15/2026,Lens,LENS SHOP,900.00,debit,Hobby:Gear,Path Bank,,",
      "2/16/2026,Laptop bag,BAG SHOP,700.00,debit,Job:Gear,Path Bank,,",
      "2/17/2026,Tripod,TRIPOD SHOP,300.00,debit,Hobby:Gear,Path Bank,,",
    ].join("\n");
    const s = await stage(c, "paths.csv", csv);
    const r = await commit(c, s.json().sessionId, { accountMap: { "Path Bank": { create: true } } });
    expect(r.statusCode).toBe(201);
    const gear = await app.pool.query(
      "SELECT p.name AS parent, count(t.id)::int AS n FROM categories c JOIN categories p ON p.id = c.parent_id LEFT JOIN transactions t ON t.category_id = c.id WHERE c.name = 'Gear' GROUP BY p.name ORDER BY p.name",
    );
    expect(gear.rows).toEqual([
      { parent: "Hobby", n: 2 },
      { parent: "Job", n: 1 },
    ]);
  });
});

describe("a locked PDF (G-P1b)", () => {
  it("says the PDF is password-protected instead of calling it unreadable", async () => {
    const locked = readFileSync(fileURLToPath(new URL("./fixtures/locked-statement.pdf", import.meta.url)));
    const s = await stage(c, "locked.pdf", locked);
    expect(s.res.statusCode).toBe(400);
    expect(s.res.body).toMatch(/password-protected/i);
  });
});


describe("layout memory (G-P1b)", () => {
  const mapping = { date: 0, description: 1, debit: 2, credit: 3, balance: 4 };
  const rows = [
    { date: "2026-04-01", description: "TEA", amountMinor: "-45000", balanceMinor: "955000" },
    { date: "2026-04-02", description: "SALARY", amountMinor: "5000000", balanceMinor: "5955000" },
  ];
  const sig = "txn date|narration|withdrawal amt.|deposit amt.|closing balance";
  const newAccount = async (name: string) =>
    c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", { name, kind: "bank", currency: "INR", openingBalanceMinor: "0", openingDate: "2026-01-01" }),
    ).account.id;

  it("remembers the column match of a statement that added up, and gives it back for the same headings", async () => {
    const accountId = await newAccount("Layout one");
    const res = await c.req("POST", "/api/import/commit", { accountId, rows, filename: "apr.csv", layout: { signature: sig, mapping } });
    expect(res.statusCode).toBe(201);
    const got = c.json<{ mapping: typeof mapping | null }>(await c.req("GET", `/api/import/layouts?signature=${encodeURIComponent(sig)}`));
    expect(got.mapping).toEqual(mapping);
    const other = c.json<{ mapping: unknown }>(await c.req("GET", `/api/import/layouts?signature=${encodeURIComponent("date|details|amount")}`));
    expect(other.mapping).toBeNull();
  });

  it("does not remember a layout from a statement that has no balances to prove it", async () => {
    const accountId = await newAccount("Layout two");
    const bare = rows.map((r) => ({ ...r, balanceMinor: null }));
    const sig2 = "date|memo|amount";
    const res = await c.req("POST", "/api/import/commit", { accountId, rows: bare, filename: "bare.csv", layout: { signature: sig2, mapping: { date: 0, description: 1, amount: 2 } } });
    expect(res.statusCode).toBe(201);
    const got = c.json<{ mapping: unknown }>(await c.req("GET", `/api/import/layouts?signature=${encodeURIComponent(sig2)}`));
    expect(got.mapping).toBeNull();
  });

  it("does not remember a layout when the statement is refused as not adding up", async () => {
    const accountId = await newAccount("Layout three");
    const wrong = [rows[0], { ...rows[1], balanceMinor: "1" }];
    const res = await c.req("POST", "/api/import/commit", { accountId, rows: wrong, filename: "bad.csv", layout: { signature: "bad|sig", mapping } });
    expect(res.statusCode).toBe(422);
    const got = c.json<{ mapping: unknown }>(await c.req("GET", `/api/import/layouts?signature=${encodeURIComponent("bad|sig")}`));
    expect(got.mapping).toBeNull();
  });
});

describe("category step of the import review (G-P2)", () => {
  const rows = [
    { date: "2026-05-01", description: "ZZ UNKNOWN SHOP", amountMinor: "-10000", balanceMinor: "990000" },
    { date: "2026-05-02", description: "ZZ UNKNOWN SHOP", amountMinor: "-20000", balanceMinor: "970000" },
    { date: "2026-05-03", description: "QQ OTHER PLACE", amountMinor: "-5000", balanceMinor: "965000" },
  ];
  const account = async (name: string) =>
    c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", { name, kind: "bank", currency: "INR", openingBalanceMinor: "1000000", openingDate: "2026-01-01" }),
    ).account.id;
  const category = async () => {
    const list = c.json<{ categories: { id: string; name: string }[] }>(await c.req("GET", "/api/categories")).categories;
    return list[0]?.id as string;
  };

  it("groups the rows by payee and lists the ones with no category first", async () => {
    const accountId = await account("Cat preview");
    const res = c.json<{ groups: { payee: string; rows: number; totalMinor: string; categoryId: string | null }[]; payees: number }>(
      await c.req("POST", "/api/import/category-preview", { accountId, rows: rows.map(({ balanceMinor: _b, ...r }) => r) }),
    );
    expect(res.payees).toBe(2);
    expect(res.groups[0]).toMatchObject({ payee: "ZZ UNKNOWN SHOP", rows: 2, totalMinor: "-30000", categoryId: null });
  });

  it("applies a category chosen in the review to every row of that payee, and remembers it for the next import", async () => {
    const accountId = await account("Cat commit");
    const categoryId = await category();
    const res = await c.req("POST", "/api/import/commit", {
      accountId,
      rows,
      filename: "may.csv",
      categoryChoices: [{ payee: "ZZ UNKNOWN SHOP", categoryId }],
    });
    expect(res.statusCode).toBe(201);
    const t = await app.pool.query("SELECT payee, category_id, categorized_by FROM transactions WHERE account_id = $1 ORDER BY payee", [accountId]);
    const shop = t.rows.filter((r) => r.payee === "ZZ UNKNOWN SHOP");
    expect(shop).toHaveLength(2);
    expect(shop.every((r) => r.category_id === categoryId && r.categorized_by === "user")).toBe(true);
    expect(t.rows.find((r) => r.payee === "QQ OTHER PLACE")?.category_id).toBeNull();
    // the next preview of the same payee already carries the choice
    const again = c.json<{ groups: { payee: string; categoryId: string | null; by: string }[] }>(
      await c.req("POST", "/api/import/category-preview", { accountId, rows: rows.map(({ balanceMinor: _b, ...r }) => r) }),
    );
    expect(again.groups.find((g) => g.payee === "ZZ UNKNOWN SHOP")).toMatchObject({ categoryId, by: "learned" });
  });

  it("refuses a category that is not the household's", async () => {
    const accountId = await account("Cat bad");
    const res = await c.req("POST", "/api/import/commit", {
      accountId,
      rows,
      filename: "bad.csv",
      categoryChoices: [{ payee: "ZZ UNKNOWN SHOP", categoryId: "11111111-1111-4111-8111-111111111111" }],
    });
    expect(res.statusCode).toBe(400);
  });
});
