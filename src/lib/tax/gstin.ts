import { isState } from "./states";

const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const PAN_PATTERN = /^[A-Z]{5}\d{4}[A-Z]$/;

/** The 15th character, worked out from the first 14. */
export function gstinCheckDigit(first14: string): string {
  let total = 0;
  for (let i = 0; i < 14; i++) {
    const product = CHARS.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    total += Math.floor(product / 36) + (product % 36);
  }
  return CHARS[(36 - (total % 36)) % 36];
}

export const normaliseGstin = (s: string) => s.replace(/\s/g, "").toUpperCase();

/** Returns what is wrong in plain words, or null when valid. */
export function gstinProblem(value: string): string | null {
  const g = normaliseGstin(value);
  if (g.length !== 15) return `A GSTIN has 15 characters. This has ${g.length}.`;
  if (!/^\d{2}[A-Z0-9]{13}$/.test(g)) return "A GSTIN starts with two digits and has only letters and digits.";
  if (!isState(g.slice(0, 2))) return `${g.slice(0, 2)} is not a GST state code.`;
  if (!PAN_PATTERN.test(g.slice(2, 12)) || g[13] !== "Z") return "This does not look like a GSTIN. Check it against the certificate.";
  if (gstinCheckDigit(g) !== g[14]) return "The last character does not match the rest, so there is a typing mistake somewhere.";
  return null;
}
export const stateOfGstin = (g: string) => g.slice(0, 2);
export const panOfGstin = (g: string) => g.slice(2, 12);
