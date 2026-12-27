import { z } from "zod";
import { isState } from "@/lib/tax/states";

// Zod would otherwise try to build code at run time, which our Content-Security-Policy blocks.
z.config({ jitless: true });

export const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`);
export const required = (message: string, max = 200) => text(max).min(1, message);
/** Empty text becomes null. */
export const optional = <S extends z.ZodType>(schema: S) =>
  z.preprocess((v) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v), z.union([z.null(), schema]));

/** A positive decimal, kept as text. Indian commas are allowed when typing. */
export const amount = (decimals: number, wholeDigits: number) =>
  z.string().transform((s) => s.replace(/[,\s]/g, "") || "0")
    .pipe(z.string().regex(new RegExp(`^\\d{1,${wholeDigits}}(\\.\\d{1,${decimals}})?$`), `Enter a number with at most ${decimals} decimal places.`));
export const whole = (max: number) =>
  z.string().transform((s) => s.trim() || "0").pipe(z.string().regex(/^\d{1,6}$/, "Enter a whole number.")).transform(Number)
    .pipe(z.number().max(max, `The most allowed is ${max}.`));
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.").refine((s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().startsWith(s);
}, "This date does not exist.");
export const pincode = z.string().trim().regex(/^[1-9]\d{5}$/, "A PIN code has 6 digits.");
export const stateCode = z.string().refine(isState, "Choose a state.");
export const phone = z.string().trim().regex(/^(\+?[\d ()-]{6,20})?$/, "Enter a phone number.");
export const email = z.union([z.literal(""), z.email("Enter a valid email address.")]);
export const pan = z.string().trim().toUpperCase().pipe(z.string().regex(/^[A-Z]{5}\d{4}[A-Z]$/, "A PAN looks like ABCDE1234F."));
