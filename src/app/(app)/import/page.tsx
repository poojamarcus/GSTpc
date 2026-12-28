import Link from "next/link";
import { Card, PageHead } from "@/components/ui/page";
import { formatDateTime } from "@/lib/dates";
import { requireScreen } from "@/server/session";
import { ImportForm, UndoImport } from "./controls";

export const metadata = { title: "Import from Excel" };
export default async function Import() {
  const s = await requireScreen("/import");
  const old = await s.db((sql) => sql`select id, kind, file_name, imported_count, status, updated_at from import_batches where kind in ('sales', 'bills') and status <> 'preview' order by updated_at desc limit 50`);
  return (
    <>
      <PageHead title="Import from Excel" intro="Download a template, fill it in and upload it. You see what will happen before anything is saved." />
      <ImportForm />
      {old.length > 0 && <Card title="Old records imported so far" className="mt-6">
        <p className="mb-3"><Link href="/import/compare" className="text-brand underline">Compare with the returns you filed</Link></p>
        <ul className="divide-y divide-line">{old.map((b) => <li key={b.id} className="py-3"><p><span className="font-medium">{b.file_name}</span>, {b.imported_count} {b.kind === "sales" ? "invoices and notes" : "vendor bills"}{b.status === "withdrawn" && <span className="text-danger">, undone</span>}</p>
          <p className="text-sm text-muted">{formatDateTime(b.updated_at)}</p>{b.status === "imported" && <UndoImport id={b.id} />}</li>)}</ul></Card>}
    </>
  );
}
