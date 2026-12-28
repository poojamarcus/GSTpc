import { describe, expect, it } from "vitest";
import { computeDraft } from "@/lib/sales/compute";
import { mailLink, upiLink, whatsappLink } from "@/lib/sales/share";
import type { SaleCategory, SaleCustomer, SaleItem } from "@/lib/sales/types";
import { draftSchema, emptyDraft } from "@/lib/schemas/sales";
import { taxInsideAdvance } from "@/lib/tax/advance";
import { D } from "@/lib/tax/money";
import { spread } from "@/features/payments/spread";
import { statusOf } from "@/features/sales/status";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const rate = (r: string, from = "2025-09-22", to: string | null = null) => ({ from, to, rate: r, goodsShare: null, goodsRate: null, serviceRate: null });
const categories = new Map<string, SaleCategory>([
  [id(1), { id: id(1), name: "18", isExempt: false, rates: [rate("18.00")] }], [id(2), { id: id(2), name: "nil", isExempt: true, rates: [rate("0.00")] }],
  [id(3), { id: id(3), name: "epc", isExempt: false, rates: [{ from: "2025-09-22", to: null, rate: null, goodsShare: "70.00", goodsRate: "5.00", serviceRate: "18.00" }] }],
  [id(4), { id: id(4), name: "solar", isExempt: false, rates: [rate("5.00"), rate("12.00", "2021-10-01", "2025-09-21")] }]]);
const item = (n: number, kind: SaleItem["kind"], cat: number): [string, SaleItem] => [id(n), { id: id(n), code: "X", name: "X", description: "", kind, hsn: "8541", serviceHsn: kind === "solar_epc" ? "9954" : null, unit: "NOS", salePrice: "0", taxCategoryId: id(cat), trackStock: false, trackSerials: false, onHand: "0" }];
const items = new Map([item(10, "goods", 1), item(11, "goods", 2), item(12, "solar_epc", 3), item(13, "goods", 4), item(14, "service", 1)]);
const buyer = (registration: SaleCustomer["registration"], bill: string, ship?: string): SaleCustomer => ({ id: id(20), name: "B", gstin: registration === "registered" ? "x" : null, registration, creditDays: 0,
  addresses: [{ id: id(21), kind: "billing", text: "", stateCode: bill }, ...(ship ? [{ id: id(22), kind: "shipping" as const, text: "", stateCode: ship }] : [])] });
const run = (lines: [number, string, string][], customer: SaleCustomer, more: object = {}, x: object = {}) => computeDraft(draftSchema.parse({ ...emptyDraft("tax_invoice", "2026-12-28", id(30), ""), customerId: id(20),
  lines: lines.map(([n, quantity, unitPrice]) => ({ itemId: id(n), description: "", quantity, unitPrice, discountPercent: "0", serials: "" })), ...more }), { supplierState: "33", customer, items, categories, ...x });

describe("draft totals and place of supply", () => {
  it("solar EPC follows the site, not the customer's address", () => {
    const c = run([[12, "1", "200000"]], buyer("registered", "29", "33"), { shippingAddressId: id(22) });
    expect(c.place).toBe("33");
    expect(c.result).toMatchObject({ cgst: "8900.00", sgst: "8900.00", total: "217800.00" });
  });
  it("a service follows the customer; goods follow the delivery", () => {
    expect(run([[14, "1", "100"]], buyer("registered", "29", "33"), { shippingAddressId: id(22) }).result!.igst).toBe("18.00");
    expect(run([[10, "1", "100"]], buyer("registered", "29", "33"), { shippingAddressId: id(22) }).result!.cgst).toBe("9.00");
  });
  it("a different place needs a reason", () => {
    expect(run([[10, "1", "100"]], buyer("registered", "33"), { placeOfSupply: "29" }).problems).toHaveProperty("placeReason");
    expect(run([[10, "1", "100"]], buyer("registered", "33"), { placeOfSupply: "29", placeReason: "delivered there" }).problems).toEqual({});
  });
  it("the date picks the rate, and a note uses its invoice's date", () => {
    expect(run([[13, "1", "100"]], buyer("registered", "33"), { documentDate: "2025-09-21" }).result!.cgst).toBe("6.00");
    expect(run([[13, "1", "100"]], buyer("registered", "33")).result!.cgst).toBe("2.50");
    expect(run([[13, "1", "100"]], buyer("registered", "33"), {}, { rateDate: "2025-09-21" }).result!.cgst).toBe("6.00");
  });
  it("SEZ is inter-state even in the same state, and LUT removes the tax", () => {
    const sez = { ...buyer("sez", "33"), gstin: "x" };
    expect(run([[10, "1", "100"]], sez).result!.igst).toBe("18.00");
    expect(run([[10, "1", "100"]], sez, { underLut: true, lutReference: "L1" }).result!.total).toBe("100.00");
    expect(run([[10, "1", "100"]], sez, { underLut: true }).problems).toHaveProperty("lutReference");
  });
  it("exempt items: alone is a bill of supply, mixed is refused for a registered customer", () => {
    expect(run([[11, "1", "100"]], buyer("registered", "33")).allExempt).toBe(true);
    expect(run([[11, "1", "100"], [10, "1", "100"]], buyer("registered", "33")).problems).toHaveProperty("lines");
    expect(run([[11, "1", "100"], [10, "1", "100"]], buyer("unregistered", "33")).problems).toEqual({});
  });
  it("refuses zero quantity, over 100% discount and repeated serial numbers", () => {
    const bad = draftSchema.safeParse({ ...emptyDraft("tax_invoice", "2026-12-28", id(30), ""), customerId: id(20), lines: [{ itemId: id(10), description: "", quantity: "0", unitPrice: "1", discountPercent: "100.5", serials: "A1 a1" }] });
    expect(bad.error!.issues.map((i) => i.path.at(-1))).toEqual(["quantity", "discountPercent", "serials"]);
  });
});

