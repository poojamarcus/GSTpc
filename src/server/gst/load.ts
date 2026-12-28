import "server-only";
import { createHash } from "node:crypto";
import { buildGstr1, type Advance, type Gstr1, type Gstr1Input, type SaleDoc } from "@/lib/gst/gstr1";
import { build3b, type CreditBill, type Figures, type Gstr3b } from "@/lib/gst/gstr3b";
import { billKey, lineKey, matchAll, type BookBill, type Decision, type Pair, type PortalLine } from "@/lib/gst/match";
import { addMonths, addYears, lastDay, type Filing, type ImsAction, type Problem } from "@/lib/gst/types";
import type { Sql } from "../db";

export type Period = { gstinId: string; gstin: string; state: string; start: string; end: string };
export type Gstin = { id: string; gstin: string; state_code: string; return_frequency: "monthly" | "quarterly"; track_from: string };
export const loadRegistrations = async (sql: Sql) => [...(await sql<Gstin[]>`select id, gstin, state_code, return_frequency, track_from from gstin_registrations where is_active order by created_at`)];
export async function loadFiling(sql: Sql, id: string): Promise<(Filing & { responsible: string | null }) | null> {
  const [f] = await sql<(Filing & { responsible: string | null })[]>`select f.*, g.gstin, g.state_code, (select name from app.filing_people() p where p.id = f.responsible_id) as responsible from gst_filings f join gstin_registrations g on g.id = f.gstin_id where f.id = ${id}`;
  return f ?? null;
}
export const periodOf = (f: Filing): Period => ({ gstinId: f.gstin_id, gstin: f.gstin, state: f.state_code, start: f.period_start, end: f.period_end });
/** The limits in force on a day. */
export async function limitsOn(sql: Sql, date: string, ...codes: string[]): Promise<Record<string, number>> {
  const [r] = await sql`select coalesce(jsonb_object_agg(code, value), '{}') as v from compliance_limits where code = any(${codes}) and ${date}::date between effective_from and coalesce(effective_to, 'infinity')`;
  return r.v;
}

/** Every issued invoice and note dated in the period. The register, GSTR-1 and GSTR-3B all start from here. */
export async function loadSales(sql: Sql, p: Period): Promise<SaleDoc[]> {
  const rows = await sql`
    with d as (
      select id, document_type, number, document_date, total, snapshot, supply, under_lut, reverse_charge, place_of_supply, taxable, cgst, sgst, igst, true as counts, null::date as original_date, null::numeric as original_total, 'i' as src
        from invoices where gstin_id = ${p.gstinId} and status = 'issued' and document_date between ${p.start} and ${p.end}
      union all
      select n.id, n.document_type, n.number, n.document_date, n.total, n.snapshot, n.supply, n.under_lut, n.reverse_charge, n.place_of_supply, n.taxable, n.cgst, n.sgst, n.igst, n.reason in ('return', 'quantity_difference'), i.document_date, i.total, 'n'
        from credit_debit_notes n join invoices i on i.id = n.invoice_id where n.gstin_id = ${p.gstinId} and n.status = 'issued' and n.document_date between ${p.start} and ${p.end})
    select d.*, app.irn_applies(d.document_type, d.snapshot) and not exists (select from einvoice_records r where d.id in (r.invoice_id, r.note_id)) as waits,
      (select jsonb_agg(jsonb_build_object('name', l.name, 'hsn', l.hsn, 'unit', l.unit, 'quantity', l.quantity::text, 'exempt', c.is_exempt, 'parts', l.parts) order by l.position)
         from (select document_id, position, name, hsn, unit, quantity, parts, tax_category_id from invoice_lines where d.src = 'i' and document_id = d.id
               union all select document_id, position, name, hsn, unit, quantity, parts, tax_category_id from credit_debit_note_lines where d.src = 'n' and document_id = d.id) l join tax_categories c on c.id = l.tax_category_id) as lines
      from d order by document_date, number`;
  return rows.map((r) => ({
    id: r.id, type: r.document_type, number: r.number, date: r.document_date, total: r.total, buyer: r.snapshot.buyer.name, buyerGstin: r.snapshot.buyer.gstin || null, supply: r.supply, underLut: r.under_lut, reverseCharge: r.reverse_charge,
    place: r.place_of_supply, countsQuantity: r.counts, waitsForIrn: r.waits, taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst, lines: r.lines ?? [], original: r.original_date ? { date: r.original_date, total: r.original_total } : null,
  }));
}
const loadAdvances = async (sql: Sql, p: Period): Promise<Advance[]> => (await sql`
  select p.id, p.voucher_number, p.received_on, p.amount + p.tds_amount as total, p.voucher, coalesce((select jsonb_agg(jsonb_build_object('on', a.adjusted_on, 'amount', a.amount::text) order by a.adjusted_on, a.created_at) from payment_allocations a where a.payment_id = p.id), '[]') as uses
    from payments_received p where p.gstin_id = ${p.gstinId} and p.voucher is not null and p.status = 'received' and p.received_on <= ${p.end}
     and (p.received_on >= ${p.start} or exists (select from payment_allocations a where a.payment_id = p.id and a.adjusted_on between ${p.start} and ${p.end})) order by p.received_on, p.voucher_number`)
  .map((r) => ({ id: r.id, number: r.voucher_number, date: r.received_on, buyer: r.voucher.buyer?.name ?? "", place: r.voucher.place_of_supply, parts: r.voucher.parts, total: r.total, uses: r.uses }));

