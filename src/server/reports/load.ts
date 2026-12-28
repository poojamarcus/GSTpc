import "server-only";
import { LINES_3B, TAXES, type Line3b } from "@/lib/gst/gstr3b";
import { dmy, lastDay, monthLabel, taxOf, type Entry } from "@/lib/gst/types";
import { BUCKETS, bucketOf, daysBetween } from "@/lib/purchases/ageing";
import { EXPENSE_CATEGORIES } from "@/lib/purchases/types";
import { monthsIn, type Span } from "@/lib/reports/period";
import { REPORTS, totalsOf, type Column, type Report, type ReportName, type ReportRow } from "@/lib/reports/types";
import { DOCS, PAYMENT_MODES, type DocType } from "@/lib/sales/types";
import { D, formatINR, toAmount } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import type { Sql } from "../db";
import { load3b, loadGstr1, loadMatching, type Period } from "../gst/load";

export type Gstin = { id: string; gstin: string; state: string; active: boolean };
/** `late` picks the unpaid documents: a bucket number, "late" for all overdue, or "week" for due in the next 7 days. */
export type Ctx = { span: Span; gstin: Gstin | null; gstins: Gstin[]; party: { id: string; name: string } | null; late: string; today: string };
export const loadAllGstins = async (sql: Sql): Promise<Gstin[]> => (await sql`select id, gstin, state_code, is_active from gstin_registrations order by is_active desc, created_at`).map((g) => ({ id: g.id, gstin: g.gstin, state: g.state_code, active: g.is_active }));

const text = (label: string): Column => ({ label, kind: "text" }), date = (label: string): Column => ({ label, kind: "date" }), money = (label: string): Column => ({ label, kind: "money" }), qty = (label: string): Column => ({ label, kind: "qty" });
const TAX = [money("Before tax"), money("IGST"), money("CGST"), money("SGST"), money("Total")];
const m2 = (v: string | null | undefined) => toAmount(new D(v ?? 0));
const place = (c: string) => (c === "96" ? "Outside India" : STATES[c] ?? c);
type Body = { columns: Column[]; rows: ReportRow[]; about?: string; notes?: string[]; empty: string; totals?: string[] | null };

// ---------------------------------------------- shared by the reports and the dashboard
export const ofGstin = (sql: Sql, c: Ctx) => (c.gstin ? sql`gstin_id = ${c.gstin.id}` : sql`true`);
export const salesIn = (sql: Sql, c: Ctx, s: Pick<Span, "from" | "to"> = c.span) => sql`from sales_entries where document_date between ${s.from} and ${s.to} and ${ofGstin(sql, c)}`;
export const receiptsIn = (sql: Sql, c: Ctx, s: Pick<Span, "from" | "to"> = c.span) => sql`from payments_received p join customers c on c.id = p.customer_id where p.status = 'received' and p.received_on between ${s.from} and ${s.to} and ${ofGstin(sql, c)}`;
export type Open = { id: string; partyId: string; party: string; number: string; date: string; due: string; balance: string; bucket: number; late: number };
const picked = (c: Ctx) => (o: Open) => (!c.party || o.partyId === c.party.id) && (c.late === "" || (c.late === "late" ? o.bucket > 0 : c.late === "week" ? o.late <= 0 && o.late >= -7 : o.bucket === Number(c.late)));
const aged = (rows: readonly Record<string, string>[], today: string): Open[] => rows.map((r) => ({ id: r.id, partyId: r.party_id, party: r.party, number: r.number, date: r.on, due: r.due, balance: r.balance, bucket: bucketOf(r.due, today), late: daysBetween(r.due, today) }));
export const openInvoices = async (sql: Sql, c: Ctx) => aged(await sql`select i.id, i.customer_id as party_id, c.name as party, i.number, i.document_date as on, coalesce(i.due_date, i.document_date) as due, b.balance
  from invoices i join invoice_balances b on b.id = i.id join customers c on c.id = i.customer_id where b.balance > 0 and ${ofGstin(sql, c)} order by due, i.number`, c.today);
