import "server-only";
import { computeDraft, supplyOf } from "@/lib/sales/compute";
import { DOCS, LINES, type DocTable, type DocType } from "@/lib/sales/types";
import { draftSchema, type DraftInput, type DraftValues } from "@/lib/schemas/sales";
import { todayInIndia } from "@/lib/tax/dates";
import { check, fail, STALE, type ActionResult } from "../action";
import type { Sql } from "../db";
import { byId, loadCategories, loadCustomers, loadGstins, loadItems } from "./lists";

export type Links = { quotation_id?: string; challan_id?: string; invoice_id?: string };
type Saved = ActionResult<{ id: string; version: string; type: DocType }>;

/** Works everything out again from the inputs; nothing calculated in the browser is accepted. */
export async function saveDraft(sql: Sql, d: DraftInput, links: Links = {}): Promise<Saved> {
  const { table } = DOCS[d.type];
  const id = d.id as string | null;
  let invoice: Record<string, string & boolean> | undefined;
  if (table === "credit_debit_notes") {
    // The invoice decides the customer, place of supply and rate date of its notes.
    const invoiceId = id ? (await sql`select invoice_id from credit_debit_notes where id = ${id}`)[0]?.invoice_id : links.invoice_id;
    [invoice] = invoiceId ? await sql`select * from invoices where id = ${invoiceId}` : [];
    if (!invoice) return fail("Open the invoice and create the note from there.");
    d = { ...d, customerId: invoice.customer_id, gstinId: invoice.gstin_id, underLut: invoice.under_lut, lutReference: invoice.lut_reference, reverseCharge: invoice.reverse_charge, returnToStock: d.type === "credit_note" && d.returnToStock };
  }
  const gstin = (await loadGstins(sql)).find((g) => g.id === d.gstinId);
  if (!gstin) return fail("Choose your GSTIN.", { gstinId: "Choose your GSTIN." });
  const [customer] = await loadCustomers(sql, [d.customerId]);
  const items = byId(await loadItems(sql, d.lines.map((l) => l.itemId), false));
  const c = computeDraft(d, { supplierState: gstin.stateCode, customer, items, categories: byId(await loadCategories(sql)), rateDate: invoice?.document_date, fixedPlace: invoice?.place_of_supply });
  if (Object.keys(c.problems).length || !c.result) return fail("Please correct the highlighted fields.", c.problems);
  const r = c.result;
  // Exempt items need a bill of supply instead of a tax invoice.
  const type: DocType = table === "invoices" ? (c.allExempt ? "bill_of_supply" : "tax_invoice") : d.type;

  const row: Record<string, string | boolean | null> = {
    document_type: type, gstin_id: d.gstinId, customer_id: d.customerId, document_date: d.documentDate, due_date: d.dueDate as string | null,
    billing_address_id: customer.addresses.find((a) => a.kind === "billing")!.id, shipping_address_id: d.shippingAddressId as string | null,
    supply: supplyOf(customer.registration), under_lut: d.underLut, lut_reference: d.underLut ? d.lutReference : "", reverse_charge: d.reverseCharge,
    place_of_supply: c.place!, place_reason: c.place === c.suggested!.state ? "" : invoice ? "As on the invoice" : d.placeReason,
    customer_reference: d.customerReference, customer_reference_date: d.customerReferenceDate as string | null, notes: d.notes, terms: d.terms,
    invoice_discount: d.invoiceDiscount, freight: d.freight, round_to_rupee: d.roundToRupee,
    taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst, round_off: r.roundOff, total: r.total, ...links, ...(table === "credit_debit_notes" ? {} : { project_id: d.projectId as string | null }),
    ...(table === "credit_debit_notes" ? { reason: d.noteReason, return_to_stock: d.returnToStock } : {}),
    ...(table === "delivery_challans" ? { purpose: d.purpose, vehicle_number: d.vehicleNumber } : {}),
  };
  const [saved] = id
    ? await sql`update ${sql(table)} set ${sql(row)} where id = ${id} and status = 'draft' and updated_at::text = ${d.version} returning id, updated_at::text as version`
    : await sql`insert into ${sql(table)} ${sql(row)} returning id, updated_at::text as version`;
  if (!saved) return fail(STALE);
  if (id) await sql`delete from ${sql(LINES[table])} where document_id = ${id}`;
  for (const [i, l] of d.lines.entries()) {
    const item = items.get(l.itemId)!;
    const x = r.lines[i];
    await sql`insert into ${sql(LINES[table])} (document_id, position, item_id, name, description, kind, hsn, service_hsn, unit, tax_category_id, quantity, unit_price, discount_percent, serials,
        gross, discount, invoice_discount, freight, taxable, tax, parts)
      values (${saved.id}, ${i + 1}, ${item.id}, ${item.name}, ${l.description}, ${item.kind}, ${item.hsn}, ${item.serviceHsn}, ${item.unit}, ${item.taxCategoryId}, ${l.quantity}, ${l.unitPrice}, ${l.discountPercent},
        ${item.trackSerials ? l.serials : []}::text[], ${x.gross}, ${x.discount}, ${x.invoiceDiscount}, ${x.freight}, ${x.taxable}, ${x.tax}, ${sql.json(x.parts)})`;
  }
  return { ok: true, data: { id: saved.id, version: saved.version, type } };
}

