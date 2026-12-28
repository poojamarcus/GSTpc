"use client";
import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { adjustStock } from "@/server/actions/sales";

export function StockForm({ items, today }: { items: { id: string; label: string; serials: boolean }[]; today: string }) {
  const [item, setItem] = useState("");
  const [reason, setReason] = useState("opening");
  return (
    <ActionForm action={adjustStock} submit="Save stock" busy="Saving..." keep>
      {(e) => <>
        <Field label="Item" name="itemId" value={item} error={e.itemId} onChange={(x) => setItem(x.target.value)}><option value="">Choose an item</option>{items.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</Field>
        <Field label="What is this?" name="reason" value={reason} onChange={(x) => setReason(x.target.value)}><option value="opening">Opening stock</option><option value="adjustment">Correction after counting</option></Field>
        {reason === "adjustment" ? <Field label="Direction" name="direction" defaultValue="in"><option value="in">Add to stock</option><option value="out">Take out of stock</option></Field> : <input type="hidden" name="direction" value="in" />}
        <Field label="Quantity" name="quantity" inputMode="decimal" error={e.quantity} />
        <Field label="Date" name="date" type="date" defaultValue={today} error={e.date} />
        {items.find((i) => i.id === item)?.serials ? <Field label="Serial numbers" name="serials" multiline error={e.serials} hint="One for each piece." /> : <input type="hidden" name="serials" value="" />}
        <Field label="Note" name="note" error={e.note} />
      </>}
    </ActionForm>
  );
}
