import "server-only";
import { NATURES, TABLES, type Gstr1, type SaleDoc } from "@/lib/gst/gstr1";
import { LINES_3B, TAXES } from "@/lib/gst/gstr3b";
import { RESULTS, type Pair } from "@/lib/gst/match";
import { dmy, FIGURES, HEADS, IMS, total, type FigureKind, type Money, type Problem } from "@/lib/gst/types";
import { DOCS } from "@/lib/sales/types";
import { D, toAmount } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import type { Sql } from "../db";
import { amt, type Sheet } from "../excel";
import type { ImsRow, Period, Sheet3b } from "./load";
import { billKey, lineKey } from "@/lib/gst/match";

const MONEY = ["Value before tax", "IGST", "CGST", "SGST"];
const cells = (m: Money) => HEADS.map((h) => amt(m[h]));
const place = (code: string) => `${code} ${STATES[code] ?? ""}`.trim();
const signed = (d: SaleDoc, v: string) => amt(d.type === "credit_note" ? toAmount(new D(v).negated()) : v);
const problemSheet = (list: Problem[]): Sheet => ({ name: "To check", headers: ["Kind", "What"], rows: list.length ? list.map((p) => [p.level === "error" ? "Must be corrected" : "Please check", p.text]) : [["", "Nothing found"]] });

