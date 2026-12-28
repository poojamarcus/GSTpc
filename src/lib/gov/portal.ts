import { z } from "zod";
import type { DocRow, LineRow, Snapshot } from "@/server/sales/documents";
import { D, sum } from "../tax/money";

/** Portal files hold numbers, not text. Amounts of up to 15 digits convert exactly; anything longer is refused. */
export const num = (v: string | InstanceType<typeof D>) => {
  const d = new D(v), n = d.toNumber();
  if (d.precision() > 15 || !new D(n).eq(d)) throw new Error("This amount is too large for the portal.");
  return n;
};
export type Source = { doc: DocRow; lines: LineRow[]; snapshot: Snapshot };
export type Built<T> = { ok: true; data: T } | { ok: false; problems: string[] };

/** Takes out characters the portals refuse, and cuts to length. */
export const clean = (v: string | null | undefined, max = 100) => (v ?? "").normalize("NFKD").replace(/[^\x20-\x7E]/g, " ").replace(/["\\]/g, "").replace(/\s+/g, " ").trim().slice(0, max).trim();
export const put = <K extends string>(key: K, v: string) => (v ? { [key]: v } : {}) as { [P in K]?: string };

export const abroad = (s: Snapshot) => s.buyer.registration === "overseas";
/** Outside India the portals use state 96 and PIN code 999999. */
export const place = (a: { state_code: string; pincode: string }) => (a.state_code === "96" ? { state: "96", pin: 999999 } : { state: a.state_code, pin: Number(a.pincode) });

export type Part = LineRow["parts"][number];
export const add = (parts: Part[], k: "taxable" | "cgst" | "sgst" | "igst") => sum(parts.map((p) => new D(p[k])));
export const withTax = (parts: Part[]) => sum((["taxable", "cgst", "sgst", "igst"] as const).map((k) => add(parts, k)));

const NAMES: Record<string, string> = {
  fromAddr1: "your address", toAddr1: "the delivery address", fromPlace: "your city", toPlace: "the delivery city", fromPincode: "your PIN code", toPincode: "the delivery PIN code", hsnCode: "the HSN code", HsnCd: "the HSN code",
  Addr1: "the address", Loc: "the city", Pin: "the PIN code", LglNm: "the name", No: "the document number", docNo: "the document number", productDesc: "the item name", PrdDesc: "the item name", Gstin: "the GSTIN",
};
/** Says in plain words what the portal would refuse. */
export function inspect<T>(schema: z.ZodType<T>, data: unknown): Built<T> {
  const r = schema.safeParse(data);
  if (r.success) return { ok: true, data: r.data };
  const problems = r.error.issues.map((i) => {
    const key = String(i.path.findLast((p) => typeof p === "string") ?? "");
    const line = i.path.find((p) => typeof p === "number");
    const who = i.path.includes("BuyerDtls") ? " of the customer" : i.path.includes("SellerDtls") ? " of your company" : i.path.includes("ShipDtls") ? " for delivery" : "";
    return `${line !== undefined ? `Line ${Number(line) + 1}: ` : ""}check ${NAMES[key] ?? key}${who}. ${i.message}`;
  });
  return { ok: false, problems: [...new Set(problems)] };
}
export const str = (min: number, max: number) => z.string().min(min, `It needs at least ${min} characters.`).max(max, `It can have at most ${max} characters.`);
export const money = z.number().min(0).max(99_999_999_999_999.99);
export const pin = z.number().int().min(100000, "It has 6 digits.").max(999999, "It has 6 digits.");
export const dmy = z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/);
export const party = z.string().regex(/^(\d{2}[A-Z0-9]{13}|URP)$/, "It has 15 characters.");
export const docNumber = z.string().regex(/^[A-Z1-9][A-Z0-9/-]{0,15}$/i, "It can have at most 16 letters, digits, - and /, and cannot start with 0, - or /.");
