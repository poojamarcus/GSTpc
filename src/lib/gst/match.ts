import { D, toAmount } from "../tax/money";
import { financialYear } from "../tax/dates";
import { taxOf, type Money } from "./types";

export type BookBill = Money & { id: string; number: string; normalised: string; date: string; vendorId: string; vendor: string; vendorGstin: string | null; isCreditNote: boolean; reverseCharge: boolean; creditPeriod: string | null; taxPeriod: string; claimed: boolean };
export type PortalLine = Money & { id: string; period: string; section: string; kind: "invoice" | "credit_note" | "debit_note" | "import" | "isd"; supplierGstin: string; supplierName: string; number: string; normalised: string; originalNumber: string; originalNormalised: string; date: string; creditAvailable: boolean; reason: string; supplierPeriod: string };
export type Decision = { id: string; line_key: string; amounts: string; bill_id: string; note: string };

export const RESULTS = { matched: "Matched", mismatch: "Does not match", missing_in_2b: "Missing in GSTR-2B", missing_in_books: "Missing in your books" } as const;
export type Result = keyof typeof RESULTS;
export type Pair = { result: Result; line: PortalLine | null; bill: BookBill | null; differences: string[]; decision: Decision | null };

const side = (kind: string) => (kind === "credit_note" ? "credit" : "bill");
/** The same vendor, kind, number and year: stays the same when the portal makes the statement again. */
export const keyOf = (gstin: string, isCredit: boolean, normalised: string, date: string) => [gstin, isCredit ? "credit" : "bill", normalised, financialYear(date)].join("|");
export const lineKey = (l: Pick<PortalLine, "supplierGstin" | "kind" | "normalised" | "date">) => keyOf(l.supplierGstin, side(l.kind) === "credit", l.normalised, l.date);
export const billKey = (b: BookBill) => keyOf(b.vendorGstin ?? "", b.isCreditNote, b.normalised, b.date);
export const amountsOf = (l: PortalLine) => [l.taxable, l.igst, l.cgst, l.sgst, l.date].join("|");

const HEAD_NAMES = { taxable: "Value before tax", igst: "IGST", cgst: "CGST", sgst: "SGST" } as const;
function differences(l: PortalLine, b: BookBill, tolerance: string): string[] {
  const out = (Object.keys(HEAD_NAMES) as (keyof typeof HEAD_NAMES)[]).filter((h) => new D(l[h]).minus(b[h]).abs().gt(tolerance)).map((h) => `${HEAD_NAMES[h]}: your bill ${b[h]}, GSTR-2B ${l[h]}`);
  if (l.normalised !== b.normalised) out.unshift(`Number: your bill ${b.number}, GSTR-2B ${l.number}`);
  if (l.date !== b.date) out.push(`Date: your bill ${b.date.split("-").reverse().join("-")}, GSTR-2B ${l.date.split("-").reverse().join("-")}`);
  return out;
}

/** Compares every bill with every line of all imported months, because a vendor often files a month late. */
export function matchAll(lines: PortalLine[], bills: BookBill[], decisions: Decision[], tolerance: string): Pair[] {
  // A corrected document takes the place of the one it corrects.
  const replaced = new Set(lines.filter((l) => l.originalNumber).map((l) => `${l.supplierGstin}|${side(l.kind)}|${l.originalNormalised}`));
  const live = lines.filter((l) => l.kind !== "import" && l.kind !== "isd" && !(!l.originalNumber && replaced.has(`${l.supplierGstin}|${side(l.kind)}|${l.normalised}`)));
  const free = new Map(bills.map((b) => [b.id, b])), out: Pair[] = [];
  const pair = (line: PortalLine, bill: BookBill) => {
    free.delete(bill.id);
    const diff = differences(line, bill, tolerance);
    const d = decisions.find((x) => x.line_key === lineKey(line) && x.bill_id === bill.id && x.amounts === amountsOf(line)) ?? null;
    out.push({ result: diff.length && !d ? "mismatch" : "matched", line, bill, differences: diff, decision: d });
  };
  const take = (rest: PortalLine[], find: (l: PortalLine) => BookBill | undefined) => rest.filter((l) => { const b = find(l); if (b) pair(l, b); return !b; });

  let rest = take(live, (l) => { const d = decisions.find((x) => x.line_key === lineKey(l)); return d && free.get(d.bill_id); });
  const byKey = new Map(bills.filter((b) => b.vendorGstin).map((b) => [billKey(b), b]));
  rest = take(rest, (l) => { const b = byKey.get(lineKey(l)); return b && free.get(b.id); });
  // Same vendor and same tax but another number: most likely a typing mistake. Only when there is exactly one candidate.
  const near = (l: PortalLine, b: BookBill) => b.vendorGstin === l.supplierGstin && b.isCreditNote === (l.kind === "credit_note") && ["taxable", "igst", "cgst", "sgst"].every((h) => new D(l[h as keyof Money]).minus(b[h as keyof Money]).abs().lte(tolerance)) && Math.abs(Date.parse(l.date) - Date.parse(b.date)) <= 31 * 86_400_000;
  rest = take(rest, (l) => { const c = [...free.values()].filter((b) => near(l, b)); return c.length === 1 && rest.filter((o) => near(o, c[0])).length === 1 ? c[0] : undefined; });
  for (const l of rest) out.push({ result: "missing_in_books", line: l, bill: null, differences: [], decision: null });
  // A vendor without a GSTIN never reports to the portal.
  for (const b of free.values()) if (b.vendorGstin && !taxOf(b).isZero()) out.push({ result: "missing_in_2b", line: null, bill: b, differences: [], decision: null });
  return out;
}

/** What one month's page shows: the lines of that month, and bills up to its end that no month has. */
export const forMonth = (pairs: Pair[], start: string, end: string) => pairs.filter((p) => (p.line ? p.line.period >= start && p.line.period <= end : p.bill!.date <= end));

export function followUp(o: { vendor: string; company: string; gstin: string; period: string; bills: BookBill[] }): string {
  const rows = o.bills.map((b) => `- ${b.isCreditNote ? "Credit note" : "Invoice"} ${b.number} dated ${b.date.split("-").reverse().join("-")}, GST Rs ${toAmount(taxOf(b))}`);
  return [`Dear ${o.vendor},`, "", `These do not appear in our GSTR-2B up to ${o.period}:`, ...rows, "", `Please report them in your GSTR-1 against our GSTIN ${o.gstin}, or tell us when you did. We can claim the credit only after that.`, "", "Thank you,", o.company].join("\n");
}
