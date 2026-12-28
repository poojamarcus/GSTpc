"use client";
import { useState, type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { Check, Field, Options } from "@/components/ui/field";
import { CANCEL_REASONS, EXTEND_REASONS, MODES, SENT_HOW, VEHICLE_REASONS, VEHICLE_TYPES, type Mode } from "@/lib/gov/types";
import { validDays } from "@/lib/gov/time";
import { STATES } from "@/lib/tax/states";
import { cancelEway, cancelIrn, changeVehicle, closeEway, discardEway, extendEway, importPortalFile, markSent, prepareEway, recordEway, recordIrn, registerIrn, sendEway, setOnHoldChanges, setStateLimit, skipEway } from "@/server/actions/gov";

type Table = "invoices" | "delivery_challans";
const Hidden = (v: Record<string, string>) => <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;
const Fold = ({ title, children, danger = false }: { title: string; children: ReactNode; danger?: boolean }) =>
  <details><summary className={`cursor-pointer py-1 text-sm font-medium ${danger ? "text-danger" : "text-brand"}`}>{title}</summary><div className="mt-3 max-w-md">{children}</div></details>;
const documentName: Record<Mode, string> = { road: "Transporter's receipt number (LR), if any", rail: "Railway receipt number", air: "Airway bill number", ship: "Bill of lading number" };

/** Mode, vehicle and transport paper. Only what the chosen mode needs is shown. */
function Carried({ e, start, later = false, date = true, prefix = "" }: { e: Record<string, string>; start: { mode: string; vehicle: string; document: string; documentDate?: string }; later?: boolean; date?: boolean; prefix?: string }) {
  const [mode, setMode] = useState(start.mode);
  return (
    <>
      <Field label="How do the goods travel?" name="mode" idPrefix={prefix} value={mode} onChange={(x) => setMode((x.target as unknown as HTMLSelectElement).value)} error={e.mode}>{later && <option value="">Vehicle not known yet, the transporter adds it</option>}<Options of={MODES} /></Field>
      {(mode === "road" || mode === "ship") && <Field label={mode === "road" ? "Vehicle number" : "Vessel number"} name="vehicle" idPrefix={prefix} defaultValue={start.vehicle} error={e.vehicle} autoCapitalize="characters" autoComplete="off" hint={mode === "road" ? "For example TN01AB1234" : undefined} />}
      {mode && <Field label={documentName[mode as Mode]} name="document" idPrefix={prefix} defaultValue={start.document} error={e.document} maxLength={15} />}
      {mode && date && <Field label="Date of that paper" name="documentDate" idPrefix={prefix} type="date" defaultValue={start.documentDate} error={e.documentDate} />}
      {!(mode === "road" || mode === "ship") && <Hidden vehicle="" />}{!mode && <Hidden document="" documentDate="" />}
    </>
  );
}

export type PrepareStart = { mode: string; vehicleType: string; vehicle: string; document: string; documentDate: string; transporterId: string; transporterName: string; km: string; fromPin: string; toPin: string; shipToGstin: string; purposeNote: string };
export function PrepareForm({ table, documentId, start, perDay, odcPerDay, abroad, askPurpose, shipTo }: { table: Table; documentId: string; start: PrepareStart; perDay: number; odcPerDay: number; abroad: boolean; askPurpose: boolean; shipTo: boolean }) {
  const [km, setKm] = useState(start.km);
  const [type, setType] = useState(start.vehicleType);
  const n = /^\d{1,4}$/.test(km) ? Number(km) : 0;
  const days = n >= 1 && n <= 4000 ? validDays(n, type === "odc" ? odcPerDay : perDay) : 0;
  return (
    <ActionForm action={prepareEway} submit="Prepare e-way bill" busy="Checking..." className="max-w-xl space-y-4" keep>
      {(e) => <>
        <Hidden table={table} documentId={documentId} />
        <Field label="Distance in km" name="km" inputMode="numeric" value={km} onChange={(x) => setKm(x.target.value)} error={e.km} hint={days ? `Valid for ${days} ${days === 1 ? "day" : "days"} once made.` : "By road from your place to the delivery address."} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="PIN code it leaves from" name="fromPin" inputMode="numeric" defaultValue={start.fromPin} error={e.fromPin} />
          {abroad ? <Hidden toPin="999999" /> : <Field label="PIN code of delivery" name="toPin" inputMode="numeric" defaultValue={start.toPin} error={e.toPin} />}
        </div>
        <Carried e={e} start={start} later />
        <Field label="Kind of load" name="vehicleType" value={type} onChange={(x) => setType((x.target as unknown as HTMLSelectElement).value)}><Options of={VEHICLE_TYPES} /></Field>
        <Field label="Transporter's ID or GSTIN" name="transporterId" defaultValue={start.transporterId} error={e.transporterId} autoCapitalize="characters" autoComplete="off" hint="Leave empty if the goods go in your own or a hired vehicle." />
        <Field label="Transporter's name" name="transporterName" defaultValue={start.transporterName} error={e.transporterName} />
        {askPurpose ? <Field label="Why are the goods moving?" name="purposeNote" maxLength={20} defaultValue={start.purposeNote} error={e.purposeNote} hint="At most 20 characters, such as: To our own site" /> : null}
        {shipTo && <Field label="GSTIN at the delivery place" name="shipToGstin" defaultValue={start.shipToGstin} error={e.shipToGstin} hint="Only if the goods go to another registered place. Leave empty otherwise." />}
      </>}
    </ActionForm>
  );
}
export const SkipForm = ({ table, documentId }: { table: Table; documentId: string }) => (
  <Fold title="No e-way bill is needed"><ActionForm action={skipEway} submit="Save reason" busy="Saving..." variant="secondary" className="space-y-3">
    {(e) => <><Hidden table={table} documentId={documentId} /><Field label="Why not?" name="reason" idPrefix="skip-" error={e.reason} hint="For example: the buyer made it, or the goods have not moved. Ask your CA if unsure." /></>}</ActionForm></Fold>
);
export const DiscardEway = ({ id, label = "Discard and start again" }: { id: string; label?: string }) => <ActionForm action={discardEway} submit={label} busy="Working..." variant="secondary">{() => <Hidden id={id} />}</ActionForm>;
export const SendEway = ({ id }: { id: string }) => <ActionForm action={sendEway} submit="Make it now through the provider" busy="Sending...">{() => <Hidden id={id} />}</ActionForm>;

export function RecordEway({ id, now, expected, partB }: { id: string; now: string; expected: string; partB: boolean }) {
  return (
    <ActionForm action={recordEway} submit="Record e-way bill" busy="Saving..." className="max-w-md space-y-3">
      {(e) => <><Hidden id={id} />
        <Field label="E-way bill number" name="number" inputMode="numeric" autoComplete="off" error={e.number} hint="12 digits, from the portal" />
        <Field label="Made on" name="generatedAt" type="datetime-local" defaultValue={now} error={e.generatedAt} />
        {partB ? <Field label="Valid until" name="validUntil" type="datetime-local" defaultValue={expected} error={e.validUntil} hint="Copy it from the portal. This is what we expect for the distance." /> : <p className="text-sm text-muted">It becomes valid when the first vehicle is added.</p>}</>}
    </ActionForm>
  );
}
type Now = { id: string; now: string; api: boolean };
const DoneAt = ({ api, now, e, prefix }: { api: boolean; now: string; e: Record<string, string>; prefix: string }) => (api ? null : <Field label="Done on the portal at" name="at" idPrefix={prefix} type="datetime-local" defaultValue={now} error={e.at} />);
const States = () => <><option value="">Choose</option><Options of={STATES} /></>;

export const VehicleForm = ({ id, now, api, first, expected, start }: Now & { first: boolean; expected: string; start: { mode: string; vehicle: string; document: string } }) => (
  <Fold title={first ? "Add the first vehicle" : "Change the vehicle"}><ActionForm action={changeVehicle} submit="Save vehicle" busy="Saving..." className="space-y-3">
    {(e) => <><Hidden id={id} />{!api && <p className="text-sm text-muted">Do this on the portal first, then record it here.</p>}
      <Carried e={e} start={start} prefix="v-" />
      <Field label="Where are the goods now?" name="place" idPrefix="v-" error={e.place} /><Field label="State" name="stateCode" idPrefix="v-" error={e.stateCode}><States /></Field>
      <Field label="Reason" name="reason" idPrefix="v-" defaultValue={first ? "first" : "breakdown"} error={e.reason}><Options of={VEHICLE_REASONS} /></Field><Field label="Note" name="note" idPrefix="v-" maxLength={50} error={e.note} />
      <DoneAt api={api} now={now} e={e} prefix="v-" />{first && !api && <Field label="Valid until" name="validUntil" idPrefix="v-" type="datetime-local" defaultValue={expected} error={e.validUntil} hint="As shown on the portal" />}</>}
  </ActionForm></Fold>
);
export const ExtendForm = ({ id, now, api, start }: Now & { start: { mode: string; vehicle: string; document: string } }) => (
  <Fold title="Extend the validity"><ActionForm action={extendEway} submit="Save extension" busy="Saving..." className="space-y-3">
    {(e) => <><Hidden id={id} />{!api && <p className="text-sm text-muted">Do this on the portal first, then record it here.</p>}
      <Field label="Distance still to go, in km" name="km" idPrefix="x-" inputMode="numeric" error={e.km} />
      <Field label="Where are the goods now?" name="place" idPrefix="x-" error={e.place} /><Field label="PIN code there" name="pin" idPrefix="x-" inputMode="numeric" error={e.pin} /><Field label="State" name="stateCode" idPrefix="x-" error={e.stateCode}><States /></Field>
      <Carried e={e} start={start} date={false} prefix="x-" />
      <Field label="Reason" name="reason" idPrefix="x-" defaultValue="other" error={e.reason}><Options of={EXTEND_REASONS} /></Field><Field label="Note" name="note" idPrefix="x-" maxLength={50} error={e.note} />
      <DoneAt api={api} now={now} e={e} prefix="x-" />{!api && <Field label="New valid until" name="validUntil" idPrefix="x-" type="datetime-local" error={e.validUntil} hint="As shown on the portal" />}</>}
  </ActionForm></Fold>
);
const EndForm = ({ id, now, api, title, submit, action, hint }: Now & { title: string; submit: string; action: typeof cancelEway; hint: string }) => (
  <Fold title={title} danger><ActionForm action={action} submit={submit} busy="Working..." variant="danger" className="space-y-3">
    {(e) => <><Hidden id={id} /><p className="text-sm text-muted">{api ? hint : `Cancel it on the portal first, then record it here. ${hint}`}</p>
      <Field label="Reason" name="reason" idPrefix="c-" error={e.reason} defaultValue=""><option value="">Choose</option><Options of={CANCEL_REASONS} /></Field><Field label="Note" name="note" idPrefix="c-" maxLength={100} error={e.note} /><DoneAt api={api} now={now} e={e} prefix="c-" /></>}
  </ActionForm></Fold>
);
export const CancelEway = (p: Now) => <EndForm {...p} title="Cancel this e-way bill" submit="Record cancellation" action={cancelEway} hint="It cannot be undone." />;
export const CancelIrn = (p: Now) => <EndForm {...p} title="Cancel this IRN" submit="Record IRN cancellation" action={cancelIrn} hint="It cannot be undone, and this number can never be registered again." />;
export const CloseEway = ({ id }: { id: string }) => <ActionForm action={closeEway} submit="Record that it was closed on the portal" busy="Saving..." variant="secondary">{() => <Hidden id={id} />}</ActionForm>;

export const RegisterIrn = ({ type, id }: { type: string; id: string }) => <ActionForm action={registerIrn} submit="Register through the provider" busy="Sending...">{() => <Hidden type={type} id={id} />}</ActionForm>;
export const RecordIrn = ({ type, id, now }: { type: string; id: string; now: string }) => (
  <Fold title="Type in what the portal gave"><ActionForm action={recordIrn} submit="Record IRN" busy="Checking..." className="space-y-3">
    {(e) => <><Hidden type={type} id={id} />
      <Field label="IRN" name="irn" error={e.irn} autoComplete="off" hint="64 characters" /><Field label="Acknowledgement number" name="ackNumber" inputMode="numeric" error={e.ackNumber} />
      <Field label="Acknowledgement date and time" name="ackAt" type="datetime-local" defaultValue={now} error={e.ackAt} />
      <Field label="Signed QR text" name="signedQr" multiline error={e.signedQr} hint="The long text called SignedQRCode in the portal's file. Importing the file is easier." /></>}
  </ActionForm></Fold>
);
export const SentForm = ({ type, id }: { type: string; id: string }) => (
  <ActionForm action={markSent} submit="Mark as sent" busy="Saving..." variant="secondary" className="space-y-2">
    {(e) => <><Hidden type={type} id={id} /><Field label="Sent to the customer by" name="how" error={e.how}><Options of={SENT_HOW} /></Field></>}</ActionForm>
);
const List = ({ title, rows }: { title: string; rows: string[] }) => (rows.length ? <div><p className="font-medium">{title}</p><ul className="list-disc pl-5">{rows.map((r, i) => <li key={i} className="break-words">{r}</li>)}</ul></div> : null);
export const ImportForm = () => (
  <ActionForm action={importPortalFile} submit="Read the file" busy="Reading..." className="max-w-md space-y-3"
    result={(r) => <div className="space-y-2 text-sm" role="status"><List title={`${r.saved.length} recorded`} rows={r.saved} /><List title={`${r.skipped.length} not recorded`} rows={r.skipped} /></div>}>
    {(e) => <Field label="File from the portal" name="file" type="file" accept=".json,.xlsx" error={e.file} hint="The JSON or Excel file the portal gives after an upload" />}</ActionForm>
);
export const StateLimitForm = ({ from }: { from: string }) => (
  <Fold title="Add or change a limit"><ActionForm action={setStateLimit} submit="Save limit" busy="Saving..." className="space-y-3">
    {(e) => <><Field label="Where" name="state" idPrefix="s-" error={e.state} defaultValue=""><option value="">Choose</option><Options of={Object.fromEntries(Object.entries(STATES).map(([k, v]) => [k, `Inside ${v}`]))} /><option value="ALL">Between states</option></Field>
      <Field label="Limit (Rs)" name="amount" idPrefix="s-" inputMode="decimal" error={e.amount} /><Field label="Applies from" name="from" idPrefix="s-" type="date" defaultValue={from} error={e.from} />
      <Field label="Where this comes from" name="source" idPrefix="s-" error={e.source} hint="The state's notification number and date. Ask your CA." /></>}</ActionForm></Fold>
);
export const OnHoldForm = ({ on }: { on: boolean }) => (
  <ActionForm action={setOnHoldChanges} submit="Save" busy="Saving..." variant="secondary" className="max-w-prose space-y-3" keep>
    {() => <><p className="text-sm text-muted">Two changes planned for August 2026 were put on hold: giving the GSTIN of the delivery place, and closing an e-way bill after delivery. Turn this on only when the government brings them into force. Ask your CA.</p>
      <Check name="on" label="These changes are now in force" defaultChecked={on} /></>}</ActionForm>
);
