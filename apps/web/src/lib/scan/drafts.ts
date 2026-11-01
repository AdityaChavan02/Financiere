/**
 * From what was read off a document to the records it should become, and the calls that create them. The drafts
 * are what the person sees and edits before anything is saved; applying one is a handful of ordinary requests to
 * the same endpoints the rest of the app uses, so a scanned record behaves exactly like one typed in.
 */
import { type Field, formatMoney, money, parsePdfStatementText, type Understood } from "@financer/core";
import { api, upload } from "@/lib/api";

export interface MatchBrief {
  id: string;
  postedOn: string;
  payee: string;
  amountMinor: string;
  accountId: string;
  accountName: string;
  state: string;
  strong: boolean;
  reason: string;
  hasAttachment: boolean;
}

export interface Suggest {
  accounts: { id: string; name: string; kind: string; last4: string; score: number; reason: string }[];
  category: { id: string; name: string; source: "learned" | "rule" | "dictionary" | "model" | "keyword" } | null;
  matches: MatchBrief[];
  series: { id: string; name: string; amountMinor: string; kind: string }[];
  policy: { id: string; name: string } | null;
  cleanPayee: string;
}

export interface DraftContext {
  currency: string;
  today: string;
  userName: string;
}

export type Draft =
  | {
      type: "payment";
      direction: "out" | "in";
      payee: string;
      amountMinor: bigint | null;
      date: string;
      accountId: string;
      categoryId: string;
      notes: string;
      state: "posted" | "pending";
      /** a payment already in the books that this document is the receipt for */
      existing: MatchBrief | null;
      mode: "create" | "attach";
      source: string;
    }
  | {
      type: "bill";
      name: string;
      payee: string;
      amountMinor: bigint | null;
      dueOn: string;
      repeat: "monthly" | "once";
      accountId: string;
      categoryId: string;
      notes: string;
      /** a bill already tracked: nothing new to add, the amount may be updated */
      existing: { id: string; name: string; amountMinor: string } | null;
      updateAmount: boolean;
    }
  | {
      type: "policy";
      name: string;
      insurer: string;
      policyNo: string;
      kind: string;
      coverMinor: bigint | null;
      premiumMinor: bigint | null;
      frequency: string;
      nextDueOn: string;
      startsOn: string;
      endsOn: string;
      nominee: string;
      existing: { id: string; name: string } | null;
    }
  | {
      type: "rental";
      side: "pay" | "receive";
      name: string;
      address: string;
      counterparty: string;
      rentMinor: bigint | null;
      depositMinor: bigint | null;
      maintenanceMinor: bigint | null;
      startsOn: string;
      endsOn: string;
      dueDay: string;
      escalationPct: string;
      makeBill: boolean;
      accountId: string;
    }
  | {
      type: "statement";
      accountId: string;
      rows: { date: string; description: string; amountMinor: string }[];
    }
  | {
      type: "file";
      title: string;
      docType: "identity" | "other" | "agreement" | "invoice" | "insurance" | "statement";
    };

const v = <T>(f: Field<T> | null | undefined): T | undefined => (f ? f.value : undefined);

const fmtMoney = (minor: bigint, currency: string) => formatMoney(money(minor, currency));

/** The next date a premium falls due on, counting from the start date in steps of its frequency. */
export function nextDueFrom(startsOn: string, frequency: string, today: string): string {
  const step =
    frequency === "monthly"
      ? 1
      : frequency === "quarterly"
        ? 3
        : frequency === "semiannual"
          ? 6
          : frequency === "annual"
            ? 12
            : 0;
  if (!startsOn || step === 0) return startsOn;
  const [y, m, d] = startsOn.split("-").map(Number) as [number, number, number];
  let k = 0;
  let cur = startsOn;
  while (cur < today && k < 600) {
    k += step;
    const total = m - 1 + k;
    const ny = y + Math.floor(total / 12);
    const nm = (total % 12) + 1;
    cur = `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, 28)).padStart(2, "0")}`;
  }
  return cur;
}

