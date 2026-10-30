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

/** a one-page PDF with a text layer, enough for the statement reader */
function pdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const content = `BT /F1 9 Tf 40 780 Td 12 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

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

describe("QIF", () => {
  const qif = [
    "!Account",
    "NChecking",
    "TBank",
    "^",
    "!Type:Bank",
    "D1/2/2026",
    "T-450.00",
    "PSwiggy",
    "LFood:Dining",
    "^",
    "D1/3/2026",
    "T-5,000.00",
    "PTo card",
    "L[Card]",
    "^",
    "D1/4/2026",
    "T-100.00",
    "PStore",
    "SGroceries",
    "$-60.00",
    "SHome",
    "$-40.00",
    "^",
    "!Account",
    "NCard",
    "TCCard",
    "^",
    "!Type:CCard",
    "D1/3/2026",
    "T5,000.00",
    "PPayment received",
    "L[Checking]",
    "^",
    "D1/5/2026",
    "T-250.00",
    "PCafe",
    "LFood:Dining",
    "^",
  ].join("\n");

  it("stages, shows what it needs, creates accounts and categories, and finds the transfer", async () => {
    const s = await stage(c, "export.qif", qif, { dateOrder: "mdy" });
    expect(s.res.statusCode).toBe(200);
    const sum = s.json().summary;
    expect(sum.format).toBe("qif");
    expect(sum.counts.transactions).toBe(5);
    expect(sum.accountNames.map((a: { name: string }) => a.name).sort()).toEqual(["Card", "Checking"]);
    // Groceries is one of the starter categories every household has, so it is not new
    expect(sum.newCategories).toEqual(expect.arrayContaining(["Dining", "Home"]));
    expect(sum.transferLikeCount).toBe(2);

    // an unmapped account is refused with its name
    const bad = await commit(c, s.json().sessionId, { accountMap: { Checking: { create: true } } });
    expect(bad.statusCode).toBe(400);
    const ok = await commit(c, s.json().sessionId, {
      accountMap: { Checking: { create: true }, Card: { create: true } },
    });
    expect(ok.statusCode).toBe(201);
    const r = c.json<{
      transactions: number;
      accountsCreated: number;
      categoriesCreated: number;
      transfersFound: number;
    }>(ok);
    expect(r.transactions).toBe(5);
    expect(r.accountsCreated).toBe(2);
    expect(r.transfersFound).toBe(1); // the 5,000 out of Checking and in to Card

    // category hierarchy and the split
    const dining = await app.pool.query(
      "SELECT p.name AS parent FROM categories c JOIN categories p ON p.id = c.parent_id WHERE c.name = 'Dining'",
    );
    expect(dining.rows[0]?.parent).toBe("Food");
    expect(await count("SELECT count(*)::int AS n FROM transaction_splits")).toBe(2);
    // the transfer is kept out of spending
    expect(await count("SELECT count(*)::int AS n FROM transactions WHERE is_transfer")).toBe(2);
  });

  it("importing the same file again adds nothing, and a double submit cannot import twice", async () => {
    const s = await stage(c, "again.qif", qif, { dateOrder: "mdy" });
    const accounts = c.json<{ accounts: { id: string; name: string }[] }>(
      await c.req("GET", "/api/accounts"),
    ).accounts;
    const map = {
      Checking: { accountId: accounts.find((a) => a.name === "Checking")?.id },
      Card: { accountId: accounts.find((a) => a.name === "Card")?.id },
    };
    const first = await commit(c, s.json().sessionId, { accountMap: map });
    expect(first.statusCode).toBe(201);
    expect(c.json<{ transactions: number; duplicates: number }>(first)).toMatchObject({
      transactions: 0,
      duplicates: 5,
    });
    expect((await commit(c, s.json().sessionId, { accountMap: map })).statusCode).toBe(400);
  });
});

describe("OFX", () => {
  const ofx = (
    memo: string,
  ) => `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>INR<BANKACCTFROM><ACCTID>9988776655<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260110<TRNAMT>-999.00<FITID>F-1<NAME>AMAZON<MEMO>${memo}</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

  it("de-duplicates by the bank's transaction id even if the description is edited", async () => {
    const a = await stage(c, "a.ofx", ofx("first"));
    expect(a.json().summary.format).toBe("ofx");
    const id = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "OFX acct",
        kind: "bank",
        currency: "INR",
        openingBalanceMinor: "0",
        openingDate: "2026-01-01",
      }),
    ).account.id;
    const name = a.json().summary.accountNames[0]?.name ?? "";
    const r1 = await commit(c, a.json().sessionId, { accountMap: { [name]: { accountId: id } } });
    expect(c.json<{ transactions: number }>(r1).transactions).toBe(1);
    const b = await stage(c, "b.ofx", ofx("changed memo"));
    const r2 = await commit(c, b.json().sessionId, { accountMap: { [name]: { accountId: id } } });
    expect(c.json<{ transactions: number; duplicates: number }>(r2)).toMatchObject({
      transactions: 0,
      duplicates: 1,
    });
  });
});

