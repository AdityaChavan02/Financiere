import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/**
 * Statement intake and the details a bank prints. All values here are invented. The rules under test: many files are
 * read at once and one bad file never stops the rest; statements of one account become one group; details are stored
 * sealed and shown masked; the same statement twice never makes a second row; a changed value keeps the old as history.
 */
let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let accountId = "";

const header = (phone: string) => [
  "Detailed Statement,,,,",
  ",,,,Account Branch : MG Road Branch",
  "MR      ASHA RAO,,,,Address : 12 TEST STREET,",
  ",,,,City : BENGALURU",
  `,,,,Phone no. : ${phone}`,
  ",,,,Cust ID : 123456789",
  ",,,,Account No : 123456789012 SAVINGS",
  ",,,,RTGS/NEFT IFSC : HDFC0001234 MICR :560012345",
];
const statement = (phone: string) =>
  [
    ...header(phone),
    "Date,Narration,Withdrawal,Deposit,Balance",
    "01/04/26,UPI-ZOMATO-1,450.00,,9550.00",
    "02/04/26,SALARY APRIL,,50000.00,59550.00",
  ].join("\n");

function files(parts: { name: string; content: string | Buffer }[]): { body: Buffer; headers: Record<string, string> } {
  const b = "----intaketest";
  const chunks: Buffer[] = [];
  for (const p of parts)
    chunks.push(
      Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${p.name}"\r\nContent-Type: text/csv\r\n\r\n`),
      Buffer.isBuffer(p.content) ? p.content : Buffer.from(p.content),
      Buffer.from("\r\n"),
    );
  chunks.push(Buffer.from(`--${b}--\r\n`));
  return { body: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${b}`, "x-financer-csrf": "1" } };
}
const intake = (c: Client, parts: { name: string; content: string | Buffer }[]) => {
  const m = files(parts);
  return app.inject({ method: "POST", url: "/api/import/intake", headers: { ...m.headers, cookie: c.cookie }, payload: m.body });
};

const rows = [
  { date: "2026-04-01", description: "UPI-ZOMATO-1", reference: "", amountMinor: "-45000", balanceMinor: "955000" },
  { date: "2026-04-02", description: "SALARY APRIL", reference: "", amountMinor: "5000000", balanceMinor: "5955000" },
];
const commit = (details: Record<string, string>) =>
  owner.req("POST", "/api/import/commit", { accountId, filename: "apr.csv", rows, details });

beforeAll(async () => {
  ({ app, close } = await freshApp());
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Details Home",
    name: "Asha",
    email: "asha.details@example.com",
    password: "correct-horse-battery",
    currency: "INR",
  });
  accountId = owner.json<{ account: { id: string } }>(
    await owner.req("POST", "/api/accounts", {
      name: "HDFC Savings",
      kind: "bank",
      currency: "INR",
      openingBalanceMinor: "1000000",
      openingDate: "2026-03-31",
    }),
  ).account.id;
});
afterAll(async () => {
  await close();
});

describe("intake of many statements", () => {
  it("reads each file on its own, groups the same account together, and reports a bad file without stopping", async () => {
    const res = await intake(owner, [
      { name: "apr.csv", content: statement("08012345678") },
      { name: "apr-copy.csv", content: statement("08012345678") },
      { name: "junk.csv", content: "hello\nthis is not a statement\n" },
      { name: "empty.csv", content: "" },
    ]);
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      files: { filename: string; ok: boolean; bank?: string; ending?: string | null; proof?: string; error?: string }[];
      groups: { statementIds: string[]; ending: string | null; needsCheck: boolean }[];
    };
    const good = body.files.filter((f) => f.ok);
    expect(good).toHaveLength(2);
    expect(good[0]).toMatchObject({ bank: "HDFC Bank", ending: "9012", proof: "verified" });
    expect(body.files.find((f) => f.filename === "junk.csv")?.ok).toBe(false);
    expect(body.files.find((f) => f.filename === "empty.csv")?.error).toMatch(/empty/i);
    expect(body.groups).toHaveLength(1);
    expect(body.groups[0]?.statementIds).toHaveLength(2);
  });

  it("never echoes the account number, only its last four characters", async () => {
    const res = await intake(owner, [{ name: "a.csv", content: statement("08012345678") }]);
    expect(res.body).not.toContain("123456789012");
    expect(res.body).not.toContain("08012345678");
    expect(res.body).toContain("********9012");
  });

  it("needs a signed-in writer and at least one file", async () => {
    const anon = await intake(new Client(app), [{ name: "a.csv", content: statement("1") }]);
    expect(anon.statusCode).toBeGreaterThanOrEqual(400);
    const none = await app.inject({
      method: "POST",
      url: "/api/import/intake",
      headers: { "content-type": "multipart/form-data; boundary=x", "x-financer-csrf": "1", cookie: owner.cookie },
      payload: "--x--\r\n",
    });
    expect(none.statusCode).toBe(400);
  });
});

describe("stored details", () => {
  const details = {
    accountNumber: "123456789012",
    customerId: "123456789",
    holderName: "MR ASHA RAO",
    phone: "08012345678",
    branch: "MG Road Branch",
  };

  it("are shown masked, revealed only on request, and sealed in the database", async () => {
    expect((await commit(details)).statusCode).toBe(201);
    const masked = owner.json<{ details: { field: string; value: string; masked: boolean }[] }>(
      await owner.req("GET", `/api/accounts/${accountId}/statement-details`),
    ).details;
    const by = Object.fromEntries(masked.map((d) => [d.field, d]));
    expect(by.accountNumber).toMatchObject({ value: "********9012", masked: true });
    expect(by.holderName).toMatchObject({ value: "MR ASHA RAO", masked: false });

    const shown = owner.json<{ details: { field: string; value: string }[] }>(
      await owner.req("GET", `/api/accounts/${accountId}/statement-details?reveal=1`),
    ).details;
    expect(shown.find((d) => d.field === "accountNumber")?.value).toBe("123456789012");
    const audit = await app.pool.query("SELECT 1 FROM audit_events WHERE action = 'account.details.reveal' AND entity_id = $1", [accountId]);
    expect(audit.rowCount).toBe(1);

    const raw = await app.pool.query<{ value_enc: string }>("SELECT value_enc FROM account_details WHERE account_id = $1", [accountId]);
    for (const r of raw.rows) {
      expect(r.value_enc).not.toContain("123456789");
      expect(r.value_enc).not.toContain("ASHA");
    }
  });

  it("the same statement again changes nothing: one row per field", async () => {
    await commit(details);
    const n = await app.pool.query("SELECT field FROM account_details WHERE account_id = $1", [accountId]);
    expect(n.rowCount).toBe(Object.keys(details).length);
  });

  it("a changed value becomes current and the old one stays as history", async () => {
    await commit({ ...details, phone: "09876543210" });
    const cur = owner.json<{ details: { field: string; value: string }[] }>(
      await owner.req("GET", `/api/accounts/${accountId}/statement-details?reveal=1`),
    ).details;
    expect(cur.filter((d) => d.field === "phone").map((d) => d.value)).toEqual(["09876543210"]);
    const all = owner.json<{ details: { field: string; value: string; isCurrent: boolean }[] }>(
      await owner.req("GET", `/api/accounts/${accountId}/statement-details?reveal=1&history=1`),
    ).details.filter((d) => d.field === "phone");
    expect(all.map((d) => [d.value, d.isCurrent])).toEqual([
      ["09876543210", true],
      ["08012345678", false],
    ]);
  });

  it("a field name we do not know is refused, not stored", async () => {
    const res = await commit({ passwordHint: "x" });
    expect(res.statusCode).toBe(400);
  });
});
