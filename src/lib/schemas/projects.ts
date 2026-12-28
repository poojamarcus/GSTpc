import { z } from "zod";
import { amount, isoDate, optional, required, text } from "./common";

export const projectSchema = z.object({
  id: optional(z.uuid()), version: z.string().max(60),
  name: required("Enter a name for the project.", 200), customerId: z.uuid("Choose a customer."), siteId: optional(z.uuid()),
  startsOn: optional(isoDate), endsOn: optional(isoDate), notes: text(2000), closed: z.enum(["", "on"]).default(""),
}).refine((p) => !p.startsOn || !p.endsOn || (p.endsOn as string) >= (p.startsOn as string), { path: ["endsOn"], message: "This is before the start." });
export const stageSchema = z.object({
  projectId: z.uuid(), id: optional(z.uuid()), name: required("Say what this stage is.", 300),
  amount: amount(2, 12).refine((v) => /[1-9]/.test(v), "Enter an amount above zero."), dueOn: optional(isoDate),
});
export const stageIdSchema = z.object({ projectId: z.uuid(), id: z.uuid() });
export const billStageSchema = stageIdSchema.extend({ itemId: z.uuid("Choose what the invoice line is."), gstinId: z.uuid("Choose your GSTIN.") });
export const linkStageSchema = stageIdSchema.extend({ invoiceId: z.uuid("Choose an invoice.") });
export const PROJECT_TABLES = ["quotations", "invoices", "delivery_challans", "purchase_orders", "purchase_bills", "expenses"] as const;
export const setProjectSchema = z.object({ table: z.enum(PROJECT_TABLES), id: z.uuid(), projectId: optional(z.uuid()) });
