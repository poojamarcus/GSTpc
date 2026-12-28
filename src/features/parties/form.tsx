"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useFieldArray, useFormContext, useWatch, type Resolver } from "react-hook-form";
import { RecordForm, useBind } from "@/components/record-form";
import { Button } from "@/components/ui/button";
import { Check, Field, Options } from "@/components/ui/field";
import { Message } from "@/components/ui/message";
import { Card } from "@/components/ui/page";
import { customerSchema, emptyAddress, MSME, REGISTRATIONS, vendorSchema, type PartyKind, type PartyValues } from "@/lib/schemas/party";
import { gstinProblem, normaliseGstin, panOfGstin, stateOfGstin } from "@/lib/tax/gstin";
import { OUTSIDE_INDIA, STATES } from "@/lib/tax/states";
import { saveCustomer, saveVendor } from "@/server/actions/masters";

const STATE_LIST = Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1]));

export function PartyForm({ kind, values, readOnly }: { kind: PartyKind; values: PartyValues; readOnly: boolean }) {
  return (
    <RecordForm<PartyValues> values={values} readOnly={readOnly} listPath={`/${kind}`}
      resolver={zodResolver(kind === "customers" ? customerSchema : vendorSchema) as unknown as Resolver<PartyValues>}
      save={kind === "customers" ? saveCustomer : saveVendor}>
      <Main kind={kind} />
      <Addresses />
      <Contacts />
    </RecordForm>
  );
}

function Main({ kind }: { kind: PartyKind }) {
  const f = useBind();
  const { setValue, getValues } = useFormContext<PartyValues>();
  const registration = useWatch({ name: "registration" });
  const msme = useWatch({ name: "msmeStatus" });
  const needsGstin = ["registered", "sez", "composition"].includes(registration);
  const gstin = f("gstin");
  return (
    <Card title="Details">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name" {...f("name")} autoFocus autoComplete="off" />
        <Field label="Type" {...f("registration")}><Options of={REGISTRATIONS[kind]} /></Field>
        {needsGstin && <Field label="GSTIN" {...gstin} maxLength={20} autoComplete="off" hint="The state and PAN are filled in from this."
          onBlur={(e) => {
            const g = normaliseGstin(e.target.value);
            if (!gstinProblem(g)) {
              setValue("gstin", g);
              setValue("pan", panOfGstin(g), { shouldValidate: true });
              const i = getValues("addresses").findIndex((a) => a.kind === "billing");
              if (i >= 0) setValue(`addresses.${i}.stateCode`, stateOfGstin(g), { shouldValidate: true });
            }
            return gstin.onBlur(e);
          }} />}
        <Field label="PAN" {...f("pan")} maxLength={10} autoComplete="off" />
        <Field label="Credit period (days)" {...f("creditDays")} inputMode="numeric" />
        {kind === "vendors" && <>
          <Field label="MSME status" {...f("msmeStatus")} hint="Used to warn you before the legal payment limit."><Options of={MSME} /></Field>
          <Field label="Udyam number" {...f("udyamNumber")} autoComplete="off" />
          {(msme === "micro" || msme === "small") && <div className="md:col-span-2"><Check label="We have a written agreement on the credit period" {...f("msmeAgreement")} />
            <p className="text-sm text-muted">Without one, the law gives you only 15 days to pay a micro or small vendor.</p></div>}
        </>}
        <Field label={kind === "customers" ? "Opening balance they owe (Rs)" : "Opening balance we owe (Rs)"} {...f("openingBalance")} inputMode="decimal" hint="What was unpaid before you started using this app." />
        <Field label="Opening balance date" type="date" {...f("openingDate")} />
      </div>
      <div className="mt-4 space-y-2">
        <Field label="Notes" multiline {...f("notes")} />
        <Check label="In use" {...f("isActive")} />
      </div>
    </Card>
  );
}

function Addresses() {
  const f = useBind();
  const { formState } = useFormContext<PartyValues>();
  const { fields, append, remove } = useFieldArray<PartyValues, "addresses", "key">({ name: "addresses", keyName: "key" });
  const listError = formState.errors.addresses?.message ?? formState.errors.addresses?.root?.message;
  return (
    <Card title="Addresses">
      {listError && <div className="mb-4"><Message tone="error">{listError}</Message></div>}
      <div className="space-y-6">
        {fields.map((a, i) => {
          const n = (x: string) => f(`addresses.${i}.${x}`);
          return (
            <div key={a.key} role="group" aria-label={a.kind === "billing" ? "Billing address" : `Delivery address ${i}`} className={i ? "border-t border-line pt-5" : ""}>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold">{a.kind === "billing" ? "Billing address" : "Delivery address"}</h3>
                {a.kind === "shipping" && <Button variant="secondary" onClick={() => remove(i)}>Remove</Button>}
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {a.kind === "shipping" && <div className="md:col-span-2"><Field label="Site or branch name" {...n("label")} /></div>}
                <Field label="Address line 1" {...n("line1")} />
                <Field label="Address line 2" {...n("line2")} />
                <Field label="City or town" {...n("city")} />
                <Field label="PIN code" {...n("pincode")} inputMode="numeric" />
                <Field label="State" {...n("stateCode")}>
                  <option value="">Choose a state</option>
                  {STATE_LIST.map(([c, name]) => <option key={c} value={c}>{name} ({c})</option>)}
                  <option value={OUTSIDE_INDIA}>Outside India</option>
                </Field>
                <Field label="Country" {...n("country")} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex gap-2">
        {!fields.some((a) => a.kind === "billing") && <Button variant="secondary" onClick={() => append(emptyAddress("billing"))}>Add billing address</Button>}
        <Button variant="secondary" onClick={() => append(emptyAddress("shipping"))}>Add delivery address</Button>
      </div>
    </Card>
  );
}

function Contacts() {
  const f = useBind();
  const { fields, append, remove } = useFieldArray<PartyValues, "contacts", "key">({ name: "contacts", keyName: "key" });
  return (
    <Card title="Contacts">
      <div className="space-y-4">
        {fields.map((c, i) => (
          <div key={c.key} className="grid items-start gap-3 md:grid-cols-[1fr_1fr_1fr_auto]">
            <Field label="Contact name" {...f(`contacts.${i}.name`)} />
            <Field label="Phone" type="tel" {...f(`contacts.${i}.phone`)} />
            <Field label="Email" type="email" {...f(`contacts.${i}.email`)} />
            <Button variant="secondary" className="md:mt-6" onClick={() => remove(i)}>Remove</Button>
          </div>
        ))}
      </div>
      <Button variant="secondary" className={fields.length ? "mt-4" : ""} onClick={() => append({ id: "", name: "", phone: "", email: "" })}>Add contact</Button>
    </Card>
  );
}
