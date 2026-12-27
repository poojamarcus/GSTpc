import { describe, expect, it } from "vitest";
import { calculateInvoice, type InvoiceInput } from "@/lib/tax/calculate";
import { financialYear, todayInIndia } from "@/lib/tax/dates";
import { ewayValidityDays } from "@/lib/tax/eway";
import { gstinCheckDigit, gstinProblem } from "@/lib/tax/gstin";
import { amountInWords, apportion, D, formatINR } from "@/lib/tax/money";
import { placeOfSupply } from "@/lib/tax/place-of-supply";

const same = { supplierState: "33", placeOfSupply: "33", supply: "domestic" } as const;
const other = { ...same, placeOfSupply: "29" } as const;
const goods = (rate: string) => ({ kind: "single", nature: "goods", rate }) as const;
const epc = { kind: "split", goodsShare: "70", goodsRate: "5", serviceRate: "18" } as const;
const line = (quantity: string, unitPrice: string, tax: InvoiceInput["lines"][0]["tax"]) => ({ quantity, unitPrice, tax });

describe("the brief's exact answers", () => {
  it("same state, 10 x 12,000 at 5%", () => {
    expect(calculateInvoice({ ...same, lines: [line("10", "12000", goods("5"))] }))
      .toMatchObject({ taxable: "120000.00", cgst: "3000.00", sgst: "3000.00", igst: "0.00", roundOff: "0.00", total: "126000.00" });
  });
  it("different state, 1,00,000 at 18%", () => {
    expect(calculateInvoice({ ...other, lines: [line("1", "100000", goods("18"))] }))
      .toMatchObject({ cgst: "0.00", sgst: "0.00", igst: "18000.00", total: "118000.00" });
  });
  it("solar EPC, same state, 2,00,000 split 70:30", () => {
    const r = calculateInvoice({ ...same, lines: [line("1", "200000", epc)] });
    expect(r.lines[0].parts).toMatchObject([
      { nature: "goods", taxable: "140000.00", rate: "5", cgst: "3500.00", sgst: "3500.00" },
      { nature: "service", taxable: "60000.00", rate: "18", cgst: "5400.00", sgst: "5400.00" },
    ]);
    expect(r).toMatchObject({ tax: "17800.00", cgst: "8900.00", sgst: "8900.00", total: "217800.00" });
  });
  it("same state, 3 x 333.33, 10% discount, 18%", () => {
    const r = calculateInvoice({ ...same, lines: [{ ...line("3", "333.33", goods("18")), discount: { percent: "10" } }] });
    expect(r).toMatchObject({ taxable: "899.99", cgst: "81.00", sgst: "81.00", roundOff: "0.01", total: "1062.00" });
  });
  it.each([[180, 1], [350, 2], [620, 4]])("e-way bill for %i km is valid %i day(s)", (km, days) => {
    expect(ewayValidityDays(km, 200)).toBe(days);
  });
  it("31 March to 1 April in Indian time starts a new financial year", () => {
    expect(financialYear(todayInIndia(new Date("2027-03-31T18:29:59Z")))).toBe("2026-27");
    expect(financialYear(todayInIndia(new Date("2027-03-31T18:30:00Z")))).toBe("2027-28");
  });
});