export const openPayables = async (sql: Sql, c: Ctx) => aged(await sql`select b.id, b.vendor_id as party_id, v.name as party, b.bill_number as number, b.bill_date as on, coalesce(b.due_date, b.bill_date) as due, x.balance
  from purchase_bills b join bill_balances x on x.id = b.id join vendors v on v.id = b.vendor_id where x.balance > 0 and ${ofGstin(sql, c)} order by due, b.bill_number`, c.today);
/** Balances from before the app, and money not yet used against a document. They belong to the party, not to one GSTIN. */
export const loose = async (sql: Sql, c: Ctx, side: "customers" | "vendors"): Promise<Map<string, { name: string; opening: string; unused: string }>> => {
  if (c.gstin && c.gstins.length > 1) return new Map();
  const rows = side === "customers"
    ? await sql`select c.id, c.name, c.opening_balance::numeric(14,2) as opening, (coalesce(p.t, 0) - coalesce(o.t, 0))::numeric(14,2) as unused from customers c
        left join (select customer_id, sum(unused) as t from payment_balances where unused <> 0 group by 1) p on p.customer_id = c.id
        left join (select customer_id, sum(balance) as t from invoice_balances where balance < 0 group by 1) o on o.customer_id = c.id where c.opening_balance <> 0 or p.t <> 0 or o.t <> 0`
    : await sql`select v.id, v.name, v.opening_balance::numeric(14,2) as opening, (coalesce(p.t, 0) - coalesce(o.t, 0))::numeric(14,2) as unused from vendors v
        left join (select vendor_id, sum(unused) as t from payment_made_balances where unused <> 0 group by 1) p on p.vendor_id = v.id
        left join (select vendor_id, sum(balance) as t from bill_balances where balance < 0 group by 1) o on o.vendor_id = v.id where v.opening_balance <> 0 or p.t <> 0 or o.t <> 0`;
  return new Map(rows.filter((r) => !new D(r.opening).isZero() || !new D(r.unused).isZero()).map((r) => [r.id, { name: r.name, opening: r.opening, unused: r.unused }]));
};
const periodsOf = (c: Ctx, s: Pick<Span, "from" | "to">): Period[] => (c.gstin ? [c.gstin] : c.gstins).map((g) => ({ gstinId: g.id, gstin: g.gstin, state: g.state, start: s.from, end: s.to }));