const monthEnd = (ym: string) => {
  const [y, m] = ym.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

const UTILITY = new Set(["electricity", "mobile", "broadband", "gas", "water", "dth", "credit card"]);

function itemNotes(u: Understood, currency: string): string {
  if (u.extracted.kind !== "receipt" && u.extracted.kind !== "invoice") return "";
  const d = u.extracted.data;
  const lines: string[] = [];
  for (const it of d.items.slice(0, 15))
    lines.push(
      `${it.name}${it.qty && it.qty > 1 ? ` x${it.qty}` : ""} ${fmtMoney(it.amountMinor, currency)}`,
    );
  if (d.tax) lines.push(`Tax ${fmtMoney(d.tax.value, currency)}`);
  if (d.discount) lines.push(`Discount ${fmtMoney(d.discount.value, currency)}`);
  return lines.join("; ");
}

/** The draft for what a document turned out to be, or null when there is nothing to record (an unreadable page). */
export function buildDraft(u: Understood, s: Suggest | null, ctx: DraftContext): Draft | null {
  const e = u.extracted;
  const accountId = s?.accounts[0]?.id ?? "";
  const categoryId = s?.category?.id ?? "";
  const strong = s?.matches.find((m) => m.strong) ?? s?.matches[0] ?? null;

  if (e.kind === "receipt" || e.kind === "invoice") {
    const d = e.data;
    return {
      type: "payment",
      direction: "out",
      payee: v(d.merchant) ?? "",
      amountMinor: v(d.total) ?? null,
      date: v(d.date) ?? ctx.today,
      accountId,
      categoryId,
      notes: [
        itemNotes(u, ctx.currency),
        v(d.gstin) ? `GSTIN ${v(d.gstin)}` : "",
        v(d.reference) ? `Ref ${v(d.reference)}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
      state: "posted",
      existing: strong,
      mode: strong ? "attach" : "create",
      source: "receipt",
    };
  }

  if (e.kind === "bill") {
    const d = e.data;
    if (d.paid) {
      return {
        type: "payment",
        direction: "out",
        payee: v(d.biller) ?? "",
        amountMinor: v(d.amountDue) ?? null,
        date: v(d.billDate) ?? ctx.today,
        accountId,
        categoryId,
        notes: v(d.accountRef) ? `Account ending ${String(v(d.accountRef)).slice(-4)}` : "",
        state: "posted",
        existing: strong,
        mode: strong ? "attach" : "create",
        source: "paid bill",
      };
    }
    const ex = s?.series[0] ?? null;
    return {
      type: "bill",
      name: v(d.biller)
        ? `${v(d.biller)}${
            v(d.category) &&
            !String(v(d.biller))
              .toLowerCase()
              .includes(String(v(d.category)))
              ? ` ${v(d.category)}`
              : ""
          }`
        : (v(d.category) ?? "Bill"),
      payee: v(d.biller) ?? "",
      amountMinor: v(d.amountDue) ?? null,
      dueOn: v(d.dueDate) ?? "",
      repeat: UTILITY.has(String(v(d.category))) ? "monthly" : "once",
      accountId: "",
      categoryId,
      notes: v(d.accountRef) ? `Account ending ${String(v(d.accountRef)).slice(-4)}` : "",
      existing: ex ? { id: ex.id, name: ex.name, amountMinor: ex.amountMinor } : null,
      updateAmount: !!ex && !!v(d.amountDue) && BigInt(ex.amountMinor) !== v(d.amountDue),
    };
  }

  if (e.kind === "policy") {
    const d = e.data;
    const frequency = v(d.frequency) ?? "annual";
    const startsOn = v(d.startsOn) ?? "";
    const insurer = v(d.insurer) ?? "";
    const kind = v(d.kind) ?? "other";
    return {
      type: "policy",
      name:
        v(d.policyName) ??
        ([insurer.split(" ")[0], kind === "other" ? "" : kind, "policy"].filter(Boolean).join(" ") ||
          "Insurance policy"),
      insurer,
      policyNo: v(d.policyNo) ?? "",
      kind,
      coverMinor: v(d.coverMinor) ?? null,
      premiumMinor: v(d.premiumMinor) ?? null,
      frequency,
      nextDueOn: v(d.nextDueOn) ?? (startsOn ? nextDueFrom(startsOn, frequency, ctx.today) : ""),
      startsOn,
      endsOn: v(d.endsOn) ?? "",
      nominee: v(d.nominee) ?? "",
      existing: s?.policy ?? null,
    };
  }

  if (e.kind === "lease") {
    const d = e.data;
    const me = ctx.userName.toLowerCase();
    const first = me.split(" ")[0] ?? "";
    const isLandlord = !!first && !!v(d.landlord) && String(v(d.landlord)).toLowerCase().includes(first);
    const side = isLandlord ? "receive" : "pay";
    const address = v(d.address) ?? "";
    return {
      type: "rental",
      side,
      name: address ? address.split(",").slice(0, 2).join(",").slice(0, 60) : "Rented home",
      address,
      counterparty: (side === "pay" ? v(d.landlord) : v(d.tenant)) ?? "",
      rentMinor: v(d.rentMinor) ?? null,
      depositMinor: v(d.depositMinor) ?? null,
      maintenanceMinor: v(d.maintenanceMinor) ?? null,
      startsOn: v(d.startsOn) ?? "",
      endsOn: v(d.endsOn) ?? "",
      dueDay: v(d.rentDueDay) ? String(v(d.rentDueDay)) : "",
      escalationPct: v(d.escalationPct) !== undefined ? String(v(d.escalationPct)) : "",
      makeBill: true,
      accountId,
    };
  }

  if (e.kind === "payslip") {
    const d = e.data;
    const month = v(d.month);
    const end = month ? monthEnd(month) : ctx.today;
    const lines = [
      ...d.earnings.map((x) => `${x.name} ${fmtMoney(x.amountMinor, ctx.currency)}`),
      ...d.deductions.map((x) => `less ${x.name} ${fmtMoney(x.amountMinor, ctx.currency)}`),
    ];
    return {
      type: "payment",
      direction: "in",
      payee: v(d.employer) ?? "",
      amountMinor: v(d.netMinor) ?? null,
      date: end > ctx.today ? ctx.today : end,
      accountId,
      categoryId,
      notes: [
        month ? `Salary for ${month}` : "Salary",
        v(d.grossMinor) ? `Gross ${fmtMoney(v(d.grossMinor) as bigint, ctx.currency)}` : "",
        ...lines,
      ]
        .filter(Boolean)
        .join(" | "),
      state: "posted",
      existing: strong,
      mode: strong ? "attach" : "create",
      source: "pay slip",
    };
  }

  if (e.kind === "statement") {
    const staged = parsePdfStatementText(e.data.text, { currency: ctx.currency });
    return {
      type: "statement",
      accountId,
      rows: staged.transactions.map((t) => ({
        date: t.date,
        description: t.payee,
        amountMinor: t.amountMinor.toString(),
      })),
    };
  }

  const first = u.doc.lines[0]?.text.trim() ?? "";
  return {
    type: "file",
    title: e.kind === "identity" ? "Identity document" : first.slice(0, 60) || "Scanned document",
    docType: e.kind === "identity" ? "identity" : "other",
  };
}

export interface Applied {
  summary: string;
  links: { label: string; to: string }[];
}

const mark = (notes: string, source: string) =>
  `${notes ? `${notes} | ` : ""}From a scanned ${source}`.slice(0, 2000);

/** Create the records. `keep` is the photo or PDF to attach, when the person chose to keep it. */
export async function applyDraft(d: Draft, ctx: DraftContext, keep: File | null): Promise<Applied> {
  switch (d.type) {
    case "payment": {
      if (d.amountMinor === null || d.amountMinor <= 0n) throw new Error("Enter the amount");
      if (d.mode === "attach" && d.existing) {
        const id = d.existing.id;
        await api(`/api/transactions/${id}`, {
          method: "PATCH",
          body: {
            notes: mark(d.notes, d.source),
            ...(d.categoryId ? { categoryId: d.categoryId } : {}),
            ...(d.state === "posted" && d.existing.state === "pending" ? { state: "posted" } : {}),
          },
        });
        if (keep) await upload(`/api/transactions/${id}/attachments`, keep);
        return {
          summary: "The receipt was added to the payment you already had. No new payment was created.",
          links: [
            { label: "See it", to: `/transactions?q=${encodeURIComponent(d.existing.payee.slice(0, 20))}` },
          ],
        };
      }
      if (!d.accountId) throw new Error("Choose the account");
      const signed = d.direction === "in" ? d.amountMinor : -d.amountMinor;
      const r = await api<{ transaction: { id: string } }>("/api/transactions", {
        method: "POST",
        body: {
          accountId: d.accountId,
          postedOn: d.date,
          amountMinor: signed.toString(),
          payee: d.payee,
          memo: "",
          notes: mark(d.notes, d.source),
          ...(d.categoryId ? { categoryId: d.categoryId } : {}),
          state: d.state,
        },
      });
      if (keep) await upload(`/api/transactions/${r.transaction.id}/attachments`, keep);
      return {
        summary: `${d.direction === "in" ? "Money in" : "Payment"} of ${fmtMoney(d.amountMinor, ctx.currency)} recorded.`,
        links: [{ label: "See transactions", to: "/transactions" }],
      };
    }
    case "bill": {
      if (d.existing && !d.updateAmount)
        return {
          summary: `You already track ${d.existing.name}. Nothing new was added.`,
          links: [{ label: "See bills", to: "/bills" }],
        };
      if (d.existing && d.updateAmount && d.amountMinor !== null) {
        await api(`/api/recurring/${d.existing.id}`, {
          method: "PATCH",
          body: { amountMinor: d.amountMinor.toString() },
        });
        return {
          summary: `The expected amount for ${d.existing.name} is now ${fmtMoney(d.amountMinor, ctx.currency)}.`,
          links: [{ label: "See bills", to: "/bills" }],
        };
      }
      if (d.amountMinor === null || d.amountMinor <= 0n) throw new Error("Enter the amount");
      if (!d.dueOn) throw new Error("Enter the due date");
      const day = Number(d.dueOn.slice(8, 10));
      await api("/api/recurring", {
        method: "POST",
        body: {
          name: d.name,
          kind: "bill",
          payee: d.payee,
          amountMinor: d.amountMinor.toString(),
          frequency: "monthly",
          dayOfMonth: day,
          startsOn: d.dueOn,
          ...(d.repeat === "once" ? { endMode: "after_count", endAfterCount: 1 } : {}),
          ...(d.accountId ? { accountId: d.accountId } : {}),
          ...(d.categoryId ? { categoryId: d.categoryId } : {}),
          notes: mark(d.notes, "bill"),
        },
      });
      return {
        summary: `${d.name} added as a bill, due ${d.dueOn}.`,
        links: [{ label: "See bills", to: "/bills" }],
      };
    }
    case "policy": {
      const body = {
        name: d.name,
        insurer: d.insurer,
        policyNo: d.policyNo,
        kind: d.kind,
        coverMinor: d.coverMinor === null ? null : d.coverMinor.toString(),
        premiumMinor: d.premiumMinor === null ? null : d.premiumMinor.toString(),
        frequency: d.frequency,
        nextDueOn: d.nextDueOn || null,
        startsOn: d.startsOn || null,
        endsOn: d.endsOn || null,
        nominee: d.nominee,
      };
      let id: string;
      if (d.existing) {
        id = d.existing.id;
        await api(`/api/ledger/policies/${id}`, { method: "PATCH", body });
      } else {
        id = (await api<{ id: string }>("/api/ledger/policies", { method: "POST", body })).id;
      }
      if (keep) await uploadDocument(keep, d.name, "insurance", {});
      return {
        summary: `${d.name} ${d.existing ? "updated" : "added"}. Its premium is tracked as a bill, so it will be reminded and closed when paid.`,
        links: [{ label: "See policies", to: "/policies" }],
      };
    }
    case "rental": {
      if (d.rentMinor === null || d.rentMinor <= 0n) throw new Error("Enter the monthly rent");
      const prop = await api<{ id: string }>("/api/ledger/properties", {
        method: "POST",
        body: {
          name: d.name || "Rented home",
          kind: "home",
          address: d.address,
          notes: mark(
            d.counterparty ? `${d.side === "pay" ? "Landlord" : "Tenant"}: ${d.counterparty}` : "",
            "rent agreement",
          ),
        },
      });
      await api(`/api/ledger/properties/${prop.id}/costs`, {
        method: "POST",
        body: { label: "Rent", amountMinor: d.rentMinor.toString(), frequency: "monthly", direction: d.side },
      });
      if (d.depositMinor !== null && d.depositMinor > 0n)
        await api(`/api/ledger/properties/${prop.id}/costs`, {
          method: "POST",
          body: {
            label: "Security deposit (refundable)",
            amountMinor: d.depositMinor.toString(),
            frequency: "one_off",
            direction: d.side,
          },
        });
      if (d.maintenanceMinor !== null && d.maintenanceMinor > 0n)
        await api(`/api/ledger/properties/${prop.id}/costs`, {
          method: "POST",
          body: {
            label: "Maintenance",
            amountMinor: d.maintenanceMinor.toString(),
            frequency: "monthly",
            direction: d.side,
          },
        });
      if (d.makeBill && d.startsOn) {
        const day = d.dueDay ? Math.min(31, Math.max(1, Number(d.dueDay))) : Number(d.startsOn.slice(8, 10));
        await api("/api/recurring", {
          method: "POST",
          body: {
            name: `Rent${d.counterparty ? `: ${d.counterparty}` : ""}`,
            kind: d.side === "pay" ? "bill" : "income",
            payee: d.counterparty,
            amountMinor: d.rentMinor.toString(),
            frequency: "monthly",
            dayOfMonth: day,
            startsOn: d.startsOn,
            ...(d.endsOn ? { endMode: "on_date", endOn: d.endsOn } : {}),
            ...(d.accountId ? { accountId: d.accountId } : {}),
          },
        });
      }
      if (keep) await uploadDocument(keep, `Rent agreement: ${d.name}`, "agreement", { propertyId: prop.id });
      return {
        summary: `${d.name} added with its rent${d.makeBill ? ` and a monthly ${d.side === "pay" ? "bill" : "income"}` : ""}.`,
        links: [
          { label: "See properties", to: "/properties" },
          { label: "See bills", to: "/bills" },
        ],
      };
    }
    case "statement": {
      if (!d.accountId) throw new Error("Choose the account");
      if (d.rows.length === 0) throw new Error("No rows to import");
      const r = await api<{
        imported: number;
        skipped: number;
        promoted?: number;
        possibleDuplicates?: number;
      }>("/api/import/commit", {
        method: "POST",
        body: {
          accountId: d.accountId,
          filename: "scanned statement",
          rows: d.rows.map((x) => ({
            date: x.date,
            description: x.description,
            reference: "",
            amountMinor: x.amountMinor,
          })),
        },
      });
      return {
        summary: `${r.imported} transactions imported${r.skipped ? `, ${r.skipped} already there` : ""}${r.possibleDuplicates ? `. ${r.possibleDuplicates} may already be in your books: review them on the Import page` : ""}.`,
        links: [
          { label: "See transactions", to: "/transactions" },
          ...(r.possibleDuplicates ? [{ label: "Review duplicates", to: "/import?review=duplicates" }] : []),
        ],
      };
    }
    case "file": {
      if (!keep) throw new Error("There is no file to keep");
      await uploadDocument(keep, d.title, d.docType, {});
      return {
        summary: `${d.title} was filed in Documents.`,
        links: [{ label: "See documents", to: "/documents" }],
      };
    }
  }
}

async function uploadDocument(
  file: File,
  title: string,
  docType: string,
  ids: { propertyId?: string; accountId?: string },
): Promise<void> {
  const form = new FormData();
  form.append("title", title);
  form.append("docType", docType);
  if (ids.propertyId) form.append("propertyId", ids.propertyId);
  if (ids.accountId) form.append("accountId", ids.accountId);
  form.append("file", file);
  const res = await fetch("/api/documents", {
    method: "POST",
    body: form,
    headers: { "X-Financer-CSRF": "1" },
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error("The document could not be saved");
}
