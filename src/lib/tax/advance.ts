import { D, paise, toAmount, type Amount, type Dec } from "./money";
import type { TaxPart, TaxTreatment } from "./calculate";

/** Works backwards: the advance already includes the tax. */
export function taxInsideAdvance(received: Amount, tax: TaxTreatment, interState: boolean): { parts: TaxPart[]; taxable: Amount; cgst: Amount; sgst: Amount; igst: Amount } {
  const total = new D(received);
  const one = (value: Dec, rate: Dec, nature: "goods" | "service", hsn?: string): TaxPart => {
    const exact = value.times(rate).dividedBy(rate.plus(100));
    const half = interState ? new D(0) : paise(exact.dividedBy(2));
    const igst = interState ? paise(exact) : new D(0);
    return { nature, hsn, rate: rate.toString(), taxable: toAmount(value.minus(half).minus(half).minus(igst)), cgst: toAmount(half), sgst: toAmount(half), igst: toAmount(igst) };
  };
  let parts: TaxPart[];
  if (tax.kind === "single") parts = [one(total, new D(tax.rate), tax.nature, tax.hsn)];
  else {
    const [g, s] = [new D(tax.goodsRate), new D(tax.serviceRate)];
    const goods = new D(tax.goodsShare).times(g.plus(100));
    const service = new D(100).minus(tax.goodsShare).times(s.plus(100));
    const goodsTotal = paise(total.times(goods).dividedBy(goods.plus(service)));
    parts = [one(goodsTotal, g, "goods", tax.goodsHsn), one(total.minus(goodsTotal), s, "service", tax.serviceHsn)];
  }
  const add = (k: "taxable" | "cgst" | "sgst" | "igst") => toAmount(parts.reduce((a, p) => a.plus(p[k]), new D(0)));
  return { parts, taxable: add("taxable"), cgst: add("cgst"), sgst: add("sgst"), igst: add("igst") };
}
