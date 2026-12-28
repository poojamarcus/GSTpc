import { z } from "zod";
import type { EinvoiceRow, EwayRow } from "@/lib/gov/types";
import { ROLES } from "@/lib/roles";
import { DOCS, einvoiceApplies, type DocType } from "@/lib/sales/types";
import { documentPdf, type Copy } from "@/server/pdf/document";
import { notFound, pdf, routeSession } from "@/server/route";
import { loadDocument, type Snapshot } from "@/server/sales/documents";

/** Row Level Security decides who can read the document; anything else is "not found". */
export async function GET(request: Request, { params }: RouteContext<"/files/documents/[type]/[id]">) {
  const { type, id } = await params;
  const s = await routeSession(ROLES);
  if (!s || !Object.hasOwn(DOCS, type) || !z.uuid().safeParse(id).success) return notFound();
  const wanted = new URL(request.url).searchParams.get("copy");
  const copy = (["original", "duplicate", "triplicate", "all"].includes(wanted ?? "") ? wanted : "original") as Copy;
  const found = await s.db(async (sql) => {
    const d = await loadDocument(sql, DOCS[type as DocType].table, id);
    if (!d || d.doc.document_type !== type) return null;
    const [balance] = DOCS[type as DocType].table === "invoices" ? await sql`select balance from invoice_balances where id = ${id}` : [];
    // A draft has no saved copy yet, so its preview uses today's details, without the bank account.
    const snapshot = d.doc.snapshot ?? ((await sql`select app.draft_snapshot(${type}, ${id}) as s`)[0].s as Snapshot);
    const [company] = await sql`select turnover_band from company`;
    const [irn] = await sql<EinvoiceRow[]>`select * from einvoice_records where ${id} in (invoice_id, note_id) and status = 'active'`;
    const [eway] = await sql<EwayRow[]>`select * from eway_bills where ${id} in (invoice_id, challan_id) and status in ('active', 'closed')`;
    return { ...d, snapshot, balance, irn, eway, needsIrn: !irn && d.doc.status !== "cancelled" && einvoiceApplies(company.turnover_band, d.doc.document_type, snapshot.buyer) };
  });
  if (!found) return notFound();
  const body = await documentPdf(found.doc, found.lines, found.snapshot, { copy, balance: found.balance?.balance ?? "0", needsIrn: found.needsIrn, irn: found.irn, eway: found.eway });
  return pdf(body, `${found.doc.number ?? `draft-${type}`}.pdf`);
}
