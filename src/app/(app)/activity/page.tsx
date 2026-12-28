import type { Metadata } from "next";
import Link from "next/link";
import { Message } from "@/components/ui/message";
import { formatDateTime } from "@/lib/dates";
import { requireScreen } from "@/server/session";

export const metadata: Metadata = { title: "Activity log" };

const PAGE = 50;
const VERB: Record<string, string> = { INSERT: "added", UPDATE: "changed", DELETE: "deleted" };
const THING: Record<string, string> = { profiles: "user", settings: "setting", roles: "role",
  company: "company details", gstin_registrations: "GSTIN", company_bank_accounts: "bank account", number_series: "document numbering", document_types: "document type",
  customers: "customer", vendors: "vendor", addresses: "address", contacts: "contact", items: "item", tax_categories: "tax rate name", tax_rates: "tax rate", units: "unit",
  quotations: "quotation", invoices: "invoice", delivery_challans: "delivery challan", credit_debit_notes: "credit or debit note", payments_received: "payment",
  payment_allocations: "payment used on an invoice", stock_movements: "stock entry", serial_numbers: "serial number", purchase_orders: "purchase order", goods_receipts: "goods receipt", goods_receipt_lines: "received item", purchase_bills: "vendor bill", purchase_bill_lines: "vendor bill line",
  payments_made: "vendor payment", payment_made_allocations: "payment used on a bill", expenses: "expense", projects: "project", project_milestones: "billing stage", attachments: "file", compliance_limits: "legal limit", state_eway_limits: "e-way bill limit", eway_bills: "e-way bill", eway_events: "e-way bill change", einvoice_records: "IRN", gst_filings: "GST return", gstr3b_figures: "typed GSTR-3B figure", gstr2b_imports: "GSTR-2B import", reconciliation_matches: "accepted match", ims_actions: "IMS record", export_log: "download", document_sends: "note that a document was sent" };
function show(v: unknown) {
  if (v === null || v === undefined || v === "") return "(empty)";
  if (typeof v === "object") return JSON.stringify(v);
  const text = String(v);
  return /^\d{4}-\d\d-\d\dT\d\d:/.test(text) ? formatDateTime(new Date(text)) : text;
}

type Entry = {
  id: string; created_at: Date; actor_email: string; action: string; table_name: string; row_id: string;
  changed_fields: string[]; old_values: Record<string, unknown> | null; new_values: Record<string, unknown> | null;
};

export default async function Activity({ searchParams }: PageProps<"/activity">) {
  const s = await requireScreen("/activity");
  const raw = (await searchParams).before;
  const before = typeof raw === "string" && /^\d{1,18}$/.test(raw) ? raw : null;
  const [rows, broken] = await s.db(async (sql) => [
    await sql<Entry[]>`select id, created_at, actor_email, action, table_name, row_id, changed_fields, old_values, new_values
      from audit_log where ${before ? sql`id < ${before}` : sql`true`} order by id desc limit ${PAGE + 1}`,
    (await sql`select app.audit_chain_break() as id`)[0].id as string | null,
  ] as const);
  const entries = rows.slice(0, PAGE);
  return (
    <>
      <h1 className="text-2xl font-semibold">Activity log</h1>
      <p className="mt-1 text-muted">Every change, who made it and when. Entries cannot be edited or deleted in the app.</p>
      <div className="mt-4">
        {broken
          ? <Message tone="error">Entry {broken} does not match the entries around it. The log may have been altered outside the app. Contact your technical support.</Message>
          : <Message tone="ok">Log check passed: no entry has been altered.</Message>}
      </div>
      <ul className="mt-4 divide-y divide-line rounded-lg border border-line bg-card">
        {entries.map((e) => (
          <li key={e.id} className="p-4">
            <p><span className="font-medium">{e.actor_email}</span> {VERB[e.action]} <span className="font-medium">{THING[e.table_name] ?? e.table_name.replaceAll("_", " ")}</span>{" "}
              <span className="break-all text-muted">{show(e.new_values?.full_name ?? e.new_values?.name ?? e.new_values?.number ?? e.new_values?.bill_number ?? e.new_values?.file_name ?? e.row_id)}</span></p>
            {e.action === "UPDATE" && (
              <ul className="mt-1 text-sm">
                {e.changed_fields.map((f) => <li key={f} className="break-all"><span className="text-muted">{f.replaceAll("_", " ")}:</span> {show(e.old_values?.[f])} → {show(e.new_values?.[f])}</li>)}
              </ul>
            )}
            <p className="mt-1 text-sm text-muted">{formatDateTime(e.created_at)}, entry {e.id}</p>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex gap-4">
        {before && <Link className="font-medium text-brand underline" href="/activity">Newest</Link>}
        {rows.length > PAGE && <Link className="font-medium text-brand underline" href={`/activity?before=${entries.at(-1)!.id}`}>Older entries</Link>}
      </div>
    </>
  );
}
