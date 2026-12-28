import { z } from "zod";
import { FIGURES, IMS, type FigureKind, type ImsAction } from "../gst/types";
import { gstinProblem, normaliseGstin } from "../tax/gstin";
import { amount, isoDate, optional, required, text } from "./common";

const month = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.");
const ticked = (message: string) => z.literal("on", message);
export const fileReturnSchema = z.object({
  id: z.uuid(), digest: z.string().max(64), reference: z.string().transform((s) => s.replace(/[\s-]/g, "").toUpperCase()).pipe(z.string().min(1, "Copy it from the portal.").max(17, "This is too long.")),
  filedOn: isoDate, amount: optional(amount(2, 12)), note: text(300), confirm: ticked("Tick this once you have compared the figures."),
});
export const planSchema = z.object({ id: z.uuid(), responsible: optional(z.uuid()), due: optional(isoDate), dueNote: text(300) });
export const reasonSchema = z.object({ id: z.uuid(), reason: required("Write a short reason.", 300) });
export const figureSchema = z.object({ id: z.uuid(), kind: z.enum(Object.keys(FIGURES) as [FigureKind]), igst: amount(2, 11), cgst: amount(2, 11), sgst: amount(2, 11), note: required("Say where this figure comes from.", 300) });
export const acceptSchema = z.object({ gstinId: z.uuid(), lineId: z.uuid(), billId: z.uuid(), note: required("Write why the difference is all right.", 300) });
export const imsLineSchema = z.object({ lineId: z.uuid(), action: z.enum(Object.keys(IMS) as [ImsAction]), note: text(300) });
export const imsTypedSchema = z.object({
  gstinId: z.uuid(), supplier: z.string().transform(normaliseGstin).superRefine((g, c) => { const p = gstinProblem(g); if (p) c.addIssue({ code: "custom", message: p }); }), name: required("Enter the vendor's name."),
  kind: z.enum(["invoice", "credit_note", "debit_note"]), number: required("Enter the number.", 50), date: isoDate, tax: amount(2, 11), action: z.enum(Object.keys(IMS) as [ImsAction]), note: text(300),
});
export const moveCreditSchema = z.object({ id: z.uuid(), month });
export const monthParams = z.object({ gstin: z.uuid(), month });
