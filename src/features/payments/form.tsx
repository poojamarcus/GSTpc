"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Check, Field, Options } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { PAYMENT_MODES, type SaleCategory, type SaleGstin } from "@/lib/sales/types";
import { paymentSchema } from "@/lib/schemas/sales";
import { D, formatINR } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import { recordPayment } from "@/server/actions/sales";
import { spread, type UnpaidInvoice } from "./spread";

type Data = { customers: { id: string; name: string; state: string }[]; invoices: UnpaidInvoice[]; categories: SaleCategory[]; gstins: SaleGstin[]; today: string; requestId: string; start?: { customerId: string; gstinId: string; invoiceId: string; amount: string } };
const num = (s: string) => { const t = s.replace(/[,\s]/g, "") || "0"; return /^\d+(\.\d*)?$/.test(t) ? new D(t) : new D(0); };

export function PaymentForm({ data }: { data: Data }) {
  const router = useRouter();
  const [v, setV] = useState({ customerId: data.start?.customerId ?? "", gstinId: data.start?.gstinId ?? data.gstins[0].id, receivedOn: data.today, amount: data.start?.amount ?? "", tdsAmount: "0", mode: "bank", reference: "", notes: "",
    advance: false, advanceFor: "", advancePlace: "", advanceCategoryId: "" });
  const [typed, setTyped] = useState<Record<string, string> | null>(null); // null: filled in automatically
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (c: Partial<typeof v>) => { setErrors({}); setV((o) => ({ ...o, ...c })); };
  const bind = (k: "amount" | "tdsAmount" | "receivedOn" | "reference" | "notes" | "advanceFor") => ({ name: k, value: v[k], error: errors[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value }) });

  const open = data.invoices.filter((i) => i.customerId === v.customerId && i.gstinId === v.gstinId);
  const first = data.start && open.find((i) => i.id === data.start!.invoiceId);
  const total = num(v.amount).plus(num(v.tdsAmount));
  const use = v.advance ? {} : (typed ?? spread(total, first ? [first, ...open.filter((i) => i !== first)] : open));
  const used = open.reduce((a, i) => a.plus(num(use[i.id] ?? "0")), new D(0));
  const left = total.minus(used);
  const over = open.find((i) => num(use[i.id] ?? "0").gt(i.balance));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFailure("");
    const input = { ...v, requestId: data.requestId, allocations: open.map((i) => ({ invoiceId: i.id, amount: use[i.id] ?? "0" })) };
    const parsed = paymentSchema.safeParse(input);
    const problems: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) problems[String(i.path[0])] ??= i.message;
    if (left.isNegative()) problems.allocations = "You have used more than was received.";
    if (over) problems.allocations = `Only Rs ${formatINR(over.balance)} is due on ${over.number}.`;
    if (Object.keys(problems).length) { setErrors(problems); setFailure("Please correct the highlighted fields."); return; }
    setBusy(true);
    const r = await recordPayment(input).catch(() => ({ ok: false as const, error: "No connection. Press Save again; the payment will not be saved twice.", fields: undefined }));
    if (r.ok) return router.push(`/payments/${r.data!.id}?saved=1`);
    setBusy(false);
    setErrors(r.fields ?? {});
    setFailure(r.error);
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <Card title="Payment">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Customer" name="customerId" value={v.customerId} error={errors.customerId} onChange={(e) => { setTyped(null); set({ customerId: e.target.value, advancePlace: data.customers.find((c) => c.id === e.target.value)?.state ?? "" }); }}>
            <option value="">Choose a customer</option>{data.customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
          {data.gstins.length > 1 && <Field label="Your GSTIN" name="gstinId" value={v.gstinId} onChange={(e) => { setTyped(null); set({ gstinId: e.target.value }); }}>{data.gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</Field>}
          <Field label="Date received" type="date" {...bind("receivedOn")} />
          <Field label="Amount received (Rs)" inputMode="decimal" {...bind("amount")} />
          <Field label="TDS deducted by the customer (Rs)" inputMode="decimal" {...bind("tdsAmount")} hint="Counts as paid. Ask the customer for the TDS certificate." />
          <Field label="How" name="mode" value={v.mode} onChange={(e) => set({ mode: e.target.value })}><Options of={PAYMENT_MODES} /></Field>
          <Field label="Reference" {...bind("reference")} hint="UTR, UPI or cheque number." />
          <div className="md:col-span-2"><Field label="Notes" {...bind("notes")} /></div>
        </div>
      </Card>
      {v.customerId && <Card title="What is it for?">
        <Check label="Advance for work or goods not invoiced yet" name="advance" checked={v.advance} error={errors.advance} onChange={(e) => set({ advance: e.target.checked, advancePlace: v.advancePlace || (data.customers.find((c) => c.id === v.customerId)?.state ?? "") })} />
        {v.advance ? (
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2"><Field label="Advance for" {...bind("advanceFor")} hint="A numbered receipt voucher is made with this description." /></div>
            <Field label="GST on the advance" name="advanceCategoryId" value={v.advanceCategoryId} error={errors.advanceCategoryId} onChange={(e) => set({ advanceCategoryId: e.target.value })} hint="GST is due when a service advance is received. For mixed contracts ask your CA.">
              <option value="">Goods only: no GST now</option>{data.categories.filter((c) => !c.isExempt).map((c) => <option key={c.id} value={c.id}>Service: {c.name}</option>)}</Field>
            <Field label="Place of supply" name="advancePlace" value={v.advancePlace} error={errors.advancePlace} onChange={(e) => set({ advancePlace: e.target.value })}>
              <option value="">Not known yet (treated as another state)</option>{Object.entries(STATES).map(([c, n]) => <option key={c} value={c}>{n} ({c})</option>)}</Field>
          </div>
        ) : open.length ? (
          <div className="mt-3 space-y-3">
            {open.map((i) => (
              <div key={i.id} className="grid grid-cols-[1fr_9rem] items-center gap-3">
                <label htmlFor={`use-${i.id}`}><span className="font-medium">{i.number}</span><span className="block text-sm text-muted">{i.date.split("-").reverse().join("-")}, Rs {formatINR(i.balance)} due</span></label>
                <input id={`use-${i.id}`} inputMode="decimal" value={use[i.id] ?? ""} placeholder="0" onChange={(e) => { setErrors({}); setTyped({ ...use, [i.id]: e.target.value }); }} className="min-h-10 rounded-md border border-line bg-card px-3 text-right tabular-nums" />
              </div>))}
            <p className="border-t border-line pt-3 text-right text-sm" data-testid="left">{left.isNegative() ? `Rs ${formatINR(left.abs())} too much is used` : left.isZero() ? "All of it is used" : `Rs ${formatINR(left)} is kept for later invoices`}</p>
          </div>
        ) : <p className="mt-2 text-sm text-muted">This customer has no unpaid invoices. The money is kept for later invoices.</p>}
        {errors.allocations && <div className="mt-3"><Message tone="error">{errors.allocations}</Message></div>}
      </Card>}
      {failure && <Message tone="error">{failure}</Message>}
      <div className="flex gap-3"><Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save payment"}</Button><Button variant="secondary" onClick={() => router.push("/payments")}>Cancel</Button></div>
    </form>
  );
}
