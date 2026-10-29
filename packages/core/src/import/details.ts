/**
 * The details a bank prints above the transaction table: who the account is for, where, the customer ID, the full
 * account number, the branch, the bank's phone number and so on. Read generically from "Label : value" pairs (in one
 * cell, or label and value in neighbouring cells), with multi-line values (an address) continued from the rows below.
 * Nothing here knows one bank's layout, so a changed layout still reads as long as the labels are words.
 *
 * Everything returned is personal data. The caller stores it encrypted, shows it masked, and never logs it.
 */
import { type IsoDate, parseDateIndia } from "../dates.js";
import type { Cell, Table } from "../importing.js";

export type DetailField =
  | "accountNumber"
  | "customerId"
  | "holderName"
  | "jointHolders"
  | "branch"
  | "address"
  | "city"
  | "state"
  | "postcode"
  | "phone"
  | "email"
  | "ifsc"
  | "micr"
  | "accountOpenDate"
  | "accountStatus"
  | "odLimit"
  | "nomination"
  | "bankContact";

/** Every field a statement can give, as a list, so other code (validation, storage) uses the same names. */
export const DETAIL_FIELDS = [
  "accountNumber",
  "customerId",
  "holderName",
  "jointHolders",
  "branch",
  "address",
  "city",
  "state",
  "postcode",
  "phone",
  "email",
  "ifsc",
  "micr",
  "accountOpenDate",
  "accountStatus",
  "odLimit",
  "nomination",
  "bankContact",
] as const;

/** Fields that identify the person or the account: shown as their last characters unless the person asks to reveal. */
export const SENSITIVE_DETAIL_FIELDS: ReadonlySet<string> = new Set(["accountNumber", "customerId", "phone", "email", "micr"]);

export interface StatementDetails {
  fields: Partial<Record<DetailField, string>>;
  period?: { from?: IsoDate; to?: IsoDate };
}

/** Longest value kept per field; anything longer is cut, never allowed to grow without limit. */
const MAX_LEN: Partial<Record<DetailField, number>> = { address: 400, jointHolders: 200 };
const DEFAULT_MAX = 120;
/** Fields whose value continues on the rows below it, in the same column. */
const MULTI_LINE = new Set<DetailField>(["address"]);

