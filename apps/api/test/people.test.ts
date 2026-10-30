import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/security.js";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let storage: string;
let owner: Client;
let uncle: Client; // member, linked to person "Uncle"
let mother: Client; // member, linked to person "Meera", mother of the kid
let householdId = "";
const ids: Record<string, string> = {};

const PAN = "ABCDE1234F";
const PASSPORT = "Z1234567";

async function addLogin(email: string, name: string): Promise<{ client: Client; userId: string }> {
  const { rows } = await app.pool.query<{ id: string }>(
    "INSERT INTO users (household_id, email, name, password_hash, role) VALUES ($1,$2,$3,$4,'member') RETURNING id",
    [householdId, email, name, await hashPassword("member-password-123")],
  );
  const c = new Client(app);
  expect(
    (await c.req("POST", "/api/auth/login", { email, password: "member-password-123" })).statusCode,
  ).toBe(200);
  return { client: c, userId: rows[0]?.id as string };
}

beforeAll(async () => {
  storage = mkdtempSync(join(tmpdir(), "financer-docs-"));
  ({ app, close } = await freshApp({ STORAGE_DIR: storage }));
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "Asha",
    email: "asha@example.com",
    password: "correct-horse-battery",
  });
  householdId = owner.json<{ household: { id: string } }>(await owner.req("GET", "/api/auth/me")).household
    .id;

  const meera = owner.json<{ id: string }>(
    await owner.req("POST", "/api/people", { name: "Meera", relationship: "spouse", gender: "female" }),
  );
  ids.meera = meera.id;
  const uncleP = owner.json<{ id: string }>(
    await owner.req("POST", "/api/people", { name: "Uncle", relationship: "brother" }),
  );
  ids.uncle = uncleP.id;
  const kid = owner.json<{ id: string }>(
    await owner.req("POST", "/api/people", {
      name: "Kid",
      relationship: "son",
      dob: "2025-06-01",
      motherId: ids.meera,
      details: { pan: PAN, passportNo: PASSPORT, otherIds: { "voter id": "VX-SECRET-77" } },
    }),
  );
  ids.kid = kid.id;

  const m = await addLogin("meera@example.com", "Meera");
  mother = m.client;
  await owner.req("PATCH", `/api/people/${ids.meera}`, { userId: m.userId });
  const u = await addLogin("uncle@example.com", "Uncle");
  uncle = u.client;
  await owner.req("PATCH", `/api/people/${ids.uncle}`, { userId: u.userId });
});
afterAll(async () => {
  await close();
});

describe("identity details are encrypted and access-controlled", () => {
  it("never stores identity numbers in the database in the clear", async () => {
    const { rows } = await app.pool.query<Record<string, string | null>>(
      "SELECT * FROM people WHERE id = $1",
      [ids.kid],
    );
    const row = JSON.stringify(rows[0]);
    for (const secret of [PAN, PASSPORT, "VX-SECRET-77"]) expect(row).not.toContain(secret);
    expect(rows[0]?.pan_enc).toMatch(/^v1\./);
  });

  it("shows the owner everything, decrypted", async () => {
    const r = owner.json<{ details: { pan: string; passportNo: string; otherIds: Record<string, string> } }>(
      await owner.req("GET", `/api/people/${ids.kid}`),
    );
    expect(r.details.pan).toBe(PAN);
    expect(r.details.passportNo).toBe(PASSPORT);
    expect(r.details.otherIds["voter id"]).toBe("VX-SECRET-77");
  });

  it("shows the mother (a parent) her child's details", async () => {
    const r = mother.json<{ details: { pan: string } | null }>(
      await mother.req("GET", `/api/people/${ids.kid}`),
    );
    expect(r.details?.pan).toBe(PAN);
  });

  it("shows an uncle the name and relationship but no identity details", async () => {
    const list = uncle.json<{ people: { id: string; name: string; canSeeDetails: boolean }[] }>(
      await uncle.req("GET", "/api/people"),
    );
    expect(list.people.find((p) => p.id === ids.kid)).toMatchObject({ name: "Kid", canSeeDetails: false });
    const r = uncle.json<{ details: unknown }>(await uncle.req("GET", `/api/people/${ids.kid}`));
    expect(r.details).toBeNull();
    expect(JSON.stringify(r)).not.toContain(PAN);
  });

  it("lets a person see and edit their own details, but not change family links", async () => {
    const own = uncle.json<{ details: { pan: string } }>(await uncle.req("GET", `/api/people/${ids.uncle}`));
    expect(own.details.pan).toBe("");
    expect(
      (await uncle.req("PATCH", `/api/people/${ids.uncle}`, { details: { pan: "UNCLE1234P" } })).statusCode,
    ).toBe(200);
    const after = uncle.json<{ details: { pan: string } }>(
      await uncle.req("GET", `/api/people/${ids.uncle}`),
    );
    expect(after.details.pan).toBe("UNCLE1234P");
    // cannot make themselves the kid's father, nor drop their own login link
    expect((await uncle.req("PATCH", `/api/people/${ids.kid}`, { fatherId: ids.uncle })).statusCode).toBe(
      403,
    );
    expect((await uncle.req("PATCH", `/api/people/${ids.uncle}`, { fatherId: ids.kid })).statusCode).toBe(
      403,
    );
    expect((await uncle.req("PATCH", `/api/people/${ids.uncle}`, { userId: null })).statusCode).toBe(403);
  });

  it("refuses a change to someone else's details", async () => {
    expect(
      (await uncle.req("PATCH", `/api/people/${ids.kid}`, { details: { pan: "ZZZZZ9999Z" } })).statusCode,
    ).toBe(403);
    const r = owner.json<{ details: { pan: string } }>(await owner.req("GET", `/api/people/${ids.kid}`));
    expect(r.details.pan).toBe(PAN);
  });

  it("validates PAN format and blocks ancestry loops", async () => {
    expect(
      (await owner.req("PATCH", `/api/people/${ids.kid}`, { details: { pan: "12345" } })).statusCode,
    ).toBe(400);
    // kid's mother is Meera; making Meera's mother the kid would be a loop
    expect((await owner.req("PATCH", `/api/people/${ids.meera}`, { motherId: ids.kid })).statusCode).toBe(
      400,
    );
    expect((await owner.req("PATCH", `/api/people/${ids.kid}`, { fatherId: ids.kid })).statusCode).toBe(400);
  });

  it("records who looked at identity details", async () => {
    const { rows } = await app.pool.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM audit_events WHERE action = 'person.view_details'",
    );
    expect(Number(rows[0]?.n)).toBeGreaterThan(0);
  });
});

