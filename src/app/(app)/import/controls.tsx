"use client";
import Link from "next/link";
import { startTransition, useActionState } from "react";
import { ActionForm } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { confirmImport, uploadImport, type Preview } from "@/server/actions/import";

const link = "inline-flex min-h-10 items-center rounded-md border border-line px-4 text-sm font-medium hover:border-brand";
export function ImportForm() {
  return (
    <div className="space-y-6">
      <Card title="1. Download a template">
        <div className="flex flex-wrap gap-2">{[["customers", "customers"], ["vendors", "vendors"], ["items", "items"], ["stock", "opening stock"]].map(([k, l]) => <a key={k} href={`/files/templates/${k}`} className={link}>Template for {l}</a>)}</div>
        <p className="mt-3 text-sm text-muted">Each template has a second sheet that explains how to fill it. Opening balances go in with customers and vendors. Import items before their opening stock.</p>
      </Card>
      <Card title="2. Upload the filled file">
        <ActionForm<Preview> action={uploadImport} submit="Check the file" busy="Checking..." className="max-w-md space-y-4" keep result={(p) => <Result key={p.id} p={p} />}>
          {(e) => <>
            <Field label="What is in the file?" name="kind" defaultValue="" error={e.kind}><option value="">Choose</option><option value="customers">Customers</option><option value="vendors">Vendors</option><option value="items">Items and services</option><option value="stock">Opening stock</option></Field>
            <Field label="Excel file" name="file" type="file" accept=".xlsx" error={e.file} />
          </>}
        </ActionForm>
      </Card>
    </div>
  );
}
function Result({ p }: { p: Preview }) {
  const [state, run, pending] = useActionState(confirmImport, null);
  if (state?.ok) return <Message tone="ok">{state.message} <Link href={`/${p.kind}`} className="underline">Open {p.kind}</Link></Message>;
  const send = () => { const f = new FormData(); f.set("id", p.id); f.set("expected", String(p.ready)); startTransition(() => run(f)); };
  return (
    <div className="space-y-3 border-t border-line pt-4">
      <p className="font-medium">{p.total} rows checked: {p.ready} ready, {p.errors.length} to correct.</p>
      {p.errors.length > 0 && <>
        <ul className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-line p-3 text-sm">
          {p.errors.map((e) => <li key={e.line}><span className="font-medium">Row {e.line}, {e.name}</span><ul className="text-danger">{e.problems.map((x) => <li key={x}>{x}</li>)}</ul></li>)}
        </ul>
        <a href={`/files/import-errors/${p.id}`} className={link}>Download the rows to correct</a>
      </>}
      {state && !state.ok && <Message tone="error">{state.error}</Message>}
      {p.ready > 0 && <Button onClick={send} disabled={pending}>{pending ? "Importing..." : p.kind === "stock" ? `Import stock of ${p.ready} ${p.ready === 1 ? "item" : "items"}` : `Import ${p.ready} ${p.kind}`}</Button>}
    </div>
  );
}
