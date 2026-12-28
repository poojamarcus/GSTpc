import "server-only";
import { computePurchase, creditOf } from "@/lib/purchases/compute";
import type { BuyItem, BuyVendor, Credit, StoredFile } from "@/lib/purchases/types";
import type { PurchaseInput, PurchaseLineValues, PurchaseValues } from "@/lib/schemas/purchases";
import { fail, STALE, type ActionResult } from "../action";
import type { Sql } from "../db";
import { plain } from "../sales/documents";
import { loadGstins } from "../sales/lists";

const none = "00000000-0000-0000-0000-000000000000";
/** With ids: just those, active or not. Without: every vendor in use. */
export async function loadVendors(sql: Sql, ids?: string[]): Promise<BuyVendor[]> {
  const rows = await sql`select v.id, v.name, v.gstin, v.registration, v.credit_days, coalesce(left(v.gstin, 2), a.state_code, '') as state from vendors v
    left join addresses a on a.vendor_id = v.id and a.kind = 'billing' and a.is_active where ${ids ? sql`v.id = any(${ids}::uuid[])` : sql`v.is_active`} order by lower(v.name)`;
  return rows.map((v) => ({ id: v.id, name: v.name, gstin: v.gstin, registration: v.registration, creditDays: v.credit_days, stateCode: v.state }));
}
/** Solar EPC items are left out: a vendor bills goods and installation as separate lines. */
export async function loadBuyItems(sql: Sql, used: string[] = []): Promise<BuyItem[]> {
  const rows = await sql`select * from items where (is_active and kind <> 'solar_epc') or id = any(${used.length ? used : [none]}::uuid[]) order by lower(name)`;
  return rows.map((i) => ({ id: i.id, code: i.code, name: i.name, hsn: i.hsn, unit: i.unit, price: plain(i.purchase_price), taxCategoryId: i.tax_category_id, trackSerials: i.track_serials }));
}
export const loadUnits = async (sql: Sql) => Object.fromEntries((await sql`select code, name from units order by name`).map((u) => [u.code, u.name])) as Record<string, string>;

/** Works everything out again from the inputs; nothing calculated in the browser is accepted. */
export async function savePurchase(sql: Sql, d: PurchaseInput): Promise<ActionResult<{ id: string; version: string }>> {
  const id = d.id as string | null;
  const order = d.type === "order";
  if (d.type === "credit_note") {
    // The bill decides the vendor and kind of GST of its credit note.
    const against = id ? (await sql`select against_bill_id from purchase_bills where id = ${id}`)[0]?.against_bill_id : d.againstId;
    const [b] = against ? await sql`select * from purchase_bills where id = ${against as string} and document_type = 'bill'` : [];
    if (!b) return fail("Open the bill and add the credit note from there.");
    d = { ...d, againstId: b.id, vendorId: b.vendor_id, gstinId: b.gstin_id, interstate: b.interstate, reverseCharge: b.reverse_charge, orderId: null, receiptId: null, projectId: null };
  }
  const gstin = (await loadGstins(sql)).find((g) => g.id === d.gstinId);
  if (!gstin) return fail("Choose your GSTIN.", { gstinId: "Choose your GSTIN." });
  const [vendor] = await loadVendors(sql, [d.vendorId]);
  if (!vendor) return fail("Choose a vendor.", { vendorId: "Choose a vendor." });
  const { result: r, problems } = computePurchase(d, vendor, gstin.stateCode);
  if (Object.keys(problems).length) return fail("Please correct the highlighted fields.", problems);

  const table = order ? "purchase_orders" : "purchase_bills";
  const row: Record<string, string | boolean | null> = {
    gstin_id: d.gstinId, vendor_id: d.vendorId, project_id: d.projectId as string | null, interstate: d.interstate, notes: d.notes, taxable: r.taxable, cgst: r.cgst, sgst: r.sgst, igst: r.igst, total: r.total,
    ...(order ? { document_date: d.documentDate, expected_date: d.dueDate as string | null, delivery_address: d.deliveryAddress, vendor_reference: d.vendorReference, terms: d.terms }
      : { document_type: d.type, bill_number: d.number, bill_date: d.documentDate, received_on: d.receivedOn, due_date: d.type === "bill" ? (d.dueDate as string | null) : null, purchase_order_id: d.orderId as string | null,
          receipt_id: d.receiptId as string | null, against_bill_id: d.type === "credit_note" ? (d.againstId as string) : null, reverse_charge: d.reverseCharge, round_off: r.roundOff }),
  };
  const [saved] = id
    ? await sql`update ${sql(table)} set ${sql(row)} where id = ${id} and status = 'draft' and updated_at::text = ${d.version} returning id, updated_at::text as version`
    : await sql`insert into ${sql(table)} ${sql(row)} returning id, updated_at::text as version`;
  if (!saved) return fail(STALE);
  const lines = order ? "purchase_order_lines" : "purchase_bill_lines";
  if (id) await sql`delete from ${sql(lines)} where document_id = ${id}`;
  const rows = d.lines.map((l, i) => ({ document_id: saved.id as string, position: i + 1, item_id: l.itemId as string | null, name: l.name, description: l.description, hsn: l.hsn, unit: l.unit, quantity: l.quantity, unit_price: l.unitPrice,
    discount_percent: l.discountPercent, rate: l.rate, ...r.lines[i], ...(order ? {} : { credit: creditOf(l.credit, l.rate, d.reverseCharge) }) }));
  await sql`insert into ${sql(lines)} ${sql(rows)}`;
  if (!order) {
    await sql`update attachments set bill_id = null where bill_id = ${saved.id} and not (id = any(${d.files}::uuid[]))`;
    if (d.files.length) await sql`update attachments set bill_id = ${saved.id} where id = any(${d.files}::uuid[]) and bill_id is null and expense_id is null and filing_id is null`;
  }
  return { ok: true, data: { id: saved.id, version: saved.version } };
}

