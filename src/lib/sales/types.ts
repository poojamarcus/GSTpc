import type { Role } from "@/lib/roles";

export type DocType = "quotation" | "proforma" | "delivery_challan" | "tax_invoice" | "bill_of_supply" | "credit_note" | "debit_note";
export type DocTable = "quotations" | "delivery_challans" | "invoices" | "credit_debit_notes";
export type Section = "quotations" | "challans" | "invoices" | "notes";

export const DOCS: Record<DocType, { name: string; title: string; table: DocTable; section: Section }> = {
  quotation: { name: "quotation", title: "Quotation", table: "quotations", section: "quotations" },
  proforma: { name: "proforma invoice", title: "Proforma invoice", table: "quotations", section: "quotations" },
  delivery_challan: { name: "delivery challan", title: "Delivery challan", table: "delivery_challans", section: "challans" },
  tax_invoice: { name: "invoice", title: "Tax invoice", table: "invoices", section: "invoices" },
  bill_of_supply: { name: "bill of supply", title: "Bill of supply", table: "invoices", section: "invoices" },
  credit_note: { name: "credit note", title: "Credit note", table: "credit_debit_notes", section: "notes" },
  debit_note: { name: "debit note", title: "Debit note", table: "credit_debit_notes", section: "notes" },
};
export const LINES: Record<DocTable, string> = {
  quotations: "quotation_lines", delivery_challans: "delivery_challan_lines", invoices: "invoice_lines", credit_debit_notes: "credit_debit_note_lines",
};
export const SECTIONS: Record<Section, { table: DocTable; title: string; first: DocType; newTypes: DocType[] }> = {
  quotations: { table: "quotations", title: "Quotations and proformas", first: "quotation", newTypes: ["quotation", "proforma"] },
  invoices: { table: "invoices", title: "Invoices", first: "tax_invoice", newTypes: ["tax_invoice"] },
  challans: { table: "delivery_challans", title: "Delivery challans", first: "delivery_challan", newTypes: ["delivery_challan"] },
  notes: { table: "credit_debit_notes", title: "Credit and debit notes", first: "credit_note", newTypes: [] }, // always made from an invoice
};

/** The database enforces the same lists in app.document_writers and app.cancel_document. */
const WRITERS: Record<DocTable, readonly Role[]> = {
  quotations: ["founder", "accountant", "sales"], invoices: ["founder", "accountant", "sales"],
  delivery_challans: ["founder", "accountant", "store"], credit_debit_notes: ["founder", "accountant"],
};
export const canWriteDoc = (role: Role, t: DocTable) => WRITERS[t].includes(role);
export const canCancelDoc = (role: Role, t: DocTable) => canWriteDoc(role, t) && !(t === "invoices" && role === "sales");

/** What can be made from what. */
export const CONVERT: Record<DocType, DocType[]> = {
  quotation: ["proforma", "tax_invoice", "delivery_challan"], proforma: ["tax_invoice", "delivery_challan"], delivery_challan: ["tax_invoice"],
  tax_invoice: ["credit_note", "debit_note"], bill_of_supply: ["credit_note", "debit_note"], credit_note: [], debit_note: [],
};
export const NOTE_REASONS = { return: "Goods returned", price_change: "Price or discount changed", tax_correction: "Tax charged wrongly", quantity_difference: "Quantity was different", other: "Other" } as const;
/** A debit note charges more, so goods coming back can never be its reason. */
export const DEBIT_REASONS = { price_change: NOTE_REASONS.price_change, tax_correction: NOTE_REASONS.tax_correction, quantity_difference: NOTE_REASONS.quantity_difference, other: NOTE_REASONS.other };
export const CHALLAN_PURPOSES = { supply: "Supply, invoice to follow", approval: "On approval", job_work: "Job work", other: "Other, not a sale" } as const;
export const PAYMENT_MODES = { bank: "Bank transfer", upi: "UPI", cheque: "Cheque", cash: "Cash", card: "Card" } as const;

export type SaleRate = { from: string; to: string | null; rate: string | null; goodsShare: string | null; goodsRate: string | null; serviceRate: string | null };
export type SaleCategory = { id: string; name: string; isExempt: boolean; rates: SaleRate[] };
export type SaleItem = {
  id: string; code: string; name: string; description: string; kind: "goods" | "service" | "solar_epc" | "works"; hsn: string; serviceHsn: string | null; unit: string;
  salePrice: string; taxCategoryId: string; trackStock: boolean; trackSerials: boolean; onHand: string;
};
export type SaleAddress = { id: string; kind: "billing" | "shipping"; text: string; stateCode: string };
export type SaleCustomer = { id: string; name: string; gstin: string | null; registration: "registered" | "unregistered" | "sez" | "overseas"; creditDays: number; addresses: SaleAddress[] };
export type SaleGstin = { id: string; gstin: string; stateCode: string };

export const einvoiceApplies = (turnoverBand: string | null, type: DocType, buyer: { gstin: string | null; registration: string }) =>
  turnoverBand !== "upto_5cr" && ["tax_invoice", "credit_note", "debit_note"].includes(type) && (!!buyer.gstin || buyer.registration === "overseas");