describe("OFX new account (I-028)", () => {
  const withBalance = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>INR<BANKACCTFROM><ACCTID>1122334455<ACCTTYPE>SAVINGS</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260110<TRNAMT>-999.00<FITID>B-1<NAME>AMAZON</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260120<TRNAMT>2500.00<FITID>B-2<NAME>REFUND</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>10000.00<DTASOF>20260131</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

  it("a new account made from a statement shows the statement's closing balance, not closing plus its own movement", async () => {
    const st = await stage(c, "closing.ofx", withBalance);
    const name = st.json().summary.accountNames[0]?.name ?? "";
    const r = await commit(c, st.json().sessionId, { accountMap: { [name]: { create: true } } });
    expect(c.json<{ transactions: number }>(r).transactions).toBe(2);
    const bal = await app.pool.query(
      "SELECT balance_minor::text AS b FROM account_balances WHERE account_id = (SELECT id FROM accounts WHERE name = $1)",
      [name || "Imported account"],
    );
    expect(bal.rows[0]?.b).toBe("1000000");
  });
});

describe("other tools' CSVs", () => {
  it("detects Mint and imports with tags and category creation", async () => {
    const csv = [
      "Date,Description,Original Description,Amount,Transaction Type,Category,Account Name,Labels,Notes",
      "1/15/2026,Swiggy,SWIGGY BLR,450.00,debit,Groceries,Mint Bank,trip,",
      "1/16/2026,Salary,ACME,50000,credit,Salary,Mint Bank,,jan",
    ].join("\n");
    const s = await stage(c, "mint.csv", csv);
    expect(s.json().summary.format).toBe("mint");
    expect(s.json().summary.tags).toEqual(["trip"]);
    const r = await commit(c, s.json().sessionId, { accountMap: { "Mint Bank": { create: true } } });
    expect(c.json<{ transactions: number }>(r).transactions).toBe(2);
    const t = await app.pool.query("SELECT amount_minor::text AS a FROM transactions WHERE payee = 'Swiggy'");
    expect(t.rows[0]?.a).toBe("-45000");
    expect(await count("SELECT count(*)::int AS n FROM tags WHERE lower(name) = 'trip'")).toBe(1);
  });

  it("detects YNAB (outflow/inflow) and Actual (signed amount)", async () => {
    const ynab = [
      "Account,Flag,Date,Payee,Category Group/Category,Memo,Outflow,Inflow",
      "YBank,,01/20/2026,Shop,Everyday: Misc,,₹300.00,₹0.00",
    ].join("\n");
    const y = await stage(c, "ynab.csv", ynab);
    expect(y.json().summary.format).toBe("ynab");
    const actual = ["Account,Date,Payee,Notes,Category,Amount", "ABank,2026-01-21,Shop,n,Misc,-12.50"].join(
      "\n",
    );
    const a = await stage(c, "actual.csv", actual);
    expect(a.json().summary.format).toBe("actual");
    expect(a.json().summary.outMinor).toBe("1250");
  });

  it("a plain bank statement is pointed to the statement importer", async () => {
    const s = await stage(
      c,
      "stmt.csv",
      "Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance\n01/04/26,X,10,,90\n",
    );
    expect(s.res.statusCode).toBe(400);
    expect(s.json().error.message).toMatch(/Import statement/);
  });
});

