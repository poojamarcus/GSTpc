"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useFormContext, useWatch, type Resolver } from "react-hook-form";
import { RecordForm, useBind } from "@/components/record-form";
import { Check, Field, Options } from "@/components/ui/field";
import { Card } from "@/components/ui/page";
import { ITEM_KINDS, itemSchema, rateWarning, type ItemValues } from "@/lib/schemas/item";
import { saveItemAction } from "@/server/actions/masters";
import type { TaxOption } from "@/server/masters/items";

type Lists = { taxes: TaxOption[]; units: { code: string; name: string }[]; minDigits: number };

export function ItemForm({ values, readOnly, ...lists }: { values: ItemValues; readOnly: boolean } & Lists) {
  const resolver = useMemo(() => zodResolver(itemSchema(lists.minDigits)) as unknown as Resolver<ItemValues>, [lists.minDigits]);
  return <RecordForm<ItemValues> values={values} readOnly={readOnly} listPath="/items" resolver={resolver} save={saveItemAction}><Fields {...lists} /></RecordForm>;
}

function Fields({ taxes, units, minDigits }: Lists) {
  const f = useBind();
  const type = f("kind");
  const { setValue } = useFormContext<ItemValues>();
  const [kind, hsn] = useWatch<ItemValues, ["kind", "hsn"]>({ name: ["kind", "hsn"] });
  const warning = rateWarning(kind, hsn);
  const service = kind === "service" || kind === "works";
  return (
    <>
      <Card title="Details">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Type" {...type} onChange={(e) => {
            void type.onChange(e);
            // These belong to the old type, so choose again.
            setValue("taxCategoryId", "");
            setValue("trackStock", e.target.value === "goods");
            setValue("trackSerials", false);
          }}><Options of={ITEM_KINDS} /></Field>
          <Field label="Code" {...f("code")} autoComplete="off" hint="Your own short code, such as INV-5KW." />
          <div className="md:col-span-2"><Field label="Name" {...f("name")} autoComplete="off" /></div>
          <div className="md:col-span-2"><Field label="Description on documents" multiline {...f("description")} /></div>
          <Field label="Unit" {...f("unit")}>{units.map((u) => <option key={u.code} value={u.code}>{u.name} ({u.code})</option>)}</Field>
          <Field label="Warranty (months)" {...f("warrantyMonths")} inputMode="numeric" />
          <Field label="Sale price before tax (Rs)" {...f("salePrice")} inputMode="decimal" />
          <Field label="Purchase price before tax (Rs)" {...f("purchasePrice")} inputMode="decimal" />
        </div>
      </Card>
      <Card title="GST">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={service ? "SAC code" : kind === "solar_epc" ? "HSN code of the goods" : "HSN code"} {...f("hsn")} inputMode="numeric" maxLength={8}
            hint={`At least ${minDigits} digits at your turnover.${service ? " Service codes start with 99." : ""}`} />
          {kind === "solar_epc" && <Field label="SAC code of the installation" {...f("serviceHsn")} inputMode="numeric" maxLength={6} hint="Starts with 99." />}
          <Field label="Tax rate" {...f("taxCategoryId")}>
            <option value="">Choose a rate</option>
            {taxes.filter((t) => t.isSplit === (kind === "solar_epc")).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Field>
        </div>
        {warning && <div className="mt-4 rounded-md border border-sun bg-sun/10 px-3 py-2 text-sm" role="note">{warning}</div>}
      </Card>
      <Card title="Stock">
        {kind === "goods" ? (
          <div className="grid gap-x-4 md:grid-cols-2">
            <Check label="Keep stock of this item" {...f("trackStock")} />
            <Check label="Each piece has a serial number" {...f("trackSerials")} />
            <Field label="Warn when stock falls to" {...f("lowStockLevel")} inputMode="decimal" hint="0 means no warning." />
          </div>
        ) : <p className="text-sm text-muted">Stock is kept only for goods.</p>}
        <div className="mt-2"><Check label="In use" {...f("isActive")} /></div>
      </Card>
    </>
  );
}
