import "server-only";
import { forMonth } from "@/lib/gst/match";
import { addMonths, monthLabel } from "@/lib/gst/types";
import type { DocType } from "@/lib/sales/types";
import type { Sql } from "../db";
import { writeBook } from "../excel";
import { loadForPdf, renderPdf } from "../pdf/load";
import { voucherPdf, type PaymentRow } from "../pdf/voucher";
import type { Session } from "../session";
import { adminClient } from "../supabase";
import { zipName, zipStream } from "../zip";
import { load3b, loadGstr1, loadMatching, loadSales, type Period } from "./load";
import { gstr1Sheets, gstr3bSheets, matchSheet, purchaseRegister, salesRegister } from "./sheets";
import { loadTally } from "./tally";

const EXT: Record<string, string> = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" };

/** One month for the CA. The books are worked out at once; each PDF is made only when its turn comes. */
export async function caPack(s: Session, p: Period): Promise<ReadableStream<Uint8Array>> {
  const month = monthLabel(p.start);
  const x = await s.db(async (sql: Sql) => {
    const g1 = await loadGstr1(sql, p), g3 = await load3b(sql, p, null), m = await loadMatching(sql, p.gstinId, p.end);
    return {
      book: [salesRegister(await loadSales(sql, p)), await purchaseRegister(sql, p), ...gstr1Sheets(g1).map((y) => (y.name === "To check" ? { ...y, name: "GSTR-1 to check" } : y)), ...gstr3bSheets(g3).filter((y) => y.name !== "Typed figures" && y.name !== "To check"), matchSheet(forMonth(m.pairs, p.start, p.end), m.ims)],
      tally: await loadTally(sql, p),
      docs: await sql<{ id: string; type: DocType; number: string }[]>`select id, document_type as type, number from invoices where gstin_id = ${p.gstinId} and import_id is null and number is not null and document_date between ${p.start} and ${p.end}
        union all select id, document_type, number from credit_debit_notes where gstin_id = ${p.gstinId} and import_id is null and number is not null and document_date between ${p.start} and ${p.end}
        union all select id, document_type, number from delivery_challans where gstin_id = ${p.gstinId} and number is not null and document_date between ${p.start} and ${p.end} order by number`,
      vouchers: await sql<PaymentRow[]>`select * from payments_received where gstin_id = ${p.gstinId} and voucher is not null and received_on between ${p.start} and ${p.end} order by voucher_number`,
      files: await sql`select a.path, a.content_type, a.file_name, b.bill_number, b.vendor_snapshot->>'name' as vendor from attachments a join purchase_bills b on b.id = a.bill_id where b.gstin_id = ${p.gstinId} and b.status = 'approved' and b.tax_period = ${p.start} order by b.bill_date, a.created_at`,
      proofs: await sql`select a.path, a.content_type, f.return_type from attachments a join gst_filings f on f.id = a.filing_id where f.gstin_id = ${p.gstinId} and f.period_end >= ${p.end} and f.period_start <= ${p.start} and f.period_end < ${addMonths(p.start, 3)} order by a.created_at`,
    };
  });
  const stored = (path: string) => async () => {
    const { data, error } = await adminClient().storage.from("purchases").download(path);
    if (!data) throw error ?? new Error("missing");
    return Buffer.from(await data.arrayBuffer());
  };
  const used = new Set<string>();
  const unique = (folder: string, name: string, ext: string) => { const base = `${folder}/${zipName(name)}`; let n = base; for (let i = 2; used.has(`${n}.${ext}`.toLowerCase()); i++) n = `${base} (${i})`; used.add(`${n}.${ext}`.toLowerCase()); return `${n}.${ext}`; };
  const about = [`CA pack for ${p.gstin}, ${month}`, "", "Books.xlsx: sales and purchase registers, GSTR-1 and GSTR-3B working sheets, HSN summary, GSTR-2B matching.",
    "Sales: PDFs of invoices, notes, challans and receipt vouchers, cancelled ones too. Documents from before this app are only in Books.xlsx; their originals are where you made them.", "Purchases: the vendors' bills as uploaded.", "Returns: acknowledgements, once uploaded.",
    "Tally: import Tally-masters.xml first (Import, Masters), then Tally-vouchers.xml (Import, Transactions). Try it in a copy of the company first. Bank payments use one ledger called 'Bank (choose yours)'. Documents imported from old records are left out, because Tally has them already.",
    "", "These sheets are worked out for this month alone. With quarterly filing the return itself covers the quarter. Credit balances and figures typed into a return are not in them."].join("\r\n");
  return zipStream([
    { name: "Read me.txt", body: async () => about },
    { name: `Books ${p.start.slice(0, 7)}.xlsx`, body: () => writeBook(x.book) },
    { name: "Tally/Tally-masters.xml", body: async () => x.tally.masters }, { name: "Tally/Tally-vouchers.xml", body: async () => x.tally.vouchers },
    ...x.docs.map((d) => ({ name: unique("Sales", d.number, "pdf"), body: async () => { const found = await s.db((sql) => loadForPdf(sql, d.type, d.id)); if (!found) throw new Error("missing"); return renderPdf(found, "original"); } })),
    ...x.vouchers.map((v) => ({ name: unique("Sales", v.voucher_number!, "pdf"), body: () => voucherPdf(v) })),
    ...x.files.map((f) => ({ name: unique("Purchases", `${f.vendor} ${f.bill_number}`, EXT[f.content_type]), body: stored(f.path) })),
    ...x.proofs.map((f) => ({ name: unique("Returns", String(f.return_type).toUpperCase(), EXT[f.content_type]), body: stored(f.path) })),
  ], (name, e) => console.error("CA pack stopped", { kind: name.split("/")[0], error: (e as Error).name }));
}
