"use client";
import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { Check, Field } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { billStage, linkStage, removeStage, saveProject, saveStage, setProject } from "@/server/actions/projects";

type Pick = { id: string; name: string };
export type ProjectValues = { id: string; version: string; name: string; customerId: string; siteId: string; startsOn: string; endsOn: string; notes: string; closed: boolean };
export function ProjectForm({ values, customers }: { values: ProjectValues; customers: { id: string; name: string; addresses: { id: string; text: string }[] }[] }) {
  const [customer, setCustomer] = useState(values.customerId);
  return (
    <ActionForm action={saveProject} submit="Save project" busy="Saving..." keep className="max-w-xl space-y-4">
      {(e) => <>
        <input type="hidden" name="id" value={values.id} /><input type="hidden" name="version" value={values.version} />
        <Field label="Project or site name" name="name" defaultValue={values.name} error={e.name} hint="For example: Kumar Mills 100 kW rooftop." />
        <Field label="Customer" name="customerId" value={customer} error={e.customerId} onChange={(x) => setCustomer(x.target.value)}><option value="">Choose a customer</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
        {customer && <Field key={customer} label="Site address" name="siteId" defaultValue={customer === values.customerId ? values.siteId : ""} error={e.siteId} hint="Used as the delivery address on its documents. Add more addresses on the customer's page."><option value="">Not chosen</option>
          {customers.find((c) => c.id === customer)?.addresses.map((a) => <option key={a.id} value={a.id}>{a.text}</option>)}</Field>}
        <div className="grid grid-cols-2 gap-4"><Field label="Starts" name="startsOn" type="date" defaultValue={values.startsOn} error={e.startsOn} /><Field label="Ends" name="endsOn" type="date" defaultValue={values.endsOn} error={e.endsOn} /></div>
        <Field label="Notes" name="notes" multiline defaultValue={values.notes} error={e.notes} />
        {values.id && <Check label="Finished. Do not offer it on new documents." name="closed" defaultChecked={values.closed} />}
      </>}
    </ActionForm>
  );
}
const Fold = ({ title, children }: { title: string; children: React.ReactNode }) => <details className="mt-2"><summary className="cursor-pointer text-sm font-medium text-brand underline underline-offset-2">{title}</summary><div className="mt-3 max-w-md">{children}</div></details>;

export function StageForm({ projectId, stage }: { projectId: string; stage?: { id: string; name: string; amount: string; dueOn: string } }) {
  const id = stage?.id ?? "new";
  return (
    <ActionForm action={saveStage} submit={stage ? "Save stage" : "Add stage"} busy="Saving..." variant="secondary" keep={!!stage}>
      {(e) => <><input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="id" value={stage?.id ?? ""} />
        <Field idPrefix={id} label="Stage" name="name" defaultValue={stage?.name} error={e.name} hint={stage ? undefined : "For example: 30% on delivery of panels."} />
        <div className="grid grid-cols-2 gap-4"><Field idPrefix={id} label="Amount before GST (Rs)" name="amount" inputMode="decimal" defaultValue={stage?.amount} error={e.amount} /><Field idPrefix={id} label="Expected on" name="dueOn" type="date" defaultValue={stage?.dueOn} error={e.dueOn} /></div></>}
    </ActionForm>
  );
}
export function StageActions({ projectId, stage, items, gstins, invoices }: { projectId: string; stage: { id: string; name: string; amount: string; dueOn: string }; items: Pick[]; gstins: { id: string; gstin: string }[]; invoices: Pick[] }) {
  const hidden = <><input type="hidden" name="projectId" value={projectId} /><input type="hidden" name="id" value={stage.id} /></>;
  return (
    <div>
      <Fold title="Create the invoice">
        {items.length ? <ActionForm action={billStage} submit="Create draft invoice" busy="Creating..." keep>
          {(e) => <>{hidden}
            <Field idPrefix={`b${stage.id}`} label="Bill it as" name="itemId" defaultValue={items.length === 1 ? items[0].id : ""} error={e.itemId} hint="This decides the HSN or SAC and the GST rate. The amount and name of the stage are filled in."><option value="">Choose</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Field>
            {gstins.length > 1 ? <Field idPrefix={`b${stage.id}`} label="Your GSTIN" name="gstinId" error={e.gstinId}>{gstins.map((g) => <option key={g.id} value={g.id}>{g.gstin}</option>)}</Field> : <input type="hidden" name="gstinId" value={gstins[0]?.id ?? ""} />}</>}
        </ActionForm> : <Message tone="info">Add a service, electrical work or solar EPC item first. Items with stock leave on delivery challans instead.</Message>}
      </Fold>
      {invoices.length > 0 && <Fold title="It is already invoiced"><ActionForm action={linkStage} submit="Link invoice" busy="Saving..." variant="secondary">
        {(e) => <>{hidden}<Field idPrefix={`l${stage.id}`} label="Invoice" name="invoiceId" error={e.invoiceId}><option value="">Choose</option>{invoices.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Field></>}</ActionForm></Fold>}
      <Fold title="Change or remove"><StageForm projectId={projectId} stage={stage} />
        <div className="mt-3"><ActionForm action={removeStage} submit="Remove stage" busy="Removing..." variant="danger">{() => hidden}</ActionForm></div></Fold>
    </div>
  );
}
/** The project label of a finished document. It is only for you and is not printed. */
export function SetProject({ table, id, projectId, projects }: { table: string; id: string; projectId: string; projects: Pick[] }) {
  return (
    <ActionForm action={setProject} submit="Save project" busy="Saving..." variant="secondary" keep>
      {(e) => <><input type="hidden" name="table" value={table} /><input type="hidden" name="id" value={id} />
        <Field label="Project" name="projectId" defaultValue={projectId} error={e.projectId}><option value="">None</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field></>}
    </ActionForm>
  );
}
