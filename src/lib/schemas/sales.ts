import { z } from "zod";
import { amount, isoDate, optional, text } from "./common";

const line = z.object({
  itemId: z.uuid("Choose an item."),
  description: text(1000),
  quantity: amount(3, 11).refine((q) => /[1-9]/.test(q), "Enter a quantity above zero."),
  unitPrice: amount(4, 12),
  discountPercent: amount(2, 3).refine((p) => p.length < 3 || /^(\d{1,2}(\.\d*)?|100(\.0*)?)$/.test(p), "The most allowed is 100."),
  serials: z.string().max(20000).transform((s) => s.toUpperCase().split(/[\s,;]+/).filter(Boolean)).pipe(z.array(z.string().max(60, "A serial number has at most 60 characters.")).max(2000)
    .refine((l) => new Set(l).size === l.length, "The same serial number is entered twice.")),
});
export const draftSchema = z.object({
  id: optional(z.uuid()),
  version: z.string().max(60),
  type: z.enum(["quotation", "proforma", "delivery_challan", "tax_invoice", "bill_of_supply", "credit_note", "debit_note"]),
  gstinId: z.uuid("Choose your GSTIN."),
  customerId: z.uuid("Choose a customer."),
  documentDate: isoDate,
  dueDate: optional(isoDate),
  shippingAddressId: optional(z.uuid()), projectId: optional(z.uuid()),
  /** Empty means: use the state the rules suggest. */
  placeOfSupply: z.string().regex(/^(\d{2})?$/),
  placeReason: text(300),
  underLut: z.boolean(), lutReference: text(60), reverseCharge: z.boolean(),
  customerReference: text(60), customerReferenceDate: optional(isoDate),
  notes: text(2000), terms: text(2000),
  invoiceDiscount: amount(2, 12), freight: amount(2, 12), roundToRupee: z.boolean(),
  noteReason: z.enum(["return", "price_change", "tax_correction", "quantity_difference", "other"]), returnToStock: z.boolean(),
  purpose: z.enum(["supply", "approval", "job_work", "other"]), vehicleNumber: text(20).transform((s) => s.toUpperCase()),
  lines: z.array(line).min(1, "Add at least one line.").max(300),
}).refine((d) => !d.dueDate || d.dueDate >= d.documentDate, { path: ["dueDate"], message: "This is before the document date." })
  .refine((d) => d.type !== "debit_note" || d.noteReason !== "return", { path: ["noteReason"], message: "Returned goods need a credit note, not a debit note." });
export type DraftInput = z.output<typeof draftSchema>;
export type LineValues = { itemId: string; description: string; quantity: string; unitPrice: string; discountPercent: string; serials: string };
export type DraftValues = Omit<{ [K in keyof DraftInput]: DraftInput[K] extends boolean ? boolean : string }, "lines" | "type"> & { type: DraftInput["type"]; lines: LineValues[] };

export const emptyLine = (): LineValues => ({ itemId: "", description: "", quantity: "1", unitPrice: "0", discountPercent: "0", serials: "" });
export const emptyDraft = (type: DraftInput["type"], today: string, gstinId: string, terms: string): DraftValues => ({
  id: "", version: "", type, gstinId, customerId: "", documentDate: today, dueDate: "", shippingAddressId: "", projectId: "", placeOfSupply: "", placeReason: "", underLut: false, lutReference: "",
  reverseCharge: false, customerReference: "", customerReferenceDate: "", notes: "", terms, invoiceDiscount: "0", freight: "0", roundToRupee: true, noteReason: "return", returnToStock: false,
  purpose: "supply", vehicleNumber: "", lines: [emptyLine()],
});

export const paymentSchema = z.object({
  requestId: z.uuid(), gstinId: z.uuid(), customerId: z.uuid("Choose a customer."),
  receivedOn: isoDate, amount: amount(2, 12), tdsAmount: amount(2, 12),
  mode: z.enum(["bank", "upi", "cheque", "cash", "card"]), reference: text(80), notes: text(500),
  allocations: z.array(z.object({ invoiceId: z.uuid(), amount: amount(2, 12) })).max(500),
  advance: z.boolean(), advanceFor: text(300), advancePlace: z.string().max(2),
  /** Empty: goods, so no GST on the advance. */
  advanceCategoryId: optional(z.uuid()),
}).superRefine((p, ctx) => {
  const zero = (s: string) => !/[1-9]/.test(s);
  if (zero(p.amount) && zero(p.tdsAmount)) ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter the amount received." });
  if (p.advance && !p.advanceFor) ctx.addIssue({ code: "custom", path: ["advanceFor"], message: "Say what the advance is for. It is printed on the voucher." });
  if (p.advance && p.allocations.some((a) => !zero(a.amount))) ctx.addIssue({ code: "custom", path: ["advance"], message: "An advance is for work not yet invoiced. Record the part for invoices as a separate payment." });
});
export const cancelSchema = z.object({ id: z.uuid(), type: z.string().max(30).default(""), reason: z.string().trim().min(5, "Write a short reason.").max(300) });
export const useAdvanceSchema = z.object({ paymentId: z.uuid(), invoiceId: z.uuid("Choose an invoice."), amount: amount(2, 12) });
export const stockSchema = z.object({
  itemId: z.uuid("Choose an item."), date: isoDate, reason: z.enum(["opening", "adjustment"]), direction: z.enum(["in", "out"]),
  quantity: amount(3, 11).refine((q) => /[1-9]/.test(q), "Enter a quantity above zero."), note: text(300),
  serials: z.string().max(20000).transform((s) => s.toUpperCase().split(/[\s,;]+/).filter(Boolean)),
}).refine((s) => s.reason === "opening" || s.note, { path: ["note"], message: "Say why the stock is being corrected." });
