import { z } from "zod";
import { amount, optional, required, text, whole } from "./common";

export const ITEM_KINDS = {
  goods: "Goods", service: "Service or AMC", solar_epc: "Solar EPC (supply with installation)", works: "Electrical works (supply with installation)",
} as const;
export type ItemKind = keyof typeof ITEM_KINDS;

export const hsnDigits = (turnoverBand: string | null) => (turnoverBand === "upto_5cr" ? 4 : 6);

export const itemSchema = (minDigits: number) => {
  const digits = (s: string) => [4, 6, 8].includes(s.length) && s.length >= minDigits;
  const lengths = minDigits === 4 ? "4, 6 or 8" : "6 or 8";
  return z.object({
    id: optional(z.uuid()),
    version: z.string().max(60).default(""),
    code: required("Enter a short code.", 40).transform((s) => s.toUpperCase()),
    name: required("Enter the name."),
    description: text(1000),
    kind: z.enum(["goods", "service", "solar_epc", "works"], "Choose a type."),
    hsn: z.string().trim().regex(/^\d+$/, "Enter the HSN or SAC code, digits only.").refine(digits, `Use ${lengths} digits.`),
    serviceHsn: optional(z.string().trim().regex(/^99\d+$/, "A service code (SAC) starts with 99.").refine((s) => s.length <= 6 && digits(s), `Use ${minDigits === 4 ? "4 or 6" : "6"} digits.`)),
    unit: z.string().regex(/^[A-Z]{3}$/, "Choose a unit."),
    salePrice: amount(4, 12),
    purchasePrice: amount(4, 12),
    taxCategoryId: z.uuid("Choose the tax rate."),
    trackStock: z.boolean(),
    trackSerials: z.boolean(),
    lowStockLevel: amount(3, 11),
    warrantyMonths: whole(600),
    isActive: z.boolean(),
  }).superRefine((i, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const service = i.hsn.startsWith("99");
    if ((i.kind === "service" || i.kind === "works") && !service) bad("hsn", "Services and works use a SAC code, which starts with 99.");
    if ((i.kind === "goods" || i.kind === "solar_epc") && service) bad("hsn", "Goods use an HSN code. Codes starting with 99 are for services.");
    if (i.kind === "solar_epc" && !i.serviceHsn) bad("serviceHsn", "Enter the SAC code for the installation part.");
    if (i.trackStock && i.kind !== "goods") bad("trackStock", "Only goods can be tracked in stock.");
    if (i.trackSerials && !i.trackStock) bad("trackSerials", "Turn on stock tracking first.");
  }).transform((i) => ({ ...i, serviceHsn: i.kind === "solar_epc" ? i.serviceHsn : null }));
};
export type ItemInput = z.output<ReturnType<typeof itemSchema>>;
export type ItemValues = { [K in keyof ItemInput]: ItemInput[K] extends boolean ? boolean : string };
export const emptyItem = (): ItemValues => ({
  id: "", version: "", code: "", name: "", description: "", kind: "goods", hsn: "", serviceHsn: "", unit: "NOS", salePrice: "0", purchasePrice: "0",
  taxCategoryId: "", trackStock: true, trackSerials: false, lowStockLevel: "0", warrantyMonths: "0", isActive: true,
});

/** Cases where the rate depends on classification, so the app must not choose. */
export function rateWarning(kind: string, hsn: string): string | null {
  if (kind === "works") return "The rate for electrical works depends on the contract. Confirm it with your CA. The 70:30 solar split does not apply.";
  if (kind === "solar_epc") return "The 70:30 split is for solar projects only. Confirm the contract wording with your CA.";
  if (/^(8504|8507|7308|7610|8537|8544)/.test(hsn))
    return `The 2025 rate notification lists ${hsn.slice(0, 4)} at 18% when sold on its own. Some sellers charge 5% by treating it as part of a solar device. Confirm with your CA before choosing 5%.`;
  return null;
}
