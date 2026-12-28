"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field, Options } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { spread } from "@/features/payments/spread";
import { legalNotice } from "@/lib/purchases/ageing";
import { EXPENSE_CATEGORIES, type StoredFile } from "@/lib/purchases/types";
import { PAYMENT_MODES } from "@/lib/sales/types";
import { expenseSchema, vendorPaymentSchema } from "@/lib/schemas/purchases";
import { D, formatINR } from "@/lib/tax/money";
import type { ActionResult } from "@/server/action";
import { payVendor, recordExpense } from "@/server/actions/purchases";
import type { OpenBill } from "@/server/purchases/lists";
import { FileView, UploadButton } from "./files";

const num = (s: string) => { const t = s.replace(/[,\s]/g, "") || "0"; return /^\d+(\.\d*)?$/.test(t) ? new D(t) : new D(0); };
const dmy = (iso: string) => iso.split("-").reverse().join("-");

/** Money is saved once, even if Save is pressed again after a lost connection. */
function useMoneyForm<V extends Record<string, string>>(start: V, schema: z.ZodType, send: (input: unknown) => Promise<ActionResult<{ id: string }>>, path: string) {
  const router = useRouter();
  const [v, setV] = useState(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (c: Partial<V>) => { setErrors({}); setV((o) => ({ ...o, ...c })); };
  const bind = (k: keyof V & string) => ({ name: k, value: v[k], error: errors[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => set({ [k]: e.target.value } as Partial<V>) });
  const submit = async (input: Record<string, unknown>, more: Record<string, string> = {}) => {
    setFailure("");
    const parsed = schema.safeParse(input);
    const problems: Record<string, string> = { ...more };
    if (!parsed.success) for (const i of parsed.error.issues) problems[String(i.path[0])] ??= i.message;
    if (Object.keys(problems).length) { setErrors(problems); setFailure("Please correct the highlighted fields."); return; }
    setBusy(true);
    const r = await send(input).catch(() => ({ ok: false as const, error: "No connection. Press Save again; it will not be saved twice.", fields: undefined }));
    if (r.ok) return router.push(`${path}/${r.data!.id}?saved=1`);
    setBusy(false);
    setErrors(r.fields ?? {});
    setFailure(r.error);
  };
  return { v, set, bind, errors, setErrors, failure, busy, submit, back: () => router.push(path) };
}

export function VendorPaymentForm({ data }: { data: { vendors: { id: string; name: string }[]; bills: OpenBill[]; today: string; requestId: string; start?: OpenBill } }) {
  const f = useMoneyForm({ vendorId: data.start?.vendorId ?? "", paidOn: data.today, amount: data.start?.balance ?? "", tdsAmount: "0", mode: "bank", reference: "", notes: "" }, vendorPaymentSchema, payVendor, "/vendor-payments");
  const [typed, setTyped] = useState<Record<string, string> | null>(null); // null: filled in automatically
  const open = data.bills.filter((b) => b.vendorId === f.v.vendorId);
  const total = num(f.v.amount).plus(num(f.v.tdsAmount));
  const use = typed ?? spread(total, [...open.filter((b) => b.id === data.start?.id), ...open.filter((b) => b.id !== data.start?.id)]);
  const left = total.minus(open.reduce((a, b) => a.plus(num(use[b.id] ?? "0")), new D(0)));
  const over = open.find((b) => num(use[b.id] ?? "0").gt(b.balance));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const problem = over ? `Only Rs ${formatINR(over.balance)} is due on ${over.number}.` : left.isNegative() ? "You have used more than was paid." : "";
    void f.submit({ ...f.v, requestId: data.requestId, allocations: open.map((b) => ({ billId: b.id, amount: use[b.id] ?? "0" })) }, problem ? { allocations: problem } : {});
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-6">
      <Message tone="info">This records a payment you have already made. The app does not move any money.</Message>
      <Card title="Payment">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Vendor" name="vendorId" value={f.v.vendorId} error={f.errors.vendorId} onChange={(e) => { setTyped(null); f.set({ vendorId: e.target.value }); }}><option value="">Choose a vendor</option>{data.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Field>
          <Field label="Date paid" type="date" {...f.bind("paidOn")} />
          <Field label="Amount paid (Rs)" inputMode="decimal" {...f.bind("amount")} />
          <Field label="TDS you deducted (Rs)" inputMode="decimal" {...f.bind("tdsAmount")} hint="Counts as paid. You deposit it with the income tax department." />
          <Field label="How" name="mode" value={f.v.mode} onChange={(e) => f.set({ mode: e.target.value })}><Options of={PAYMENT_MODES} /></Field>
          <Field label="Reference" {...f.bind("reference")} hint="UTR, UPI or cheque number." />
          <div className="md:col-span-2"><Field label="Notes" {...f.bind("notes")} /></div>
        </div>
      </Card>
      {f.v.vendorId && <Card title="Which bills?">
        {open.length ? <div className="space-y-3">
          {open.map((b) => {
            const law = legalNotice(b.msmeDate, data.today);
            return (
              <div key={b.id} className="grid grid-cols-[1fr_9rem] items-center gap-3">
                <label htmlFor={`use-${b.id}`}><span className="font-medium">{b.number}</span><span className="block text-sm text-muted">{dmy(b.date)}, Rs {formatINR(b.balance)} due</span>{law && <span className={`block text-sm ${law.late ? "text-danger" : ""}`}>{law.text}</span>}</label>
                <input id={`use-${b.id}`} inputMode="decimal" value={use[b.id] ?? ""} placeholder="0" onChange={(e) => { f.setErrors({}); setTyped({ ...use, [b.id]: e.target.value }); }} className="min-h-10 rounded-md border border-line bg-card px-3 text-right tabular-nums" />
              </div>);
          })}
          <p className="border-t border-line pt-3 text-right text-sm" data-testid="left">{left.isNegative() ? `Rs ${formatINR(left.abs())} too much is used` : left.isZero() ? "All of it is used" : `Rs ${formatINR(left)} is kept for later bills`}</p>
        </div> : <p className="text-sm text-muted">No unpaid bills from this vendor. The money is kept as an advance for later bills.</p>}
        {f.errors.allocations && <div className="mt-3"><Message tone="error">{f.errors.allocations}</Message></div>}
      </Card>}
      {f.failure && <Message tone="error">{f.failure}</Message>}
      <div className="flex gap-3"><Button type="submit" disabled={f.busy}>{f.busy ? "Saving..." : "Save payment"}</Button><Button variant="secondary" onClick={f.back}>Back</Button></div>
    </form>
  );
}

export function ExpenseForm({ data }: { data: { today: string; requestId: string; file?: StoredFile; projects: { id: string; name: string }[]; project: string } }) {
  const f = useMoneyForm({ date: data.today, category: "", paidTo: "", description: "", amount: "", mode: "bank", reference: "", projectId: data.project }, expenseSchema, recordExpense, "/expenses");
  const [file, setFile] = useState(data.file);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void f.submit({ ...f.v, requestId: data.requestId, fileId: file?.id ?? "" }); }} noValidate className="space-y-6">
      <Message tone="info">If the paper is a GST bill in your company&apos;s name, enter it under Vendor bills instead. Only then can you claim the GST.</Message>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card title="Expense">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Date" type="date" {...f.bind("date")} />
            <Field label="What for" name="category" value={f.v.category} error={f.errors.category} onChange={(e) => f.set({ category: e.target.value })}><option value="">Choose</option><Options of={EXPENSE_CATEGORIES} /></Field>
            <Field label="Paid to" {...f.bind("paidTo")} />
            <Field label="Amount (Rs)" inputMode="decimal" {...f.bind("amount")} hint="The full amount, with any tax." />
            <Field label="How" name="mode" value={f.v.mode} onChange={(e) => f.set({ mode: e.target.value })}><Options of={PAYMENT_MODES} /></Field>
            <Field label="Reference" {...f.bind("reference")} />
            {data.projects.length > 0 && <Field label="Project" name="projectId" value={f.v.projectId} error={f.errors.projectId} onChange={(e) => f.set({ projectId: e.target.value })}><option value="">None</option>{data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>}
            <div className="md:col-span-2"><Field label="Details" {...f.bind("description")} /></div>
          </div>
        </Card>
        <Card title="Receipt"><div className="space-y-3">{file ? <FileView files={[file]} className="h-72" /> : <UploadButton label="Add the PDF or a photo" onDone={setFile} />}</div></Card>
      </div>
      {f.failure && <Message tone="error">{f.failure}</Message>}
      <div className="flex gap-3"><Button type="submit" disabled={f.busy}>{f.busy ? "Saving..." : "Save expense"}</Button><Button variant="secondary" onClick={f.back}>Back</Button></div>
    </form>
  );
}
