"use client";
import { useState, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { Check, Field, Options } from "@/components/ui/field";
import { FIGURES, IMS, type FigureKind, type ImsAction, type ReturnType } from "@/lib/gst/types";
import { acceptAllMatched, acceptMatch, fileReturn, importGstr2b, planReturn, recordIms, recordImsTyped, reopenReturn, setCreditRule, setFigure, skipReturn, undoMatch, uploadAcknowledgement } from "@/server/actions/gst";
import { moveCredit } from "@/server/actions/purchases";

const Hidden = (v: Record<string, string>) => <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;
export const Fold = ({ title, children, danger = false }: { title: string; children: ReactNode; danger?: boolean }) =>
  <details><summary className={`cursor-pointer py-1 text-sm font-medium ${danger ? "text-danger" : "text-brand"}`}>{title}</summary><div className="mt-3 max-w-md">{children}</div></details>;

export function FileForm({ id, type, digest, today }: { id: string; type: ReturnType; digest: string; today: string }) {
  const pay = type === "pmt06";
  return (
    <ActionForm action={fileReturn} submit={pay ? "Mark as paid" : "Mark as filed"} busy="Saving..." className="space-y-3">
      {(e) => <><Hidden id={id} digest={digest} />
        <Field label={pay ? "Challan number (CPIN or CIN)" : "ARN from the portal"} name="reference" autoComplete="off" autoCapitalize="characters" error={e.reference} hint={pay ? "14 or 17 characters" : "15 letters and digits"} />
        <Field label={pay ? "Paid on" : "Filed on"} name="filedOn" type="date" defaultValue={today} error={e.filedOn} />
        {type !== "gstr1" && type !== "iff" ? <Field label={pay ? "Amount paid (Rs)" : "Challan amount paid, if any (Rs)"} name="amount" inputMode="decimal" error={e.amount} /> : null}
        <Field label="Note" name="note" error={e.note} />
        <Check name="confirm" label={pay ? "The payment went through" : digest ? "The figures on the portal are the same as here" : "It is filed on the portal"} error={e.confirm} />
        {(type === "gstr1" || type === "iff") && <p className="text-sm text-muted">This locks the documents of the period. Later corrections go through credit and debit notes.</p>}</>}
    </ActionForm>
  );
}
export const PlanForm = ({ id, people, responsible, due, normal, note }: { id: string; people: Record<string, string>; responsible: string; due: string; normal: boolean; note: string }) => (
  <Fold title="Change person or due date"><ActionForm action={planReturn} submit="Save" busy="Saving..." variant="secondary" className="space-y-3" keep>
    {(e) => <><Hidden id={id} /><Field label="Person responsible" name="responsible" defaultValue={responsible} error={e.responsible}><option value="">Nobody in particular</option><Options of={people} /></Field>
      <Field label="New due date" name="due" type="date" defaultValue={normal ? "" : due} error={e.due} hint="Only when the government extended this one. Leave empty for the normal date." />
      <Field label="Which notification extended it?" name="dueNote" defaultValue={note} error={e.dueNote} /></>}</ActionForm></Fold>
);
const ReasonForm = ({ id, title, submit, action, hint, danger }: { id: string; title: string; submit: string; action: typeof skipReturn; hint: string; danger?: boolean }) => (
  <Fold title={title} danger={danger}><ActionForm action={action} submit={submit} busy="Saving..." variant={danger ? "danger" : "secondary"} className="space-y-3">
    {(e) => <><Hidden id={id} /><p className="text-sm text-muted">{hint}</p><Field label="Reason" name="reason" idPrefix={`${submit}-`} error={e.reason} /></>}</ActionForm></Fold>
);
export const SkipReturn = ({ id }: { id: string }) => <ReasonForm id={id} title="Not needed this time" submit="Mark as not needed" action={skipReturn} hint="It leaves the list and sends no more reminders." />;
export const ReopenReturn = ({ id }: { id: string }) => <ReasonForm id={id} title="Marked by mistake?" submit="Open it again" action={reopenReturn} danger hint="Only if it was not filed on the portal. Every founder is told, and the reason is kept." />;
export const Acknowledgement = ({ id }: { id: string }) => (
  <ActionForm action={uploadAcknowledgement} submit="Upload" busy="Uploading..." variant="secondary" className="space-y-3">
    {(e) => <><Hidden id={id} /><Field label="Acknowledgement from the portal" name="file" type="file" accept=".pdf,.png,.jpg,.jpeg" error={e.file} hint="PDF or photo, up to 4 MB" /></>}</ActionForm>
);
export const FigureForm = ({ id, kind, value }: { id: string; kind: FigureKind; value?: { igst: string; cgst: string; sgst: string; note: string } }) => (
  <ActionForm action={setFigure} submit={`Save ${FIGURES[kind].charAt(0).toLowerCase()}${FIGURES[kind].slice(1)}`.replace("iGST", "IGST")} busy="Saving..." variant="secondary" className="space-y-3" keep>
    {(e) => <><Hidden id={id} kind={kind} /><div className="grid grid-cols-3 gap-3">{(["igst", "cgst", "sgst"] as const).map((h) => <Field key={h} label={h.toUpperCase()} name={h} idPrefix={`${kind}-`} inputMode="decimal" defaultValue={value?.[h] ?? ""} error={e[h]} />)}</div>
      <Field label="Where does it come from?" name="note" idPrefix={`${kind}-`} defaultValue={value?.note} error={e.note} /></>}</ActionForm>
);

export const Import2b = ({ gstinId }: { gstinId: string }) => (
  <ActionForm action={importGstr2b} submit="Import GSTR-2B" busy="Reading..." className="max-w-md space-y-3">
    {(e) => <><Hidden gstinId={gstinId} /><Field label="GSTR-2B file" name="file" type="file" accept=".json,.xlsx" error={e.file} hint="JSON or Excel. The month is read from the file. Importing a month again replaces it." /></>}</ActionForm>
);
export const AcceptForm = ({ gstinId, lineId, billId }: { gstinId: string; lineId: string; billId: string }) => (
  <Fold title="This difference is all right"><ActionForm action={acceptMatch} submit="Count as matched" busy="Saving..." variant="secondary" className="space-y-3">
    {(e) => <><Hidden gstinId={gstinId} lineId={lineId} billId={billId} /><Field label="Why?" name="note" idPrefix={lineId} error={e.note} hint="If your bill is wrong, cancel it and enter it again instead." /></>}</ActionForm></Fold>
);
/** For a line with no obvious bill: the person picks the one it belongs to. */
export const LinkForm = ({ gstinId, lineId, bills }: { gstinId: string; lineId: string; bills: Record<string, string> }) => (
  <Fold title="It belongs to one of your bills"><ActionForm action={acceptMatch} submit="Match them" busy="Saving..." variant="secondary" className="space-y-3">
    {(e) => <><Hidden gstinId={gstinId} lineId={lineId} /><Field label="Bill" name="billId" idPrefix={lineId} error={e.billId && "Choose a bill."} defaultValue=""><option value="">Choose</option><Options of={bills} /></Field><Field label="Why do they differ?" name="note" idPrefix={`${lineId}-link-`} error={e.note} /></>}</ActionForm></Fold>
);
export const UndoMatch = ({ id }: { id: string }) => <ActionForm action={undoMatch} submit="Undo" busy="Working..." variant="secondary" className="max-w-32">{() => <Hidden id={id} />}</ActionForm>;
export function FollowUp({ text, mail, whatsapp }: { text: string; mail: string | null; whatsapp: string }) {
  const [body, setBody] = useState(text), [copied, setCopied] = useState(false);
  const link = "inline-flex min-h-10 items-center rounded-md border border-line bg-card px-4 text-sm font-medium hover:border-brand";
  return (
    <div className="mt-3 max-w-xl space-y-3">
      <textarea aria-label="Message to the vendor" rows={10} value={body} onChange={(e) => { setBody(e.target.value); setCopied(false); }} className="block w-full rounded-md border border-line bg-card p-3 text-sm" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={link} onClick={() => navigator.clipboard.writeText(body).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : "Copy"}</button>
        {mail && <a className={link} href={`${mail}${encodeURIComponent(body)}`}>Open in email</a>}
        <a className={link} href={`${whatsapp}${encodeURIComponent(body)}`} target="_blank" rel="noopener noreferrer">Open in WhatsApp</a>
      </div>
      {!mail && <p className="text-sm text-muted">This vendor has no email address yet. You can add one on the vendor&apos;s page.</p>}
    </div>
  );
}

export function ImsForm({ lineId, now }: { lineId: string; now?: ImsAction }) {
  const [action, setAction] = useState<string>(now ?? "accepted");
  return (
    <Fold title={now ? "Change" : "Record"}><ActionForm action={recordIms} submit="Save" busy="Saving..." variant="secondary" className="space-y-3">
      {(e) => <><Hidden lineId={lineId} /><Field label="What did you choose in IMS?" name="action" idPrefix={lineId} value={action} onChange={(x) => setAction((x.target as unknown as HTMLSelectElement).value)}><Options of={IMS} /></Field>
        <Field label={action === "accepted" ? "Note" : "Why?"} name="note" idPrefix={lineId} error={e.note} /></>}</ActionForm></Fold>
  );
}
export const AcceptAll = ({ gstinId, period, count }: { gstinId: string; period: string; count: number }) => (
  <ActionForm action={acceptAllMatched} submit={`Record all ${count} matched as accepted`} busy="Saving..." variant="secondary" className="max-w-sm space-y-2">{() => <Hidden gstinId={gstinId} period={period} />}</ActionForm>
);
export const ImsTyped = ({ gstinId, today }: { gstinId: string; today: string }) => (
  <Fold title="Record one that is not in the list"><ActionForm action={recordImsTyped} submit="Record it" busy="Saving..." className="space-y-3">
    {(e) => <><Hidden gstinId={gstinId} /><Field label="Vendor's GSTIN" name="supplier" autoCapitalize="characters" autoComplete="off" error={e.supplier} /><Field label="Vendor's name" name="name" error={e.name} />
      <Field label="Document" name="kind" defaultValue="invoice"><option value="invoice">Invoice</option><option value="credit_note">Credit note</option><option value="debit_note">Debit note</option></Field>
      <Field label="Number" name="number" error={e.number} /><Field label="Date" name="date" type="date" defaultValue={today} error={e.date} /><Field label="GST in it (Rs)" name="tax" inputMode="decimal" error={e.tax} />
      <Field label="What did you choose in IMS?" name="action" idPrefix="typed-" defaultValue="accepted"><Options of={IMS} /></Field><Field label="Note" name="note" idPrefix="typed-" error={e.note} hint="Needed when you reject it or keep it pending." /></>}</ActionForm></Fold>
);

export const MoveCredit = ({ id, month }: { id: string; month: string }) => (
  <Fold title="Claim its credit in another month"><ActionForm action={moveCredit} submit="Move the credit" busy="Saving..." variant="secondary" className="space-y-3">
    {(e) => <><Hidden id={id} /><p className="text-sm text-muted">For example, when the vendor has not filed yet.</p><Field label="Claim in" name="month" type="month" defaultValue={month} error={e.month} hint="As YYYY-MM" /></>}</ActionForm></Fold>
);
export const CreditRuleForm = ({ on }: { on: boolean }) => (
  <ActionForm action={setCreditRule} submit="Save" busy="Saving..." variant="secondary" className="max-w-prose space-y-3" keep>
    {() => <><p className="text-sm text-muted">Many experts say credit may be claimed only when the bill is in GSTR-2B. With this on, the GSTR-3B sheet leaves out other bills and moves their credit to the next return. With it off, the sheet counts them and warns you. Ask your CA which to use.</p>
      <Check name="on" label="Count credit only when the bill is in GSTR-2B" defaultChecked={on} /></>}</ActionForm>
);
