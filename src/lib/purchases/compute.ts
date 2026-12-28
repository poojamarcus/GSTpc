import type { PurchaseInput } from "../schemas/purchases";
import { D, formatINR, sum, toAmount, type Dec } from "../tax/money";
import type { BuyVendor, Credit } from "./types";

export type PurchaseLine = { taxable: string; cgst: string; sgst: string; igst: string };
export type PurchaseResult = PurchaseLine & { lines: PurchaseLine[]; roundOff: string; total: string; calculated: PurchaseLine & { total: string } };

/** "Claim it" means different things with reverse charge, and nothing at all without tax. */
export const creditOf = (chosen: Credit, rate: string, reverseCharge: boolean): Credit =>
  /^0*(\.0*)?$/.test(rate) ? "none" : chosen === "blocked" || chosen === "pending" ? chosen : reverseCharge ? "reverse_charge" : "eligible";

/** GST printed by the vendor may differ by up to a rupee, because programs round differently. */
const SLACK = new D(1);

/** Used by the browser for live totals and by the server, which trusts only this second run. The database checks it once more. */
export function computePurchase(d: PurchaseInput, vendor: BuyVendor | undefined, ourState: string): { result: PurchaseResult; problems: Record<string, string> } {
  const problems: Record<string, string> = {};
  const lines = d.lines.map((l) => {
    const gross = new D(l.quantity).times(l.unitPrice).toDecimalPlaces(2);
    const taxable = gross.minus(gross.times(l.discountPercent).dividedBy(100).toDecimalPlaces(2));
    const half = d.interstate ? new D(0) : taxable.times(l.rate).dividedBy(200).toDecimalPlaces(2);
    return { taxable, cgst: half, sgst: half, igst: d.interstate ? taxable.times(l.rate).dividedBy(100).toDecimalPlaces(2) : new D(0) };
  });
  const add = (k: keyof PurchaseLine) => sum(lines.map((l) => l[k]));
  const taxable = add("taxable");
  const calc = { cgst: add("cgst"), sgst: add("sgst"), igst: add("igst") };
  const printed = (typed: string | null, calculated: Dec, field: string) => {
    if (typed === null || d.type === "order") return calculated;
    const v = new D(typed);
    if (v.minus(calculated).abs().gt(SLACK)) problems[field] = `The lines give ${formatINR(calculated)}. Check the lines and the rates.`;
    return v;
  };
  const cgst = d.interstate ? new D(0) : printed(d.cgst as string | null, calc.cgst, "cgst");
  const igst = d.interstate ? printed(d.igst as string | null, calc.igst, "igst") : new D(0);
  const payable = (c: Dec, i: Dec) => taxable.plus(d.reverseCharge ? 0 : c.times(2).plus(i));
  const before = payable(cgst, igst);
  const total = d.type === "order" || d.total === null ? before : new D(d.total as string);
  const roundOff = total.minus(before);
  if (d.type !== "order") {
    if (d.total === null) problems.total = "Enter the total printed on the bill.";
    else if (roundOff.abs().gt(SLACK)) problems.total = `The lines add up to Rs ${formatINR(before)}. Check them against the bill.`;
  }
  if (taxable.isNegative()) problems.lines = "The bill cannot be below zero.";

  if (vendor && vendor.registration !== "registered" && !d.reverseCharge) d.lines.forEach((l, i) => {
    if (!new D(l.rate).isZero()) problems[`lines.${i}.rate`] = "This vendor cannot charge GST, so this must be 0.";
  });
  // CGST and SGST of another state cannot be claimed in our state.
  if (vendor && d.type !== "order" && !d.interstate && !d.reverseCharge && vendor.stateCode !== ourState) d.lines.forEach((l, i) => {
    if (creditOf(l.credit, l.rate, false) === "eligible") problems[`lines.${i}.credit`] = "CGST and SGST of another state cannot be claimed.";
  });
  const text = (x: { taxable: Dec; cgst: Dec; sgst: Dec; igst: Dec }) => ({ taxable: toAmount(x.taxable), cgst: toAmount(x.cgst), sgst: toAmount(x.sgst), igst: toAmount(x.igst) });
  return { problems, result: {
    ...text({ taxable, cgst, sgst: cgst, igst }), lines: lines.map(text), roundOff: toAmount(roundOff), total: toAmount(total),
    calculated: { ...text({ taxable, ...calc }), total: toAmount(payable(calc.cgst, calc.igst)) } } };
}
