import "server-only";
import { GROUPS, tallyFiles, type Party, type Voucher } from "@/lib/gst/tally";
import { EXPENSE_CATEGORIES } from "@/lib/purchases/types";
import { D, toAmount } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import type { Sql } from "../db";
import type { Period } from "./load";

const neg = (v: string) => toAmount(new D(v).negated());
const BANK = "Bank (choose yours)";

/** The month's sales, purchases, receipts, payments and expenses as Tally vouchers. */
export async function loadTally(sql: Sql, p: Period): Promise<{ masters: string; vouchers: string; count: number }> {
  const inside = [p.start, p.end] as const;
  const [c] = await sql`select coalesce(legal_name, '') as name from company`;
  const sales = await sql`select document_type, number, document_date as date, customer_id as party, taxable, cgst, sgst, igst, round_off, total, customer_reference as reference, '' as against from invoices where gstin_id = ${p.gstinId} and status = 'issued' and import_id is null and document_date between ${inside[0]} and ${inside[1]}
    union all select document_type, number, document_date, customer_id, taxable, cgst, sgst, igst, round_off, total, '', snapshot->'invoice'->>'number' from credit_debit_notes where gstin_id = ${p.gstinId} and status = 'issued' and import_id is null and document_date between ${inside[0]} and ${inside[1]} order by date, number`;
  const bills = await sql`select b.document_type, b.bill_number as number, greatest(b.bill_date, b.received_on) as date, b.bill_date, b.vendor_id as party, b.reverse_charge, b.taxable, b.round_off, b.total, x.* from purchase_bills b cross join lateral (
      select coalesce(sum(igst) filter (where credit <> 'blocked'), 0)::text as igst, coalesce(sum(cgst) filter (where credit <> 'blocked'), 0)::text as cgst, coalesce(sum(sgst) filter (where credit <> 'blocked'), 0)::text as sgst, coalesce(sum(igst + cgst + sgst) filter (where credit = 'blocked'), 0)::text as lost,
        coalesce(sum(igst), 0)::text as all_igst, coalesce(sum(cgst), 0)::text as all_cgst, coalesce(sum(sgst), 0)::text as all_sgst from purchase_bill_lines where document_id = b.id) x
    where b.gstin_id = ${p.gstinId} and b.status = 'approved' and b.import_id is null and greatest(b.bill_date, b.received_on) between ${inside[0]} and ${inside[1]} order by date, number`;
  const received = await sql`select id, customer_id as party, received_on as date, amount, tds_amount, mode, reference, notes, voucher_number from payments_received where gstin_id = ${p.gstinId} and status = 'received' and received_on between ${inside[0]} and ${inside[1]} order by received_on, created_at`;
  // Vendor payments and expenses belong to the company as a whole, not to one GSTIN, so they go with the first GSTIN only.
  const [first] = await sql`select id from gstin_registrations where is_active order by created_at limit 1`;
  const whole = first?.id === p.gstinId;
  const paid = whole ? await sql`select id, vendor_id as party, paid_on as date, amount, tds_amount, mode, reference, notes from payments_made where status = 'paid' and paid_on between ${inside[0]} and ${inside[1]} order by paid_on, created_at` : [];
  const spent = whole ? await sql`select id, category, paid_to, description, spent_on as date, amount, mode, reference from expenses where status = 'recorded' and spent_on between ${inside[0]} and ${inside[1]} order by spent_on, created_at` : [];

  // Tally needs every ledger name once. Two parties with one name are told apart by GSTIN.
  const taken = new Set([...Object.keys(GROUPS), ...Object.values(EXPENSE_CATEGORIES)].map((n) => n.toLowerCase()));
  const parties: Party[] = [], names = new Map<string, string>();
  const add = (r: { id: string; name: string; gstin: string | null; state: string }, group: Party["group"]) => {
    let name = r.name.trim();
    if (taken.has(name.toLowerCase())) name = `${name} (${group === "Sundry Creditors" ? "vendor" : "customer"} ${r.gstin ?? r.id.slice(0, 6)})`;
    taken.add(name.toLowerCase());
    names.set(r.id, name);
    parties.push({ name, group, gstin: r.gstin, state: STATES[r.state] ?? "" });
  };
  const ids = (rows: Iterable<{ party?: string }>) => [...new Set([...rows].map((r) => r.party!))];
  for (const r of await sql`select c.id, c.name, c.gstin, coalesce(a.state_code, '') as state from customers c left join addresses a on a.customer_id = c.id and a.kind = 'billing' and a.is_active where c.id = any(${ids([...sales, ...received])}::uuid[]) order by c.name, c.id`) add(r as never, "Sundry Debtors");
  for (const r of await sql`select v.id, v.name, v.gstin, coalesce(a.state_code, '') as state from vendors v left join addresses a on a.vendor_id = v.id and a.kind = 'billing' and a.is_active where v.id = any(${ids([...bills, ...paid])}::uuid[]) order by v.name, v.id`) add(r as never, "Sundry Creditors");
  for (const k of new Set(spent.map((e) => e.category as keyof typeof EXPENSE_CATEGORIES))) parties.push({ name: EXPENSE_CATEGORIES[k], group: "Indirect Expenses", gstin: null, state: "" });

  const vouchers: Voucher[] = [];
  const flip = (e: Voucher["entries"]) => e.map((x) => ({ ...x, amount: neg(x.amount) }));
  for (const d of sales) {
    const party = names.get(d.party)!, credit = d.document_type === "credit_note";
    const entries = [{ ledger: party, amount: d.total }, { ledger: "Sales", amount: neg(d.taxable) }, { ledger: "Output CGST", amount: neg(d.cgst) }, { ledger: "Output SGST", amount: neg(d.sgst) }, { ledger: "Output IGST", amount: neg(d.igst) }, { ledger: "Round Off", amount: neg(d.round_off) }];
    // Tally's own "Debit Note" is for purchases, so a debit note to a customer goes in as a sale.
    vouchers.push({ type: credit ? "Credit Note" : "Sales", number: d.number, date: d.date, party, reference: d.reference || d.against || "", narration: d.against ? `Against invoice ${d.against}` : "", entries: credit ? flip(entries) : entries });
  }
  for (const b of bills) {
    const party = names.get(b.party)!, back = b.document_type === "credit_note";
    const entries = [{ ledger: party, amount: neg(b.total) }, { ledger: "Purchases", amount: b.taxable }, { ledger: "Input CGST", amount: b.cgst }, { ledger: "Input SGST", amount: b.sgst }, { ledger: "Input IGST", amount: b.igst }, { ledger: "GST not claimed", amount: b.lost }, { ledger: "Round Off", amount: b.round_off },
      ...(b.reverse_charge ? [{ ledger: "Reverse Charge CGST", amount: neg(b.all_cgst) }, { ledger: "Reverse Charge SGST", amount: neg(b.all_sgst) }, { ledger: "Reverse Charge IGST", amount: neg(b.all_igst) }] : [])];
    vouchers.push({ type: back ? "Debit Note" : "Purchase", number: b.number, date: b.date, party, reference: b.number, narration: `Bill dated ${b.bill_date.split("-").reverse().join("-")}`, entries: back ? flip(entries) : entries });
  }
  const money = (mode: string) => (mode === "cash" ? "Cash" : BANK);
  const short = (id: string) => id.slice(0, 8).toUpperCase();
  for (const r of received) {
    const party = names.get(r.party)!;
    vouchers.push({ type: "Receipt", number: r.voucher_number ?? `R-${short(r.id)}`, date: r.date, party, reference: r.reference, narration: r.notes, entries: [{ ledger: money(r.mode), amount: r.amount }, { ledger: "TDS Receivable", amount: r.tds_amount }, { ledger: party, amount: neg(toAmount(new D(r.amount).plus(r.tds_amount))) }] });
  }
  for (const r of paid) {
    const party = names.get(r.party!)!;
    vouchers.push({ type: "Payment", number: `P-${short(r.id)}`, date: r.date, party, reference: r.reference, narration: r.notes, entries: [{ ledger: party, amount: toAmount(new D(r.amount).plus(r.tds_amount)) }, { ledger: money(r.mode), amount: neg(r.amount) }, { ledger: "TDS Payable", amount: neg(r.tds_amount) }] });
  }
  for (const r of spent) {
    const ledger = EXPENSE_CATEGORIES[r.category as keyof typeof EXPENSE_CATEGORIES];
    vouchers.push({ type: "Payment", number: `E-${short(r.id)}`, date: r.date, party: ledger, reference: r.reference, narration: [r.paid_to, r.description].filter(Boolean).join(": "), entries: [{ ledger, amount: r.amount }, { ledger: money(r.mode), amount: neg(r.amount) }] });
  }
  return { ...tallyFiles(c.name, parties, vouchers), count: vouchers.length };
}
