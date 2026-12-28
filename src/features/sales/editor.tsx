"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Check, Field, inputClass, Options } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { computeDraft, supplyOf } from "@/lib/sales/compute";
import { CHALLAN_PURPOSES, DOCS, NOTE_REASONS, type SaleCategory, type SaleCustomer, type SaleGstin, type SaleItem } from "@/lib/sales/types";
import { draftSchema, emptyLine, type DraftValues, type LineValues } from "@/lib/schemas/sales";
import { formatINR } from "@/lib/tax/money";
import { OUTSIDE_INDIA, STATES } from "@/lib/tax/states";
import { discardDraft, issueDocument, saveDraft } from "@/server/actions/sales";

export type EditorData = { customers: SaleCustomer[]; items: SaleItem[]; categories: SaleCategory[]; gstins: SaleGstin[]; /** For notes: decided by the invoice. */ invoice?: { number: string; date: string; place: string } };
const placeName = (c: string) => (c === OUTSIDE_INDIA ? "Outside India" : `${STATES[c] ?? "?"} (${c})`);
const addDays = (date: string, days: number) => { const t = Date.parse(`${date}T00:00:00Z`); return Number.isNaN(t) ? "" : new Date(t + days * 86_400_000).toISOString().slice(0, 10); };

export function DraftEditor({ initial, data, warning }: { initial: DraftValues; data: EditorData; warning?: string }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [server, setServer] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const saveKey = useRef({ id: initial.id, version: initial.version });
  const savedType = useRef(initial.type); // the server turns an invoice with only exempt items into a bill of supply
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const doc = DOCS[v.type];
  const isNote = doc.table === "credit_debit_notes";
  const isInvoice = doc.table === "invoices";
  const isQuote = doc.table === "quotations";
  const isChallan = doc.table === "delivery_challans";
  const maps = useMemo(() => ({ items: new Map(data.items.map((i) => [i.id, i])), categories: new Map(data.categories.map((c) => [c.id, c])) }), [data]);
  const customer = data.customers.find((c) => c.id === v.customerId);
  const gstin = data.gstins.find((g) => g.id === v.gstinId);
  const dirty = v !== saved;

  const { problems, computed } = useMemo(() => {
    const parsed = draftSchema.safeParse(v);
    const problems: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) problems[i.path.slice(0, 3).join(".")] ??= i.message;
    const computed = parsed.success && gstin ? computeDraft(parsed.data, { supplierState: gstin.stateCode, customer, ...maps, rateDate: data.invoice?.date, fixedPlace: data.invoice?.place }) : null;
    return { problems: { ...problems, ...computed?.problems }, computed };
  }, [v, customer, gstin, maps, data.invoice]);
  const valid = Object.keys(problems).length === 0;
  const err = (k: string) => (showAll ? problems[k] : undefined) ?? server[k];
  const r = computed?.result;

  const set = (change: Partial<DraftValues>) => { setServer({}); setV((o) => ({ ...o, ...change })); };
  const setLine = (i: number, change: Partial<LineValues>) => set({ lines: v.lines.map((l, n) => (n === i ? { ...l, ...change } : l)) });
  const bind = (k: keyof DraftValues) => ({ name: k, value: v[k] as string, error: err(k), onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value }) });

  // One save at a time, in order, so an autosave can never overtake a click.
  const save = (values: DraftValues): Promise<boolean> => {
    const run = async () => {
      const res = await saveDraft({ ...values, ...saveKey.current }).catch(() => ({ ok: false as const, error: "No connection. Keep this page open; your entries are still here.", fields: undefined }));
      if (!res.ok) { setServer(res.fields ?? {}); setStatus({ tone: "error", text: res.error }); return false; }
      const first = !saveKey.current.id;
      saveKey.current = { id: res.data!.id, version: res.data!.version };
      savedType.current = res.data!.type;
      setSaved(values);
      setStatus({ tone: "ok", text: `Draft saved at ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date())}` });
      if (first) window.history.replaceState(null, "", `/${doc.section}/${res.data!.id}`);
      return true;
    };
    const next = queue.current.then(run);
    queue.current = next;
    return next;
  };
  useEffect(() => {
    if (!dirty || !valid || busy) return;
    const t = setTimeout(() => void save(v), 2000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save only uses refs and setters
  }, [v, dirty, valid, busy]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const go = (path: string) => { setSaved(v); setTimeout(() => window.location.assign(path), 0); };
  const refuse = () => { setShowAll(true); setStatus({ tone: "error", text: problems.lines ?? "Please correct the highlighted fields." }); };
  const saveNow = async () => { if (!valid) return refuse(); setBusy(true); await save(v); setBusy(false); };
  const issue = async () => {
    if (!valid || !r) return refuse();
    if (!window.confirm(`Issue this ${doc.name} for Rs ${formatINR(r.total)}? It gets a number and can no longer be changed.`)) return;
    setBusy(true);
    if (await save(v)) {
      const res = await issueDocument({ type: v.type, ...saveKey.current }).catch(() => ({ ok: false as const, error: "No connection. Refresh this page to see whether it was issued." }));
      if (res.ok) return go(`/${doc.section}/${saveKey.current.id}?issued=1`);
      setStatus({ tone: "error", text: res.error });
    }
    setBusy(false);
  };
  const discard = async () => {
    if (!window.confirm("Discard this draft? It cannot be brought back.")) return;
    setBusy(true);
    await queue.current;
    if (saveKey.current.id) {
      const res = await discardDraft({ type: v.type, id: saveKey.current.id });
      if (!res.ok) { setStatus({ tone: "error", text: res.error }); setBusy(false); return; }
    }
    go(`/${doc.section}`);
  };

  const chooseCustomer = (id: string) => {
    const c = data.customers.find((x) => x.id === id);
    set({ customerId: id, shippingAddressId: "", placeOfSupply: "", placeReason: "", underLut: false, ...(isInvoice && c ? { dueDate: addDays(v.documentDate, c.creditDays) } : {}) });
  };
  const chooseItem = (i: number, id: string) => {
    const item = maps.items.get(id);
    setLine(i, { itemId: id, description: item?.description ?? "", unitPrice: item?.salePrice ?? "0", serials: "" });
  };
  const supply = customer ? supplyOf(customer.registration) : "domestic";
  const suggested = computed?.suggested;
  const cell = `${inputClass} px-2`;

  return (
    <div className="space-y-6">
      {warning && <Message tone="error">{warning}</Message>}
      <fieldset disabled={busy} className="space-y-6">
        <Card title="Details">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <Field label="Customer" name="customerId" value={v.customerId} disabled={isNote} error={err("customerId")} onChange={(e) => chooseCustomer(e.target.value)}>
                <option value="">Choose a customer</option>
                {data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.gstin ? ` (${c.gstin})` : ""}</option>)}
              </Field>
            </div>
            {data.gstins.length > 1 && <Field label="Your GSTIN" name="gstinId" value={v.gstinId} disabled={isNote} error={err("gstinId")} onChange={(e) => set({ gstinId: e.target.value })}>
              {data.gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</Field>}
            <Field label="Date" type="date" {...bind("documentDate")} onChange={(e) => set({ documentDate: e.target.value, ...(isInvoice && customer ? { dueDate: addDays(e.target.value, customer.creditDays) } : {}) })} />
            {(isInvoice || isQuote) && <Field label={isQuote ? "Valid until" : "Payment due"} type="date" {...bind("dueDate")} />}
            {customer && !isNote && customer.addresses.length > 1 && <Field label="Deliver to" name="shippingAddressId" value={v.shippingAddressId} error={err("shippingAddressId")} onChange={(e) => set({ shippingAddressId: e.target.value })}>
              <option value="">Same as billing address</option>
              {customer.addresses.filter((a) => a.kind === "shipping").map((a) => <option key={a.id} value={a.id}>{a.text}</option>)}</Field>}
            {isNote && <>
              <Field label="Reason" name="noteReason" value={v.noteReason} onChange={(e) => set({ noteReason: e.target.value })}><Options of={NOTE_REASONS} /></Field>
              <p className="self-end text-sm text-muted md:col-span-3">For invoice {data.invoice?.number}. The customer, place of supply and tax rates come from that invoice.{v.type === "credit_note" && " Keep only the lines and quantities being credited."}</p>
              {v.type === "credit_note" && <Check label="Put the returned goods back into stock" name="returnToStock" checked={v.returnToStock} onChange={(e) => set({ returnToStock: e.target.checked })} />}
            </>}
            {isChallan && <>
              <Field label="Purpose" name="purpose" value={v.purpose} onChange={(e) => set({ purpose: e.target.value })} hint={v.purpose === "supply" ? "Only when the invoice cannot be made before the goods leave." : undefined}><Options of={CHALLAN_PURPOSES} /></Field>
              <Field label="Vehicle number" {...bind("vehicleNumber")} />
            </>}
            {!isNote && <><Field label="Customer's order number" {...bind("customerReference")} /><Field label="Order date" type="date" {...bind("customerReferenceDate")} /></>}
          </div>
        </Card>

        <Card title="Items">
          <ol className="space-y-4">
            {v.lines.map((l, i) => {
              const item = maps.items.get(l.itemId);
              const x = r?.lines[i];
              const p = `line${i}-`;
              const e = (k: string) => err(`lines.${i}.${k}`);
              return (
                <li key={i} className="grid grid-cols-6 gap-3 border-b border-line pb-4 last:border-0 md:grid-cols-12" aria-label={`Line ${i + 1}`}>
                  <div className="col-span-6 md:col-span-5">
                    <Field idPrefix={p} label="Item" name="itemId" value={l.itemId} error={e("itemId")} onChange={(ev) => chooseItem(i, ev.target.value)}>
                      <option value="">Choose an item</option>
                      {data.items.map((o) => <option key={o.id} value={o.id}>{o.code}  {o.name}</option>)}
                    </Field>
                  </div>
                  <div className="col-span-2 md:col-span-2"><Field idPrefix={p} label={`Quantity${item ? ` (${item.unit})` : ""}`} name="quantity" inputMode="decimal" value={l.quantity} error={e("quantity")} onChange={(ev) => setLine(i, { quantity: ev.target.value })} /></div>
                  <div className="col-span-2 md:col-span-2"><Field idPrefix={p} label="Price (Rs)" name="unitPrice" inputMode="decimal" value={l.unitPrice} error={e("unitPrice")} onChange={(ev) => setLine(i, { unitPrice: ev.target.value })} /></div>
                  <div className="col-span-2 md:col-span-1"><Field idPrefix={p} label="Disc. %" name="discountPercent" inputMode="decimal" value={l.discountPercent} error={e("discountPercent")} onChange={(ev) => setLine(i, { discountPercent: ev.target.value })} /></div>
                  <div className="col-span-6 flex items-start justify-between gap-2 md:col-span-2 md:flex-col md:items-end md:pt-6">
                    <p className="text-right font-medium tabular-nums">{x ? formatINR(x.taxable) : ""}<span className="block text-sm font-normal text-muted">{x?.parts.map((q) => `${q.rate}%`).join(" and ")}</span></p>
                    {v.lines.length > 1 && <button type="button" onClick={() => set({ lines: v.lines.filter((_, n) => n !== i) })} className="text-sm text-danger underline" aria-label={`Remove line ${i + 1}`}>Remove</button>}
                  </div>
                  <div className="col-span-6 md:col-span-12"><label className="sr-only" htmlFor={`${p}description`}>Description</label>
                    <input id={`${p}description`} value={l.description} placeholder="Extra description (optional)" onChange={(ev) => setLine(i, { description: ev.target.value })} className={cell} /></div>
                  {x && x.parts.length > 1 && <p className="col-span-6 text-sm text-muted md:col-span-12">Goods {formatINR(x.parts[0].taxable)} at {x.parts[0].rate}%, installation {formatINR(x.parts[1].taxable)} at {x.parts[1].rate}%.</p>}
                  {item?.trackSerials && !isQuote && <div className="col-span-6 md:col-span-12"><Field idPrefix={p} label="Serial numbers" multiline name="serials" value={l.serials} error={e("serials")} hint="One for each piece. Separate with a space, comma or new line." onChange={(ev) => setLine(i, { serials: ev.target.value })} /></div>}
                  {item?.trackStock && (isInvoice || isChallan) && Number(l.quantity) > Number(item.onHand) && <p className="col-span-6 rounded-md border border-sun bg-sun/10 px-3 py-2 text-sm md:col-span-12">Only {item.onHand} {item.unit} in stock. You can still continue; stock will show as below zero.</p>}
                </li>
              );
            })}
          </ol>
          {err("lines") && <div className="mt-3"><Message tone="error">{err("lines")}</Message></div>}
          <Button variant="secondary" className="mt-4" onClick={() => set({ lines: [...v.lines, emptyLine()] })}>Add line</Button>
        </Card>

        <div className="grid items-start gap-6 md:grid-cols-2">
          <Card title="More options">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <Field label="Discount on the whole (Rs)" inputMode="decimal" {...bind("invoiceDiscount")} />
                <Field label="Freight (Rs)" inputMode="decimal" {...bind("freight")} />
              </div>
              {!isNote && suggested && <>
                <Field label="Place of supply" name="placeOfSupply" value={v.placeOfSupply} error={err("placeOfSupply")} hint={suggested.reason} onChange={(e) => set({ placeOfSupply: e.target.value, ...(e.target.value ? {} : { placeReason: "" }) })}>
                  <option value="">{placeName(suggested.state)}, suggested</option>
                  {Object.keys(STATES).filter((c) => c !== suggested.state).map((c) => <option key={c} value={c}>{placeName(c)}</option>)}
                </Field>
                {v.placeOfSupply && v.placeOfSupply !== suggested.state && <Field label="Why is it different?" {...bind("placeReason")} />}
              </>}
              {!isNote && supply !== "domestic" && <>
                <Check label="Without tax, under a Letter of Undertaking (LUT)" name="underLut" checked={v.underLut} error={err("underLut")} onChange={(e) => set({ underLut: e.target.checked })} />
                {v.underLut && <Field label="LUT number" {...bind("lutReference")} />}
              </>}
              {!isNote && <Check label="Customer pays the GST (reverse charge)" name="reverseCharge" checked={v.reverseCharge} error={err("reverseCharge")} onChange={(e) => set({ reverseCharge: e.target.checked })} />}
              <Check label="Round the total to the nearest rupee" name="roundToRupee" checked={v.roundToRupee} onChange={(e) => set({ roundToRupee: e.target.checked })} />
              <Field label="Notes on the document" multiline {...bind("notes")} />
              <Field label="Terms" multiline {...bind("terms")} />
            </div>
          </Card>
          <Card title="Total">
            {r ? (
              <dl className="space-y-2 tabular-nums" data-testid="totals">
                {([["Taxable value", r.taxable], ...(r.interState ? [["IGST", r.igst]] : [["CGST", r.cgst], [r.stateTaxName, r.sgst]]), ["Round-off", r.roundOff]] as [string, string][]).map(([k, x]) =>
                  <div key={k} className="flex justify-between"><dt className="text-muted">{k}</dt><dd>{formatINR(x)}</dd></div>)}
                <div className="flex justify-between border-t border-line pt-2 text-lg font-semibold"><dt>Total</dt><dd>Rs {formatINR(r.total)}</dd></div>
                <p className="text-sm text-muted">Place of supply: {placeName(computed!.place!)}</p>
              </dl>
            ) : <p className="text-muted">Choose a customer and an item to see the total.</p>}
          </Card>
        </div>
      </fieldset>
      <div className="sticky bottom-0 space-y-3 border-t border-line bg-paper py-4">
        {status && <Message tone={status.tone}>{status.text}{status.tone === "ok" && dirty ? ". Newer changes are not saved yet." : ""}</Message>}
        <div className="flex flex-wrap gap-3">
          <Button onClick={issue} disabled={busy}>{busy ? "Working..." : `Issue ${doc.name}`}</Button>
          <Button variant="secondary" onClick={saveNow} disabled={busy}>Save draft</Button>
          <Button variant="secondary" disabled={busy || !valid} onClick={async () => { if (!dirty || (await save(v))) window.open(`/files/documents/${savedType.current}/${saveKey.current.id}`, "_blank", "noopener"); }}>Preview PDF</Button>
          <Button variant="danger" onClick={discard} disabled={busy}>Discard draft</Button>
        </div>
      </div>
    </div>
  );
}
