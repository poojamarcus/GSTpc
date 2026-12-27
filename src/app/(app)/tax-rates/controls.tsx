"use client";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { Card } from "@/components/ui/page";
import { addCategory, addRate } from "@/server/actions/masters";

export function AddRate({ category: c }: { category: { id: string; name: string; isSplit: boolean } }) {
  const p = `${c.id}-`;
  return (
    <details className="mt-4 border-t border-line pt-3">
      <summary className="cursor-pointer text-sm font-medium text-brand">Add a new rate for {c.name}</summary>
      <ActionForm action={addRate} submit="Save new rate" busy="Saving..." className="mt-3 space-y-4">
        {(e) => <>
          <input type="hidden" name="categoryId" value={c.id} />
          <div className="grid gap-4 md:grid-cols-2">
            {c.isSplit ? <>
              <Field idPrefix={p} label="Goods share of value (%)" name="goodsShare" inputMode="decimal" error={e.goodsShare} />
              <Field idPrefix={p} label="Rate on goods (%)" name="goodsRate" inputMode="decimal" error={e.goodsRate} />
              <Field idPrefix={p} label="Rate on services (%)" name="serviceRate" inputMode="decimal" error={e.serviceRate} />
            </> : <Field idPrefix={p} label="Rate (%)" name="rate" inputMode="decimal" error={e.rate} />}
            <Field idPrefix={p} label="Applies from" name="effectiveFrom" type="date" error={e.effectiveFrom} />
          </div>
          <Field idPrefix={p} label="Source" name="source" error={e.source} hint="The notification number, or who confirmed it and when." />
        </>}
      </ActionForm>
    </details>
  );
}
export function AddCategory() {
  return (
    <Card title="Add another kind of rate">
      <ActionForm action={addCategory} submit="Add" busy="Adding...">
        {(e) => <>
          <Field idPrefix="new-" label="Name" name="name" error={e.name} hint="For example: Electrical works" />
          <Field idPrefix="new-" label="Rate (%)" name="rate" inputMode="decimal" error={e.rate} />
          <Field idPrefix="new-" label="Applies from" name="effectiveFrom" type="date" error={e.effectiveFrom} />
          <Field idPrefix="new-" label="Source" name="source" error={e.source} hint="The notification number, or who confirmed it and when." />
        </>}
      </ActionForm>
    </Card>
  );
}