const OUTPUT: string[] = ["3.1a", "3.1b", "3.1d"], CREDIT: string[] = ["4a1", "4a2", "4a3", "4a5"], BACK: string[] = ["4b1", "4b2"];
/** Tax on sales and reverse charge, less the credit that can be used. 4(D)(1) repeats 4(A)(5), so it is left out. */
export async function gstEntries(sql: Sql, c: Ctx, s: Pick<Span, "from" | "to"> = c.span): Promise<{ e: Entry; output: string; credit: string }[]> {
  const out: { e: Entry; output: string; credit: string }[] = [];
  for (const p of periodsOf(c, s)) for (const e of (await load3b(sql, p, null)).entries) {
    const tax = taxOf(e);
    if (tax.isZero()) continue;
    if (OUTPUT.includes(e.figure)) out.push({ e, output: toAmount(tax), credit: "0.00" });
    else if (CREDIT.includes(e.figure)) out.push({ e, output: "0.00", credit: toAmount(tax) });
    else if (BACK.includes(e.figure)) out.push({ e, output: "0.00", credit: toAmount(tax.negated()) });
  }
  return out;
}
export type Risk = { id: string; vendor: string; number: string; date: string; claimed: string; risk: string; why: string };
/** Only months whose GSTR-2B is imported can be judged; the rest is counted as not checked. */
export async function creditRisk(sql: Sql, c: Ctx): Promise<{ rows: Risk[]; unchecked: string; uncheckedCount: number }> {
  const rows: Risk[] = [], claimed = new Map((await sql`select id, claimed::numeric(14,2) as claimed from purchase_entries where document_type = 'bill' and not reverse_charge and claimed > 0`).map((r) => [r.id as string, r.claimed as string]));
  let unchecked = new D(0), n = 0;
  for (const p of periodsOf(c, { from: c.today, to: c.today })) {
    const m = await loadMatching(sql, p.gstinId, c.today);
    for (const { result, line, bill, decision } of m.pairs) {
      const credit = bill && claimed.get(bill.id);
      if (!bill || !credit) continue;
      if (!line && !m.months.has(bill.creditPeriod ?? bill.taxPeriod)) { unchecked = unchecked.plus(credit); n++; continue; }
      const gap = line ? D.max(new D(credit).minus(taxOf(line)), 0) : new D(credit);
      const [risk, why] = result === "missing_in_2b" ? [credit, "Missing in GSTR-2B"] : line && !line.creditAvailable ? [credit, "GSTR-2B says it cannot be claimed"] : result === "mismatch" && !decision && gap.gt(0) ? [toAmount(gap), "GSTR-2B shows less tax"] : ["0", ""];
      if (why) rows.push({ id: bill.id, vendor: bill.vendor, number: bill.number, date: bill.date, claimed: credit, risk, why });
    }
  }
  return { rows, unchecked: toAmount(unchecked), uncheckedCount: n };
}
/** Same vendor and total within 10 days, one of them entered lately. The database already refuses the same number twice. */
export const duplicateBills = (sql: Sql) => sql`select a.id, b.id as other, v.name as vendor, a.bill_number as number, a.bill_date, b.bill_number as other_number, b.bill_date as other_date, a.total, a.status
  from purchase_bills a join purchase_bills b on b.vendor_id = a.vendor_id and b.total = a.total and b.document_type = a.document_type and b.status <> 'cancelled' and b.id <> a.id and (b.created_at, b.id) < (a.created_at, a.id) and abs(b.bill_date - a.bill_date) <= 10
  join vendors v on v.id = a.vendor_id where a.status <> 'cancelled' and a.total > 0 and a.bill_date >= app.today() - 90 order by a.bill_date desc, a.bill_number limit 500`;