export async function issueDraft(sql: Sql, type: DocType, id: string, version: string): Promise<string> {
  // Worked out once more, because prices, rates or the customer may have changed since the draft was saved.
  const values = await loadDraft(sql, DOCS[type].table, id);
  let v = version;
  if (values && values.version === version) {
    const { data, problem } = check(draftSchema, values);
    const saved = problem ?? (await saveDraft(sql, data));
    if (!saved.ok) throw Object.assign(new Error(`${saved.error} ${Object.values(saved.fields ?? {}).join(" ")}`.trim()), { code: "P0001" });
    v = saved.data!.version;
    type = saved.data!.type;
  }
  return (await sql`select app.issue_document(${type}, ${id}, ${v}) as n`)[0].n;
}

export type DocRow = {
  id: string; document_type: DocType; status: "draft" | "issued" | "cancelled"; number: string | null; document_date: string; due_date: string | null; customer_id: string; gstin_id: string; project_id?: string | null;
  billing_address_id: string; shipping_address_id: string | null; supply: "domestic" | "sez" | "export"; under_lut: boolean; lut_reference: string; reverse_charge: boolean; place_of_supply: string; place_reason: string;
  customer_reference: string; customer_reference_date: string | null; notes: string; terms: string; invoice_discount: string; freight: string; round_to_rupee: boolean;
  taxable: string; cgst: string; sgst: string; igst: string; round_off: string; total: string; snapshot: Snapshot | null; cancel_reason: string | null; version: string;
  import_id?: string | null; settled_before?: string; withdrawn?: boolean; quotation_id?: string | null; challan_id?: string | null; invoice_id?: string; reason?: string; return_to_stock?: boolean; purpose?: string; vehicle_number?: string;
};
export type PostalAddress = { label?: string; line1: string; line2: string; city: string; state_code: string; pincode: string; country: string };
export type Snapshot = {
  seller: { legal_name: string; trade_name: string | null; cin: string | null; email: string | null; phone: string | null; logo_path: string | null; signature_path: string | null; gstin: string; state_code: string; line1: string; line2: string | null; city: string; pincode: string };
  buyer: { name: string; gstin: string | null; pan: string | null; registration: string }; billing: PostalAddress; shipping: PostalAddress | null;
  bank: { account_name: string; bank_name: string; branch: string | null; account_number: string; ifsc: string } | null; upi_id: string | null; invoice?: { number: string; date: string };
};
export type LineRow = {
  id: string; position: number; item_id: string; name: string; description: string; kind: string; hsn: string; service_hsn: string | null; unit: string; quantity: string; unit_price: string; discount_percent: string; serials: string[];
  gross: string; discount: string; invoice_discount: string; freight: string; taxable: string; tax: string; parts: { nature: string; hsn?: string; taxable: string; rate: string; cgst: string; sgst: string; igst: string }[];
};