describe("other supplies", () => {
  const l = [line("1", "1000.40", goods("18"))];
  it("SEZ is inter-state even in the same state", () => {
    expect(calculateInvoice({ ...same, supply: "sez", lines: l })).toMatchObject({ interState: true, igst: "180.07", cgst: "0.00" });
  });
  it("export under LUT carries no tax, and LUT is refused for ordinary sales", () => {
    expect(calculateInvoice({ ...same, placeOfSupply: "96", supply: "export", underLut: true, lines: l })).toMatchObject({ tax: "0.00", total: "1000.00", roundOff: "-0.40" });
    expect(() => calculateInvoice({ ...same, underLut: true, lines: l })).toThrow(/LUT/);
  });
  it("reverse charge shows the tax but does not collect it", () => {
    expect(calculateInvoice({ ...same, reverseCharge: true, lines: l })).toMatchObject({ tax: "180.08", total: "1000.00" });
  });
  it("Union Territory suppliers charge UTGST; Delhi and Puducherry charge SGST", () => {
    const name = (s: string) => calculateInvoice({ supplierState: s, placeOfSupply: s, supply: "domestic", lines: l }).stateTaxName;
    expect([name("04"), name("38"), name("07"), name("34")]).toEqual(["UTGST", "UTGST", "SGST", "SGST"]);
  });
  it("spreads invoice discount and freight over lines at different rates without losing a paisa", () => {
    const r = calculateInvoice({ ...same, invoiceDiscount: "100", freight: "50", lines: [line("1", "333.33", goods("5")), line("1", "333.33", goods("18")), line("1", "333.34", goods("18"))] });
    expect(r.taxable).toBe("950.00");
    expect(r.rateSummary.map((s) => s.rate)).toEqual(["5", "18"]);
  });
  it("refuses bad input", () => {
    expect(() => calculateInvoice({ ...same, lines: [] })).toThrow(/at least one/);
    expect(() => calculateInvoice({ ...same, lines: [line("-1", "10", goods("5"))] })).toThrow(/positive/);
    expect(() => calculateInvoice({ ...same, lines: [line("1", "1e5", goods("5"))] })).toThrow(/positive/);
    expect(() => calculateInvoice({ ...same, lines: [{ ...line("1", "10", goods("5")), discount: { amount: "11" } }] })).toThrow(/more than/);
    expect(() => calculateInvoice({ ...same, invoiceDiscount: "11", lines: [line("1", "10", goods("5"))] })).toThrow(/more than/);
  });
  it("always adds up, for thousands of random invoices", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 3000; k++) {
      const r = calculateInvoice({
        ...(k % 2 ? same : other), invoiceDiscount: `${rnd(5)}.${10 + rnd(90)}`, freight: `${rnd(900)}.${10 + rnd(90)}`,
        lines: Array.from({ length: 1 + rnd(6) }, () => ({ ...line(`${1 + rnd(40)}.${rnd(999)}`, `${10 + rnd(90000)}.${10 + rnd(90)}`, rnd(3) ? goods(["0", "5", "18"][rnd(3)]) : epc), discount: { percent: `${rnd(30)}` } })),
      });
      const add = (xs: string[]) => xs.reduce((a, x) => a.plus(x), new D(0)).toFixed(2);
      expect(add(r.lines.map((x) => x.taxable))).toBe(r.taxable);
      expect(add(r.lines.flatMap((x) => x.parts.map((p) => p.taxable)))).toBe(r.taxable);
      expect(add(r.lines.map((x) => x.tax))).toBe(r.tax);
      expect(add(r.rateSummary.flatMap((x) => [x.cgst, x.sgst, x.igst]))).toBe(r.tax);
      expect(r.cgst).toBe(r.sgst);
      expect(add([r.taxable, r.tax, r.roundOff])).toBe(r.total);
      expect(new D(r.roundOff).abs().lte("0.50")).toBe(true);
    }
  });
});

describe("place of supply", () => {
  const base = { supplierState: "33", billToState: "29" } as const;
  it.each([
    ["goods delivered elsewhere", { ...base, nature: "goods", shipToState: "32" }, "32"],
    ["goods sent to a third party", { ...base, nature: "goods", shipToState: "32", shipToThirdParty: true }, "29"],
    ["a service", { ...base, nature: "service" }, "29"],
    ["a service on a building", { ...base, nature: "service", siteState: "33" }, "33"],
    ["solar EPC or electrical works", { ...base, nature: "installed", siteState: "33" }, "33"],
    ["an export", { ...base, nature: "goods", export: true }, "96"],
  ] as const)("%s", (_, input, state) => expect(placeOfSupply(input).state).toBe(state));
  it("insists on the site for installed work", () => {
    expect(() => placeOfSupply({ ...base, nature: "installed" })).toThrow(/site/);
  });
});

describe("GSTIN", () => {
  it("accepts published examples and rejects a single wrong character", () => {
    for (const g of ["27AAPFU0939F1ZV", "29AAGCB7383J1Z4"]) expect(gstinProblem(g)).toBeNull();
    expect(gstinProblem("27AAPFU0939F1ZW")).toMatch(/typing mistake/);
    expect(gstinProblem("27AAPFU0993F1ZV")).toMatch(/typing mistake/);
    expect(gstinProblem("27AAPFU0939F1Z")).toMatch(/15 characters/);
    expect(gstinProblem(`99AAPFU0939F1Z${gstinCheckDigit("99AAPFU0939F1Z")}`)).toMatch(/state code/);
    expect(gstinProblem(" 27aapfu0939f1zv ")).toBeNull();
  });
});

describe("showing money", () => {
  it("uses Indian commas", () => {
    expect(["0", "999.5", "1000", "100000", "12345678.9", "-250000"].map((x) => formatINR(x)))
      .toEqual(["0.00", "999.50", "1,000.00", "1,00,000.00", "1,23,45,678.90", "-2,50,000.00"]);
  });
  it("writes amounts in lakh and crore", () => {
    expect(amountInWords("217800")).toBe("Rupees Two Lakh Seventeen Thousand Eight Hundred Only");
    expect(amountInWords("10000000")).toBe("Rupees One Crore Only");
    expect(amountInWords("123456789.05")).toBe("Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Five Paise Only");
    expect(amountInWords("0.50")).toBe("Rupees Zero and Fifty Paise Only");
    expect(amountInWords("11000000019")).toBe("Rupees One Thousand One Hundred Crore Nineteen Only");
  });
  it("apportions exactly", () => {
    expect(apportion(new D("100"), ["1", "1", "1"].map((x) => new D(x))).map((x) => x.toFixed(2))).toEqual(["33.33", "33.34", "33.33"]);
  });
});
