import Link from "next/link";
import { Message } from "@/components/ui/message";
import { buttonLink, Card } from "@/components/ui/page";
import { formatDateTime } from "@/lib/dates";
import { forInput, timeLeft } from "@/lib/gov/time";
import { SENT_HOW, TEST_MARK, type EinvoiceRow, type EwayRow } from "@/lib/gov/types";
import { canEdit, type Role } from "@/lib/roles";
import { DOCS } from "@/lib/sales/types";
import { formatINR } from "@/lib/tax/money";
import type { Sql } from "@/server/db";
import { usesProvider } from "@/server/gov/load";
import type { DocRow } from "@/server/sales/documents";
import { CancelIrn, ImportForm, RecordIrn, RegisterIrn, SentForm } from "./controls";

const dmy = (iso: string) => iso.split("-").reverse().join("-");
const outline = `${buttonLink} w-full justify-center border border-line bg-card hover:border-brand`;

/** What the government side knows about an issued document. */
export async function loadGov(sql: Sql, doc: DocRow) {
  const table = DOCS[doc.document_type].table;
  const goods = table === "invoices" || table === "delivery_challans", irns = table === "invoices" || table === "credit_debit_notes";
  if (doc.status === "draft" || (!goods && !irns)) return null;
  const [move] = goods && doc.status === "issued" ? await sql`select value, limit_amount, required, purpose, eway_id from eway_movements where id = ${doc.id}` : [];
  const [eway] = goods ? await sql<EwayRow[]>`select * from eway_bills where ${doc.id} in (invoice_id, challan_id) and status <> 'cancelled'` : [];
  const [irn] = irns ? await sql<EinvoiceRow[]>`select * from einvoice_records where ${doc.id} in (invoice_id, note_id)` : [];
  const [applies] = irns ? await sql`select app.irn_applies(${doc.document_type}, ${sql.json(doc.snapshot as never)}) as yes, (select turnover_band from company) as band, app.limit_on('einvoice_report', ${doc.document_date}) as days, app.limit_on('einvoice_cancel', app.today()) as hours, app.today() - ${doc.document_date}::date as age` : [];
  const sent = irns ? [...(await sql`select id, sent_on, how from document_sends where document_id = ${doc.id} order by created_at`)] : [];
  return { move, eway, irn, applies, sent };
}
export type Gov = NonNullable<Awaited<ReturnType<typeof loadGov>>>;
export const lacksIrn = (g: Gov | null) => !!g?.applies?.yes && g.irn?.status !== "active";

/** Warnings above the document: goods must not leave, or the invoice must not be sent. */
export function GovWarnings({ gov, doc, role }: { gov: Gov; doc: DocRow; role: Role }) {
  if (doc.status !== "issued") return null;
  const { move, eway, irn, applies } = gov;
  const left = applies ? applies.days - applies.age : 0;
  return (
    <div className="space-y-3 [&:not(:empty)]:mb-4">
      {(irn?.is_test || eway?.is_test) && <Message tone="error"><strong className="text-lg">{TEST_MARK}</strong></Message>}
      {lacksIrn(gov) && <Message tone="error">{irn ? "The IRN of this document is cancelled. Cancel the document here too." : <>E-invoicing applies, so this is not a valid invoice until it has an IRN from the government portal. Do not send it to the customer.
        {applies!.band === "above_10cr" && ` ${left < 0 ? `The ${applies!.days} days to register it have passed. Ask your CA.` : `${left} ${left === 1 ? "day" : "days"} left to register it.`}`}</>}</Message>}
      {move?.required && (!eway || eway.status === "prepared") && <Message tone="error">Do not send the goods yet. {move.purpose === "job_work" && Number(move.value) <= Number(move.limit_amount) ? "Goods sent to another state for job work need an e-way bill at any value." : `They are worth Rs ${formatINR(move.value)} with tax, above the limit of Rs ${formatINR(move.limit_amount)}, and no e-way bill is recorded.`}
        {!eway && !canEdit(role, "eway") && " Ask the accountant or founder to make it."}</Message>}
    </div>
  );
}