export async function loadDocument(sql: Sql, table: DocTable, id: string): Promise<{ doc: DocRow; lines: LineRow[] } | null> {
  const [doc] = await sql<DocRow[]>`select *, updated_at::text as version from ${sql(table)} where id = ${id}`;
  if (!doc) return null;
  return { doc, lines: [...(await sql<LineRow[]>`select * from ${sql(LINES[table])} where document_id = ${id} order by position`)] };
}
/** "12.500" -> "12.5" */
export const plain = (n: string) => (n.includes(".") ? n.replace(/\.?0+$/, "") : n);

export async function loadDraft(sql: Sql, table: DocTable, id: string): Promise<DraftValues | null> {
  const found = await loadDocument(sql, table, id);
  if (!found) return null;
  const { doc: d, lines } = found;
  return {
    id: d.id, version: d.version, type: d.document_type, gstinId: d.gstin_id, customerId: d.customer_id, documentDate: d.document_date, dueDate: d.due_date ?? "", shippingAddressId: d.shipping_address_id ?? "", projectId: d.project_id ?? "",
    placeOfSupply: d.place_reason ? d.place_of_supply : "", placeReason: d.place_reason, underLut: d.under_lut, lutReference: d.lut_reference, reverseCharge: d.reverse_charge,
    customerReference: d.customer_reference, customerReferenceDate: d.customer_reference_date ?? "", notes: d.notes, terms: d.terms, invoiceDiscount: plain(d.invoice_discount), freight: plain(d.freight), roundToRupee: d.round_to_rupee,
    noteReason: d.reason ?? "return", returnToStock: d.return_to_stock ?? false, purpose: d.purpose ?? "supply", vehicleNumber: d.vehicle_number ?? "",
    lines: lines.map((l) => ({ itemId: l.item_id, description: l.description, quantity: plain(l.quantity), unitPrice: plain(l.unit_price), discountPercent: plain(l.discount_percent), serials: l.serials.join("\n") })),
  };
}

/** Conversion and duplication: a new draft with the same contents and today's date. */
export async function copyAs(sql: Sql, from: DocType, id: string, to: DocType): Promise<Saved> {
  const source = await loadDraft(sql, DOCS[from].table, id);
  if (!source) return fail("The document was not found.");
  const same = DOCS[from].table === DOCS[to].table && from !== "quotation";
  const today = todayInIndia();
  const [company] = await sql`select invoice_terms from company`;
  const note = DOCS[to].table === "credit_debit_notes";
  const days = DOCS[to].table === "invoices" ? (await loadCustomers(sql, [source.customerId]))[0]?.creditDays ?? 0 : null;
  const items = byId(await loadItems(sql, source.lines.map((l) => l.itemId), false));
  const lines = source.lines.filter((l) => to !== "delivery_challan" || items.get(l.itemId)?.kind === "goods").map((l) => ({ ...l, serials: same ? "" : l.serials }));
  if (!lines.length) return fail("This has no goods to deliver, so it needs no challan.");
  const values: DraftValues = {
    ...source, id: "", version: "", type: to, documentDate: today, lines,
    dueDate: days === null ? "" : new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10),
    terms: DOCS[to].table === "invoices" ? company.invoice_terms : note ? "" : source.terms,
    returnToStock: false, noteReason: to === "debit_note" ? "price_change" : "return",
  };
  const { data, problem } = check(draftSchema, values);
  if (problem) return fail(`This could not be copied. ${Object.values(!problem.ok ? problem.fields ?? {} : {}).join(" ")}`);
  const links: Links = note ? { invoice_id: id } : same || to === from ? {} : from === "delivery_challan" ? { challan_id: id } : { quotation_id: id };
  return saveDraft(sql, data, links);
}
