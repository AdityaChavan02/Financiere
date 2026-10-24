import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;

const pdf = () =>
  Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF",
    "latin1",
  );

function upload(title: string) {
  const b = "----skipped";
  const body = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="title"\r\n\r\n${title}\r\n`),
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="docType"\r\n\r\nother\r\n`),
    Buffer.from(
      `--${b}\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
    ),
    pdf(),
    Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  return app.inject({
    method: "POST",
    url: "/api/documents",
    headers: {
      "content-type": `multipart/form-data; boundary=${b}`,
      "x-financer-csrf": "1",
      cookie: c.cookie,
    },
    payload: body,
  });
}

beforeAll(async () => {
  ({ app, close } = await freshApp());
  c = new Client(app);
  await c.req("POST", "/api/auth/register", {
    householdName: "T",
    name: "Asha",
    email: "skip@example.com",
    password: "a long password here",
    currency: "INR",
  });
});
afterAll(async () => close());

describe("a backup says what it could not include (P-051)", () => {
  it("lists a document whose file is missing instead of silently leaving it out", async () => {
    expect((await upload("Kept scan")).statusCode).toBe(201);
    expect((await upload("Lost scan")).statusCode).toBe(201);
    const row = await app.pool.query<{ key: string }>(
      "SELECT household_id || '/' || storage_key AS key FROM documents WHERE title = 'Lost scan'",
    );
    await app.blobs.delete(row.rows[0]?.key as string);

    const res = await c.req("POST", "/api/export/backup", { passphrase: "a long passphrase 123" });
    expect(res.statusCode).toBe(200);
    const skipped = JSON.parse(decodeURIComponent(String(res.headers["x-backup-skipped"]))) as string[];
    expect(skipped).toEqual(['document "Lost scan"']);
  }, 60_000);

  it("sends no list when everything was included", async () => {
    await app.pool.query("DELETE FROM documents WHERE title = 'Lost scan'");
    const res = await c.req("POST", "/api/export/backup", { passphrase: "a long passphrase 123" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["x-backup-skipped"]).toBeUndefined();
  }, 60_000);
});
