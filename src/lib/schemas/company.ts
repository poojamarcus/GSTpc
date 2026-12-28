import { z } from "zod";
import { gstinProblem, normaliseGstin } from "@/lib/tax/gstin";
import { D } from "@/lib/tax/money";
import { email, isoDate, optional, pan, phone, pincode, required, text, whole } from "./common";

export const BUSINESS_TYPES = { proprietorship: "Proprietorship", partnership: "Partnership", llp: "LLP", private_limited: "Private limited company", other: "Other" } as const;
export const TURNOVER = { upto_5cr: "Up to 5 crore", "5_to_10cr": "Above 5 and below 10 crore", above_10cr: "10 crore or more" } as const;

export const companySchema = z.object({
  legalName: required("Enter the legal name."),
  tradeName: optional(text(200)),
  businessType: optional(z.enum(["proprietorship", "partnership", "llp", "private_limited", "other"])),
  pan: optional(pan),
  cin: optional(z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z0-9]{21}$/, "A CIN has 21 letters and digits."))),
  email, phone,
  turnoverBand: z.enum(["upto_5cr", "5_to_10cr", "above_10cr"], "Choose the turnover."),
  upiId: optional(z.string().trim().regex(/^[A-Za-z0-9._-]{2,255}@[A-Za-z0-9.-]{2,64}$/, "A UPI ID looks like name@bank.")),
  invoiceTerms: text(2000),
});
export const gstinSchema = z.object({
  id: optional(z.uuid()),
  gstin: z.string().transform(normaliseGstin).superRefine((g, ctx) => {
    const p = gstinProblem(g);
    if (p) ctx.addIssue({ code: "custom", message: p });
  }),
  line1: required("Enter the address."), line2: text(200), city: required("Enter the city or town.", 100), pincode,
  returnFrequency: z.enum(["monthly", "quarterly"], "Choose how often you file."),
  trackFrom: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.").refine((m) => m >= "2021-01", "Choose January 2021 or later."),
});
export const bankSchema = z.object({
  accountName: required("Enter the name on the account."), bankName: required("Enter the bank."), branch: optional(text(120)),
  accountNumber: z.string().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^\d{6,20}$/, "Enter 6 to 20 digits.")),
  confirmNumber: z.string().transform((s) => s.replace(/\s/g, "")),
  ifsc: z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "An IFSC looks like ABCD0123456.")),
}).refine((b) => b.accountNumber === b.confirmNumber, { path: ["confirmNumber"], message: "The two account numbers are different." });
export const seriesSchema = z.object({
  id: z.uuid(),
  prefix: z.string().trim().toUpperCase().pipe(z.string().regex(/^([A-Z0-9/-]|\{FY\})*$/, "Use only letters, digits, - and /, plus {FY} for the year.")),
  digits: whole(8).pipe(z.number().min(1, "Use at least 1.")),
  nextNumber: whole(999999).pipe(z.number().min(1, "Start from 1 or higher.")),
}).refine((s) => sampleNumber(s.prefix, s.digits, s.nextNumber, "2026-27").length <= 16, { path: ["prefix"], message: "The whole number can have at most 16 characters." });
export const sampleNumber = (prefix: string, digits: number, next: number, fy: string) => prefix.replaceAll("{FY}", fy.slice(2)) + String(next).padStart(digits, "0");

const percent = z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, "Enter a percentage.").refine((s) => new D(s).lte(100), "The most allowed is 100.");
export const newRateSchema = z.object({
  categoryId: z.uuid(), effectiveFrom: isoDate, source: required("Say where this rate comes from.", 300),
  rate: optional(percent), goodsShare: optional(percent), goodsRate: optional(percent), serviceRate: optional(percent),
});
export const newCategorySchema = z.object({ name: required("Enter a name.", 100), rate: percent, effectiveFrom: isoDate, source: required("Say where this rate comes from.", 300) });
