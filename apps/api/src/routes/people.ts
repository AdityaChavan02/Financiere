/**
 * People (the family tree) and their identity details.
 *
 * Plain fields (name, relationship, links, dates) are visible to the household. Identity details
 * (PAN, Aadhaar last 4, passport, licence, phone, address, other ids) are sealed with AES-256-GCM before
 * they reach the database and are returned only to whoever `canSeeDetails` allows. Parent/spouse links and
 * the login link decide who can see whose details, so only an owner or admin may change them once a
 * person exists (otherwise anyone could make themselves someone's parent).
 */
import { IsoDateString, Uuid } from "@financer/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, requireRole, requireWriter } from "../app.js";
import { audit } from "../audit.js";
import { badRequest, forbidden, notFound } from "../errors.js";
import { canSeeDetails, type PersonLinks, viewerPersonId } from "../people-access.js";

export const RELATIONSHIPS = [
  "self",
  "spouse",
  "partner",
  "son",
  "daughter",
  "father",
  "mother",
  "brother",
  "sister",
  "grandfather",
  "grandmother",
  "grandson",
  "granddaughter",
  "father_in_law",
  "mother_in_law",
  "son_in_law",
  "daughter_in_law",
  "other",
] as const;

const Details = z.object({
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}\d{4}[A-Z]$/, "That is not a valid PAN")
    .or(z.literal(""))
    .optional(),
  aadhaarLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Enter exactly the last 4 digits")
    .or(z.literal(""))
    .optional(),
  passportNo: z.string().trim().max(20).optional(),
  licenceNo: z.string().trim().max(30).optional(),
  phone: z.string().trim().max(20).optional(),
  address: z.string().trim().max(500).optional(),
  otherIds: z.record(z.string().trim().min(1).max(40), z.string().trim().max(80)).optional(),
});
type Details = z.infer<typeof Details>;

const PersonInput = z.object({
  name: z.string().trim().min(1).max(80),
  relationship: z.enum(RELATIONSHIPS).default("other"),
  gender: z.enum(["", "female", "male", "other"]).default(""),
  dob: IsoDateString.nullable().default(null),
  expectedOn: IsoDateString.nullable().default(null),
  bloodGroup: z.string().trim().max(5).default(""),
  fatherId: Uuid.nullable().default(null),
  motherId: Uuid.nullable().default(null),
  spouseId: Uuid.nullable().default(null),
  userId: Uuid.nullable().default(null),
  passportExpiry: IsoDateString.nullable().default(null),
  licenceExpiry: IsoDateString.nullable().default(null),
  notes: z.string().trim().max(2000).default(""),
  details: Details.default({}),
});

interface PersonRow extends PersonLinks {
  household_id: string;
  name: string;
  relationship: string;
  gender: string;
  dob: string | null;
  expected_on: string | null;
  blood_group: string;
  spouse_id: string | null;
  passport_expiry: string | null;
  licence_expiry: string | null;
  notes: string;
  active: boolean;
  pan_enc: string | null;
  aadhaar_last4_enc: string | null;
  passport_no_enc: string | null;
  licence_no_enc: string | null;
  phone_enc: string | null;
  address_enc: string | null;
  other_ids_enc: string | null;
}

const COLUMNS = `id, household_id, user_id, name, relationship, gender,
  to_char(dob,'YYYY-MM-DD') AS dob, to_char(expected_on,'YYYY-MM-DD') AS expected_on, blood_group,
  father_id, mother_id, spouse_id,
  to_char(passport_expiry,'YYYY-MM-DD') AS passport_expiry, to_char(licence_expiry,'YYYY-MM-DD') AS licence_expiry,
  notes, active, pan_enc, aadhaar_last4_enc, passport_no_enc, licence_no_enc, phone_enc, address_enc, other_ids_enc`;

