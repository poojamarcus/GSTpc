"use client";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Check, Field, Options } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { useAutosave, useDraft } from "@/components/use-draft";
import { computePurchase, creditOf } from "@/lib/purchases/compute";
import { CREDITS, PURCHASES, type BuyItem, type BuyVendor, type StoredFile } from "@/lib/purchases/types";
import { rateOn } from "@/lib/sales/compute";
import type { SaleCategory, SaleGstin } from "@/lib/sales/types";
import { emptyPurchaseLine, purchaseSchema, type PurchaseLineValues, type PurchaseValues } from "@/lib/schemas/purchases";
import { formatINR } from "@/lib/tax/money";
import { discardPurchase, savePurchase, sendOrder } from "@/server/actions/purchases";
import type { ProjectPick } from "@/server/projects/load";
import { FileView, UploadButton } from "./files";

/** An order or receipt that a bill can be compared with. `lines` are what is still to be billed. */
export type Source = { id: string; number: string; date: string; vendorId: string; gstinId: string; orderId: string; projectId: string; lines: PurchaseLineValues[] };
export type EditorData = { vendors: BuyVendor[]; items: BuyItem[]; units: Record<string, string>; categories: SaleCategory[]; gstins: SaleGstin[]; projects: ProjectPick[]; files: StoredFile[]; orders: Source[]; receipts: Source[]; against?: { number: string } };
const addDays = (date: string, days: number) => { const t = Date.parse(`${date}T00:00:00Z`); return Number.isNaN(t) ? "" : new Date(t + days * 86_400_000).toISOString().slice(0, 10); };
const dmy = (iso: string) => iso.split("-").reverse().join("-");

