import { apportion, D, paise, sum, toAmount, type Amount, type Dec } from "./money";
import { isUnionTerritoryWithUtgst } from "./states";

/** The one place GST is worked out. Pure: no database, no clock, no rates of its own. */
export type TaxTreatment =
  | { kind: "single"; nature: "goods" | "service"; rate: Amount; hsn?: string }
  /** Solar EPC: a fixed share of the value is goods and the rest is services. */
  | { kind: "split"; goodsShare: Amount; goodsRate: Amount; serviceRate: Amount; goodsHsn?: string; serviceHsn?: string };

export type LineInput = {
  quantity: Amount;
  unitPrice: Amount;
  discount?: { percent: Amount } | { amount: Amount };
  tax: TaxTreatment;
};
export type InvoiceInput = {
  supplierState: string;
  placeOfSupply: string;
  /** sez and export are always inter-state. */
  supply: "domestic" | "sez" | "export";
  /** Zero-rated without paying tax, under a Letter of Undertaking. SEZ and export only. */
  underLut?: boolean;
  /** Tax is shown, but the customer pays it to the government. */
  reverseCharge?: boolean;
  /** Before tax; spread over the lines in proportion to their value. */
  invoiceDiscount?: Amount;
  freight?: Amount;
  roundToRupee?: boolean;
  lines: LineInput[];
};
export type TaxPart = {
  nature: "goods" | "service"; hsn?: string; taxable: Amount; rate: Amount;
  cgst: Amount; sgst: Amount; igst: Amount;
};
export type LineResult = {
  gross: Amount; discount: Amount; invoiceDiscount: Amount; freight: Amount;
  taxable: Amount; tax: Amount; total: Amount; parts: TaxPart[];
};
export type InvoiceResult = {
  interState: boolean;
  /** What to call the state share on the document. */
  stateTaxName: "SGST" | "UTGST";
  lines: LineResult[];
  rateSummary: { rate: Amount; taxable: Amount; cgst: Amount; sgst: Amount; igst: Amount }[];
  taxable: Amount; cgst: Amount; sgst: Amount; igst: Amount; tax: Amount;
  roundOff: Amount;
  /** What the customer pays the supplier. Leaves out tax under reverse charge. */
  total: Amount;
};

export class CalculationError extends Error {}

function read(value: Amount, name: string, max?: string): Dec {
  if (!/^\d+(\.\d+)?$/.test(value)) throw new CalculationError(`${name} must be a positive number`);
  const v = new D(value);
  if (max && v.gt(max)) throw new CalculationError(`${name} cannot be more than ${max}`);
  return v;
}

export function calculateInvoice(input: InvoiceInput): InvoiceResult {
  if (!input.lines.length) throw new CalculationError("Add at least one line");
  if (input.underLut && input.supply === "domestic") throw new CalculationError("LUT applies only to export and SEZ supplies");
  const interState = input.supply !== "domestic" || input.supplierState !== input.placeOfSupply;

  const own = input.lines.map((l, i) => {
    const n = `Line ${i + 1}`;
    const gross = read(l.quantity, `${n} quantity`).times(read(l.unitPrice, `${n} price`));
    const off = !l.discount ? new D(0)
      : "percent" in l.discount ? gross.times(read(l.discount.percent, `${n} discount`, "100")).dividedBy(100)
      : read(l.discount.amount, `${n} discount`);
    if (off.gt(gross)) throw new CalculationError(`${n} discount is more than its value`);
    return { gross: paise(gross), net: paise(gross.minus(off)) };
  });
  const nets = own.map((x) => x.net);
  const invoiceDiscount = paise(read(input.invoiceDiscount ?? "0", "Invoice discount"));
  const freight = paise(read(input.freight ?? "0", "Freight"));
  if (invoiceDiscount.gt(sum(nets))) throw new CalculationError("Invoice discount is more than the invoice value");
  if (freight.gt(0) && sum(nets).isZero()) throw new CalculationError("Freight needs at least one line with a value");
  const discounts = apportion(invoiceDiscount, nets);
  const freights = apportion(freight, nets);

  const summary = new Map<string, { taxable: Dec; cgst: Dec; sgst: Dec; igst: Dec }>();
  const lines = input.lines.map((l, i): LineResult => {
    const taxable = nets[i].minus(discounts[i]).plus(freights[i]);
    const parts = split(taxable, l.tax, i + 1).map((p): TaxPart => {
      const rate = input.underLut ? new D(0) : p.rate;
      const half = interState ? new D(0) : paise(p.taxable.times(rate).dividedBy(200));
      const igst = interState ? paise(p.taxable.times(rate).dividedBy(100)) : new D(0);
      const s = summary.get(rate.toString()) ?? { taxable: new D(0), cgst: new D(0), sgst: new D(0), igst: new D(0) };
      summary.set(rate.toString(), { taxable: s.taxable.plus(p.taxable), cgst: s.cgst.plus(half), sgst: s.sgst.plus(half), igst: s.igst.plus(igst) });
      return { nature: p.nature, hsn: p.hsn, taxable: toAmount(p.taxable), rate: rate.toString(), cgst: toAmount(half), sgst: toAmount(half), igst: toAmount(igst) };
    });
    const tax = sum(parts.flatMap((p) => [new D(p.cgst), new D(p.sgst), new D(p.igst)]));
    return {
      gross: toAmount(own[i].gross), discount: toAmount(own[i].gross.minus(nets[i])),
      invoiceDiscount: toAmount(discounts[i]), freight: toAmount(freights[i]),
      taxable: toAmount(taxable), tax: toAmount(tax), total: toAmount(taxable.plus(tax)), parts,
    };
  });

  const rows = [...summary.values()];
  const taxable = sum(rows.map((r) => r.taxable));
  const [cgst, sgst, igst] = [sum(rows.map((r) => r.cgst)), sum(rows.map((r) => r.sgst)), sum(rows.map((r) => r.igst))];
  const tax = cgst.plus(sgst).plus(igst);
  const exact = input.reverseCharge ? taxable : taxable.plus(tax);
  const total = input.roundToRupee === false ? exact : exact.toDecimalPlaces(0);
  return {
    interState,
    stateTaxName: isUnionTerritoryWithUtgst(input.supplierState) ? "UTGST" : "SGST",
    lines,
    rateSummary: [...summary].sort(([a], [b]) => new D(a).cmp(b)).map(([rate, r]) => ({
      rate, taxable: toAmount(r.taxable), cgst: toAmount(r.cgst), sgst: toAmount(r.sgst), igst: toAmount(r.igst) })),
    taxable: toAmount(taxable), cgst: toAmount(cgst), sgst: toAmount(sgst), igst: toAmount(igst), tax: toAmount(tax),
    roundOff: toAmount(total.minus(exact)), total: toAmount(total),
  };
}

function split(taxable: Dec, t: TaxTreatment, line: number) {
  if (t.kind === "single") return [{ nature: t.nature, hsn: t.hsn, taxable, rate: read(t.rate, `Line ${line} tax rate`, "100") }];
  const goods = paise(taxable.times(read(t.goodsShare, `Line ${line} goods share`, "100")).dividedBy(100));
  return [
    { nature: "goods" as const, hsn: t.goodsHsn, taxable: goods, rate: read(t.goodsRate, `Line ${line} goods rate`, "100") },
    { nature: "service" as const, hsn: t.serviceHsn, taxable: taxable.minus(goods), rate: read(t.serviceRate, `Line ${line} service rate`, "100") },
  ];
}
