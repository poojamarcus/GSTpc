import "server-only";
import { buildEinvoice, type Einvoice } from "@/lib/gov/einvoice";
import { buildEway, type EwayBill } from "@/lib/gov/eway";
import type { Built } from "@/lib/gov/portal";
import type { EwayRow } from "@/lib/gov/types";
import { DOCS, type DocType } from "@/lib/sales/types";
import type { Sql } from "../db";
import { loadDocument } from "../sales/documents";

export const onHoldChanges = async (sql: Sql) => (await sql`select value from settings where key = 'eway_ship_to_and_closure'`)[0]?.value === true;
export async function loadEway(sql: Sql, id: string): Promise<EwayRow | null> {
  return (await sql<EwayRow[]>`select * from eway_bills where id = ${id}`)[0] ?? null;
}
const MISSING = { ok: false as const, problems: ["The document was not found."] };
export async function ewayOf(sql: Sql, e: EwayRow): Promise<Built<EwayBill>> {
  const found = await loadDocument(sql, e.invoice_id ? "invoices" : "delivery_challans", (e.invoice_id ?? e.challan_id)!);
  if (!found?.doc.snapshot) return MISSING;
  return buildEway({ ...found, snapshot: found.doc.snapshot }, e, await onHoldChanges(sql));
}
export async function einvoiceOf(sql: Sql, type: DocType, id: string): Promise<Built<Einvoice>> {
  const found = await loadDocument(sql, DOCS[type].table, id);
  if (!found?.doc.snapshot || found.doc.status !== "issued" || found.doc.document_type !== type) return MISSING;
  return buildEinvoice({ ...found, snapshot: found.doc.snapshot });
}
/** Issued documents that need an IRN and have none. */
/** Goods on the move above the limit, recent enough to still get an e-way bill. */
export const ewayNeeded = (sql: Sql) => sql`from eway_movements where required and eway_id is null and document_date >= app.today() - (select value::int from compliance_limits where code = 'eway_document_age' and app.today() between effective_from and coalesce(effective_to, 'infinity'))`;
/** In force, but ending within a day or just ended. */
export const ewayExpiring = (sql: Sql) => sql`status = 'active' and valid_until between now() - interval '1 day' and now() + interval '1 day'`;
export const pendingIrn = (sql: Sql) => sql<{ id: string; document_type: DocType; number: string; document_date: string; customer: string; total: string; age: number }[]>`
  select x.id, x.document_type, x.number, x.document_date, x.snapshot->'buyer'->>'name' as customer, x.total, app.today() - x.document_date as age
    from (select id, document_type, number, document_date, snapshot, total from invoices where status = 'issued'
          union all select id, document_type, number, document_date, snapshot, total from credit_debit_notes where status = 'issued') x
   where app.irn_applies(x.document_type, x.snapshot) and not exists (select from einvoice_records r where x.id in (r.invoice_id, r.note_id))
   order by x.document_date, x.number limit 500`;