export async function peopleRoutes(app: FastifyInstance): Promise<void> {
  const { pool, cipher } = app;

  const seal = (v: string | undefined, ctx: string): string | null =>
    v ? cipher.encrypt(v, `person.${ctx}`) : null;
  const open = (v: string | null, ctx: string): string => (v ? cipher.decrypt(v, `person.${ctx}`) : "");

  function presentBase(r: PersonRow, see: boolean) {
    return {
      id: r.id,
      name: r.name,
      relationship: r.relationship,
      gender: r.gender,
      dob: r.dob,
      expectedOn: r.expected_on,
      bloodGroup: r.blood_group,
      fatherId: r.father_id,
      motherId: r.mother_id,
      spouseId: r.spouse_id,
      userId: r.user_id,
      hasLogin: r.user_id !== null,
      active: r.active,
      canSeeDetails: see,
      // expiry dates are not secrets; they power reminders for everyone who may act on them
      passportExpiry: see ? r.passport_expiry : null,
      licenceExpiry: see ? r.licence_expiry : null,
    };
  }

  function presentDetails(r: PersonRow) {
    const other = r.other_ids_enc
      ? (JSON.parse(open(r.other_ids_enc, "other_ids")) as Record<string, string>)
      : {};
    return {
      pan: open(r.pan_enc, "pan"),
      aadhaarLast4: open(r.aadhaar_last4_enc, "aadhaar_last4"),
      passportNo: open(r.passport_no_enc, "passport_no"),
      licenceNo: open(r.licence_no_enc, "licence_no"),
      phone: open(r.phone_enc, "phone"),
      address: open(r.address_enc, "address"),
      otherIds: other,
      notes: r.notes,
    };
  }

  async function assertInHousehold(householdId: string, ids: (string | null)[]): Promise<void> {
    const wanted = [...new Set(ids.filter((x): x is string => x !== null))];
    if (wanted.length === 0) return;
    const { rows } = await pool.query(
      "SELECT 1 FROM people WHERE household_id = $1 AND id = ANY($2::uuid[])",
      [householdId, wanted],
    );
    if (rows.length !== wanted.length) throw badRequest("One of those people does not exist");
  }

  /** A person must never become their own ancestor (A is B's father and B is A's father). */
  async function assertNoCycle(
    householdId: string,
    personId: string,
    fatherId: string | null,
    motherId: string | null,
  ): Promise<void> {
    for (const start of [fatherId, motherId]) {
      if (!start) continue;
      if (start === personId) throw badRequest("A person cannot be their own parent");
      // walk up from the proposed parent: if we reach the person, the link would form a loop
      const { rows } = await pool.query<{ found: boolean }>(
        `WITH RECURSIVE up(id, depth) AS (
           SELECT $2::uuid, 0
           UNION
           SELECT v.parent, up.depth + 1
             FROM up
             JOIN people p ON p.id = up.id AND p.household_id = $1
             CROSS JOIN LATERAL (VALUES (p.father_id), (p.mother_id)) AS v(parent)
            WHERE v.parent IS NOT NULL AND up.depth < 12
         )
         SELECT EXISTS (SELECT 1 FROM up WHERE id = $3::uuid) AS found`,
        [householdId, start, personId],
      );
      if (rows[0]?.found) throw badRequest("That would make someone their own ancestor");
    }
  }

  app.get("/", async (request) => {
    const a = requireAuth(request);
    const mine = await viewerPersonId(pool, a);
    const { rows } = await pool.query<PersonRow>(
      `SELECT ${COLUMNS} FROM people WHERE household_id = $1 ORDER BY dob NULLS LAST, name`,
      [a.householdId],
    );
    return { people: rows.map((r) => presentBase(r, canSeeDetails(a, r, mine))) };
  });

  app.get<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireAuth(request);
    const id = Uuid.parse(request.params.id);
    const { rows } = await pool.query<PersonRow>(
      `SELECT ${COLUMNS} FROM people WHERE id = $1 AND household_id = $2`,
      [id, a.householdId],
    );
    const r = rows[0];
    if (!r) throw notFound("Person not found");
    const see = canSeeDetails(a, r, await viewerPersonId(pool, a));
    const accounts = await pool.query<{
      id: string;
      name: string;
      kind: string;
      currency: string;
      balance: string;
    }>(
      `SELECT a.id, a.name, a.kind, trim(a.currency) AS currency,
              b.balance_minor::text AS balance
         FROM accounts a JOIN account_balances b ON b.account_id = a.id
        WHERE a.household_id = $1 AND a.owner_person_id = $2 AND NOT a.archived
          AND ($3::uuid IS NULL OR a.id IS NULL OR a.id IN (SELECT visible_accounts($3::uuid))) ORDER BY a.name`,
      [a.householdId, id, a.userId],
    );
    if (see) await audit(pool, request, "person.view_details", "person", id);
    return {
      person: presentBase(r, see),
      details: see ? presentDetails(r) : null,
      accounts: accounts.rows.map((x) => ({
        id: x.id,
        name: x.name,
        kind: x.kind,
        currency: x.currency,
        balanceMinor: x.balance,
      })),
    };
  });

  app.post("/", async (request, reply) => {
    const a = requireWriter(request);
    const input = PersonInput.parse(request.body);
    // linking a login decides who can see this person's details: owners/admins only
    if (input.userId !== null && a.role !== "owner" && a.role !== "admin")
      throw forbidden("Only an owner or admin can link a login to a person");
    await assertInHousehold(a.householdId, [input.fatherId, input.motherId, input.spouseId]);
    if (input.userId) {
      const u = await pool.query("SELECT 1 FROM users WHERE id = $1 AND household_id = $2", [
        input.userId,
        a.householdId,
      ]);
      if (!u.rowCount) throw badRequest("That login does not exist");
    }
    const d = input.details;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO people (household_id, user_id, name, relationship, gender, dob, expected_on, blood_group,
                           father_id, mother_id, spouse_id, passport_expiry, licence_expiry, notes,
                           pan_enc, aadhaar_last4_enc, passport_no_enc, licence_no_enc, phone_enc, address_enc, other_ids_enc)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      [
        a.householdId,
        input.userId,
        input.name,
        input.relationship,
        input.gender,
        input.dob,
        input.expectedOn,
        input.bloodGroup,
        input.fatherId,
        input.motherId,
        input.spouseId,
        input.passportExpiry,
        input.licenceExpiry,
        input.notes,
        seal(d.pan, "pan"),
        seal(d.aadhaarLast4, "aadhaar_last4"),
        seal(d.passportNo, "passport_no"),
        seal(d.licenceNo, "licence_no"),
        seal(d.phone, "phone"),
        seal(d.address, "address"),
        d.otherIds && Object.keys(d.otherIds).length > 0
          ? cipher.encrypt(JSON.stringify(d.otherIds), "person.other_ids")
          : null,
      ],
    );
    const id = rows[0]?.id as string;
    await audit(pool, request, "person.create", "person", id);
    return reply.status(201).send({ id });
  });

  app.patch<{ Params: { id: string } }>("/:id", async (request) => {
    const a = requireWriter(request);
    const id = Uuid.parse(request.params.id);
    const patch = PersonInput.partial().parse(request.body);
    const { rows } = await pool.query<PersonRow>(
      `SELECT ${COLUMNS} FROM people WHERE id = $1 AND household_id = $2`,
      [id, a.householdId],
    );
    const current = rows[0];
    if (!current) throw notFound("Person not found");
    const isAdmin = a.role === "owner" || a.role === "admin";
    if (!canSeeDetails(a, current, await viewerPersonId(pool, a))) {
      throw forbidden("A person's details can be changed by that person, their parents, or an administrator");
    }
    const touchesLinks =
      patch.fatherId !== undefined ||
      patch.motherId !== undefined ||
      patch.spouseId !== undefined ||
      patch.userId !== undefined ||
      patch.relationship !== undefined;
    if (touchesLinks && !isAdmin) throw forbidden("Only an owner or admin can change family links");
    if (patch.fatherId !== undefined || patch.motherId !== undefined) {
      const father = patch.fatherId === undefined ? current.father_id : patch.fatherId;
      const mother = patch.motherId === undefined ? current.mother_id : patch.motherId;
      await assertInHousehold(a.householdId, [father, mother]);
      await assertNoCycle(a.householdId, id, father, mother);
    }
    if (patch.spouseId) await assertInHousehold(a.householdId, [patch.spouseId]);

    const sets: string[] = [];
    const params: unknown[] = [];
    const push = (col: string, v: unknown) => {
      params.push(v);
      sets.push(`${col} = $${params.length}`);
    };
    const map: [keyof typeof patch, string][] = [
      ["name", "name"],
      ["relationship", "relationship"],
      ["gender", "gender"],
      ["dob", "dob"],
      ["expectedOn", "expected_on"],
      ["bloodGroup", "blood_group"],
      ["fatherId", "father_id"],
      ["motherId", "mother_id"],
      ["spouseId", "spouse_id"],
      ["userId", "user_id"],
      ["passportExpiry", "passport_expiry"],
      ["licenceExpiry", "licence_expiry"],
      ["notes", "notes"],
    ];
    for (const [k, col] of map) if (patch[k] !== undefined) push(col, patch[k]);
    if (patch.details) {
      const d = patch.details as Details;
      const enc: [keyof Details, string, string][] = [
        ["pan", "pan_enc", "pan"],
        ["aadhaarLast4", "aadhaar_last4_enc", "aadhaar_last4"],
        ["passportNo", "passport_no_enc", "passport_no"],
        ["licenceNo", "licence_no_enc", "licence_no"],
        ["phone", "phone_enc", "phone"],
        ["address", "address_enc", "address"],
      ];
      for (const [k, col, ctx] of enc) if (d[k] !== undefined) push(col, seal(d[k] as string, ctx));
      if (d.otherIds !== undefined) {
        push(
          "other_ids_enc",
          Object.keys(d.otherIds).length > 0
            ? cipher.encrypt(JSON.stringify(d.otherIds), "person.other_ids")
            : null,
        );
      }
    }
    if (sets.length === 0) return { ok: true };
    params.push(id, a.householdId);
    await pool.query(
      `UPDATE people SET ${sets.join(", ")} WHERE id = $${params.length - 1} AND household_id = $${params.length}`,
      params,
    );
    await audit(pool, request, "person.update", "person", id, { fields: Object.keys(patch) });
    return { ok: true };
  });

  /** Archive (hide) or restore; people with history are never hard-deleted by accident. */
  app.post<{ Params: { id: string } }>("/:id/archive", async (request) => {
    const a = requireRole(request, "owner", "admin");
    const id = Uuid.parse(request.params.id);
    const body = z.object({ active: z.boolean() }).parse(request.body);
    const res = await pool.query("UPDATE people SET active = $1 WHERE id = $2 AND household_id = $3", [
      body.active,
      id,
      a.householdId,
    ]);
    if (res.rowCount === 0) throw notFound("Person not found");
    await audit(pool, request, body.active ? "person.restore" : "person.archive", "person", id);
    return { ok: true };
  });

  /** One click: every login in the household becomes a person, so nothing is typed twice. */
  app.post("/sync-logins", async (request) => {
    const a = requireRole(request, "owner", "admin");
    const res = await pool.query(
      `INSERT INTO people (household_id, user_id, name, relationship)
       SELECT u.household_id, u.id, u.name, CASE WHEN u.id = $2 THEN 'self' ELSE 'other' END
         FROM users u
        WHERE u.household_id = $1 AND NOT EXISTS (SELECT 1 FROM people p WHERE p.user_id = u.id)`,
      [a.householdId, a.userId],
    );
    await audit(pool, request, "person.sync_logins", "person", "", { created: res.rowCount });
    return { created: res.rowCount };
  });
}