export function GovCards({ gov, doc, role }: { gov: Gov; doc: DocRow; role: Role }) {
  const { move, eway, irn, applies, sent } = gov;
  const table = DOCS[doc.document_type].table, now = new Date();
  const ewayEditor = canEdit(role, "eway") && (role !== "store" || table === "delivery_challans"), office = canEdit(role, "einvoice");
  const issued = doc.status === "issued", target = { type: doc.document_type, id: doc.id };
  const canCancelIrn = irn?.status === "active" && +now <= +irn.ack_at + (applies?.hours ?? 24) * 3_600_000;
  return (
    <>
      {(eway || move) && <Card title="E-way bill">
        {eway ? <><p className="font-medium">{eway.number ?? (eway.status === "not_needed" ? "Not needed" : "Prepared, no number yet")}</p>
          <p className="mb-3 text-sm text-muted">{eway.status === "active" ? (eway.valid_until ? `Valid until ${formatDateTime(eway.valid_until)}. ${timeLeft(eway.valid_until, now)}.` : "Not valid yet: add the vehicle.") : eway.reason}</p>
          <Link href={`/eway-bills/${eway.id}`} className={outline}>Open e-way bill</Link></>
          : <><p className="mb-3 text-sm text-muted">{move!.required ? "Needed before the goods leave." : `Not needed: the goods are within the limit of Rs ${formatINR(move!.limit_amount)}.`}</p>
            {ewayEditor && <Link href={`/eway-bills/new?from=${table}&id=${doc.id}`} className={outline}>Prepare e-way bill</Link>}</>}
      </Card>}
      {(irn || (issued && applies?.yes)) && <Card title="E-invoice">
        {irn ? <div className="space-y-3 text-sm"><p className="font-medium">{irn.status === "active" ? "Registered" : "IRN cancelled"}</p>
          <dl className="space-y-2"><div><dt className="text-muted">IRN</dt><dd className="break-all">{irn.irn}</dd></div><div><dt className="text-muted">Acknowledgement</dt><dd>{irn.ack_number}, {formatDateTime(irn.ack_at)}</dd></div>
            {irn.cancel_reason && <div><dt className="text-muted">Cancelled because</dt><dd>{irn.cancel_reason}</dd></div>}</dl>
          {irn.status === "active" && office && (canCancelIrn ? <CancelIrn id={irn.id} now={forInput(now)} api={usesProvider()} /> : <p className="text-muted">The IRN can no longer be cancelled. Issue a credit note instead.</p>)}</div>
          : office ? <div className="space-y-4">{usesProvider() && <RegisterIrn {...target} />}
            <ol className="list-decimal space-y-1 pl-5 text-sm"><li><a href={`/files/einvoice?id=${doc.id}`} className="text-brand underline">Download the file</a>.</li><li>Upload it on <a href="https://einvoice1.gst.gov.in" target="_blank" rel="noopener noreferrer" className="text-brand underline">the e-invoice portal</a>.</li><li>Choose the portal&apos;s result file here.</li></ol>
            <ImportForm /><RecordIrn {...target} now={forInput(now)} /></div> : <p className="text-sm text-muted">The accountant or founder registers it.</p>}
      </Card>}
      {issued && (table === "invoices" || table === "credit_debit_notes") && doc.document_type !== "proforma" && !lacksIrn(gov) && <Card title="Sent to the customer">
        {sent.length > 0 && <ul className="mb-3 space-y-1 text-sm">{sent.map((x) => <li key={x.id}>{dmy(x.sent_on)}, {SENT_HOW[x.how as keyof typeof SENT_HOW]}</li>)}</ul>}
        {role !== "ca" && role !== "store" ? <SentForm {...target} /> : !sent.length && <p className="text-sm text-muted">Not marked as sent.</p>}</Card>}
    </>
  );
}
