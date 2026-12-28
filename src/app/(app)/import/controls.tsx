"use client";
import Link from "next/link";
import { startTransition, useActionState } from "react";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { confirmImport, saveFiledTotals, undoImport, uploadImport, type Preview } from "@/server/actions/import";

const link = "inline-flex min-h-10 items-center rounded-md border border-line px-4 text-sm font-medium hover:border-brand";
export function ImportForm() {
  return (
    <div className="space-y-6">
      <Card title="1. Download a template">
        <div className="flex flex-wrap gap-2">{[["customers", "customers"], ["vendors", "vendors"], ["items", "items"], ["stock", "opening stock"], ["sales", "old invoices and notes"], ["bills", "old vendor bills"]].map(([k, l]) => <a key={k} href={`/files/templates/${k}`} className={link}>Template for {l}</a>)}</div>
        <p className="mt-3 text-sm text-muted">Each template has a second sheet that explains how to fill it. Opening balances go in with customers and vendors. Import customers, vendors and items first, then opening stock, then old invoices and bills.</p>
      </Card>
      <Card title="2. Upload the filled file">
        <ActionForm<Preview> action={uploadImport} submit="Check the file" busy="Checking..." className="max-w-md space-y-4" keep result={(p) => <Result key={p.id} p={p} />}>
          {(e) => <>
            <Field label="What is in the file?" name="kind" defaultValue="" error={e.kind}><option value="">Choose</option><option value="customers">Customers</option><option value="vendors">Vendors</option><option value="items">Items and services</option><option value="stock">Opening stock</option><option value="sales">Old invoices, credit and debit notes</option><option value="bills">Old vendor bills and their credit notes</option></Field>
            <Field label="Excel file" name="file" type="file" accept=".xlsx" error={e.file} />
          </>}
        </ActionForm>
      </Card>
    </div>
  );
}
function Result({ p }: { p: Preview }) {
  const [state, run, pending] = useActionState(confirmImport, null), old = p.kind === "sales" || p.kind === "bills", s = p.ready === 1 ? "" : "s";
  const [href, text] = p.kind === "sales" ? ["/invoices", "Open invoices"] : p.kind === "bills" ? ["/bills", "Open vendor bills"] : [`/${p.kind}`, `Open ${p.kind}`];
  if (state?.ok) return <Message tone="ok">{state.message} <Link href={href} className="underline">{text}</Link>{p.kind === "sales" && <>. Next: <Link href="/import/compare" className="underline">compare with the returns you filed</Link></>}</Message>;
  const send = () => { const f = new FormData(); f.set("id", p.id); f.set("expected", String(p.ready)); startTransition(() => run(f)); };
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <p className="font-medium">{p.total} rows checked: {p.ready} {old && `document${s} `}ready, {p.errors.length} {old && (p.errors.length === 1 ? "row " : "rows ")}to correct.</p>
      {p.errors.length > 0 && <>
        <ul className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-line p-3 text-sm">
          {p.errors.map((e) => <li key={e.line}><span className="font-medium">Row {e.line}, {e.name}</span><ul className="text-danger">{e.problems.map((x) => <li key={x}>{x}</li>)}</ul></li>)}
        </ul>
        <a href={`/files/import-errors/${p.id}`} className={`${link} mr-2`}>Download the rows to correct</a>
      </>}
      {state && !state.ok && <Message tone="error">{state.error}</Message>}
      {p.ready > 0 && <Button onClick={send} disabled={pending}>{pending ? "Importing..." : old ? `Import ${p.ready} old document${s}` : p.kind === "stock" ? `Import stock of ${p.ready} ${p.ready === 1 ? "item" : "items"}` : `Import ${p.ready} ${p.kind}`}</Button>}
    </div>
  );
}
export const UndoImport = ({ id }: { id: string }) => (
  <details className="mt-2"><summary className="cursor-pointer text-sm font-medium text-brand underline underline-offset-2">Undo this import</summary>
    <div className="mt-3 max-w-md"><p className="mb-3 text-sm text-muted">All its documents are taken out of returns, reports and balances. They stay in the activity log. Afterwards you can import a corrected file.</p>
      <ActionForm action={undoImport} submit="Undo the import" busy="Undoing..." variant="danger">{(e) => <><input type="hidden" name="id" value={id} /><Field idPrefix={id} label="Why?" name="reason" error={e.reason} /></>}</ActionForm></div></details>
);
export type FiledValues = Record<"taxable" | "igst" | "cgst" | "sgst", string>;
export const FiledTotals = ({ gstinId, start, end, value }: { gstinId: string; start: string; end: string; value: FiledValues | null }) => (
  <ActionForm action={saveFiledTotals} submit="Compare" busy="Saving..." variant="secondary" keep className="mt-3 grid gap-3 sm:grid-cols-5 sm:items-end">
    {(e) => <><input type="hidden" name="gstinId" value={gstinId} /><input type="hidden" name="start" value={start} /><input type="hidden" name="end" value={end} />
      {([["taxable", "Before tax"], ["igst", "IGST"], ["cgst", "CGST"], ["sgst", "SGST"]] as const).map(([n, l]) => <Field key={n} idPrefix={`${gstinId}${start}`} label={`Filed: ${l}`} name={n} defaultValue={value?.[n] ?? ""} inputMode="decimal" error={e[n]} />)}</>}
  </ActionForm>
);