export async function loadGstr1Input(sql: Sql, p: Period, kind: "gstr1" | "iff"): Promise<Gstr1Input> {
  const [c] = await sql`select turnover_band from company`;
  const large = await sql`select value::text, effective_from, effective_to from compliance_limits where code = 'b2c_large' order by effective_from`;
  const [d] = await sql`select (select count(*) from invoices where gstin_id = ${p.gstinId} and status = 'draft' and document_date between ${p.start} and ${p.end})::int + (select count(*) from credit_debit_notes where gstin_id = ${p.gstinId} and status = 'draft' and document_date between ${p.start} and ${p.end})::int as n`;
  return {
    kind, gstin: p.gstin, state: p.state, start: p.start, end: p.end, docs: await loadSales(sql, p), advances: kind === "iff" ? [] : await loadAdvances(sql, p), drafts: d.n,
    numbers: [...(await sql<Gstr1Input["numbers"]>`
      select document_type as type, number, status = 'cancelled' as cancelled from invoices where gstin_id = ${p.gstinId} and number is not null and not withdrawn and document_date between ${p.start} and ${p.end}
      union all select document_type, number, status = 'cancelled' from credit_debit_notes where gstin_id = ${p.gstinId} and number is not null and not withdrawn and document_date between ${p.start} and ${p.end}
      union all select 'challan_' || purpose, number, status = 'cancelled' from delivery_challans where gstin_id = ${p.gstinId} and number is not null and document_date between ${p.start} and ${p.end}
      union all select 'receipt_voucher', voucher_number, status = 'cancelled' from payments_received where gstin_id = ${p.gstinId} and voucher_number is not null and received_on between ${p.start} and ${p.end}`)],
    iffMonths: kind === "iff" ? [] : (await sql`select period_start from gst_filings where gstin_id = ${p.gstinId} and return_type = 'iff' and status = 'filed' and period_start between ${p.start} and ${p.end}`).map((r) => r.period_start.slice(0, 7)),
    hsnDigits: c.turnover_band === "upto_5cr" ? 4 : 6, iffCap: String((await limitsOn(sql, p.end, "iff_monthly_cap")).iff_monthly_cap),
    b2cLarge: (date) => large.find((l) => date >= l.effective_from && (!l.effective_to || date <= l.effective_to))?.value ?? large.at(-1)!.value,
  };
}
export const loadGstr1 = async (sql: Sql, p: Period, kind: "gstr1" | "iff" = "gstr1") => buildGstr1(await loadGstr1Input(sql, p, kind));