export const salesRegister = (docs: SaleDoc[]): Sheet => ({
  name: "Sales register", headers: ["Date", "Number", "Kind", "Customer", "GSTIN", "Place of supply", "Reverse charge", ...MONEY, "Total"],
  rows: [...docs.map((d) => [dmy(d.date), d.number, DOCS[d.type].title, d.buyer, d.buyerGstin ?? "", place(d.place), d.reverseCharge ? "Yes" : "No", ...HEADS.map((h) => signed(d, d[h])), signed(d, d.total)]),
    ["", "", "", "Total", "", "", "", ...cells(total(docs.map((d) => (d.type === "credit_note" ? (Object.fromEntries(HEADS.map((h) => [h, toAmount(new D(d[h]).negated())])) as Money) : d)))), ""]],
});
export async function purchaseRegister(sql: Sql, p: Period): Promise<Sheet> {
  const rows = await sql`select b.bill_date, b.received_on, b.bill_number, b.document_type, b.vendor_snapshot->>'name' as vendor, b.vendor_snapshot->>'gstin' as gstin, b.reverse_charge, b.taxable, b.igst, b.cgst, b.sgst, b.total, x.*
    from purchase_bills b cross join lateral (select coalesce(sum(l.igst + l.cgst + l.sgst) filter (where l.credit in ('eligible', 'reverse_charge')), 0)::numeric(14,2) as claimed, coalesce(sum(l.igst + l.cgst + l.sgst) filter (where l.credit = 'blocked'), 0)::numeric(14,2) as blocked,
      coalesce(sum(l.igst + l.cgst + l.sgst) filter (where l.credit = 'pending'), 0)::numeric(14,2) as pending, min(l.credit_period) as month from purchase_bill_lines l where l.document_id = b.id) x
    where b.gstin_id = ${p.gstinId} and b.status = 'approved' and b.tax_period between ${p.start} and ${p.end} order by b.bill_date, b.bill_number`;
  const sign = (r: (typeof rows)[number], v: string) => amt(r.document_type === "credit_note" ? toAmount(new D(v).negated()) : v);
  return { name: "Purchase register", headers: ["Bill date", "Accepted on", "Number", "Kind", "Vendor", "GSTIN", "Reverse charge", ...MONEY, "Total", "Credit claimed", "Credit blocked", "Credit not decided", "Credit in month"],
    rows: rows.map((r) => [dmy(r.bill_date), dmy(r.received_on), r.bill_number, r.document_type === "bill" ? "Bill" : "Vendor credit note", r.vendor, r.gstin ?? "", r.reverse_charge ? "Yes" : "No", ...[r.taxable, r.igst, r.cgst, r.sgst, r.total, r.claimed, r.blocked, r.pending].map((v) => sign(r, v)), r.month ? dmy(r.month).slice(3) : ""]) };
}
export const hsnSheet = (g: Gstr1): Sheet => ({
  name: "HSN summary", headers: ["Buyers", "HSN", "Description", "Unit", "Quantity", "Rate %", ...MONEY],
  rows: (["b2b", "b2c"] as const).flatMap((k) => g.hsn[k].map((h) => [k === "b2b" ? "Registered" : "Unregistered and exports", h.hsn, h.name, h.unit, amt(h.quantity), amt(h.rate), ...cells(h)])),
});
export const gstr1Sheets = (g: Gstr1): Sheet[] => [
  { name: "GSTR-1 summary", headers: ["Table", "Documents", ...MONEY], rows: [...g.tables.map((t) => [TABLES[t.key], String(t.count), ...cells(t.money)]), ["Sales register", "", ...cells(g.register)]] },
  { name: "GSTR-1 documents", headers: ["Table", "Date", "Number", "Customer", "Place of supply", ...MONEY], rows: g.entries.map((e) => [TABLES[e.figure], dmy(e.date), e.number, e.party, place(e.place), ...cells(e)]) },
  hsnSheet(g),
  { name: "Documents issued", headers: ["Kind", "From", "To", "Total", "Cancelled", "Net"], rows: g.series.map((s) => [NATURES[s.nature], s.from, s.to, String(s.count), String(s.cancelled), String(s.count - s.cancelled)]) },
  problemSheet(g.problems),
];
export const gstr3bSheets = (r: Sheet3b): Sheet[] => {
  const tax = (label: string, t: Record<(typeof TAXES)[number], string>) => [label, "", ...TAXES.map((h) => amt(t[h]))];
  return [
    { name: "GSTR-3B", headers: ["Row", ...MONEY], rows: [...r.lines.map((l) => [LINES_3B[l.key], ...cells(l.money)]), [], ...r.consumers.map((c) => [`3.2  Unregistered buyers in ${place(c.place)}`, amt(c.taxable), amt(c.igst)]), ...(r.consumers.length ? [[]] : []),
      tax("Credit balance at the start", r.opening), tax("Tax on sales", r.setOff.liability), ...r.setOff.used.map((u) => [`${u.from.toUpperCase()} credit used for ${u.to.toUpperCase()}`, "", ...TAXES.map((h) => amt(h === u.to ? u.amount : "0.00"))]),
      tax("Reverse charge, in cash", r.reverseCharge), tax("Interest", r.interest), tax("Late fee", r.lateFee), tax("To pay in cash", r.cash), tax("Credit left", r.setOff.closing), ["Cash still to pay after PMT-06 payments", amt(r.cashTotal)]].map((x) => x as Sheet["rows"][number]) },
    { name: "GSTR-3B documents", headers: ["Row", "Date", "Number", "Party", ...MONEY], rows: r.entries.map((e) => [LINES_3B[e.figure as keyof typeof LINES_3B], dmy(e.date), e.number, e.party, ...cells(e)]) },
    { name: "Typed figures", headers: ["Figure", "IGST", "CGST", "SGST", "From"], rows: Object.entries(r.figures).map(([k, f]) => [FIGURES[k as FigureKind], amt(f.igst), amt(f.cgst), amt(f.sgst), f.note]) },
    problemSheet(r.problems),
  ];
};
export const matchSheet = (pairs: Pair[], ims: Map<string, ImsRow>): Sheet => ({
  name: "GSTR-2B matching", headers: ["Result", "Vendor", "GSTIN", "Number in your books", "Number in GSTR-2B", "Date", ...MONEY.map((m) => `${m}, books`), ...MONEY.map((m) => `${m}, GSTR-2B`), "Differences", "Note", "IMS", "Vendor filed for"],
  rows: pairs.map(({ result, line, bill, differences, decision }) => {
    const i = (line && ims.get(lineKey(line))) ?? (bill && ims.get(billKey(bill)));
    return [RESULTS[result], bill?.vendor ?? line!.supplierName, bill?.vendorGstin ?? line!.supplierGstin, bill?.number ?? "", line?.number ?? "", dmy(bill?.date ?? line!.date), ...(bill ? cells(bill) : ["", "", "", ""]), ...(line ? cells(line) : ["", "", "", ""]), differences.join("; "), decision?.note ?? "", i ? IMS[i.action] : "", line?.supplierPeriod ?? ""];
  }),
});
