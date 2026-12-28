import { z } from "zod";
import { gstinProblem, normaliseGstin, panOfGstin, stateOfGstin } from "@/lib/tax/gstin";
import { isState, OUTSIDE_INDIA, STATES } from "@/lib/tax/states";
import { amount, email, isoDate, optional, pan, phone, required, text, whole } from "./common";

export const REGISTRATIONS = {
  customers: { registered: "Registered (has GSTIN)", unregistered: "Unregistered or consumer", sez: "SEZ unit or developer", overseas: "Outside India" },
  vendors: { registered: "Registered (has GSTIN)", unregistered: "Unregistered", composition: "Composition scheme (has GSTIN)", overseas: "Outside India" },
} as const;
export const MSME = { not_msme: "Not an MSME", micro: "Micro", small: "Small", medium: "Medium" } as const;
export type PartyKind = keyof typeof REGISTRATIONS;

const address = z.object({
  id: optional(z.uuid()),
  kind: z.enum(["billing", "shipping"]),
  label: text(60),
  line1: required("Enter the address."),
  line2: text(200),
  city: required("Enter the city or town.", 100),
  stateCode: z.string().refine((s) => isState(s) || s === OUTSIDE_INDIA, "Choose a state."),
  pincode: text(12),
  country: required("Enter the country.", 60),
}).superRefine((a, ctx) => {
  if (a.stateCode !== OUTSIDE_INDIA && !/^[1-9]\d{5}$/.test(a.pincode)) ctx.addIssue({ code: "custom", path: ["pincode"], message: "A PIN code has 6 digits." });
});
const contact = z.object({ id: optional(z.uuid()), name: required("Enter a name.", 120), phone, email });

const gstinField = z.string().transform(normaliseGstin).superRefine((g, ctx) => {
  const problem = g && gstinProblem(g);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
});

const base = z.object({
  id: optional(z.uuid()),
  version: z.string().max(60).default(""),
  name: required("Enter the name."),
  gstin: gstinField,
  pan: optional(pan),
  creditDays: whole(365),
  openingBalance: amount(2, 12),
  openingDate: optional(isoDate),
  notes: text(2000),
  isActive: z.boolean(),
  addresses: z.array(address).max(50),
  contacts: z.array(contact).max(20),
});

type Common = z.output<typeof base> & { registration: string };
function rules(p: Common, ctx: z.RefinementCtx) {
  const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const needsGstin = ["registered", "sez", "composition"].includes(p.registration);
  if (needsGstin && !p.gstin) bad(["gstin"], "Enter the GSTIN, or choose Unregistered.");
  if (!needsGstin && p.gstin) bad(["registration"], "This has a GSTIN, so choose a registered type.");
  if (p.gstin && p.pan && p.pan !== panOfGstin(p.gstin)) bad(["pan"], `The PAN inside the GSTIN is ${panOfGstin(p.gstin)}.`);
  if (p.openingBalance !== "0" && !/^0(\.0+)?$/.test(p.openingBalance) && !p.openingDate) bad(["openingDate"], "Choose the date of the opening balance.");
  const billing = p.addresses.flatMap((a, i) => (a.kind === "billing" ? [i] : []));
  if (billing.length !== 1) return bad(["addresses"], "Add exactly one billing address.");
  const b = billing[0];
  const state = p.addresses[b].stateCode;
  if (p.gstin && state !== stateOfGstin(p.gstin)) bad(["addresses", b, "stateCode"], `The GSTIN belongs to ${STATES[stateOfGstin(p.gstin)]}. The billing address must be in that state.`);
  if ((p.registration === "overseas") !== (state === OUTSIDE_INDIA)) bad(["addresses", b, "stateCode"], p.registration === "overseas" ? "Choose Outside India." : "Choose an Indian state.");
}

export const customerSchema = base.extend({ registration: z.enum(["registered", "unregistered", "sez", "overseas"], "Choose a type.") }).superRefine(rules);
export const vendorSchema = base.extend({
  registration: z.enum(["registered", "unregistered", "composition", "overseas"], "Choose a type."),
  msmeStatus: z.enum(["not_msme", "micro", "small", "medium"]),
  msmeAgreement: z.boolean().default(false),
  udyamNumber: optional(z.string().trim().toUpperCase().pipe(z.string().regex(/^UDYAM-[A-Z]{2}-\d{2}-\d{7}$/, "It looks like UDYAM-TN-01-0123456."))),
}).superRefine((p, ctx) => {
  rules(p, ctx);
  if (p.msmeStatus === "not_msme" && p.udyamNumber) ctx.addIssue({ code: "custom", path: ["msmeStatus"], message: "Choose Micro, Small or Medium for a vendor with a Udyam number." });
});
export type CustomerInput = z.output<typeof customerSchema>;
export type VendorInput = z.output<typeof vendorSchema>;

export type AddressValues = { id: string; kind: "billing" | "shipping"; label: string; line1: string; line2: string; city: string; stateCode: string; pincode: string; country: string };
export type PartyValues = {
  id: string; version: string; name: string; registration: string; gstin: string; pan: string; creditDays: string;
  openingBalance: string; openingDate: string; notes: string; isActive: boolean; msmeStatus: string; msmeAgreement: boolean; udyamNumber: string;
  addresses: AddressValues[]; contacts: { id: string; name: string; phone: string; email: string }[];
};
export const emptyAddress = (kind: "billing" | "shipping"): AddressValues => ({ id: "", kind, label: "", line1: "", line2: "", city: "", stateCode: "", pincode: "", country: "India" });
export const emptyParty = (): PartyValues => ({
  id: "", version: "", name: "", registration: "registered", gstin: "", pan: "", creditDays: "0", openingBalance: "0", openingDate: "",
  notes: "", isActive: true, msmeStatus: "not_msme", msmeAgreement: false, udyamNumber: "", addresses: [emptyAddress("billing")], contacts: [],
});
