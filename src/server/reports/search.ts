import "server-only";
import { canOpen, type Role } from "@/lib/roles";
import { DOCS, type DocType } from "@/lib/sales/types";
import type { Sql } from "../db";

export type Hit = { id: string; href: string; title: string; detail: string; date: string | null };
export type Hits = { name: string; rows: Hit[] }[];
const MOST = 20;
/** Looks everywhere this person may look. Each table applies its own access rules as well. */
export async function searchAll(sql: Sql, q: string, role: Role): Promise<Hits> {
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`, out: Hits = [];
  const add = (name: string, rows: readonly Record<string, string | null>[], href: (r: Record<string, string | null>) => string, detail: (r: Record<string, string | null>) => (string | null | undefined | false)[]) => { if (rows.length) out.push({ name, rows: rows.map((r) => ({ id: r.id!, href: href(r), title: r.title ?? "Draft", detail: detail(r).filter(Boolean).join(", "), date: r.on ?? null })) }); };
  const doc = (r: Record<string, string | null>) => `/${DOCS[r.document_type as DocType].section}/${r.id}`, about = (r: Record<string, string | null>) => [DOCS[r.document_type as DocType].title, r.party, r.status === "cancelled" && "cancelled"];
  if (canOpen(role, "/invoices")) add("Sales documents", await sql`select * from (
      select id, document_type, number as title, document_date as on, status, (select name from customers where id = customer_id) as party, customer_reference as ref, snapshot->'buyer'->>'gstin' as gstin from invoices
      union all select id, document_type, number, document_date, status, (select name from customers where id = customer_id), customer_reference, snapshot->'buyer'->>'gstin' from quotations
      union all select id, document_type, number, document_date, status, (select name from customers where id = customer_id), customer_reference, snapshot->'buyer'->>'gstin' from credit_debit_notes) x
    where title ilike ${like} or party ilike ${like} or ref ilike ${like} or gstin ilike ${like} order by (title = ${q}) desc nulls last, x.on desc limit ${MOST}`, doc, about);
  add("Delivery challans", await sql`select d.id, d.document_type, d.number as title, d.document_date as on, d.status, c.name as party from delivery_challans d join customers c on c.id = d.customer_id where d.number ilike ${like} or c.name ilike ${like} or d.vehicle_number ilike ${like} order by d.document_date desc limit ${MOST}`, doc, about);
  add("Projects", await sql`select p.id, p.name as title, c.name as party, p.status from projects p join customers c on c.id = p.customer_id where p.name ilike ${like} or c.name ilike ${like} order by p.status desc, lower(p.name) limit ${MOST}`, (r) => `/projects/${r.id}`, (r) => [r.party, r.status === "closed" && "finished"]);
  add("Customers", await sql`select id, name as title, gstin, (select string_agg(phone, ', ') from contacts where customer_id = customers.id and phone <> '') as phone from customers where name ilike ${like} or gstin ilike ${like} or pan ilike ${like}
    or exists (select from contacts where customer_id = customers.id and (phone ilike ${like} or name ilike ${like} or email ilike ${like})) order by is_active desc, lower(name) limit ${MOST}`, (r) => `/customers/${r.id}`, (r) => [r.gstin, r.phone]);
  if (canOpen(role, "/vendors")) add("Vendors", await sql`select id, name as title, gstin from vendors where name ilike ${like} or gstin ilike ${like} or pan ilike ${like} order by is_active desc, lower(name) limit ${MOST}`, (r) => `/vendors/${r.id}`, (r) => [r.gstin]);
  add("Items", await sql`select id, name as title, code, hsn from items where name ilike ${like} or code ilike ${like} or hsn like ${like} order by is_active desc, lower(name) limit ${MOST}`, (r) => `/items/${r.id}`, (r) => [r.code, `HSN or SAC ${r.hsn}`]);
  add("Serial numbers", await sql`select n.id, n.serial as title, i.name as item, c.name as party from serial_numbers n join items i on i.id = n.item_id left join customers c on c.id = n.customer_id where n.serial ilike ${like} order by (n.serial = upper(${q})) desc, n.serial limit ${MOST}`, (r) => `/serials?q=${encodeURIComponent(r.title!)}`, (r) => [r.item, r.party ? `with ${r.party}` : "in stock"]);
  if (canOpen(role, "/bills")) add("Vendor bills", await sql`select b.id, b.bill_number as title, b.bill_date as on, v.name as party, b.status from purchase_bills b join vendors v on v.id = b.vendor_id where b.bill_number ilike ${like} or v.name ilike ${like} or v.gstin ilike ${like} or b.normalised_number = app.normalise_bill(${q}) order by b.bill_date desc limit ${MOST}`, (r) => `/bills/${r.id}`, (r) => [r.party, r.status !== "approved" && r.status]);
  if (canOpen(role, "/orders")) {
    add("Purchase orders", await sql`select o.id, o.number as title, o.document_date as on, v.name as party from purchase_orders o join vendors v on v.id = o.vendor_id where o.number ilike ${like} or v.name ilike ${like} or o.vendor_reference ilike ${like} order by o.document_date desc limit ${MOST}`, (r) => `/orders/${r.id}`, (r) => [r.party]);
    add("Goods receipts", await sql`select g.id, g.number as title, g.received_on as on, v.name as party, g.status from goods_receipts g join vendors v on v.id = g.vendor_id where g.number ilike ${like} or v.name ilike ${like} or g.vendor_challan ilike ${like} order by g.received_on desc limit ${MOST}`, (r) => `/receipts/${r.id}`, (r) => [r.party, r.status === "cancelled" && "cancelled"]);
  }
  if (canOpen(role, "/payments")) add("Payments received", await sql`select p.id, coalesce(p.voucher_number, nullif(p.reference, ''), 'Payment') as title, p.received_on as on, c.name as party from payments_received p join customers c on c.id = p.customer_id where p.reference ilike ${like} or p.voucher_number ilike ${like} order by p.received_on desc limit ${MOST}`, (r) => `/payments/${r.id}`, (r) => [r.party]);
  if (canOpen(role, "/vendor-payments")) add("Vendor payments", await sql`select p.id, p.reference as title, p.paid_on as on, v.name as party from payments_made p join vendors v on v.id = p.vendor_id where p.reference ilike ${like} order by p.paid_on desc limit ${MOST}`, (r) => `/vendor-payments/${r.id}`, (r) => [r.party]);
  if (canOpen(role, "/expenses")) add("Expenses", await sql`select id, paid_to as title, description, spent_on as on from expenses where paid_to ilike ${like} or description ilike ${like} or reference ilike ${like} order by spent_on desc limit ${MOST}`, (r) => `/expenses/${r.id}`, (r) => [r.description]);
  add("E-way bills", await sql`select id, number as title, vehicle_number as vehicle, generated_at::date as on from eway_bills where number ilike ${like} or vehicle_number ilike ${like} order by created_at desc limit ${MOST}`, (r) => `/eway-bills/${r.id}`, (r) => [r.vehicle]);
  return out;
}
