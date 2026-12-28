import "server-only";
import type { EinvoiceRow, EwayRow } from "@/lib/gov/types";
import { DOCS, einvoiceApplies, type DocType } from "@/lib/sales/types";
import type { Sql } from "../db";
import { loadDocument, type Snapshot } from "../sales/documents";
import { documentPdf, type Copy } from "./document";

/** Everything the PDF of one document needs, or null when this person cannot see it. */
export async function loadForPdf(sql: Sql, type: DocType, id: string) {
  const d = await loadDocument(sql, DOCS[type].table, id);
  // An old invoice was printed elsewhere. A PDF from here would look like the original without being it.
  if (!d || d.doc.document_type !== type || d.doc.import_id) return null;
  const [balance] = DOCS[type].table === "invoices" ? await sql`select balance from invoice_balances where id = ${id}` : [];
  // A draft has no saved copy yet, so its preview uses today's details, without the bank account.
  const snapshot = d.doc.snapshot ?? ((await sql`select app.draft_snapshot(${type}, ${id}) as s`)[0].s as Snapshot);
  const [company] = await sql`select turnover_band from company`;
  const [irn] = await sql<EinvoiceRow[]>`select * from einvoice_records where ${id} in (invoice_id, note_id) and status = 'active'`;
  const [eway] = await sql<EwayRow[]>`select * from eway_bills where ${id} in (invoice_id, challan_id) and status in ('active', 'closed')`;
  return { ...d, snapshot, balance: (balance?.balance ?? "0") as string, irn, eway, needsIrn: !irn && d.doc.status !== "cancelled" && einvoiceApplies(company.turnover_band, d.doc.document_type, snapshot.buyer) };
}
type Loaded = NonNullable<Awaited<ReturnType<typeof loadForPdf>>>;
export const renderPdf = (x: Loaded, copy: Copy) => documentPdf(x.doc, x.lines, x.snapshot, { copy, balance: x.balance, needsIrn: x.needsIrn, irn: x.irn, eway: x.eway });
