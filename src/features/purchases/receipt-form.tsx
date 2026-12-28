"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import type { BuyItem } from "@/lib/purchases/types";
import { receiptSchema } from "@/lib/schemas/purchases";
import { receiveGoods } from "@/server/actions/purchases";

type Line = { itemId: string; name: string; unit: string; quantity: string; serials: string; left?: string; info?: string };
export type ReceiptData = { requestId: string; today: string; gstins: { id: string; gstin: string }[]; vendors: { id: string; name: string }[]; items: BuyItem[]; order?: { id: string; number: string; vendorId: string; gstinId: string; lines: Line[] } };
const blank = (): Line => ({ itemId: "", name: "", unit: "NOS", quantity: "", serials: "" });

export function ReceiptForm({ data }: { data: ReceiptData }) {
  const router = useRouter();
  const { order } = data;
  const [v, setV] = useState({ gstinId: order?.gstinId ?? data.gstins[0].id, vendorId: order?.vendorId ?? "", date: data.today, challan: "", vehicle: "", notes: "" });
  const [lines, setLines] = useState<Line[]>(order?.lines ?? [blank()]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const items = new Map(data.items.map((i) => [i.id, i]));
  const bind = (k: "date" | "challan" | "vehicle" | "notes") => ({ name: k, value: v[k], error: errors[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => { setErrors({}); setV((o) => ({ ...o, [k]: e.target.value })); } });
  const setLine = (i: number, c: Partial<Line>) => { setErrors({}); setLines((l) => l.map((x, n) => (n === i ? { ...x, ...c } : x))); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFailure("");
    const input = { ...v, requestId: data.requestId, orderId: order?.id ?? "", lines: lines.map(({ itemId, name, unit, quantity, serials }) => ({ itemId, name, unit, quantity, serials })) };
    const parsed = receiptSchema.safeParse(input);
    const problems: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) problems[i.path.slice(0, 3).join(".")] ??= i.message;
    else parsed.data.lines.forEach((l, i) => {
      if (/[1-9]/.test(l.quantity) && items.get(l.itemId as string)?.trackSerials && l.serials.length !== +l.quantity) problems[`lines.${i}.serials`] = `Enter ${+l.quantity} serial numbers. You have entered ${l.serials.length}.`;
    });
    if (Object.keys(problems).length) { setErrors(problems); setFailure(problems.lines ?? "Please correct the highlighted fields."); return; }
    if (!window.confirm("Save this receipt? The goods go into stock. It can be cancelled later but not changed.")) return;
    setBusy(true);
    const r = await receiveGoods(input).catch(() => ({ ok: false as const, error: "No connection. Press Save again; the goods will not be counted twice.", fields: undefined }));
    if (r.ok) return router.push(`/receipts/${r.data!.id}?saved=1`);
    setBusy(false);
    setErrors(r.fields ?? {});
    setFailure(r.error);
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <Card title={order ? `Goods for ${order.number}` : "Goods received without an order"}>
        <div className="grid gap-4 md:grid-cols-2">
          {!order && <Field label="Vendor" name="vendorId" value={v.vendorId} error={errors.vendorId} onChange={(e) => setV((o) => ({ ...o, vendorId: e.target.value }))}><option value="">Choose a vendor</option>{data.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Field>}
          {!order && data.gstins.length > 1 && <Field label="Your GSTIN" name="gstinId" value={v.gstinId} onChange={(e) => setV((o) => ({ ...o, gstinId: e.target.value }))}>{data.gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</Field>}
          <Field label="Date received" type="date" {...bind("date")} />
          <Field label="Vendor's challan number" {...bind("challan")} />
          <Field label="Vehicle number" {...bind("vehicle")} />
          <Field label="Notes" {...bind("notes")} hint="For example, damaged boxes." />
        </div>
      </Card>
      <Card title="What came">
        <ol className="space-y-4">
          {lines.map((l, i) => {
            const p = `line${i}-`;
            const serial = items.get(l.itemId)?.trackSerials;
            return (
              <li key={i} className="grid grid-cols-6 items-start gap-3 border-b border-line pb-4 last:border-0" aria-label={`Line ${i + 1}`}>
                <div className="col-span-6 md:col-span-4">{order ? <><p className="font-medium">{l.name}</p><p className="text-sm text-muted">{l.info}</p></>
                  : <Field idPrefix={p} label="Item" name="itemId" value={l.itemId} error={errors[`lines.${i}.name`]} onChange={(e) => { const x = items.get(e.target.value); setLine(i, { itemId: e.target.value, name: x?.name ?? "", unit: x?.unit ?? "NOS" }); }}><option value="">Choose an item</option>{data.items.map((o) => <option key={o.id} value={o.id}>{o.code}  {o.name}</option>)}</Field>}</div>
                <div className="col-span-6 md:col-span-2"><Field idPrefix={p} label={`Quantity received (${l.unit})`} name="quantity" inputMode="decimal" value={l.quantity} error={errors[`lines.${i}.quantity`]} onChange={(e) => setLine(i, { quantity: e.target.value })} /></div>
                {serial && <div className="col-span-6"><Field idPrefix={p} label="Serial numbers" multiline name="serials" value={l.serials} error={errors[`lines.${i}.serials`]} hint="One for each piece. Separate with a space, comma or new line." onChange={(e) => setLine(i, { serials: e.target.value })} /></div>}
                {l.left !== undefined && Number(l.quantity) > Number(l.left) && <p className="col-span-6 rounded-md border border-sun bg-sun/10 px-3 py-2 text-sm">This is more than the {l.left} still expected. You can continue; the bill check will show it.</p>}
                {!order && lines.length > 1 && <button type="button" onClick={() => setLines((x) => x.filter((_, n) => n !== i))} className="col-span-6 min-h-9 justify-self-start text-sm text-danger underline" aria-label={`Remove line ${i + 1}`}>Remove</button>}
              </li>);
          })}
        </ol>
        {!order && <Button variant="secondary" className="mt-4" onClick={() => setLines((l) => [...l, blank()])}>Add line</Button>}
      </Card>
      {failure && <Message tone="error">{failure}</Message>}
      <div className="flex gap-3"><Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save receipt"}</Button><Button variant="secondary" onClick={() => router.push(order ? `/orders/${order.id}` : "/receipts")}>Back</Button></div>
    </form>
  );
}