export type PurchaseLineRow = { id: string; item_id: string | null; name: string; description: string; hsn: string; unit: string; quantity: string; unit_price: string; discount_percent: string; rate: string; taxable: string; cgst: string; sgst: string; igst: string; credit?: Credit };
export const lineValues = (l: PurchaseLineRow): PurchaseLineValues => ({ itemId: l.item_id ?? "", name: l.name, description: l.description, hsn: l.hsn, unit: l.unit, quantity: plain(l.quantity), unitPrice: plain(l.unit_price),
  discountPercent: plain(l.discount_percent), rate: plain(l.rate), credit: l.credit ?? "eligible" });
export const loadLines = async (sql: Sql, kind: "order" | "bill", id: string) => [...(await sql<PurchaseLineRow[]>`select * from ${sql(`purchase_${kind}_lines`)} where document_id = ${id} order by position`)];

export async function loadFiles(sql: Sql, owner: "bill_id" | "expense_id", id: string): Promise<StoredFile[]> {
  return (await sql`select id, file_name, content_type from attachments where ${sql(owner)} = ${id} order by created_at`).map((f) => ({ id: f.id, name: f.file_name, type: f.content_type }));
}

export async function loadPurchase(sql: Sql, kind: "order" | "bill", id: string): Promise<PurchaseValues | null> {
  const [d] = kind === "order" ? await sql`select *, updated_at::text as version from purchase_orders where id = ${id}` : await sql`select *, updated_at::text as version from purchase_bills where id = ${id}`;
  if (!d) return null;
  const order = kind === "order";
  return {
    id: d.id, version: d.version, type: order ? "order" : d.document_type, gstinId: d.gstin_id, vendorId: d.vendor_id, number: d.bill_number ?? "", documentDate: order ? d.document_date : d.bill_date,
    receivedOn: order ? d.document_date : d.received_on, dueDate: (order ? d.expected_date : d.due_date) ?? "", orderId: d.purchase_order_id ?? "", receiptId: d.receipt_id ?? "", againstId: d.against_bill_id ?? "", projectId: d.project_id ?? "",
    deliveryAddress: d.delivery_address ?? "", vendorReference: d.vendor_reference ?? "", interstate: d.interstate, reverseCharge: d.reverse_charge ?? false, notes: d.notes, terms: d.terms ?? "",
    cgst: order || d.interstate ? "" : d.cgst, igst: order || !d.interstate ? "" : d.igst, total: order ? "" : d.total,
    files: order ? [] : (await loadFiles(sql, "bill_id", id)).map((f) => f.id), lines: (await loadLines(sql, kind, id)).map(lineValues),
  };
}
