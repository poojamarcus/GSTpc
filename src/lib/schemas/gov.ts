import { z } from "zod";
import { CANCEL_REASONS, EXTEND_REASONS, MODES, SENT_HOW, VEHICLE_REASONS, VEHICLE_TYPES } from "../gov/types";
import { portalTime } from "../gov/time";
import { gstinProblem } from "../tax/gstin";
import { isState } from "../tax/states";
import { amount, isoDate, optional, pincode, required, stateCode, text, whole } from "./common";

const keys = <T extends object>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
/** From a date and time box, in Indian time. */
const when = z.string().transform((s, c) => portalTime(s) ?? (c.addIssue({ code: "custom", message: "Enter the date and time." }), z.NEVER));
const whenOrEmpty = z.string().default("").transform((s, c) => (s.trim() ? portalTime(s) ?? (c.addIssue({ code: "custom", message: "Enter the date and time." }), z.NEVER) : null));
const upper = (max: number) => text(max).transform((s) => s.toUpperCase());
const vehicle = z.string().max(30).transform((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "")).pipe(z.string().regex(/^([A-Z0-9]{4,15})?$/, "Write it as on the number plate, such as TN01AB1234."));
const km = whole(4000).pipe(z.number().min(1, "Enter the distance in km."));
const table = z.enum(["invoices", "delivery_challans"]);

type Carried = { mode: keyof typeof MODES | null; vehicle: string; document: string };
const carriedBy = (d: Carried, c: z.RefinementCtx) => {
  const need = (path: string, message: string) => c.addIssue({ code: "custom", path: [path], message });
  if ((d.mode === "road" || d.mode === "ship") && !d.vehicle) need("vehicle", d.mode === "road" ? "Enter the vehicle number." : "Enter the vessel number.");
  if (d.mode && d.mode !== "road" && !d.document) need("document", "Enter the number of the railway receipt, airway bill or bill of lading.");
};
const transport = { vehicle, document: upper(15), documentDate: optional(isoDate) };

export const prepareEwaySchema = z.object({
  table, documentId: z.uuid(), mode: optional(z.enum(keys(MODES))), vehicleType: z.enum(keys(VEHICLE_TYPES)), ...transport,
  transporterId: upper(15).pipe(z.string().regex(/^(\d{2}[A-Z0-9]{13})?$/, "It has 15 characters. Copy it from the transporter's papers.")), transporterName: text(100),
  km, fromPin: pincode, toPin: pincode, purposeNote: text(20).default(""),
  shipToGstin: upper(15).default("").refine((g) => !g || !gstinProblem(g), "This GSTIN is not right."),
}).superRefine((d, c) => {
  carriedBy(d as Carried, c);
  if (!d.mode && !d.transporterId) c.addIssue({ code: "custom", path: ["transporterId"], message: "Without a vehicle yet, the transporter's ID is needed." });
  if (d.fromPin === d.toPin && Number(d.km) > 100) c.addIssue({ code: "custom", path: ["km"], message: "Within one PIN code the portal accepts at most 100 km." });
});
export const skipEwaySchema = z.object({ table, documentId: z.uuid(), reason: required("Write a short reason.", 300) });
export const recordEwaySchema = z.object({ id: z.uuid(), number: z.string().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^\d{12}$/, "An e-way bill number has 12 digits.")), generatedAt: when, validUntil: whenOrEmpty });
export const vehicleSchema = z.object({ id: z.uuid(), mode: z.enum(keys(MODES)), ...transport, place: required("Enter where the goods are.", 50), stateCode, reason: z.enum(keys(VEHICLE_REASONS)), note: text(50), at: whenOrEmpty, validUntil: whenOrEmpty })
  .superRefine((d, c) => carriedBy(d as Carried, c));
export const extendSchema = z.object({ id: z.uuid(), mode: z.enum(keys(MODES)), vehicle, document: upper(15), place: required("Enter where the goods are.", 50), stateCode, pin: pincode, km, reason: z.enum(keys(EXTEND_REASONS)), note: text(50), at: whenOrEmpty, validUntil: whenOrEmpty })
  .superRefine((d, c) => carriedBy(d as Carried, c));
export const endSchema = z.object({ id: z.uuid(), reason: z.enum(keys(CANCEL_REASONS), "Choose a reason."), note: text(100), at: whenOrEmpty });
export const irnSchema = z.object({
  type: z.enum(["tax_invoice", "credit_note", "debit_note"]), id: z.uuid(), irn: z.string().transform((s) => s.replace(/\s/g, "").toLowerCase()).pipe(z.string().regex(/^[0-9a-f]{64}$/, "An IRN has 64 characters, digits and the letters a to f.")),
  ackNumber: z.string().trim().regex(/^\d{6,20}$/, "Enter the acknowledgement number."), ackAt: when, signedQr: z.string().trim().min(1, "Paste the signed QR text.").max(8000),
});
export const irnTargetSchema = z.object({ type: z.enum(["tax_invoice", "credit_note", "debit_note"]), id: z.uuid() });
export const sentSchema = z.object({ type: z.enum(["tax_invoice", "bill_of_supply", "credit_note", "debit_note"]), id: z.uuid(), how: z.enum(keys(SENT_HOW)) });
export const stateLimitSchema = z.object({ state: z.string().refine((s) => s === "ALL" || isState(s), "Choose a state."), amount: amount(2, 10).refine((a) => /[1-9]/.test(a), "Enter the limit."), from: isoDate, source: required("Say where this comes from.", 300) });