describe("trades CSV and the account's worth (G-P1b)", () => {
  it("a purchase moves money from cash into the holding: the account is worth less only by the fee, not by the price twice", async () => {
    const demat = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", { name: "Demat cash check", kind: "investment", currency: "INR", openingBalanceMinor: "5000000", openingDate: "2026-01-01" }),
    ).account.id;
    const st = await stage(c, "buy.csv", ["date,ticker,qty,price,fee,side", "2026-02-01,INFY,10,3500,25,buy"].join("\n"));
    const done = await commit(c, st.json().sessionId, { accountMap: { "": { accountId: demat } } });
    expect(done.statusCode).toBe(201);
    const w = await app.pool.query("SELECT balance_minor::text AS b FROM account_balances WHERE account_id = $1", [demat]);
    // 50,000.00 opening - 35,025.00 cash out + 35,000.00 of units held = 49,975.00
    expect(w.rows[0]?.b).toBe("4997500");
    // the trade tests below start from an empty trades table
    expect((await c.req("DELETE", `/api/import/batches/${c.json<{ batchId: string }>(done).batchId}`)).statusCode).toBe(200);
  });
});

describe("trades, entities and undo", () => {
  it("imports trades into holdings, refuses a sale of units never bought, and undo removes them", async () => {
    const demat = c.json<{ account: { id: string } }>(
      await c.req("POST", "/api/accounts", {
        name: "Demat2",
        kind: "investment",
        currency: "INR",
        openingBalanceMinor: "5000000",
        openingDate: "2026-01-01",
      }),
    ).account.id;
    const bad = await stage(
      c,
      "t1.csv",
      ["date,ticker,qty,price,side", "2026-02-01,ZZZ,5,100,sell"].join("\n"),
    );
    expect(bad.json().summary.format).toBe("trades");
    const refused = await commit(c, bad.json().sessionId, { accountMap: { "": { accountId: demat } } });
    expect(refused.statusCode).toBe(400);
    expect(await count("SELECT count(*)::int AS n FROM trades")).toBe(0);

    const good = await stage(
      c,
      "t2.csv",
      ["date,ticker,qty,price,fee,side", "2026-02-01,TCS,10,3500,25,buy", "2026-03-01,TCS,4,3700,,sell"].join(
        "\n",
      ),
    );
    const ok = await commit(c, good.json().sessionId, { accountMap: { "": { accountId: demat } } });
    expect(ok.statusCode).toBe(201);
    expect(c.json<{ trades: number }>(ok).trades).toBe(2);
    const h = await app.pool.query("SELECT qty::text AS q FROM holdings_current WHERE account_id = $1", [
      demat,
    ]);
    expect(h.rows[0]?.q).toBe("6.00000000");

    const batch = c.json<{ batchId: string }>(ok).batchId;
    expect((await c.req("DELETE", `/api/import/batches/${batch}`)).statusCode).toBe(200);
    expect(await count("SELECT count(*)::int AS n FROM trades")).toBe(0);
    expect(
      await count("SELECT count(*)::int AS n FROM holdings_current WHERE account_id = $1", [demat]),
    ).toBe(0);
  });

  it("creates categories (with parents), merchants and named rules, then round-trips them through export", async () => {
    const cats = await stage(
      c,
      "cats.csv",
      ["name,parent,kind,color", "Leisure,,expense,#ff00aa", "Cinema,Leisure,expense,"].join("\n"),
    );
    expect(cats.json().summary.format).toBe("categories");
    expect((await commit(c, cats.json().sessionId, { accountMap: {} })).statusCode).toBe(201);
    const mer = await stage(c, "m.csv", ["name,website", "PVR Cinemas,pvrcinemas.com"].join("\n"));
    expect((await commit(c, mer.json().sessionId, { accountMap: {} })).statusCode).toBe(201);
    const rule = await stage(
      c,
      "r.csv",
      [
        "name,active,conditions,actions",
        `Cinema,true,"{""match"":""all"",""items"":[{""field"":""payee"",""op"":""contains"",""value"":""pvr""}]}","[{""type"":""set_category"",""categoryName"":""Cinema""},{""type"":""set_merchant"",""merchantName"":""PVR Cinemas""}]"`,
      ].join("\n"),
    );
    expect(rule.json().summary.counts.rules).toBe(1);
    const r = await commit(c, rule.json().sessionId, { accountMap: {} });
    expect(c.json<{ rulesCreated: number }>(r).rulesCreated).toBe(1);

    const out = (await c.req("GET", "/api/export/rules.csv")).body;
    expect(out).toContain("categoryName");
    expect(out).toContain("Cinema");
    const cat = (await c.req("GET", "/api/export/categories.csv")).body;
    expect(cat).toContain("Leisure");
    const qifOut = (await c.req("GET", "/api/export/transactions.qif")).body;
    expect(qifOut).toContain("!Type:Bank");
    expect(qifOut).toContain("PSwiggy");
  });

  it("serves a template for each record type", async () => {
    const t = await c.req("GET", "/api/import/templates/trades");
    expect(t.statusCode).toBe(200);
    expect(t.body).toContain("ticker");
    expect((await c.req("GET", "/api/import/templates/nope")).statusCode).toBe(404);
  });
});

