import { describe, expect, it } from "vitest";
import { ageing, bucketOf, daysBetween, legalNotice } from "@/lib/purchases/ageing";
import { computePurchase, creditOf } from "@/lib/purchases/compute";
import type { BuyVendor } from "@/lib/purchases/types";
import { emptyPurchase, emptyPurchaseLine, purchaseSchema, receiptSchema, type PurchaseLineValues, type PurchaseValues } from "@/lib/schemas/purchases";
import { realType } from "@/server/files";

const id = "3f2b8c1e-5d4a-4c6b-9e7f-1a2b3c4d5e6f";
const vendor = (v: Partial<BuyVendor> = {}): BuyVendor => ({ id, name: "V", gstin: null, registration: "registered", stateCode: "33", creditDays: 0, ...v });
const line = (l: Partial<PurchaseLineValues>) => ({ ...emptyPurchaseLine(), name: "Panel", rate: "18", unitPrice: "100", ...l });
const run = (v: Partial<PurchaseValues>, who = vendor()) => {
  const p = purchaseSchema.safeParse({ ...emptyPurchase("bill", "2026-12-01", id), vendorId: id, number: "A1", total: "118", lines: [line({})], ...v });
  if (!p.success) return { problems: Object.fromEntries(p.error.issues.map((i) => [i.path.join("."), i.message])), result: null };
  return computePurchase(p.data, who, "33");
};

describe("vendor bill sums", () => {
  it("adds up CGST and SGST, or IGST", () => {
    expect(run({ lines: [line({ quantity: "3", unitPrice: "33.3333", discountPercent: "10" })], total: "106.20" }).result).toMatchObject({ taxable: "90.00", cgst: "8.10", sgst: "8.10", igst: "0.00", total: "106.20", roundOff: "0.00" });
    expect(run({ interstate: true }).result).toMatchObject({ igst: "18.00", cgst: "0.00", total: "118.00" });
  });
  it("accepts a rupee of difference in rounding, and not more", () => {
    expect(run({ total: "117.10" })).toMatchObject({ problems: {}, result: { roundOff: "-0.90" } });
    expect(run({ total: "119.01" }).problems.total).toMatch(/118\.00/);
    expect(run({ cgst: "9.02", total: "118" })).toMatchObject({ problems: {}, result: { cgst: "9.02", sgst: "9.02", roundOff: "-0.04" } });
    expect(run({ cgst: "11", total: "122" }).problems).toHaveProperty("cgst");
  });
  it("needs the printed total, and a rate that was typed", () => {
    expect(run({ total: "" }).problems).toHaveProperty("total");
    expect(run({ lines: [line({ rate: "" })] }).problems).toHaveProperty(["lines.0.rate"]);
    expect(run({ lines: [line({ rate: "101" })] }).problems).toHaveProperty(["lines.0.rate"]);
  });
  it("reverse charge leaves the GST out of what the vendor gets", () => {
    expect(run({ reverseCharge: true, total: "100" }).result).toMatchObject({ total: "100.00", cgst: "9.00" });
  });
  it("a minus line works as a discount, but not below zero", () => {
    expect(run({ lines: [line({}), line({ name: "Discount", unitPrice: "-20" })], total: "94.40" })).toMatchObject({ problems: {}, result: { taxable: "80.00" } });
    expect(run({ lines: [line({ unitPrice: "-1" })], total: "0" }).problems).toHaveProperty("lines");
  });
  it("refuses GST from a vendor who cannot charge it, and credit for another state's CGST", () => {
    expect(run({}, vendor({ registration: "composition" })).problems).toHaveProperty(["lines.0.rate"]);
    expect(run({}, vendor({ stateCode: "27" })).problems).toHaveProperty(["lines.0.credit"]);
    expect(run({ lines: [line({ credit: "blocked" })] }, vendor({ stateCode: "27" })).problems).toEqual({});
  });
  it("credit status follows the tax and reverse charge", () => {
    expect([creditOf("eligible", "0", false), creditOf("eligible", "18", true), creditOf("reverse_charge", "18", false), creditOf("blocked", "18", true), creditOf("none", "5", false)]).toEqual(["none", "reverse_charge", "eligible", "blocked", "eligible"]);
  });
});

describe("ageing", () => {
  it("puts bills in the right column at the edges", () => {
    expect(["2026-12-28", "2026-12-27", "2026-11-28", "2026-11-27", "2026-10-29", "2026-10-28", "2026-09-29", "2026-09-28"].map((d) => bucketOf(d, "2026-12-28"))).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });
  it("adds per vendor, largest first, exactly", () => {
    const a = ageing([{ vendorId: "a", vendor: "A", due: "2026-12-31", balance: "0.10" }, { vendorId: "a", vendor: "A", due: "2026-12-01", balance: "0.20" }, { vendorId: "b", vendor: "B", due: "2026-01-01", balance: "5" }], "2026-12-28");
    expect(a.rows.map((r) => [r.vendor, r.total.toFixed(2)])).toEqual([["B", "5.00"], ["A", "0.30"]]);
    expect(a.totals.map(String)).toEqual(["0.1", "0.2", "0", "0", "5"]);
    expect(a.total.toFixed(2)).toBe("5.30");
  });
  it("warns from 7 days before a legal date", () => {
    expect(legalNotice("2027-01-05", "2026-12-28")).toBeNull();
    expect(legalNotice("2027-01-04", "2026-12-28")).toEqual({ late: false, text: "7 days left by law" });
    expect(legalNotice("2026-12-28", "2026-12-28")?.text).toBe("Legal limit is today");
    expect(legalNotice("2026-12-27", "2026-12-28")).toEqual({ late: true, text: "1 day past the legal limit" });
  });
});
describe("input checks", () => {
  it("a receipt needs a quantity and no serial number twice", () => {
    const r = (q: string, serials: string) => receiptSchema.safeParse({ requestId: id, gstinId: id, vendorId: id, orderId: "", date: "2026-12-01", challan: "", vehicle: "", notes: "", lines: [{ itemId: id, name: "x", unit: "NOS", quantity: q, serials }] }).success;
    expect([r("2", "A1, b2"), r("0", ""), r("2", "A1 a1"), r("-1", "")]).toEqual([true, false, false, false]);
  });
  it("knows a file by its content", () => {
    expect(realType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(realType(new TextEncoder().encode("<html><script>"))).toBeNull();
  });
});
