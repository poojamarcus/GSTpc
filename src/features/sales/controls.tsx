"use client";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { cancelDocument, copyDocument } from "@/server/actions/sales";
import type { DocType } from "@/lib/sales/types";

export function CopyButton({ from, id, to, label }: { from: DocType; id: string; to: DocType; label: string }) {
  return (
    <ActionForm action={copyDocument} submit={label} busy="Creating..." variant="secondary" className="space-y-2">
      {() => <><input type="hidden" name="from" value={from} /><input type="hidden" name="id" value={id} /><input type="hidden" name="to" value={to} /></>}
    </ActionForm>
  );
}
export function CancelForm({ type, id, name }: { type: DocType; id: string; name: string }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium text-danger">Cancel this {name}</summary>
      <ActionForm action={cancelDocument} submit={`Cancel ${name}`} busy="Cancelling..." variant="danger" className="mt-3 space-y-3">
        {(e) => <><input type="hidden" name="type" value={type} /><input type="hidden" name="id" value={id} />
          <Field label="Reason" name="reason" error={e.reason} hint="It cannot be undone. The number stays used." /></>}
      </ActionForm>
    </details>
  );
}