const LABELS: [RegExp, DetailField][] = [
  [/^(joint\s*holders?|joint\s*holder\s*name)/i, "jointHolders"],
  [/^(cust(omer)?\s*(id|no\.?|number)|cif(\s*(no|id|number))?)\b/i, "customerId"],
  [/^(a\/c|account|acct)\s*(no\.?|number|#)/i, "accountNumber"],
  [/^(a\/c|account|acct)\s*open(ing)?\s*date|^open(ing)?\s*date/i, "accountOpenDate"],
  [/^(a\/c|account|acct)\s*status|^status\b/i, "accountStatus"],
  [/^(account\s*)?branch(\s*(name|address))?$/i, "branch"],
  [/^(customer\s*|account\s*|a\/c\s*)?name$/i, "holderName"],
  [/^(communication\s*|mailing\s*|registered\s*)?address/i, "address"],
  [/^city\b|^town\b/i, "city"],
  [/^state\b/i, "state"],
  [/^(pin(\s*code)?|post(al)?\s*code|zip)\b/i, "postcode"],
  [/^(phone|mobile|contact\s*(no|number)|tel)/i, "phone"],
  [/^e-?mail/i, "email"],
  [/ifsc/i, "ifsc"],
  [/^micr/i, "micr"],
  [/^(od|overdraft)\s*limit/i, "odLimit"],
  [/^nomination|^nominee/i, "nomination"],
  [/^(toll\s*free|customer\s*care|helpline|call\s*us|contact\s*us)/i, "bankContact"],
];

const IFSC = /\b[A-Z]{4}0[A-Z0-9]{6}\b/;
const MICR = /\bMICR\s*:?\s*(\d{9})\b/i;
const SALUTATION = /^(mr|mrs|ms|miss|shri|smt|dr|m\/s)\.?\s+[A-Za-z]/i;
const BLANK_VALUE = /^[\s*=_.,:;-]*$/;

const text = (c: Cell): string =>
  c === null || c === undefined ? "" : String(c).replace(/[   ]/g, " ").replace(/\s+/g, " ").trim();

function fieldFor(label: string): DetailField | null {
  const l = label.trim();
  for (const [re, field] of LABELS) if (re.test(l)) return field;
  return null;
}

export function extractStatementDetails(table: Table, headerRow: number): StatementDetails {
  const fields: Partial<Record<DetailField, string>> = {};
  let period: StatementDetails["period"];
  // where each column last had a multi-line field, so plain text under it can continue it
  const open = new Map<number, { field: DetailField; row: number }>();
  const limit = Math.min(Math.max(headerRow, 0), 60);

  const set = (field: DetailField, raw: string) => {
    const v = raw.trim();
    if (v === "" || BLANK_VALUE.test(v) || fields[field] !== undefined) return;
    fields[field] = v.slice(0, MAX_LEN[field] ?? DEFAULT_MAX);
  };

  for (let i = 0; i < limit; i++) {
    const row = table[i] ?? [];
    const cells = row.map(text);
    for (let k = 0; k < cells.length; k++) {
      const c = cells[k] as string;
      if (c === "") continue;

      // "Statement From : 01/04/2026 To : 30/04/2026" in one cell
      const range = /from\s*:?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}).*?\bto\s*:?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/i.exec(c);
      if (range) {
        const from = parseDateIndia(range[1] as string);
        const to = parseDateIndia(range[2] as string);
        if (from || to) period = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
        continue;
      }

      // two labelled values in one cell ("OD Limit : 0 Currency : INR"): the first value ends where the next label starts
      const pair = /^([^:]{2,40}?)\s*:\s*(.*)$/.exec(c);
      if (pair) {
        const field = fieldFor(pair[1] as string);
        let value = (pair[2] as string).trim();
        const wholeValue = value; // the IFSC value legitimately holds a second labelled item (MICR)
        const nextLabel = /\s+[A-Za-z][A-Za-z/.]*(?:\s[A-Za-z/.]+){0,3}\s*:/.exec(value);
        if (nextLabel && nextLabel.index > 0) value = value.slice(0, nextLabel.index).trim();
        // the value may sit in the next filled cell to the right
        if (value === "") {
          for (let j = k + 1; j < cells.length; j++) {
            const next = cells[j] as string;
            if (next !== "") {
              if (!/^[^:]{2,40}:/.test(next)) value = next;
              break;
            }
          }
        }
        if (field === "ifsc") {
          const whole = wholeValue !== "" ? wholeValue : value;
          const code = IFSC.exec(whole.toUpperCase());
          if (code) set("ifsc", code[0]);
          const micr = MICR.exec(whole);
          if (micr) set("micr", micr[1] as string);
        } else if (field) {
          // identifiers are one token ("123456789012 SAVINGS" is the number 123456789012, then a word)
          if (field === "accountNumber" || field === "customerId") value = /[A-Za-z0-9-]{4,24}/.exec(value)?.[0] ?? value;
          set(field, value);
          if (MULTI_LINE.has(field) && value !== "") open.set(k, { field, row: i });
          else open.delete(k);
        }
        continue;
      }

      // plain text: the continuation of a multi-line field above it in this column
      const cont = open.get(k);
      if (cont && cont.row >= i - 3 && !SALUTATION.test(c)) {
        const prev = fields[cont.field];
        if (prev !== undefined) {
          fields[cont.field] = `${prev} ${c}`.slice(0, MAX_LEN[cont.field] ?? DEFAULT_MAX);
          open.set(k, { field: cont.field, row: i });
          continue;
        }
      }
      // the holder's name is often a salutation line in the left block, with no label
      if (SALUTATION.test(c)) set("holderName", c);
    }
    // a column with no text on this row stops continuing
    for (const [col, o] of open) if (o.row < i && (cells[col] ?? "") === "") open.delete(col);
  }
  return { fields, ...(period ? { period } : {}) };
}

/** An account number or ID shown to a person: all but the last four characters hidden. */
export function maskTail(value: string, keep = 4): string {
  const v = value.replace(/\s+/g, "");
  return v.length <= keep ? "*".repeat(v.length) : `${"*".repeat(v.length - keep)}${v.slice(-keep)}`;
}
