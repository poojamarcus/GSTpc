import { z } from "zod";
import { EXPENSE_CATEGORIES, LIMITS, type Credit } from "../purchases/types";
import { amount, isoDate, optional, required, text } from "./common";

const positive = (s: string) => /[1-9]/.test(s);
const percent = amount(2, 3).refine((p) => /^(\d{1,2}(\.\d*)?|100(\.0*)?)$/.test(p), "The most allowed is 100.");
const quantity = amount(3, 11).refine(positive, "Enter a quantity above zero.");
const signed = z.string().transform((s) => s.replace(/[,\s]/g, "") || "0").pipe(z.string().regex(/^-?\d{1,12}(\.\d{1,4})?$/, "Enter a number with at most 4 decimal places."));
const serials = z.string().max(20000).transform((s) => s.toUpperCase().split(/[\s,;]+/).filter(Boolean)).pipe(z.array(z.string().max(60, "A serial number has at most 60 characters.")).max(2000)
  .refine((l) => new Set(l).size === l.length, "The same serial number is entered twice."));
const mode = z.enum(["bank", "upi", "cheque", "cash", "card"]);

const line = z.object({
  itemId: optional(z.uuid()),
  name: required("Choose an item or write what it is."),
  description: text(1000),
  hsn: z.string().trim().regex(/^(\d{4}|\d{6}|\d{8})?$/, "4, 6 or 8 digits."),
  unit: z.string().regex(/^[A-Z]{3}$/, "Choose a unit."),
  quantity, unitPrice: signed, discountPercent: percent,
  // Typed, because it is a fact printed on the vendor's paper. Empty is not the same as 0.
  rate: z.string().trim().min(1, "Enter the GST rate. Use 0 for none.").pipe(percent),
  credit: z.enum(["eligible", "blocked", "reverse_charge", "pending", "none"]),
});
export const purchaseSchema = z.object({
  id: optional(z.uuid()), version: z.string().max(60),
  type: z.enum(["order", "bill", "credit_note"]),
  gstinId: z.uuid("Choose your GSTIN."), vendorId: z.uuid("Choose a vendor."),
  /** Printed on the vendor's bill. */
  number: text(60),
  documentDate: isoDate, receivedOn: isoDate,
  /** Expected delivery on an order, payment due on a bill. */
  dueDate: optional(isoDate),
  orderId: optional(z.uuid()), receiptId: optional(z.uuid()), againstId: optional(z.uuid()), projectId: optional(z.uuid()),
  deliveryAddress: text(500), vendorReference: text(60),
  interstate: z.boolean(), reverseCharge: z.boolean(),
  notes: text(2000), terms: text(2000),
  /** GST and total printed on the bill. Empty GST means: as calculated. */
  cgst: optional(amount(2, 12)), igst: optional(amount(2, 12)), total: optional(amount(2, 12)),
  files: z.array(z.uuid()).max(10),
  lines: z.array(line).min(1, "Add at least one line.").max(300),
}).superRefine((d, ctx) => {
  const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  if (d.dueDate && (d.dueDate as string) < d.documentDate) bad(["dueDate"], "This is before the document date.");
  if (d.type === "order") {
    if (!d.deliveryAddress) bad(["deliveryAddress"], "Enter where the goods should come.");
    d.lines.forEach((l, i) => { if (l.unitPrice.startsWith("-")) bad(["lines", i, "unitPrice"], "The price cannot be below zero."); });
  } else if (!/[a-z0-9]/i.test(d.number)) bad(["number"], "Enter the number printed on it.");
});
export type PurchaseInput = z.output<typeof purchaseSchema>;
export type PurchaseLineValues = { itemId: string; name: string; description: string; hsn: string; unit: string; quantity: string; unitPrice: string; discountPercent: string; rate: string; credit: Credit };
export type PurchaseValues = Omit<{ [K in keyof PurchaseInput]: PurchaseInput[K] extends boolean ? boolean : string }, "lines" | "files" | "type"> & { type: PurchaseInput["type"]; files: string[]; lines: PurchaseLineValues[] };

export const emptyPurchaseLine = (): PurchaseLineValues => ({ itemId: "", name: "", description: "", hsn: "", unit: "NOS", quantity: "1", unitPrice: "0", discountPercent: "0", rate: "", credit: "eligible" });
export const emptyPurchase = (type: PurchaseInput["type"], today: string, gstinId: string): PurchaseValues => ({
  id: "", version: "", type, gstinId, vendorId: "", number: "", documentDate: today, receivedOn: today, dueDate: "", orderId: "", receiptId: "", againstId: "", projectId: "", deliveryAddress: "", vendorReference: "",
  interstate: false, reverseCharge: false, notes: "", terms: "", cgst: "", igst: "", total: "", files: [], lines: [emptyPurchaseLine()],
});

export const receiptSchema = z.object({
  requestId: z.uuid(), gstinId: z.uuid(), vendorId: z.uuid("Choose a vendor."), orderId: optional(z.uuid()),
  date: isoDate, challan: text(60), vehicle: text(20).transform((s) => s.toUpperCase()), notes: text(1000),
  lines: z.array(z.object({ itemId: optional(z.uuid()), name: required("Choose an item."), unit: z.string().regex(/^[A-Z]{3}$/), quantity: amount(3, 11), serials })).max(300),
}).refine((r) => r.lines.some((l) => positive(l.quantity)), { path: ["lines"], message: "Enter the quantity of at least one item." });

export const vendorPaymentSchema = z.object({
  requestId: z.uuid(), vendorId: z.uuid("Choose a vendor."), paidOn: isoDate, amount: amount(2, 12), tdsAmount: amount(2, 12), mode, reference: text(80), notes: text(500),
  allocations: z.array(z.object({ billId: z.uuid(), amount: amount(2, 12) })).max(500),
}).refine((p) => positive(p.amount) || positive(p.tdsAmount), { path: ["amount"], message: "Enter the amount paid." });

export const expenseSchema = z.object({
  requestId: z.uuid(), date: isoDate, category: z.enum(Object.keys(EXPENSE_CATEGORIES) as [keyof typeof EXPENSE_CATEGORIES], "Choose what it was for."),
  paidTo: required("Enter who was paid."), description: text(500), amount: amount(2, 12).refine(positive, "Enter the amount."), mode, reference: text(80), fileId: optional(z.uuid()), projectId: optional(z.uuid()),
});
export const useBillPaymentSchema = z.object({ paymentId: z.uuid(), billId: z.uuid("Choose a bill."), amount: amount(2, 12) });
export const approveSchema = z.object({ id: z.uuid(), version: z.string().max(60), note: text(500) });
export const limitSchema = z.object({ code: z.enum(Object.keys(LIMITS) as [keyof typeof LIMITS]), days: z.string().trim().regex(/^[\d,]{1,12}$/, "Enter a whole number.").transform((v) => Number(v.replaceAll(",", ""))).pipe(z.number().min(1, "Enter a number above zero.").max(100_000_000, "This is too large.")), from: isoDate, source: required("Say where this comes from.") });