export type ImsRow = { id: string; line_key: string; supplier_gstin: string; supplier_name: string; kind: string; number: string; document_date: string; tax: string; action: ImsAction; note: string };
export type Matching = { pairs: Pair[]; bills: BookBill[]; ims: Map<string, ImsRow>; months: Set<string> };
/** All bills against all imported GSTR-2B months of the last two years. */
export async function loadMatching(sql: Sql, gstinId: string, end: string): Promise<Matching> {
  const from = addYears(end, -2);
  const lines = await sql<PortalLine[]>`select l.id, i.period, l.section, l.kind, l.supplier_gstin as "supplierGstin", l.supplier_name as "supplierName", l.number, l.normalised_number as normalised, l.original_number as "originalNumber", app.normalise_bill(l.original_number) as "originalNormalised",
      l.document_date as date, l.taxable, l.igst, l.cgst, l.sgst, l.credit_available as "creditAvailable", l.reason, l.supplier_period as "supplierPeriod"
    from gstr2b_lines l join gstr2b_imports i on i.id = l.import_id where i.gstin_id = ${gstinId} and i.is_current and i.period >= ${from} order by i.period, l.position`;
  const bills = await sql<BookBill[]>`select b.id, b.bill_number as number, b.normalised_number as normalised, b.bill_date as date, b.vendor_id as "vendorId", b.vendor_snapshot->>'name' as vendor, nullif(b.vendor_snapshot->>'gstin', '') as "vendorGstin", b.document_type = 'credit_note' as "isCreditNote",
      b.reverse_charge as "reverseCharge", b.taxable, b.igst, b.cgst, b.sgst, b.tax_period as "taxPeriod", (select min(credit_period) from purchase_bill_lines l where l.document_id = b.id) as "creditPeriod",
      exists (select from purchase_bill_lines l where l.document_id = b.id and l.credit = 'eligible') as claimed
    from purchase_bills b where b.gstin_id = ${gstinId} and b.status = 'approved' and b.bill_date >= ${from} order by b.bill_date, b.bill_number`;
  const decisions = await sql<Decision[]>`select id, line_key, amounts, bill_id, note from reconciliation_matches where gstin_id = ${gstinId}`;
  const ims = await sql<ImsRow[]>`select * from ims_actions where gstin_id = ${gstinId} order by updated_at desc`;
  const months = await sql`select period from gstr2b_imports where gstin_id = ${gstinId} and is_current`;
  const tolerance = (await limitsOn(sql, end, "match_tolerance")).match_tolerance;
  return { pairs: matchAll([...lines], [...bills], [...decisions], String(tolerance)), bills: [...bills], ims: new Map(ims.map((i) => [i.line_key, i])), months: new Set(months.map((m) => m.period as string)) };
}