// ------------------------------------------------------------------- the reports
async function sales(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await sql`select *, taxable::numeric(14,2), igst::numeric(14,2), cgst::numeric(14,2), sgst::numeric(14,2), total::numeric(14,2) ${salesIn(sql, c)} order by document_date, number`;
  return { columns: [date("Date"), text("Number"), text("Kind"), text("Customer"), text("GSTIN"), text("Place of supply"), ...TAX], empty: "No sales in this period.",
    rows: rows.map((r) => ({ href: `/${r.section}/${r.id}`, cells: [r.document_date, r.number, DOCS[r.document_type as DocType].title, r.customer, r.customer_gstin ?? "", place(r.place_of_supply), r.taxable, r.igst, r.cgst, r.sgst, r.total] })),
    notes: ["Credit notes are shown as minus. Cancelled documents are left out. The totals are the same as in GSTR-1."] };
}
async function byCustomer(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await sql`select customer_id, (select name from customers where id = customer_id) as name, count(*) filter (where section = 'invoices')::int as n, sum(taxable)::numeric(14,2) as taxable, sum(total)::numeric(14,2) as total ${salesIn(sql, c)} group by 1 order by sum(taxable) desc, 2`;
  return { columns: [text("Customer"), qty("Invoices"), money("Before tax"), money("Total")], empty: "No sales in this period.",
    rows: rows.map((r) => ({ href: `/reports/customer-statement?party=${r.customer_id}&period=${c.span.key}`, cells: [r.name, String(r.n), r.taxable, r.total] })), notes: ["Invoices and debit notes less credit notes."] };
}
async function byItem(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await sql`
    with e as (select id, sign, section ${salesIn(sql, c)}),
    l as (select l.item_id, l.quantity as q, l.taxable as t from e join invoice_lines l on e.section = 'invoices' and l.document_id = e.id
          union all select l.item_id, case when n.reason in ('return', 'quantity_difference') then e.sign * l.quantity else 0 end, e.sign * l.taxable from e join credit_debit_note_lines l on e.section = 'notes' and l.document_id = e.id join credit_debit_notes n on n.id = e.id)
    select i.id, i.code, i.name, i.unit, i.track_stock, sum(l.q) as q, sum(l.t)::numeric(14,2) as t from l join items i on i.id = l.item_id group by i.id order by sum(l.t) desc, i.name`;
  return { columns: [text("Item"), text("Code"), qty("Quantity"), text("Unit"), money("Before tax")], empty: "No sales in this period.", rows: rows.map((r) => ({ href: r.track_stock ? `/stock/${r.id}` : `/items/${r.id}`, cells: [r.name, r.code, r.q, r.unit, r.t] })) };
}
async function payments(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await sql`select p.id, p.received_on, p.mode, p.reference, p.amount, p.tds_amount, (p.amount + p.tds_amount)::numeric(14,2) as total, c.name ${receiptsIn(sql, c)} order by p.received_on, p.created_at`;
  return { columns: [date("Date"), text("Customer"), text("How"), text("Reference"), money("Received"), money("TDS"), money("Total")], empty: "No payments in this period.",
    rows: rows.map((r) => ({ href: `/payments/${r.id}`, cells: [r.received_on, r.name, PAYMENT_MODES[r.mode as keyof typeof PAYMENT_MODES], r.reference, r.amount, r.tds_amount, r.total] })) };
}
export type Month = { month: string; invoiced: string; collected: string };
export async function invoicedCollected(sql: Sql, c: Ctx, s: Pick<Span, "from" | "to">): Promise<Month[]> {
  const a = new Map((await sql`select date_trunc('month', document_date)::date as m, sum(total)::numeric(14,2) as t ${salesIn(sql, c, s)} group by 1`).map((r) => [r.m as string, r.t as string]));
  const b = new Map((await sql`select date_trunc('month', p.received_on)::date as m, sum(p.amount + p.tds_amount)::numeric(14,2) as t ${receiptsIn(sql, c, s)} group by 1`).map((r) => [r.m as string, r.t as string]));
  return monthsIn(s).filter((m) => m <= c.today).map((m) => ({ month: m, invoiced: a.get(m) ?? "0.00", collected: b.get(m) ?? "0.00" }));
}
async function collected(sql: Sql, c: Ctx): Promise<Body> {
  const g = c.gstin && c.gstins.length > 1 ? `&gstin=${c.gstin.id}` : "", rows = await invoicedCollected(sql, c, c.span);
  return { columns: [text("Month"), money("Invoiced, with GST"), money("Collected, with TDS")], empty: "Nothing in this period.", rows: rows.map((r) => ({ href: `/reports/payments?period=m${r.month.slice(0, 7)}${g}`, cells: [monthLabel(r.month), r.invoiced, r.collected] })),
    notes: ["Payments count in the month they came in, whichever invoice they are for. Advances are included. Money that came in before this app was in use is not."] };
}
async function ageingOf(sql: Sql, c: Ctx, side: "customers" | "vendors"): Promise<Body> {
  const open = await (side === "customers" ? openInvoices : openPayables)(sql, c), other = await loose(sql, c, side);
  const by = Map.groupBy(open, (o) => o.partyId), names = new Map([...open.map((o) => [o.partyId, o.party] as const), ...[...other].map(([id, o]) => [id, o.name] as const)]);
  const add = (l: readonly { balance: string }[]) => l.reduce((a, o) => a.plus(o.balance), new D(0));
  const rows = [...names].map(([id, name]) => {
    const l = by.get(id) ?? [], due = add(l), o = other.get(id) ?? { opening: "0", unused: "0" };
    return { id, name, due, net: due.plus(o.opening).minus(o.unused), cells: [name, ...BUCKETS.map((_, i) => toAmount(add(l.filter((x) => x.bucket === i)))), toAmount(due), m2(o.opening), toAmount(new D(o.unused).negated()), toAmount(due.plus(o.opening).minus(o.unused))] };
  }).sort((a, b) => b.net.cmp(a.net) || a.name.localeCompare(b.name));
  const one = side === "customers" ? "customer" : "vendor";
  return { columns: [text(one === "customer" ? "Customer" : "Vendor"), ...BUCKETS.map((b) => money(b)), money(side === "customers" ? "Unpaid invoices" : "Unpaid bills"), money("From before the app"), money("Paid, not used yet"), money("In all")],
    rows: rows.map((r) => ({ href: `/reports/${one}-statement?party=${r.id}`, cells: r.cells })), about: `On ${dmy(c.today)}`, empty: "Nothing is unpaid.",
    notes: [c.gstin && c.gstins.length > 1 ? "Balances from before the app and unused payments belong to no single GSTIN, so they are left out here." : "The last column equals the closing balance of the statement."] };
}
async function openOf(sql: Sql, c: Ctx, side: "customers" | "vendors"): Promise<Body> {
  const rows = (await (side === "customers" ? openInvoices : openPayables)(sql, c)).filter(picked(c));
  return { columns: [text("Number"), text(side === "customers" ? "Customer" : "Vendor"), date("Date"), date("Due"), text("How late"), money("Still to pay")], about: `On ${dmy(c.today)}${c.late === "" ? "" : `, ${LATE[c.late].toLowerCase()}`}`, empty: "Nothing is unpaid here.",
    rows: rows.map((o) => ({ href: `/${side === "customers" ? "invoices" : "bills"}/${o.id}`, cells: [o.number, o.party, o.date, o.due, o.late > 0 ? `${o.late} ${o.late === 1 ? "day" : "days"}` : o.late === 0 ? "Due today" : "Not due yet", o.balance] })) };
}
export const LATE: Record<string, string> = { late: "All overdue", week: "Due in the next 7 days", ...Object.fromEntries(BUCKETS.map((b, i) => [String(i), i > 1 ? `${b} days late` : b])) };

