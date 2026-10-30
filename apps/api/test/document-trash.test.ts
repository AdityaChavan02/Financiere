import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

/** G-P4: a deleted document comes back within 30 days, byte for byte, and its file goes only after the 30 days. */
let app: FastifyInstance;
let close: () => Promise<void>;
let c: Client;
let storage = "";
let householdId = "";
const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF passport-contents");

async function upload(title: string): Promise<string> {
  const boundary = "----doctrash";
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n${title}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="docType"\r\n\r\nidentity\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
    pdf,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({
    method: "POST",
    url: "/api/documents",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-financer-csrf": "1", cookie: c.cookie },
    payload: body,
  });
  expect(res.statusCode).toBe(201);
  return JSON.parse(res.body).id as string;
}
const ids = async () => c.json<{ documents: { id: string }[] }>(await c.req("GET", "/api/documents")).documents.map((d) => d.id);

beforeAll(async () => {
  storage = mkdtempSync(join(tmpdir(), "financer-doctrash-"));
  ({ app, close } = await freshApp({ STORAGE_DIR: storage, LOGIN_RATE_LIMIT_PER_MINUTE: "1000" }));
  c = new Client(app);
  const reg = await c.req("POST", "/api/auth/register", { householdName: "Trash", name: "Owner", email: "trash@example.com", password: "a long test password", currency: "INR" });
  expect(reg.statusCode).toBe(201);
  householdId = (await app.pool.query("SELECT id FROM households LIMIT 1")).rows[0]?.id as string;
});
afterAll(async () => close());

describe("document trash", () => {
  it("a deleted document leaves the list, keeps its file, and comes back byte for byte", async () => {
    const id = await upload("Passport");
    const before = (await c.req("GET", `/api/documents/${id}/download`)).rawPayload;
    const del = c.json<{ ok: boolean; undoId: string }>(await c.req("DELETE", `/api/documents/${id}`));
    expect(del.undoId).toBeTruthy();
    expect(await ids()).not.toContain(id);
    expect(existsSync(join(storage, householdId, `${id}.bin`))).toBe(true);

    const back = await c.req("POST", "/api/documents/undo-delete", { undoId: del.undoId });
    expect(back.statusCode).toBe(200);
    expect(await ids()).toContain(id);
    expect((await c.req("GET", `/api/documents/${id}/download`)).rawPayload.equals(before)).toBe(true);
    // the same undo cannot be used twice
    expect((await c.req("POST", "/api/documents/undo-delete", { undoId: del.undoId })).statusCode).toBe(404);
  });

  it("after 30 days the document cannot be put back and its file is removed by the next delete", async () => {
    const old = await upload("Old lease");
    const delOld = c.json<{ undoId: string }>(await c.req("DELETE", `/api/documents/${old}`));
    await app.pool.query("UPDATE document_trash SET deleted_at = now() - interval '31 days' WHERE id = $1", [delOld.undoId]);
    expect((await c.req("POST", "/api/documents/undo-delete", { undoId: delOld.undoId })).statusCode).toBe(404);
    const other = await upload("Other");
    await c.req("DELETE", `/api/documents/${other}`);
    expect(readdirSync(join(storage, householdId))).not.toContain(`${old}.bin`);
    expect(await app.pool.query("SELECT 1 FROM document_trash WHERE id = $1", [delOld.undoId])).toHaveProperty("rowCount", 0);
  });
});