describe("documents", () => {
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF secret-statement-contents");
  let docId = "";

  async function upload(client: Client, buf: Buffer, fields: Record<string, string>, filename = "x.pdf") {
    const boundary = "----doc";
    const parts: Buffer[] = [];
    for (const [k, v] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    }
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
    );
    parts.push(buf, Buffer.from(`\r\n--${boundary}--\r\n`));
    return app.inject({
      method: "POST",
      url: "/api/documents",
      headers: {
        "content-type": `multipart/form-data; boundary=${boundary}`,
        "x-financer-csrf": "1",
        cookie: client.cookie,
      },
      payload: Buffer.concat(parts),
    });
  }

  it("stores a PDF encrypted at rest and returns it byte-for-byte to an allowed viewer", async () => {
    const res = await upload(owner, pdf, {
      title: "Kid birth certificate",
      docType: "identity",
      personId: ids.kid as string,
    });
    expect(res.statusCode).toBe(201);
    docId = JSON.parse(res.body).id as string;
    const onDisk = readFileSync(join(storage, householdId, `${docId}.bin`));
    expect(onDisk.includes(Buffer.from("secret-statement-contents"))).toBe(false);
    expect(onDisk.subarray(0, 5).toString()).not.toBe("%PDF-");
    const dl = await mother.req("GET", `/api/documents/${docId}/download`);
    expect(dl.statusCode).toBe(200);
    expect(dl.rawPayload.equals(pdf)).toBe(true);
    expect(dl.headers["content-disposition"]).toContain("attachment");
    expect(dl.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("hides a person's documents from people who may not see them", async () => {
    const list = uncle.json<{ documents: { id: string }[] }>(await uncle.req("GET", "/api/documents"));
    expect(list.documents.find((d) => d.id === docId)).toBeUndefined();
    expect((await uncle.req("GET", `/api/documents/${docId}/download`)).statusCode).toBe(404);
    expect((await uncle.req("DELETE", `/api/documents/${docId}`)).statusCode).toBe(404);
    const mine = mother.json<{ documents: { id: string }[] }>(await mother.req("GET", "/api/documents"));
    expect(mine.documents.map((d) => d.id)).toContain(docId);
  });

  it("refuses files that are not on the allowlist, whatever they are called", async () => {
    const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(100, 1)]);
    expect(
      (await upload(owner, exe, { title: "tool", personId: ids.kid as string }, "report.pdf")).statusCode,
    ).toBe(400);
    expect(
      (await upload(owner, Buffer.from("just some text"), { title: "note" }, "note.pdf")).statusCode,
    ).toBe(400);
    expect(
      (await upload(owner, Buffer.from("<script>alert(1)</script>"), { title: "xss" }, "x.html")).statusCode,
    ).toBe(400);
  });

  it("keeps unattached identity documents admin-only", async () => {
    expect((await upload(uncle, pdf, { title: "my passport", docType: "identity" })).statusCode).toBe(403);
    const ok = await upload(owner, pdf, { title: "company registration", docType: "identity" });
    expect(ok.statusCode).toBe(201);
    const id = JSON.parse(ok.body).id as string;
    const list = uncle.json<{ documents: { id: string }[] }>(await uncle.req("GET", "/api/documents"));
    expect(list.documents.map((d) => d.id)).not.toContain(id);
  });

  it("removes the record at once and keeps the encrypted file for 30 days so the delete can be undone (document-trash.test.ts covers the removal after that)", async () => {
    expect((await owner.req("DELETE", `/api/documents/${docId}`)).statusCode).toBe(200);
    const list = owner.json<{ documents: { id: string }[] }>(await owner.req("GET", "/api/documents"));
    expect(list.documents.map((d) => d.id)).not.toContain(docId);
    expect(readdirSync(join(storage, householdId))).toContain(`${docId}.bin`);
  });
});
