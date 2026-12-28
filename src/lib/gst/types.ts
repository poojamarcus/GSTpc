import { D, sum, toAmount, type Dec } from "../tax/money";

export const RETURNS = { gstr1: "GSTR-1", iff: "IFF", gstr3b: "GSTR-3B", pmt06: "PMT-06", gstr9: "GSTR-9", gstr9c: "GSTR-9C" } as const;
export type ReturnType = keyof typeof RETURNS;
export const RETURN_USE: Record<ReturnType, string> = {
  gstr1: "All sales of the period", iff: "Optional: sales to registered buyers in the first two months of a quarter", gstr3b: "Tax due, input credit and payment",
  pmt06: "Monthly payment when you file quarterly", gstr9: "Yearly return", gstr9c: "Yearly comparison with your accounts",
};
export type Filing = {
  id: string; gstin_id: string; gstin: string; state_code: string; return_type: ReturnType; frequency: "monthly" | "quarterly" | "annual"; period_start: string; period_end: string; due_date: string; due_note: string;
  status: "open" | "filed" | "not_needed"; reference: string | null; filed_on: string | null; challan_amount: string | null; note: string; responsible_id: string | null; exported_digest: string | null; exported_at: Date | null; snapshot: Record<string, unknown> | null;
};
export const FIGURES = {
  opening_credit: "Credit balance on the portal at the start", import_credit: "IGST paid on imported goods", reversal_permanent: "Credit to give up for good", reversal_temporary: "Credit to give back for now",
  reclaimed: "Credit given back earlier, claimed again", interest: "Interest", late_fee: "Late fee",
} as const;
export type FigureKind = keyof typeof FIGURES;
export const IMS = { accepted: "Accept", rejected: "Reject", pending: "Keep pending" } as const;
export type ImsAction = keyof typeof IMS;

export const HEADS = ["taxable", "igst", "cgst", "sgst"] as const;
export type Head = (typeof HEADS)[number];
/** Signed amounts as text. */
export type Money = Record<Head, string>;
/** One document's share of one figure. Every figure is the sum of its entries, so it can always be opened. */
export type Entry = Money & { figure: string; source: "invoice" | "note" | "advance" | "bill"; id: string; number: string; date: string; party: string };
export const total = (list: readonly Money[]): Money => Object.fromEntries(HEADS.map((h) => [h, toAmount(sum(list.map((x) => new D(x[h]))))])) as Money;
export const taxOf = (m: Money): Dec => sum([new D(m.igst), new D(m.cgst), new D(m.sgst)]);
export const zero: Money = { taxable: "0.00", igst: "0.00", cgst: "0.00", sgst: "0.00" };
export const isZero = (m: Money) => HEADS.every((h) => new D(m[h]).isZero());
export type Problem = { level: "error" | "warning"; text: string; href?: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const month = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1];
export const monthLabel = (d: string) => `${month(d)} ${d.slice(0, 4)}`;
/** The same words as app.period_label in the database. */
export function periodLabel(start: string, end: string): string {
  if (start.slice(0, 7) === end.slice(0, 7)) return monthLabel(start);
  return start.slice(0, 4) === end.slice(0, 4) ? `${month(start)} to ${monthLabel(end)}` : `${start.slice(0, 4)}-${end.slice(2, 4)}`;
}
/** "112026": the portal names a quarter by its last month. */
export const portalPeriod = (end: string) => end.slice(5, 7) + end.slice(0, 4);
export const lastDay = (d: string) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);
export const addMonths = (d: string, n: number) => new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10);
export const dmy = (iso: string) => iso.split("-").reverse().join("-");
export const within = (d: string | null | undefined, start: string, end: string) => !!d && d >= start && d <= end;
export const addYears = (d: string, n: number) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`;