describe("PDF statements", () => {
  it("reads dated lines from a text-layer PDF and asks for review", async () => {
    const file = pdf([
      "Statement of Account",
      "01/04/26 UPI-SWIGGY-ORDER-1 450.00 99,550.00",
      "02/04/26 SALARY APRIL 50,000.00 1,49,550.00",
      "03/04/26 UPI-AMAZON-PAY 1,299.00 1,48,251.00",
    ]);
    const s = await stage(c, "stmt.pdf", file);
    expect(s.res.statusCode).toBe(200);
    expect(s.json().summary.format).toBe("pdf");
    expect(s.json().summary.counts.transactions).toBe(3);
    expect(s.json().summary.warnings.join(" ")).toMatch(/check every row/i);
  });
});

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

describe("backup and restore", () => {
  it("round-trips a household into a fresh install under a different key, including identity fields and files", async () => {
    // some varied data: a person with a PAN, a document, a goal, a rule, a budget
    const person = c.json<{ id: string }>(
      await c.req("POST", "/api/people", {
        name: "Asha",
        relationship: "self",
        details: { pan: "ABCDE1234F" },
      }),
    ).id;
    const doc = form(
      { title: "Passport scan", docType: "identity", personId: person },
      { name: "p.pdf", data: pdf(["hello"]) },
    );
    const up = await app.inject({
      method: "POST",
      url: "/api/documents",
      headers: { ...doc.headers, cookie: c.cookie },
      payload: doc.body,
    });
    expect(up.statusCode).toBe(201);
    // details a bank printed, sealed under the old key
    const acct = c.json<{ accounts: { id: string }[] }>(await c.req("GET", "/api/accounts")).accounts[0]?.id as string;
    const detailRows = [{ date: "2026-06-01", description: "DETAIL TEST", reference: "", amountMinor: "-100" }];
    const detailBody = { accountId: acct, filename: "d.csv", rows: detailRows, details: { customerId: "555666777", branch: "Test Branch" } };
    expect((await c.req("POST", "/api/import/commit", detailBody)).statusCode).toBe(201);
    const txBefore = await count("SELECT count(*)::int AS n FROM transactions");
    const balancesBefore = (
      await app.pool.query(
        "SELECT a.name, b.balance_minor::text AS b FROM accounts a JOIN account_balances b ON b.account_id = a.id ORDER BY a.name",
      )
    ).rows;

    const short = await c.req("POST", "/api/export/backup", { passphrase: "short" });
    expect(short.statusCode).toBe(400);
    const res = await c.req("POST", "/api/export/backup", {
      passphrase: "a long passphrase 123",
      includeFiles: true,
    });
    expect(res.statusCode).toBe(200);
    const file = res.rawPayload;
    // the file is sealed: no plaintext of the data inside
    expect(file.includes(Buffer.from("ABCDE1234F"))).toBe(false);
    expect(file.includes(Buffer.from("asha@example.com"))).toBe(false);

    await close();
    ({ app, close } = await freshApp({ FIELD_ENCRYPTION_KEY: "ab".repeat(32) }));
    const anon = new Client(app);

    const wrong = form({ passphrase: "not the passphrase" }, { name: "b.fncrbak", data: file });
    const w = await app.inject({
      method: "POST",
      url: "/api/restore",
      headers: wrong.headers,
      payload: wrong.body,
    });
    expect(w.statusCode).toBe(400);

    const right = form({ passphrase: "a long passphrase 123" }, { name: "b.fncrbak", data: file });
    const r = await app.inject({
      method: "POST",
      url: "/api/restore",
      headers: right.headers,
      payload: right.body,
    });
    expect(r.statusCode).toBe(201);
    expect(JSON.parse(r.body).files).toBeGreaterThanOrEqual(1);

    // the original login works, nothing was lost, and balances are identical
    const login = await anon.req("POST", "/api/auth/login", {
      email: "asha@example.com",
      password: "correct-horse-battery",
    });
    expect(login.statusCode).toBe(200);
    expect(await count("SELECT count(*)::int AS n FROM transactions")).toBe(txBefore);
    const balancesAfter = (
      await app.pool.query(
        "SELECT a.name, b.balance_minor::text AS b FROM accounts a JOIN account_balances b ON b.account_id = a.id ORDER BY a.name",
      )
    ).rows;
    expect(balancesAfter).toEqual(balancesBefore);

    // bank-printed details readable under the NEW key, and not duplicated when the same statement comes again
    const restored = anon.json<{ details: { field: string; value: string }[] }>(
      await anon.req("GET", `/api/accounts/${acct}/statement-details?reveal=1`),
    ).details;
    expect(restored.find((d) => d.field === "customerId")?.value).toBe("555666777");
    expect((await anon.req("POST", "/api/import/commit", detailBody)).statusCode).toBe(201);
    expect(await count("SELECT count(*)::int AS n FROM account_details")).toBe(2);

    // identity field readable under the NEW key, and the document decrypts
    const p = anon.json<{ details: { pan: string } }>(await anon.req("GET", `/api/people/${person}`));
    expect(p.details.pan).toBe("ABCDE1234F");
    const docId = (await app.pool.query("SELECT id FROM documents LIMIT 1")).rows[0]?.id;
    const dl = await anon.req("GET", `/api/documents/${docId}/download`);
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // a second restore into an install that has people is refused
    const again = await app.inject({
      method: "POST",
      url: "/api/restore",
      headers: right.headers,
      payload: right.body,
    });
    expect(again.statusCode).toBe(409);
  });
});

