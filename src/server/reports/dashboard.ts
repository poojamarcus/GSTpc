import "server-only";
import { RETURNS, type ReturnType as Filed } from "@/lib/gst/types";
import { before, monthSpan, yearSpan, type Span } from "@/lib/reports/period";
import { BUCKETS } from "@/lib/purchases/ageing";
import type { Report } from "@/lib/reports/types";
import { canOpen, type Role } from "@/lib/roles";
import { addMonths } from "@/lib/gst/types";
import { D, toAmount } from "@/lib/tax/money";
import type { Sql } from "../db";
import { ewayExpiring, ewayNeeded, pendingIrn } from "../gov/documents";
import { contextQuery } from "./context";
import { creditRisk, duplicateBills, gstEntries, invoicedCollected, loadReport, loose, openInvoices, openPayables, salesIn, type Ctx, type Month, type Open } from "./load";

const add = (l: readonly { balance: string }[]) => toAmount(l.reduce((a, o) => a.plus(o.balance), new D(0)));
export type Compared = { span: Span; amount: string; then: Span; earlier: string; count: number };
async function compared(sql: Sql, c: Ctx, s: Span): Promise<Compared> {
  const { now, then } = before(s, c.today), read = async (x: Span) => (await sql`select coalesce(sum(taxable), 0)::numeric(14,2) as v, count(*) filter (where section = 'invoices')::int as n ${salesIn(sql, c, x)}`)[0];
  const a = await read(now), b = await read(then);
  return { span: now, amount: a.v, count: a.n, then, earlier: b.v };
}
export type Owed = { total: string; documents: string; other: string; buckets: string[]; late: string; lateCount: number; week: string };
function owed(open: Open[], other: Awaited<ReturnType<typeof loose>>): Owed {
  const extra = [...other.values()].reduce((a, o) => a.plus(o.opening).minus(o.unused), new D(0)), late = open.filter((o) => o.bucket > 0);
  return { total: toAmount(new D(add(open)).plus(extra)), documents: add(open), other: toAmount(extra), buckets: BUCKETS.map((_, i) => add(open.filter((o) => o.bucket === i))), late: add(late), lateCount: late.length, week: add(open.filter((o) => o.late <= 0 && o.late >= -7)) };
}
export type Attention = { text: string; count: number; href: string; urgent: boolean };
export type Filing = { id: string; name: string; period: string; due: string; gstin: string };

/** Every figure is read by the same code as the report it links to, so the two cannot differ. */
export async function loadDashboard(sql: Sql, c: Ctx, role: Role) {
  const selling = canOpen(role, "/invoices"), books = canOpen(role, "/bills"), returns = canOpen(role, "/returns"), q = contextQuery(c), g = contextQuery(c, { period: "" });
  const invoices = selling ? await openInvoices(sql, c) : [], bills = books ? await openPayables(sql, c) : [];
  const gst = returns ? await gstEntries(sql, c) : null, year = yearSpan(c.span.to < c.today ? c.span.to : c.today);
  const attention: Attention[] = [], need = (count: number, one: string, many: string, href: string, urgent = false) => { if (count) attention.push({ count, text: count === 1 ? one : many, href, urgent }); };
  const count = async (rows: Promise<readonly { n?: number }[]>) => (await rows)[0].n ?? 0;
  need(await count(sql`select count(*)::int as n ${ewayNeeded(sql)}`), "dispatch without an e-way bill", "dispatches without an e-way bill", "/eway-bills", true);
  need(await count(sql`select count(*)::int as n from eway_bills where ${ewayExpiring(sql)}`), "e-way bill ending within a day", "e-way bills ending within a day", "/eway-bills?show=ending", true);
  if (selling) need(invoices.filter((o) => o.bucket > 0).length, "invoice is overdue", "invoices are overdue", `/reports/open-invoices?${contextQuery(c, { period: "", late: "late" })}`);
  if (books) need(bills.filter((o) => o.bucket > 0).length, "vendor bill is overdue", "vendor bills are overdue", `/reports/open-bills?${contextQuery(c, { period: "", late: "late" })}`);
  if (canOpen(role, "/e-invoices")) need((await pendingIrn(sql)).length, "invoice waiting for its IRN", "invoices waiting for their IRN", "/e-invoices", true);
  if (books) need((await duplicateBills(sql)).length, "bill that may be entered twice", "bills that may be entered twice", "/reports/duplicates");
  need(await count(sql`select count(*)::int as n from stock_on_hand h join items i on i.id = h.item_id where i.is_active and h.quantity <= i.low_stock_level and (i.low_stock_level > 0 or h.quantity < 0)`), "item is low in stock", "items are low in stock", "/stock?show=low");
  if (canOpen(role, "/bill-inbox")) need(await count(sql`select count(*)::int as n from attachments where bill_id is null and expense_id is null and filing_id is null`), "photo of a bill to enter", "photos of bills to enter", "/bill-inbox");
  const top = async (name: "customers" | "items" | "projects"): Promise<Report["rows"]> => (await loadReport(sql, name, c)).rows;
  // The chart covers the chosen year or quarter, or the six months up to the chosen month.
  const from = c.span.key[0] === "y" ? c.span.from : addMonths(`${c.span.to.slice(0, 7)}-01`, -5), chart = { from, to: monthSpan(c.span.to).to };
  return {
    q, g, attention: attention.sort((a, b) => Number(b.urgent) - Number(a.urgent)),
    sales: selling ? await compared(sql, c, c.span) : null, year: selling && c.span.key !== year.key ? await compared(sql, c, year) : null,
    receivable: selling ? owed(invoices, await loose(sql, c, "customers")) : null, payable: books ? owed(bills, await loose(sql, c, "vendors")) : null,
    gst: gst && { output: toAmount(gst.reduce((a, x) => a.plus(x.output), new D(0))), credit: toAmount(gst.reduce((a, x) => a.plus(x.credit), new D(0))) },
    risk: returns ? await creditRisk(sql, c).then((r) => ({ total: toAmount(r.rows.reduce((a, x) => a.plus(x.risk), new D(0))), count: r.rows.length, unchecked: r.unchecked, uncheckedCount: r.uncheckedCount })) : null,
    filings: returns ? (await sql`select f.id, f.return_type, app.period_label(f.period_start, f.period_end) as period, f.due_date, g.gstin from gst_filings f join gstin_registrations g on g.id = f.gstin_id where f.status = 'open' and ${c.gstin ? sql`f.gstin_id = ${c.gstin.id}` : sql`true`} and not (f.return_type = 'iff' and f.due_date < app.today()) order by f.due_date, f.return_type limit 5`)
      .map((f): Filing => ({ id: f.id, name: RETURNS[f.return_type as Filed], period: f.period, due: f.due_date, gstin: f.gstin })) : null,
    customers: selling ? (await top("customers")).slice(0, 5) : [], items: selling ? (await top("items")).slice(0, 5) : [],
    projects: books ? (await top("projects")).filter((r) => r.cells[2] === "Open").sort((a, b) => new D(b.cells[7]).cmp(a.cells[7])).slice(0, 5) : [],
    chart: selling ? { ...chart, months: await invoicedCollected(sql, c, chart) as Month[] } : null,
  };
}
