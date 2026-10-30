import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client, freshApp } from "./helpers.js";

let app: FastifyInstance;
let close: () => Promise<void>;
let owner: Client;
let viewer: Client;

const doc = {
  nodes: [
    {
      id: "n1",
      type: "sticky",
      position: { x: 10, y: 20 },
      data: { text: "Save for the trip", color: "yellow" },
    },
    {
      id: "n2",
      type: "shape",
      position: { x: 200, y: 20 },
      data: { label: "Enough saved?", shape: "decision" },
    },
    {
      id: "n3",
      type: "entity",
      position: { x: 400, y: 20 },
      data: { entityType: "account", entityId: "x", title: "HDFC Savings", link: "/transactions?account=x" },
    },
  ],
  edges: [{ id: "e1", source: "n1", target: "n2", label: "then" }],
};

beforeAll(async () => {
  const f = await freshApp({ LOGIN_RATE_LIMIT_PER_MINUTE: "1000" });
  app = f.app;
  close = f.close;
  owner = new Client(app);
  await owner.req("POST", "/api/auth/register", {
    householdName: "Board Home",
    name: "Owner",
    email: "owner@example.com",
    password: "an owner password long",
    currency: "INR",
  });
  const inv = await owner.req("POST", "/api/members/invitations", { email: "v@example.com", role: "viewer" });
  const token = owner.json<{ path: string }>(inv).path.split("token=")[1] as string;
  viewer = new Client(app);
  await viewer.req("POST", "/api/auth/accept-invitation", {
    token,
    name: "Vik",
    password: "a perfectly long password",
  });
});

afterAll(async () => {
  await close();
});

describe("boards", () => {
  let id = "";

  it("creates, saves and reloads a board with notes, shapes, cards and links", async () => {
    const c = await owner.req("POST", "/api/boards", { title: "Trip plan" });
    expect(c.statusCode).toBe(201);
    id = owner.json<{ id: string }>(c).id;
    const put = await owner.req("PUT", `/api/boards/${id}`, { baseVersion: 1, doc });
    expect(put.statusCode).toBe(200);
    expect(owner.json<{ version: number }>(put).version).toBe(2);
    const got = owner.json<{ title: string; version: number; doc: typeof doc }>(
      await owner.req("GET", `/api/boards/${id}`),
    );
    expect(got.title).toBe("Trip plan");
    expect(got.doc.nodes).toHaveLength(3);
    expect(got.doc.edges[0]?.label).toBe("then");
    const list = owner.json<{ boards: { id: string; nodeCount: number }[] }>(
      await owner.req("GET", "/api/boards"),
    );
    expect(list.boards.find((b) => b.id === id)?.nodeCount).toBe(3);
  });

  it("refuses a stale save instead of overwriting someone else's change", async () => {
    const r = await owner.req("PUT", `/api/boards/${id}`, { baseVersion: 1, doc: { nodes: [], edges: [] } });
    expect(r.statusCode).toBe(409);
    const got = owner.json<{ doc: typeof doc }>(await owner.req("GET", `/api/boards/${id}`));
    expect(got.doc.nodes).toHaveLength(3);
  });

  it("only accepts in-app links and known node types", async () => {
    const bad = (node: Record<string, unknown>) =>
      owner.req("PUT", `/api/boards/${id}`, { baseVersion: 2, doc: { nodes: [node], edges: [] } });
    for (const link of ["javascript:alert(1)", "https://evil.example", "//evil.example", "/ok path"]) {
      const r = await bad({ id: "x", type: "entity", position: { x: 0, y: 0 }, data: { title: "t", link } });
      expect(r.statusCode, link).toBe(400);
    }
    expect((await bad({ id: "x", type: "iframe", position: { x: 0, y: 0 }, data: {} })).statusCode).toBe(400);
    expect(
      (await bad({ id: "x", type: "sticky", position: { x: 0, y: 0 }, data: { html: "<script>" } }))
        .statusCode,
    ).toBe(400);
  });

  it("a record card carries the day its amount was copied, and only a real date (P-092)", async () => {
    const card = (amountOn: string) => ({
      id: "x",
      type: "entity",
      position: { x: 0, y: 0 },
      data: { entityType: "account", entityId: "a", title: "Savings", amountMinor: "100000", currency: "INR", amountOn, link: "/accounts" },
    });
    const save = (node: Record<string, unknown>) =>
      owner.req("PUT", `/api/boards/${id}`, { baseVersion: 2, doc: { nodes: [node], edges: [] } });
    expect((await save(card("tomorrow"))).statusCode).toBe(400);
    expect((await save(card("2026-10-30"))).statusCode).toBe(200);
    // that save was version 3: put the board back as the next test expects it
    const got = owner.json<{ version: number; doc: { nodes: { data: { amountOn?: string } }[] } }>(await owner.req("GET", `/api/boards/${id}`));
    expect(got.doc.nodes[0]?.data.amountOn).toBe("2026-10-30");
    expect((await owner.req("PUT", `/api/boards/${id}`, { baseVersion: got.version, doc })).statusCode).toBe(200);
  });

  it("caps how many nodes a board holds", async () => {
    const nodes = Array.from({ length: 501 }, (_, i) => ({
      id: `n${i}`,
      type: "sticky",
      position: { x: i, y: 0 },
      data: { text: "x" },
    }));
    expect(
      (await owner.req("PUT", `/api/boards/${id}`, { baseVersion: 2, doc: { nodes, edges: [] } })).statusCode,
    ).toBe(400);
  });

  it("viewers can open boards but not change them", async () => {
    expect((await viewer.req("GET", `/api/boards/${id}`)).statusCode).toBe(200);
    expect((await viewer.req("PUT", `/api/boards/${id}`, { baseVersion: 2, title: "x" })).statusCode).toBe(
      403,
    );
    expect((await viewer.req("POST", "/api/boards", { title: "x" })).statusCode).toBe(403);
    expect((await viewer.req("DELETE", `/api/boards/${id}`)).statusCode).toBe(403);
  });

  it("deletes", async () => {
    expect((await owner.req("DELETE", `/api/boards/${id}`)).statusCode).toBe(200);
    expect((await owner.req("GET", `/api/boards/${id}`)).statusCode).toBe(404);
  });
});

describe("preferences", () => {
  it("keeps one layout per person", async () => {
    const layout = { v: 1, order: ["left-to-spend", "net-worth"], hidden: ["insights"] };
    expect((await owner.req("PUT", "/api/preferences/dashboard.layout", { value: layout })).statusCode).toBe(
      200,
    );
    expect(
      owner.json<{ value: unknown }>(await owner.req("GET", "/api/preferences/dashboard.layout")).value,
    ).toEqual(layout);
    // the viewer has their own, still empty
    expect(
      viewer.json<{ value: unknown }>(await viewer.req("GET", "/api/preferences/dashboard.layout")).value,
    ).toBeNull();
    await owner.req("DELETE", "/api/preferences/dashboard.layout");
    expect(
      owner.json<{ value: unknown }>(await owner.req("GET", "/api/preferences/dashboard.layout")).value,
    ).toBeNull();
  });

  it("only known keys, and bounded size", async () => {
    expect((await owner.req("PUT", "/api/preferences/anything", { value: 1 })).statusCode).toBe(400);
    const huge = { x: "a".repeat(30_000) };
    expect((await owner.req("PUT", "/api/preferences/dashboard.layout", { value: huge })).statusCode).toBe(
      400,
    );
  });
});