describe("staged batches: every row is reviewed, and the period is recorded", () => {
  let fresh: FastifyInstance;
  let freshClose: () => Promise<void>;
  let own: Client;
  beforeAll(async () => {
    ({ app: fresh, close: freshClose } = await freshApp());
    app = fresh; // the helpers below send through the module app; this block runs last in the file
    own = new Client(fresh);
    await own.req("POST", "/api/auth/register", {
      householdName: "Period Home",
      name: "Asha",
      email: "asha.period@example.com",
      password: "correct-horse-battery",
      currency: "INR",
    });
  });
  afterAll(async () => freshClose());

  const rows = [
    "!Account",
    "NPeriod Checking",
    "TBank",
    "^",
    "!Type:Bank",
    "D1/2/2026",
    "T-450.00",
    "PSwiggy",
    "^",
    "D1/5/2026",
    "T-250.00",
    "PCafe",
    "^",
  ].join("\n");

  it("shows each row before anything is written, and the batch records its period as unverified", async () => {
    const s = await stage(own, "period.qif", rows, { dateOrder: "mdy" });
    expect(s.res.statusCode).toBe(200);
    const sum = s.json().summary;
    expect(sum.rows).toHaveLength(2);
    expect(sum.rows[0]).toMatchObject({ date: "2026-01-02", payee: "Swiggy" });
    expect(sum.rowsTruncated).toBe(false);

    const ok = await commit(own, s.json().sessionId, { accountMap: { "Period Checking": { create: true } } });
    expect(ok.statusCode).toBe(201);

    const batch = own
      .json<{ batches: { filename: string; verification: string; periodFrom: string; periodTo: string }[] }>(
        await own.req("GET", "/api/import/batches"),
      )
      .batches.find((b) => b.filename === "period.qif");
    expect(batch).toMatchObject({ verification: "unverified", periodFrom: "2026-01-02", periodTo: "2026-01-05" });
  });
});
