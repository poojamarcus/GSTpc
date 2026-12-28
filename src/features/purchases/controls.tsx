"use client";
import { useRouter } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { LIMITS } from "@/lib/purchases/types";
import { formatINR } from "@/lib/tax/money";
import type { ActionResult } from "@/server/action";
import { applyVendorPayment, approveBill, cancelBill, cancelExpense, cancelReceipt, cancelVendorPayment, decideCredit, deleteFile, endOrder, setLimit } from "@/server/actions/purchases";
import { UploadButton } from "./files";

type Act = (p: ActionResult | null, f: FormData) => Promise<ActionResult>;
function ReasonForm({ action, id, what, submit, hint, extra }: { action: Act; id: string; what: string; submit: string; hint: string; extra?: Record<string, string> }) {
  return (
    <details>
      <summary className="cursor-pointer py-1 text-sm font-medium text-danger">{what}</summary>
      <ActionForm action={action} submit={submit} busy="Working..." variant="danger" className="mt-3 max-w-md space-y-3">
        {(e) => <><input type="hidden" name="id" value={id} />{Object.entries(extra ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <Field label="Reason" name="reason" error={e.reason} hint={hint} idPrefix={`${submit}-`} /></>}
      </ActionForm>
    </details>
  );
}
export const CloseOrder = ({ id }: { id: string }) => <ReasonForm action={endOrder} id={id} extra={{ how: "closed" }} what="Close this order" submit="Close order" hint="Use this when nothing more will come. It cannot be undone." />;
export const CancelOrder = ({ id }: { id: string }) => <ReasonForm action={endOrder} id={id} extra={{ how: "cancelled" }} what="Cancel this order" submit="Cancel order" hint="It cannot be undone. The number stays used. Tell the vendor yourself." />;
export const CancelReceipt = ({ id }: { id: string }) => <ReasonForm action={cancelReceipt} id={id} what="Cancel this receipt" submit="Cancel receipt" hint="The goods leave stock again. It cannot be undone." />;
export const CancelBill = ({ id, name }: { id: string; name: string }) => <ReasonForm action={cancelBill} id={id} what={`Cancel this ${name}`} submit={`Cancel ${name}`} hint="It cannot be undone. You can enter it again afterwards." />;
export const CancelVendorPayment = ({ id }: { id: string }) => <ReasonForm action={cancelVendorPayment} id={id} what="Cancel this payment" submit="Cancel payment" hint="For example, a bounced cheque. The bills become due again." />;
export const CancelExpense = ({ id }: { id: string }) => <ReasonForm action={cancelExpense} id={id} what="Cancel this expense" submit="Cancel expense" hint="To correct a mistake, cancel it and enter it again." />;

export function ApproveForm({ id, version, differs }: { id: string; version: string; differs: boolean }) {
  return (
    <ActionForm action={approveBill} submit="Approve" busy="Approving..." className="max-w-xl space-y-4">
      {(e) => <><input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} />
        {differs ? <Field label="Why do you accept the differences?" name="note" error={e.note} hint="For example, who agreed to it and when." /> : <input type="hidden" name="note" value="" />}
        <p className="text-sm text-muted">After approval it can no longer be changed, only cancelled.</p></>}
    </ActionForm>
  );
}
export function DecideCredit({ id, name }: { id: string; name: string }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label={`Input credit for ${name}`}>
      {(["yes", "no"] as const).map((c) => <ActionForm key={c} action={decideCredit} submit={c === "yes" ? "Claim credit" : "Cannot claim"} busy="Saving..." variant="secondary" className="space-y-2">
        {() => <><input type="hidden" name="id" value={id} /><input type="hidden" name="claim" value={c} /></>}</ActionForm>)}
    </div>
  );
}
export function UsePayment({ paymentId, unused, bills }: { paymentId: string; unused: string; bills: { id: string; number: string; balance: string }[] }) {
  return (
    <ActionForm action={applyVendorPayment} submit="Use against this bill" busy="Saving..." className="max-w-md space-y-4">
      {(e) => <><input type="hidden" name="paymentId" value={paymentId} />
        <Field label="Bill" name="billId" defaultValue="" error={e.billId}><option value="">Choose a bill</option>{bills.map((b) => <option key={b.id} value={b.id}>{b.number}, Rs {formatINR(b.balance)} due</option>)}</Field>
        <Field label="Amount (Rs)" name="amount" inputMode="decimal" defaultValue={unused} error={e.amount} /></>}
    </ActionForm>
  );
}
export function InboxUpload() {
  const router = useRouter();
  return <UploadButton label="Add photos or PDFs of bills" onDone={() => router.refresh()} />;
}
export function DeleteFile({ id, name }: { id: string; name: string }) {
  return (
    <details><summary className="cursor-pointer py-1 text-sm text-danger" aria-label={`Delete ${name}`}>Delete</summary>
      <ActionForm action={deleteFile} submit="Delete for good" busy="Deleting..." variant="danger" className="mt-2">{() => <input type="hidden" name="id" value={id} />}</ActionForm></details>
  );
}
export function LimitForm({ code, days, from, source }: { code: keyof typeof LIMITS; days: number; from: string; source: string }) {
  return (
    <details><summary className="cursor-pointer py-1 text-sm font-medium text-brand">The law changed</summary>
      <ActionForm action={setLimit} submit="Save new limit" busy="Saving..." className="mt-3 max-w-md space-y-3">
        {(e) => <><input type="hidden" name="code" value={code} />
          <Field label={{ km: "Kilometres", hours: "Hours", days: "Days", day: "Day of the month", month: "Month number", rupees: "Rupees", years: "Years", months: "Months" }[LIMITS[code].unit]} name="days" idPrefix={code} inputMode="numeric" defaultValue={days} error={e.days} />
          <Field label="Applies from" name="from" idPrefix={code} type="date" defaultValue={from} error={e.from} />
          <Field label="Where this comes from" name="source" idPrefix={code} error={e.source} defaultValue="" hint={`Now: ${source}`} /></>}
      </ActionForm></details>
  );
}