export function PurchaseEditor({ initial, data }: { initial: PurchaseValues; data: EditorData }) {
  const doc = PURCHASES[initial.type];
  const isOrder = initial.type === "order";
  const isNote = initial.type === "credit_note";
  const draft = useDraft({ initial, send: savePurchase, path: (id) => `/${doc.section}/${id}` });
  const { v, set, save, dirty, busy, setBusy, status, setStatus, server, leave } = draft;
  const [files, setFiles] = useState(data.files);
  const [showAll, setShowAll] = useState(false);
  const vendor = data.vendors.find((x) => x.id === v.vendorId);
  const ourState = data.gstins.find((g) => g.id === v.gstinId)?.stateCode ?? "";
  const items = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);

  const { problems, r } = useMemo(() => {
    const problems: Record<string, string> = {};
    const parsed = purchaseSchema.safeParse(v);
    if (parsed.success) { const c = computePurchase(parsed.data, vendor, ourState); return { problems: c.problems, r: c.result }; }
    for (const i of parsed.error.issues) problems[i.path.slice(0, 3).join(".")] ??= i.message;
    // The lines can be added up before the bill number and total are typed.
    const partial = purchaseSchema.safeParse({ ...v, vendorId: v.vendorId || v.gstinId, number: v.number || "1", total: "", cgst: "", igst: "", dueDate: "", deliveryAddress: v.deliveryAddress || "-" });
    return { problems, r: partial.success ? computePurchase(partial.data, vendor, ourState).result : null };
  }, [v, vendor, ourState]);
  const valid = Object.keys(problems).length === 0;
  const err = (k: string) => (showAll ? problems[k] : undefined) ?? server[k];
  useAutosave({ v, dirty, busy, save: () => save(v) }, valid);

  const setLine = (i: number, change: Partial<PurchaseLineValues>) => set({ lines: v.lines.map((l, n) => (n === i ? { ...l, ...change } : l)) });
  const bind = (k: keyof PurchaseValues) => ({ name: k, value: v[k] as string, error: err(k), onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value }) });
  const untouched = v.lines.every((l) => !l.name && !l.itemId);
  const usual = (x: BuyVendor | undefined, state: string) => ({ interstate: !!x && (x.registration === "overseas" || x.stateCode !== state) });
  const chooseVendor = (id: string) => {
    const x = data.vendors.find((y) => y.id === id);
    const noGst = x && x.registration !== "registered";
    set({ vendorId: id, orderId: "", receiptId: "", ...usual(x, ourState), ...(!isOrder && x ? { dueDate: addDays(v.documentDate, x.creditDays) } : {}), ...(noGst && !v.reverseCharge ? { lines: v.lines.map((l) => ({ ...l, rate: "0" })) } : {}) });
  };
  const suggestedRate = (item: BuyItem) => {
    if (vendor && vendor.registration !== "registered" && !v.reverseCharge) return "0";
    const c = data.categories.find((x) => x.id === item.taxCategoryId);
    return c?.isExempt ? "0" : (c && rateOn(c, v.documentDate)?.rate?.replace(/\.?0+$/, "")) || "";
  };
  const chooseItem = (i: number, id: string) => {
    const item = items.get(id);
    setLine(i, item ? { itemId: id, name: item.name, hsn: item.hsn, unit: item.unit, unitPrice: item.price, rate: suggestedRate(item) } : { itemId: "", name: "" });
  };
  const link = (kind: "orderId" | "receiptId", id: string) => {
    const src = (kind === "orderId" ? data.orders : data.receipts).find((x) => x.id === id);
    set({ [kind]: id, ...(kind === "receiptId" && src ? { receivedOn: src.date, orderId: src.orderId } : {}), ...(src?.projectId ? { projectId: src.projectId } : {}), ...(src && untouched && src.lines.length ? { lines: src.lines } : {}) });
  };
  const linked = data.receipts.find((x) => x.id === v.receiptId) ?? data.orders.find((x) => x.id === v.orderId);

  const refuse = () => { setShowAll(true); setStatus({ tone: "error", text: problems.lines ?? "Please correct the highlighted fields." }); };
  const next = async () => {
    if (!valid || !r) return refuse();
    if (isOrder && !window.confirm(`Finalise this order for Rs ${formatINR(r.total)}? It gets a number and can no longer be changed.`)) return;
    setBusy(true);
    if (await save(v)) {
      if (!isOrder) return leave(`/bills/${draft.key.current.id}?check=1`);
      const res = await sendOrder({ ...draft.key.current }).catch(() => ({ ok: false as const, error: "No connection. Refresh this page to see whether it was finalised." }));
      if (res.ok) return leave(`/orders/${draft.key.current.id}?done=1`);
      setStatus({ tone: "error", text: res.error });
    }
    setBusy(false);
  };
  const discard = async () => {
    if (!window.confirm(`Discard this draft? It cannot be brought back.${files.length ? " Its files go back to Bills to enter." : ""}`)) return;
    setBusy(true);
    await draft.settled();
    if (draft.key.current.id) {
      const res = await discardPurchase({ kind: isOrder ? "order" : "bill", id: draft.key.current.id });
      if (!res.ok) { setStatus({ tone: "error", text: res.error }); setBusy(false); return; }
    }
    leave(`/${doc.section}`);
  };
  const mine = <T extends Source>(l: T[]) => l.filter((x) => x.vendorId === v.vendorId && x.gstinId === v.gstinId);

  const form = (
    <fieldset disabled={busy} className="min-w-0 space-y-6">
      <Card title="Details">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2"><Field label="Vendor" name="vendorId" value={v.vendorId} disabled={isNote} error={err("vendorId")} onChange={(e) => chooseVendor(e.target.value)}>
            <option value="">Choose a vendor</option>{data.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}{x.gstin ? ` (${x.gstin})` : ""}</option>)}</Field></div>
          {data.gstins.length > 1 && <Field label="Your GSTIN" name="gstinId" value={v.gstinId} disabled={isNote} onChange={(e) => set({ gstinId: e.target.value, orderId: "", receiptId: "", ...usual(vendor, data.gstins.find((g) => g.id === e.target.value)?.stateCode ?? "") })}>
            {data.gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</Field>}
          {!isOrder && <Field label={isNote ? "Credit note number" : "Bill number"} autoComplete="off" {...bind("number")} hint="Exactly as printed." />}
          <Field label={isOrder ? "Date" : isNote ? "Credit note date" : "Bill date"} type="date" {...bind("documentDate")} onChange={(e) => set({ documentDate: e.target.value, ...(!isOrder && vendor ? { dueDate: addDays(e.target.value, vendor.creditDays) } : {}) })} />
          {!isOrder && !isNote && <Field label="Goods or work accepted on" type="date" {...bind("receivedOn")} hint="The legal time to pay small vendors counts from this day." />}
          {!isNote && <Field label={isOrder ? "Needed by" : "Payment due"} type="date" {...bind("dueDate")} />}
          {isOrder && <><Field label="Vendor's quotation or reference" {...bind("vendorReference")} /><div className="md:col-span-2"><Field label="Deliver to" multiline {...bind("deliveryAddress")} /></div></>}
          {!isOrder && !isNote && v.vendorId && <>
            {mine(data.orders).length > 0 && <Field label="Purchase order" name="orderId" value={v.orderId} onChange={(e) => link("orderId", e.target.value)}><option value="">None</option>{mine(data.orders).map((o) => <option key={o.id} value={o.id}>{o.number}, {dmy(o.date)}</option>)}</Field>}
            {mine(data.receipts).length > 0 && <Field label="Goods receipt" name="receiptId" value={v.receiptId} onChange={(e) => link("receiptId", e.target.value)}><option value="">None</option>{mine(data.receipts).filter((x) => !v.orderId || x.orderId === v.orderId).map((o) => <option key={o.id} value={o.id}>{o.number}, {dmy(o.date)}</option>)}</Field>}
          </>}
          {!isNote && data.projects.length > 0 && <Field label="Bought for project" name="projectId" value={v.projectId} error={err("projectId")} onChange={(e) => set({ projectId: e.target.value })}><option value="">None, general stock or use</option>{data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>}
          {isNote && <p className="text-sm text-muted md:col-span-2">Against bill {data.against?.number}. Keep only the lines and quantities being credited.</p>}
          <Field label="GST charged as" name="interstate" value={v.interstate ? "1" : "0"} disabled={isNote} onChange={(e) => set({ interstate: e.target.value === "1", cgst: "", igst: "" })}
            hint={vendor && ourState ? (vendor.stateCode === ourState ? "The vendor is in your state, so usually CGST and SGST." : "The vendor is outside your state, so usually IGST.") : undefined}><Options of={{ 0: "CGST and SGST", 1: "IGST" }} /></Field>
          {!isOrder && !isNote && <div className="self-end"><Check label="We pay the GST ourselves (reverse charge)" name="reverseCharge" checked={v.reverseCharge} onChange={(e) => set({ reverseCharge: e.target.checked })} /></div>}
        </div>
        {linked && !untouched && linked.lines.length > 0 && <Button variant="secondary" className="mt-4" onClick={() => { if (window.confirm("Replace the lines below?")) set({ lines: linked.lines }); }}>Copy the lines from {linked.number}</Button>}
      </Card>

      <Card title="Items">
        <ol className="space-y-4">
          {v.lines.map((l, i) => {
            const p = `line${i}-`;
            const e = (k: string) => err(`lines.${i}.${k}`);
            const f = (k: "name" | "hsn" | "quantity" | "unitPrice" | "discountPercent" | "rate") => ({ idPrefix: p, name: k, value: l[k], error: e(k), onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setLine(i, { [k]: ev.target.value }) });
            const item = items.get(l.itemId);
            const usualRate = item && suggestedRate(item);
            const x = r?.lines[i];
            const credit = creditOf(l.credit, l.rate || "0", v.reverseCharge);
            return (
              <li key={i} className="grid grid-cols-6 gap-3 border-b border-line pb-4 last:border-0" aria-label={`Line ${i + 1}`}>
                <div className={l.itemId ? "col-span-6" : "col-span-6 md:col-span-3"}><Field idPrefix={p} label="Item" name="itemId" value={l.itemId} onChange={(ev) => chooseItem(i, ev.target.value)}>
                  <option value="">Something else (type it)</option>{data.items.map((o) => <option key={o.id} value={o.id}>{o.code}  {o.name}</option>)}</Field></div>
                {!l.itemId && <div className="col-span-6 md:col-span-3"><Field label="What is it?" {...f("name")} /></div>}
                <div className="col-span-2"><Field label={l.itemId ? `Quantity (${l.unit})` : "Quantity"} inputMode="decimal" {...f("quantity")} /></div>
                <div className="col-span-2"><Field label="Price (Rs)" inputMode="decimal" {...f("unitPrice")} /></div>
                <div className="col-span-2"><Field label="Disc. %" inputMode="decimal" {...f("discountPercent")} /></div>
                <div className="col-span-2"><Field label="GST %" inputMode="decimal" {...f("rate")} /></div>
                <div className="col-span-2"><Field label="HSN/SAC" inputMode="numeric" {...f("hsn")} /></div>
                {!l.itemId && <div className="col-span-2"><Field idPrefix={p} label="Unit" name="unit" value={l.unit} onChange={(ev) => setLine(i, { unit: ev.target.value })}><Options of={data.units} /></Field></div>}
                {!isOrder && credit !== "none" && <div className="col-span-6 md:col-span-3"><Field idPrefix={p} label="Input credit" name="credit" value={credit} error={e("credit")} onChange={(ev) => setLine(i, { credit: ev.target.value as typeof credit })}>
                  {(["eligible", "reverse_charge", "blocked", "pending"] as const).filter((c) => c !== (v.reverseCharge ? "eligible" : "reverse_charge")).map((c) => <option key={c} value={c}>{CREDITS[c]}</option>)}</Field></div>}
                <div className="col-span-6 flex items-center justify-between gap-3">
                  {v.lines.length > 1 ? <button type="button" onClick={() => set({ lines: v.lines.filter((_, n) => n !== i) })} className="min-h-9 text-sm text-danger underline" aria-label={`Remove line ${i + 1}`}>Remove</button> : <span />}
                  <p className="font-medium tabular-nums">{x && formatINR(x.taxable)}</p>
                </div>
                {item && usualRate && l.rate && +usualRate !== +l.rate && <p className="col-span-6 rounded-md border border-sun bg-sun/10 px-3 py-2 text-sm">Your tax rates say {usualRate}% for this item on this date. Check the bill, or ask your CA.</p>}
              </li>
            );
          })}
        </ol>
        {err("lines") && <div className="mt-3"><Message tone="error">{err("lines")}</Message></div>}
        <Button variant="secondary" className="mt-4" onClick={() => set({ lines: [...v.lines, emptyPurchaseLine()] })}>Add line</Button>
        {!isOrder && <p className="mt-3 text-sm text-muted">The law usually blocks credit on food, personal use, most cars, club fees and building work. Choose &quot;Not decided yet&quot; when unsure and ask your CA. For a discount on the whole bill, add a line with a minus price.</p>}
      </Card>

      <Card title={isOrder ? "Total" : "As printed on the paper"}>
        {r && <dl className="mb-4 max-w-sm space-y-1 tabular-nums" data-testid="totals">
          {([["Value before GST", r.taxable], ...(v.interstate ? [["IGST", r.calculated.igst]] : [["CGST", r.calculated.cgst], ["SGST/UTGST", r.calculated.sgst]]), [isOrder ? "Total" : "The lines add up to", r.calculated.total]] as [string, string][]).map(([k, x], i, all) =>
            <div key={k} className={`flex justify-between ${i === all.length - 1 ? "border-t border-line pt-1 font-semibold" : ""}`}><dt>{k}</dt><dd>{formatINR(x)}</dd></div>)}</dl>}
        {!isOrder && <div className="grid gap-4 md:grid-cols-2">
          <Field label={isNote ? "Total credited (Rs)" : "Total to pay (Rs)"} inputMode="decimal" {...bind("total")} />
          <Field label={v.interstate ? "IGST, if it differs" : "CGST, if it differs"} inputMode="decimal" {...bind(v.interstate ? "igst" : "cgst")} hint="Vendors round differently. Up to Rs 1 is accepted." />
        </div>}
        <div className="mt-4 space-y-4"><Field label="Notes" multiline {...bind("notes")} />{isOrder && <Field label="Terms" multiline {...bind("terms")} />}</div>
      </Card>
    </fieldset>
  );
  return (
    <div className="space-y-6">
      {isOrder ? form : (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <aside className="min-w-0 space-y-3 lg:sticky lg:top-4 lg:order-2" aria-label="Bill file">
            <FileView files={files} className="h-72 lg:h-[72vh]" />
            {files.length < 10 && <UploadButton label={files.length ? "Add another page or file" : "Add the PDF or a photo"} onDone={(f) => { setFiles((x) => [...x, f]); draft.setV((o) => ({ ...o, files: [...o.files, f.id] })); }} />}
            {files.length > 0 && <button type="button" className="min-h-9 text-sm text-danger underline" onClick={() => { setFiles([]); set({ files: [] }); }}>Take the {files.length > 1 ? "files" : "file"} off this draft</button>}
          </aside>
          {form}
        </div>)}
      <div className="sticky bottom-0 space-y-3 border-t border-line bg-paper py-4">
        {status && <Message tone={status.tone}>{status.text}{status.tone === "ok" && dirty ? ". Newer changes are not saved yet." : ""}</Message>}
        <div className="flex flex-wrap gap-3">
          <Button onClick={next} disabled={busy}>{busy ? "Working..." : isOrder ? "Finalise order" : "Check and approve"}</Button>
          <Button variant="secondary" disabled={busy} onClick={async () => { if (!valid) return refuse(); setBusy(true); await save(v); setBusy(false); }}>Save draft</Button>
          <Button variant="danger" onClick={discard} disabled={busy}>Discard draft</Button>
        </div>
      </div>
    </div>
  );
}
