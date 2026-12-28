import type { DraftInput } from "@/lib/schemas/sales";
import { calculateInvoice, CalculationError, type InvoiceResult, type TaxTreatment } from "@/lib/tax/calculate";
import { placeOfSupply, type SupplyPlace } from "@/lib/tax/place-of-supply";
import type { SaleCategory, SaleCustomer, SaleItem } from "./types";

export const rateOn = (c: SaleCategory, date: string) => c.rates.find((r) => r.from <= date && (!r.to || r.to >= date));

export function treatmentOf(kind: SaleItem["kind"], hsn: string, serviceHsn: string | null, c: SaleCategory, date: string): TaxTreatment | null {
  const r = rateOn(c, date);
  if (!r) return null;
  if (r.goodsShare) return { kind: "split", goodsShare: r.goodsShare, goodsRate: r.goodsRate!, serviceRate: r.serviceRate!, goodsHsn: hsn, serviceHsn: serviceHsn ?? undefined };
  return { kind: "single", nature: kind === "goods" ? "goods" : "service", rate: r.rate!, hsn };
}

export const supplyOf = (registration: SaleCustomer["registration"]) => (registration === "sez" ? "sez" : registration === "overseas" ? "export" : "domestic");

export function suggestPlace(d: Pick<DraftInput, "shippingAddressId">, kinds: SaleItem["kind"][], supplierState: string, customer: SaleCustomer): SupplyPlace {
  const bill = customer.addresses.find((a) => a.kind === "billing")!;
  const ship = customer.addresses.find((a) => a.id === d.shippingAddressId);
  const nature = kinds.some((k) => k === "solar_epc" || k === "works") ? "installed" : kinds.some((k) => k === "goods") || !kinds.length ? "goods" : "service";
  return placeOfSupply({ nature, supplierState, billToState: bill.stateCode, shipToState: ship?.stateCode, siteState: nature === "installed" ? (ship ?? bill).stateCode : undefined, export: customer.registration === "overseas" });
}

export type Computed = { problems: Record<string, string>; suggested?: SupplyPlace; place?: string; allExempt?: boolean; result?: InvoiceResult };

/** Used by the form for live totals and by the server for the real ones. */
export function computeDraft(d: DraftInput, x: { supplierState: string; customer: SaleCustomer | undefined; items: Map<string, SaleItem>; categories: Map<string, SaleCategory>; rateDate?: string; fixedPlace?: string }): Computed {
  const problems: Record<string, string> = {};
  if (!x.customer) return { problems: { customerId: "Choose a customer." } };
  if (!x.customer.addresses.some((a) => a.kind === "billing")) return { problems: { customerId: "Add a billing address to this customer first." } };
  if (d.shippingAddressId && !x.customer.addresses.some((a) => a.id === d.shippingAddressId)) problems.shippingAddressId = "Choose an address of this customer.";
  const date = x.rateDate ?? d.documentDate;
  const chosen = d.lines.map((l, i) => {
    const item = x.items.get(l.itemId);
    const category = item && x.categories.get(item.taxCategoryId);
    if (!item || !category) { problems[`lines.${i}.itemId`] = "Choose an item."; return null; }
    const tax = treatmentOf(item.kind, item.hsn, item.serviceHsn, category, date);
    if (!tax) { problems[`lines.${i}.itemId`] = `No tax rate is recorded for ${date.split("-").reverse().join("-")}. Add it on the Tax rates screen.`; return null; }
    return { item, category, tax };
  });
  const ok = chosen.filter((c) => c !== null);
  const suggested = suggestPlace(d, ok.map((c) => c.item.kind), x.supplierState, x.customer);
  const place = x.fixedPlace ?? (d.placeOfSupply || suggested.state);
  if (!x.fixedPlace && place !== suggested.state && d.placeReason.length < 5) problems.placeReason = "Say why the place of supply is different.";
  const supply = supplyOf(x.customer.registration);
  if (d.underLut && supply === "domestic") problems.underLut = "An LUT is only for exports and SEZ.";
  if (d.underLut && !d.lutReference) problems.lutReference = "Enter the LUT number.";
  if (ok.length !== chosen.length) return { problems, suggested, place };

  const exempt = ok.filter((c) => c.category.isExempt).length;
  if ((d.type === "tax_invoice" || d.type === "bill_of_supply") && exempt && exempt < ok.length && x.customer.gstin) problems.lines = "This customer is registered. Put exempt items on a separate bill of supply.";
  if (d.reverseCharge && exempt === ok.length) problems.reverseCharge = "Exempt items have no reverse charge.";
  try {
    const result = calculateInvoice({
      supplierState: x.supplierState, placeOfSupply: place, supply, underLut: d.underLut, reverseCharge: d.reverseCharge, invoiceDiscount: d.invoiceDiscount, freight: d.freight, roundToRupee: d.roundToRupee,
      lines: d.lines.map((l, i) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discount: { percent: l.discountPercent }, tax: ok[i].tax })),
    });
    return { problems, suggested, place, allExempt: exempt === ok.length, result };
  } catch (e) {
    if (!(e instanceof CalculationError)) throw e;
    return { problems: { ...problems, lines: e.message }, suggested, place };
  }
}