async function statement(sql: Sql, c: Ctx, side: "customers" | "vendors"): Promise<Body> {
  const columns = [date("Date"), text("What"), text("Number"), money(side === "customers" ? "Billed" : "Bills"), money("Paid or credited"), money("Balance")];
  if (!c.party) return { columns, rows: [], empty: `Choose a ${side === "customers" ? "customer" : "vendor"} above.`, totals: null };
  const id = c.party.id, [p] = await sql`select name, gstin, opening_balance, coalesce(opening_date, '2000-01-01') as opening_date from ${sql(side)} where id = ${id}`;
  // kind 0 is the opening balance, so it comes first on its day.
  const list = side === "customers"
    ? await sql`select document_date as on, 1 as kind, document_type as what, number, total::numeric(14,2) as amount, '/' || section || '/' || id as href, id from sales_entries where customer_id = ${id}
        union all select received_on, 2, 'payment', coalesce(voucher_number, reference), -(amount + tds_amount), '/payments/' || id, id from payments_received where customer_id = ${id} and status = 'received'
        union all select document_date, 2, 'settled', number, -settled_before, '/invoices/' || id, id from invoices where customer_id = ${id} and status = 'issued' and settled_before > 0 order by 1, 2, 4, 7`
    : await sql`select bill_date as on, 1 as kind, document_type as what, bill_number as number, total::numeric(14,2) as amount, '/bills/' || id as href, id from purchase_entries where vendor_id = ${id}
        union all select paid_on, 2, 'payment', reference, -(amount + tds_amount), '/vendor-payments/' || id, id from payments_made where vendor_id = ${id} and status = 'paid'
        union all select bill_date, 2, 'settled', bill_number, -settled_before, '/bills/' || id, id from purchase_bills where vendor_id = ${id} and status = 'approved' and settled_before > 0 order by 1, 2, 4, 7`;
  const what: Record<string, string> = { payment: "Payment", settled: "Paid before this app was in use", bill: "Bill", credit_note: "Credit note", debit_note: "Debit note", tax_invoice: "Invoice", bill_of_supply: "Bill of supply" };
  let balance = new D(0);
  const all = [...(new D(p.opening_balance).isZero() ? [] : [{ on: p.opening_date as string, what: "Balance from before this app", number: "", amount: p.opening_balance as string, href: `/${side}/${id}` }]), ...list.map((r) => ({ on: r.on as string, what: what[r.what], number: r.number as string, amount: r.amount as string, href: r.href as string }))].sort((a, b) => a.on.localeCompare(b.on));
  for (const r of all) if (r.on < c.span.from) balance = balance.plus(r.amount);
  const rows: ReportRow[] = [{ cells: [c.span.from, "Balance brought forward", "", "", "", toAmount(balance)] }];
  for (const r of all.filter((x) => x.on >= c.span.from && x.on <= c.span.to)) {
    balance = balance.plus(r.amount);
    const up = new D(r.amount).gte(0);
    rows.push({ href: r.href, cells: [r.on, r.what, r.number, up ? m2(r.amount) : "", up ? "" : toAmount(new D(r.amount).negated()), toAmount(balance)] });
  }
  const totals = totalsOf(columns, rows);
  totals[5] = toAmount(balance);
  return { columns, rows, totals, about: `${p.name}${p.gstin ? `, GSTIN ${p.gstin}` : ""}. ${c.span.label}`, empty: "", notes: [side === "customers" ? "A plus balance is owed to us; a minus balance is money we hold for the customer. Payments include TDS." : "A plus balance is owed by us; a minus balance is money the vendor holds. Payments include TDS."] };
}
async function purchases(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await sql`select * from purchase_entries where tax_period between ${`${c.span.from.slice(0, 7)}-01`} and ${c.span.to} and ${ofGstin(sql, c)} order by bill_date, bill_number`;
  return { columns: [date("Date"), text("Number"), text("Kind"), text("Vendor"), text("GSTIN"), ...TAX, money("Credit claimed"), money("Credit blocked"), money("Not decided")], empty: "No approved bills in this period.",
    rows: rows.map((r) => ({ href: `/bills/${r.id}`, cells: [r.bill_date, r.bill_number, r.document_type === "bill" ? "Bill" : "Credit note", r.vendor, r.vendor_gstin ?? "", ...[r.taxable, r.igst, r.cgst, r.sgst, r.total, r.claimed, r.blocked, r.pending].map(m2)] })),
    notes: ["A bill is listed in the month it enters your GST return, which can be later than its date. Whole months are shown."] };
}
async function expenses(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await sql`select e.*, p.name as project from expenses e left join projects p on p.id = e.project_id where e.status = 'recorded' and e.spent_on between ${c.span.from} and ${c.span.to} order by e.spent_on, e.created_at`;
  return { columns: [date("Date"), text("Paid to"), text("What for"), text("Details"), text("Project"), money("Amount")], empty: "No expenses in this period.",
    rows: rows.map((r) => ({ href: `/expenses/${r.id}`, cells: [r.spent_on, r.paid_to, EXPENSE_CATEGORIES[r.category as keyof typeof EXPENSE_CATEGORIES], r.description, r.project ?? "", r.amount] })) };
}
async function duplicates(sql: Sql): Promise<Body> {
  const rows = await duplicateBills(sql);
  return { columns: [text("Bill"), date("Date"), text("Vendor"), text("Looks like"), date("Its date"), money("Total")], empty: "None found.", totals: null,
    rows: rows.map((r) => ({ href: `/bills/${r.id}`, cells: [r.number, r.bill_date, r.vendor, r.other_number, r.other_date, r.total] })), notes: ["Two real bills can look alike, such as two trips by the same transporter. Open both and compare. Bills of the last 90 days are checked."] };
}
const HOW = "An estimate from what is entered so far: tax on sales, plus reverse charge, less input credit. It leaves out the credit balance on the portal, interest and figures you type into a return.";
async function gst(sql: Sql, c: Ctx): Promise<Body> {
  const rows = await gstEntries(sql, c), path = { invoice: "invoices", note: "notes", advance: "payments", bill: "bills" };
  return { columns: [date("Date"), text("Number"), text("Party"), text("Row in GSTR-3B"), money("Tax to pay"), money("Input credit"), money("Difference")], empty: "Nothing with GST in this period.", notes: [HOW],
    rows: rows.map(({ e, output, credit }) => ({ href: `/${path[e.source]}/${e.id}`, cells: [e.date, e.number, e.party, LINES_3B[e.figure as Line3b], output, credit, toAmount(new D(output).minus(credit))] })) };
}
async function tax(sql: Sql, c: Ctx): Promise<Body> {
  const rows: ReportRow[] = [], g = c.gstin && c.gstins.length > 1 ? `&gstin=${c.gstin.id}` : "";
  for (const m of monthsIn(c.span).filter((x) => x <= c.today)) {
    const l = await gstEntries(sql, c, { from: m, to: lastDay(m) });
    const part = (out: boolean) => TAXES.map((h) => l.reduce((a, x) => ((out ? OUTPUT : [...CREDIT, ...BACK]).includes(x.e.figure) ? (BACK.includes(x.e.figure) ? a.minus(x.e[h]) : a.plus(x.e[h])) : a), new D(0)));
    const o = part(true), k = part(false);
    rows.push({ href: `/reports/gst?period=m${m.slice(0, 7)}${g}`, cells: [monthLabel(m), ...o.map(toAmount), ...k.map(toAmount), toAmount([...o, ...k.map((x) => x.negated())].reduce((a, x) => a.plus(x), new D(0)))] });
  }
  return { columns: [text("Month"), money("IGST to pay"), money("CGST to pay"), money("SGST to pay"), money("IGST credit"), money("CGST credit"), money("SGST credit"), money("Difference")], rows, empty: "Nothing in this period.", notes: [`${HOW} Whole months are shown.`] };
}
async function hsn(sql: Sql, c: Ctx): Promise<Body> {
  const rows: ReportRow[] = [];
  for (const p of periodsOf(c, c.span)) { const g = await loadGstr1(sql, p); for (const k of ["b2b", "b2c"] as const) for (const h of g.hsn[k]) rows.push({ cells: [h.hsn, k === "b2b" ? "Registered" : "Unregistered and exports", h.name, h.unit, h.quantity, `${h.rate}%`, h.taxable, h.igst, h.cgst, h.sgst] }); }
  return { columns: [text("HSN or SAC"), text("Buyers"), text("Description"), text("Unit"), qty("Quantity"), text("Rate"), ...TAX.slice(0, 4)], rows, empty: "No sales in this period." };
}
async function risk(sql: Sql, c: Ctx): Promise<Body> {
  const r = await creditRisk(sql, c);
  return { columns: [text("Bill"), date("Date"), text("Vendor"), text("Why"), money("Credit claimed"), money("At risk")], about: `On ${dmy(c.today)}`, empty: "No credit is at risk in the months that were checked.",
    rows: r.rows.map((x) => ({ href: `/bills/${x.id}`, cells: [x.number, x.date, x.vendor, x.why, x.claimed, x.risk] })),
    notes: [...(r.uncheckedCount ? [`Not checked yet: Rs ${formatINR(r.unchecked)} on ${r.uncheckedCount} ${r.uncheckedCount === 1 ? "bill" : "bills"}, because GSTR-2B of that month is not imported. Import it under GSTR-2B matching.`] : []), "Bills of the last two years are compared with every imported GSTR-2B."] };
}
async function projects(sql: Sql): Promise<Body> {
  const rows = await sql`select p.id, p.name, p.status, c.name as customer, f.sold::numeric(14,2), f.bought::numeric(14,2), f.spent::numeric(14,2), f.from_stock::numeric(14,2), f.profit::numeric(14,2) from projects p join project_figures f on f.id = p.id join customers c on c.id = p.customer_id order by p.status desc, lower(p.name)`;
  return { columns: [text("Project"), text("Customer"), text("Status"), money("Sales"), money("Bills"), money("Expenses"), money("From stock"), money("Profit")], empty: "No projects yet.", about: "Since each project began",
    rows: rows.map((r) => ({ href: `/projects/${r.id}`, cells: [r.name, r.customer, r.status === "open" ? "Open" : "Finished", r.sold, r.bought, r.spent, r.from_stock, r.profit] })), notes: [PROFIT] };
}
export const PROFIT = "Profit is sales before GST, less bills before GST (with any GST you cannot claim), expenses, and goods taken from general stock at their average purchase price. Salaries and rent count only when entered against the project.";
async function stock(sql: Sql, c: Ctx): Promise<Body> {
  const on = c.span.to > c.today ? c.today : c.span.to;
  const rows = await sql`select i.id, i.code, i.name, i.unit, v.quantity, v.value, v.unpriced from app.stock_value(${on}) v join items i on i.id = v.item_id where v.quantity <> 0 order by lower(i.name)`;
  const bad = rows.filter((r) => r.unpriced).length, under = rows.filter((r) => new D(r.quantity).isNegative()).length;
  return { columns: [text("Item"), text("Code"), qty("In stock"), text("Unit"), money("Value")], about: `On ${dmy(on)}`, empty: "Nothing is in stock.", rows: rows.map((r) => ({ href: `/stock/${r.id}`, cells: [r.name, r.code, r.quantity, r.unit, r.value] })),
    notes: ["First in, first out: what is left is valued at the latest bills, without GST that can be claimed. Quantities no bill covers use the purchase price on the item. Your CA decides the value for the accounts.",
      ...(bad ? [`${bad} ${bad === 1 ? "item has" : "items have"} no bill and no purchase price, so part of the value is missing.`] : []), ...(under ? [`${under} ${under === 1 ? "item is" : "items are"} below zero. Correct the stock or enter the missing receipt.`] : [])] };
}

const LOADERS: Record<ReportName, (sql: Sql, c: Ctx) => Promise<Body>> = {
  sales, customers: byCustomer, items: byItem, payments, collected, receivables: (q, c) => ageingOf(q, c, "customers"), "open-invoices": (q, c) => openOf(q, c, "customers"), payables: (q, c) => ageingOf(q, c, "vendors"), "open-bills": (q, c) => openOf(q, c, "vendors"),
  "customer-statement": (q, c) => statement(q, c, "customers"), "vendor-statement": (q, c) => statement(q, c, "vendors"), purchases, expenses, duplicates, tax, gst, hsn, "credit-risk": risk, projects, stock,
};
export async function loadReport(sql: Sql, name: ReportName, c: Ctx): Promise<Report> {
  const b = await LOADERS[name](sql, c);
  return { title: REPORTS[name].title, about: `${b.about ?? c.span.label}${c.gstin && c.gstins.length > 1 ? `, GSTIN ${c.gstin.gstin}` : ""}`, columns: b.columns, rows: b.rows, totals: b.totals === undefined ? (b.rows.length ? totalsOf(b.columns, b.rows) : null) : b.totals, notes: b.notes ?? [], empty: b.empty };
}
