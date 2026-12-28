"use client";
import { todayInIndia } from "@/lib/tax/dates";
import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Field, Options } from "@/components/ui/field";
import { BUSINESS_TYPES, sampleNumber, TURNOVER } from "@/lib/schemas/company";
import { saveBank, saveCompany, saveGstin, saveImage, saveSeries } from "@/server/actions/settings";

type CompanyValues = Record<"legalName" | "tradeName" | "businessType" | "pan" | "cin" | "email" | "phone" | "turnoverBand" | "upiId" | "invoiceTerms", string>;
export function CompanyForm({ c }: { c: CompanyValues }) {
  return (
    <ActionForm action={saveCompany} submit="Save company details" busy="Saving..." keep>
      {(e) => <>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Legal name" name="legalName" defaultValue={c.legalName} error={e.legalName} hint="Exactly as on the GST certificate." />
          <Field label="Trade name" name="tradeName" defaultValue={c.tradeName} error={e.tradeName} />
          <Field label="Business type" name="businessType" defaultValue={c.businessType} error={e.businessType}><option value="">Not chosen yet</option><Options of={BUSINESS_TYPES} /></Field>
          <Field label="Highest yearly turnover since 2017-18" name="turnoverBand" defaultValue={c.turnoverBand} error={e.turnoverBand} hint="Decides HSN digits and whether e-invoicing applies."><Options of={TURNOVER} /></Field>
          <Field label="PAN" name="pan" defaultValue={c.pan} error={e.pan} maxLength={10} />
          <Field label="CIN (companies only)" name="cin" defaultValue={c.cin} error={e.cin} maxLength={21} />
          <Field label="Company email" name="email" type="email" defaultValue={c.email} error={e.email} />
          <Field label="Company phone" name="phone" type="tel" defaultValue={c.phone} error={e.phone} />
          <Field label="UPI ID for payments" name="upiId" defaultValue={c.upiId} error={e.upiId} autoComplete="off" hint="Used in the payment QR on invoices. Check it carefully." />
        </div>
        <Field label="Terms printed on invoices" name="invoiceTerms" multiline defaultValue={c.invoiceTerms} error={e.invoiceTerms} />
      </>}
    </ActionForm>
  );
}

type GstinValues = Record<"id" | "gstin" | "line1" | "line2" | "city" | "pincode" | "returnFrequency" | "trackFrom", string>;
export function GstinForm({ g }: { g?: GstinValues }) {
  const p = g ? `${g.id}-` : "new-";
  return (
    <ActionForm action={saveGstin} submit={g ? "Save changes" : "Add GSTIN"} busy="Saving..." className="mt-3 space-y-4" keep={!!g}>
      {(e) => <>
        <input type="hidden" name="id" value={g?.id ?? ""} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field idPrefix={p} label="GSTIN" name="gstin" defaultValue={g?.gstin} readOnly={!!g} error={e.gstin} autoComplete="off" />
          <Field idPrefix={p} label="GST returns are filed" name="returnFrequency" defaultValue={g?.returnFrequency ?? ""} error={e.returnFrequency} hint="Ask your CA if unsure."><option value="">Choose</option><option value="monthly">Every month</option><option value="quarterly">Every quarter (QRMP)</option></Field>
          <Field idPrefix={p} label="First month to track returns for" name="trackFrom" type="month" defaultValue={g?.trackFrom ?? todayInIndia().slice(0, 7)} error={e.trackFrom} hint="The month you start using this app, as YYYY-MM. Start of a quarter if you file every quarter." />
          <Field idPrefix={p} label="Registered address line 1" name="line1" defaultValue={g?.line1} error={e.line1} />
          <Field idPrefix={p} label="Registered address line 2" name="line2" defaultValue={g?.line2} error={e.line2} />
          <Field idPrefix={p} label="City or town" name="city" defaultValue={g?.city} error={e.city} />
          <Field idPrefix={p} label="PIN code" name="pincode" defaultValue={g?.pincode} error={e.pincode} inputMode="numeric" />
        </div>
      </>}
    </ActionForm>
  );
}
export function BankForm() {
  return (
    <ActionForm action={saveBank} submit="Save bank account" busy="Saving..." className="mt-3 space-y-4">
      {(e) => <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name on the account" name="accountName" error={e.accountName} autoComplete="off" />
        <Field label="Bank" name="bankName" error={e.bankName} autoComplete="off" />
        <Field label="Account number" name="accountNumber" error={e.accountNumber} inputMode="numeric" autoComplete="off" />
        <Field label="Account number again" name="confirmNumber" error={e.confirmNumber} inputMode="numeric" autoComplete="off" />
        <Field label="IFSC" name="ifsc" error={e.ifsc} maxLength={11} autoComplete="off" />
        <Field label="Branch" name="branch" error={e.branch} autoComplete="off" />
      </div>}
    </ActionForm>
  );
}
export function ImageForm({ kind }: { kind: "logo" | "signature" }) {
  return (
    <ActionForm action={saveImage} submit={`Save ${kind}`} busy="Uploading..." className="mt-4 max-w-sm space-y-3">
      {(e) => <><input type="hidden" name="kind" value={kind} />
        <Field idPrefix={`${kind}-`} label={`Choose a ${kind} image`} name="file" type="file" accept="image/png,image/jpeg" error={e.file} hint="PNG or JPG, smaller than 1 MB." /></>}
    </ActionForm>
  );
}
export function SeriesForm({ n, readOnly }: { n: { id: string; name: string; gstin: string; prefix: string; digits: number; next: number; used: boolean; fy: string }; readOnly: boolean }) {
  const [v, set] = useState({ prefix: n.prefix, digits: String(n.digits), nextNumber: String(n.next) });
  const p = `${n.id}-`;
  const sample = sampleNumber(v.prefix.toUpperCase(), Math.min(Number(v.digits) || 1, 8), Number(v.nextNumber) || 1, n.fy);
  const change = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => set({ ...v, [k]: e.target.value });
  const head = <p className="font-medium">{n.name}{n.gstin && ` (${n.gstin})`} <span className="font-normal text-muted">next is <span className="tabular-nums text-ink">{sample}</span></span></p>;
  if (readOnly || n.used) return head;
  return (
    <details><summary className="cursor-pointer [&>p]:inline">{head}</summary>
      <ActionForm action={saveSeries} submit={`Save ${n.name.toLowerCase()} numbering`} busy="Saving..." className="mt-3 space-y-4" keep>
        {(e) => <><input type="hidden" name="id" value={n.id} />
          <div className="grid gap-4 md:grid-cols-3">
            <Field idPrefix={p} label="Starts with" name="prefix" value={v.prefix} onChange={change("prefix")} error={e.prefix} autoComplete="off" />
            <Field idPrefix={p} label="Digits" name="digits" value={v.digits} onChange={change("digits")} error={e.digits} inputMode="numeric" />
            <Field idPrefix={p} label="Next number" name="nextNumber" value={v.nextNumber} onChange={change("nextNumber")} error={e.nextNumber} inputMode="numeric" />
          </div></>}
      </ActionForm>
    </details>
  );
}
