"use client";
import { ActionForm } from "@/components/action-form";
import { Field } from "@/components/ui/field";
import { applyPayment, cancelPayment } from "@/server/actions/sales";
import { formatINR } from "@/lib/tax/money";
import type { UnpaidInvoice } from "./spread";

export function UseAdvance({ paymentId, unused, invoices }: { paymentId: string; unused: string; invoices: UnpaidInvoice[] }) {
  return (
    <ActionForm action={applyPayment} submit="Use against this invoice" busy="Saving..." className="max-w-md space-y-4">
      {(e) => <><input type="hidden" name="paymentId" value={paymentId} />
        <Field label="Invoice" name="invoiceId" defaultValue="" error={e.invoiceId}><option value="">Choose an invoice</option>{invoices.map((i) => <option key={i.id} value={i.id}>{i.number}, Rs {formatINR(i.balance)} due</option>)}</Field>
        <Field label="Amount (Rs)" name="amount" inputMode="decimal" defaultValue={unused} error={e.amount} /></>}
    </ActionForm>
  );
}
export function CancelPayment({ id }: { id: string }) {
  return (
    <details><summary className="cursor-pointer text-sm font-medium text-danger">Cancel this payment</summary>
      <ActionForm action={cancelPayment} submit="Cancel payment" busy="Cancelling..." variant="danger" className="mt-3 max-w-md space-y-3">
        {(e) => <><input type="hidden" name="id" value={id} /><Field label="Reason" name="reason" error={e.reason} hint="For example, a bounced cheque. The invoices become due again." /></>}
      </ActionForm>
    </details>
  );
}