describe("tax inside an advance", () => {
  it("adds up exactly for every amount", () => {
    expect(taxInsideAdvance("118", { kind: "single", nature: "service", rate: "18" }, false)).toMatchObject({ taxable: "100.00", cgst: "9.00", sgst: "9.00" });
    expect(taxInsideAdvance("217800", { kind: "split", goodsShare: "70", goodsRate: "5", serviceRate: "18" }, false)).toMatchObject({ taxable: "200000.00", cgst: "8900.00", sgst: "8900.00" });
    for (let i = 1; i < 400; i++) {
      const amount = new D(i).times("37.13").toFixed(2);
      for (const inter of [true, false]) for (const t of [{ kind: "single" as const, nature: "service" as const, rate: "18" }, { kind: "split" as const, goodsShare: "70", goodsRate: "5", serviceRate: "18" }]) {
        const r = taxInsideAdvance(amount, t, inter);
        expect(new D(r.taxable).plus(r.cgst).plus(r.sgst).plus(r.igst).toFixed(2)).toBe(amount);
      }
    }
  });
});

it("payments fill the oldest invoice first", () => {
  const inv = (n: number, balance: string) => ({ id: String(n), customerId: "", gstinId: "", number: "", date: "", balance });
  expect(spread(new D(150), [inv(1, "100.00"), inv(2, "80.00"), inv(3, "5.00")])).toEqual({ 1: "100.00", 2: "50.00" });
});
it("works out the status", () => {
  const d = { status: "issued" as const, due_date: "2026-12-01", document_type: "tax_invoice" as const };
  expect(statusOf(d, "2026-12-28", "10.00", "0").text).toBe("Overdue");
  expect(statusOf(d, "2026-12-01", "10.00", "5").text).toBe("Partly paid");
  expect(statusOf(d, "2026-12-28", "0.00", "5").text).toBe("Paid");
});
it("builds safe share links", () => {
  expect(upiLink({ upiId: "firm@bank", payee: "A & B", amount: "1.50", invoiceNumber: "INV/26-27/0001" })).toBe("upi://pay?pa=firm@bank&pn=A%20%26%20B&am=1.50&cu=INR&tn=Invoice%20INV%2F26-27%2F0001");
  expect(whatsappLink("098765 43210", "Hi & bye")).toBe("https://wa.me/919876543210?text=Hi%20%26%20bye");
  expect(whatsappLink("12345", "x")).toBe("https://wa.me/?text=x");
  expect(mailLink("a@b.c?bcc=evil@x.y", "s", "b")).toBe("mailto:a@b.c%3Fbcc%3Devil@x.y?subject=s&body=b");
});
it("refuses returned goods as the reason for a debit note", () => {
  const note = (type: "credit_note" | "debit_note", noteReason: string) => draftSchema.safeParse({ ...emptyDraft(type, "2026-12-28", id(30), ""), customerId: id(20), lines: [{ itemId: id(1), description: "", quantity: "1", unitPrice: "1", discountPercent: "0", serials: "" }], noteReason });
  expect(note("credit_note", "return").success).toBe(true);
  expect(note("debit_note", "price_change").success).toBe(true);
  expect(note("debit_note", "return").error?.issues[0].path).toEqual(["noteReason"]);
});