export type Sheet3b = Gstr3b & { previous: string | null; monthsMissing: string[]; figures: Figures };
export async function load3b(sql: Sql, p: Period, filing: { id: string; status: string } | null): Promise<Sheet3b> {
  const sales = (await loadGstr1(sql, p)).entries;
  const m = await loadMatching(sql, p.gstinId, p.end);
  const found = new Map(m.pairs.filter((x) => x.line && x.bill && x.line.period <= p.end).map((x) => [x.bill!.id, x]));
  const bills = (await sql`select b.id, b.bill_number, b.bill_date, b.document_type, b.interstate, b.reverse_charge, b.tax_period, b.vendor_snapshot,
      (select jsonb_agg(jsonb_build_object('taxable', l.taxable::text, 'igst', l.igst::text, 'cgst', l.cgst::text, 'sgst', l.sgst::text, 'rate', l.rate::text, 'credit', l.credit, 'creditPeriod', l.credit_period, 'heldPeriod', l.held_period, 'decidedPeriod', l.decided_period) order by l.position) from purchase_bill_lines l where l.document_id = b.id) as lines
    from purchase_bills b where b.gstin_id = ${p.gstinId} and b.status = 'approved' and (b.tax_period between ${p.start} and ${p.end} or exists (select from purchase_bill_lines l where l.document_id = b.id and (l.credit_period between ${p.start} and ${p.end} or l.decided_period between ${p.start} and ${p.end})))
    order by b.bill_date, b.bill_number`).map((b): CreditBill => ({
    id: b.id, number: b.bill_number, date: b.bill_date, vendor: b.vendor_snapshot.name, overseas: b.vendor_snapshot.registration === "overseas", isCreditNote: b.document_type === "credit_note", interstate: b.interstate, reverseCharge: b.reverse_charge, taxPeriod: b.tax_period,
    in2b: found.has(b.id), expected2b: !!b.vendor_snapshot.gstin && !b.reverse_charge, lines: b.lines ?? [],
  }));
  const figures = Object.fromEntries((filing ? await sql`select kind, igst, cgst, sgst, note from gstr3b_figures where filing_id = ${filing.id}` : []).map((f) => [f.kind, { igst: f.igst, cgst: f.cgst, sgst: f.sgst, note: f.note }])) as Figures;
  const [before] = await sql`select id, snapshot->'closing' as closing, period_end from gst_filings where gstin_id = ${p.gstinId} and return_type = 'gstr3b' and status = 'filed' and period_end < ${p.start} order by period_end desc limit 1`;
  const [paid] = await sql`select coalesce(sum(challan_amount), 0)::text as total from gst_filings where gstin_id = ${p.gstinId} and return_type = 'pmt06' and status = 'filed' and period_start between ${p.start} and ${p.end}`;
  const open = !filing || filing.status !== "filed";
  // Once filed, bills left out have moved on already, so the rule is not applied a second time.
  const only2b = open && (await sql`select value from settings where key = 'credit_only_in_2b'`)[0]?.value === true;
  const r = build3b({ start: p.start, end: p.end, sales, bills, figures, previousClosing: before?.closing ?? null, only2b, paidInMonths: paid.total });
  if (!open) return { ...r, problems: [], previous: before?.id ?? null, monthsMissing: [], figures };

  const problems: Problem[] = [...r.problems], warn = (text: string, href?: string) => problems.push({ level: "warning", text, href });
  const monthsMissing: string[] = [];
  for (let d = p.start; d < p.end; d = addMonths(d, 1)) if (!m.months.has(d)) monthsMissing.push(d);
  const claimedNow = new Set(bills.filter((b) => b.lines.some((l) => l.credit === "eligible" && l.creditPeriod && l.creditPeriod >= p.start && l.creditPeriod <= p.end)).map((b) => b.id));
  const limits = await limitsOn(sql, p.end, "credit_claim_months");
  for (const b of m.bills.filter((x) => claimedNow.has(x.id))) {
    const line = found.get(b.id)?.line, action = (line && m.ims.get(lineKey(line))) ?? m.ims.get(billKey(b));
    if (action?.action === "rejected") warn(`${b.vendor}, ${b.number}: you rejected this in IMS, but its credit is counted.`, `/bills/${b.id}`);
    if (action?.action === "pending") warn(`${b.vendor}, ${b.number}: kept pending in IMS, but its credit is counted.`, `/bills/${b.id}`);
    if (line && !line.creditAvailable) warn(`${b.vendor}, ${b.number}: GSTR-2B says this credit is not available.${line.reason && ` ${line.reason}.`}`, `/bills/${b.id}`);
    const yearEnd = `${Number(b.date.slice(0, 4)) + (b.date.slice(5) < "04-01" ? 0 : 1)}-03-01`, last = lastDay(addMonths(yearEnd, limits.credit_claim_months));
    if (p.end > last) warn(`${b.vendor}, ${b.number}: the last date to claim this credit was ${last.split("-").reverse().join("-")}. Ask your CA.`, `/bills/${b.id}`);
  }
  for (const b of await sql`select x.id, x.credit_date, b.bill_number, b.vendor_snapshot->>'name' as vendor from bill_balances x join purchase_bills b on b.id = x.id where b.gstin_id = ${p.gstinId} and b.status = 'approved' and b.document_type = 'bill' and x.balance > 0 and x.credit_date <= ${p.end} and exists (select from purchase_bill_lines l where l.document_id = b.id and l.credit = 'eligible') limit 50`)
    warn(`${b.vendor}, ${b.bill_number}: not paid by ${b.credit_date.split("-").reverse().join("-")}. Its credit must be given back until you pay. Enter it below as credit to give back for now, if you have not already.`, `/bills/${b.id}`);
  problems.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  return { ...r, problems, previous: before?.id ?? null, monthsMissing, figures };
}

export type Prepared = { kind: "sales"; data: Gstr1; digest: string } | { kind: "3b"; data: Sheet3b; digest: string } | null;
const digestOf = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
/** What this return holds now. The digest changes when any figure changes. */
export async function prepare(sql: Sql, f: Filing): Promise<Prepared> {
  if (f.return_type === "gstr1" || f.return_type === "iff") { const data = await loadGstr1(sql, periodOf(f), f.return_type); return { kind: "sales", data, digest: digestOf(data.json) }; }
  if (f.return_type === "gstr3b") { const data = await load3b(sql, periodOf(f), f); return { kind: "3b", data, digest: digestOf([data.lines, data.setOff, data.cash, data.carry]) }; }
  return null;
}
export const snapshotOf = (p: NonNullable<Prepared>) => (p.kind === "sales" ? { digest: p.digest, tables: p.data.tables, register: p.data.register }
  : { digest: p.digest, lines: p.data.lines.map((l) => ({ key: l.key, money: l.money })), opening: p.data.opening, used: p.data.setOff.used, closing: p.data.setOff.closing, cash: p.data.cash, cashTotal: p.data.cashTotal });
