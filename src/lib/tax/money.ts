import { Decimal } from "decimal.js";

// Private copy, so nothing else can change the rounding rules.
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;
/** Money and quantities travel as strings, never as JavaScript numbers. */
export type Amount = string;

export const paise = (v: Dec) => v.toDecimalPlaces(2);
export const toAmount = (v: Dec): Amount => v.toFixed(2);
export const sum = (list: Dec[]) => list.reduce((a, b) => a.plus(b), new D(0));

/** Splits an amount in proportion to weights. The shares always add up exactly. */
export function apportion(total: Dec, weights: Dec[]): Dec[] {
  const all = sum(weights);
  if (all.isZero()) return weights.map(() => new D(0));
  let usedWeight = new D(0);
  let usedAmount = new D(0);
  return weights.map((w) => {
    usedWeight = usedWeight.plus(w);
    const upTo = paise(total.times(usedWeight).dividedBy(all));
    const share = upTo.minus(usedAmount);
    usedAmount = upTo;
    return share;
  });
}

/** 1234567.5 -> 12,34,567.50 */
export function formatINR(value: Amount | Dec): string {
  const v = new D(value);
  const [whole, dec] = v.abs().toFixed(2).split(".");
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ",");
  return `${v.isNegative() && !v.isZero() ? "-" : ""}${rest ? `${rest},` : ""}${last3}.${dec}`;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

/* eslint-disable no-restricted-syntax, no-restricted-globals -- whole rupees as BigInt, which is exact */
function words(n: bigint): string {
  const part = (size: bigint, name: string) => {
    const rest = n % size;
    return `${words(n / size)} ${name}${rest ? ` ${words(rest)}` : ""}`;
  };
  if (n < 20n) return ONES[Number(n)];
  if (n < 100n) return TENS[Number(n / 10n)] + (n % 10n ? ` ${ONES[Number(n % 10n)]}` : "");
  if (n < 1000n) return part(100n, "Hundred");
  if (n < 100000n) return part(1000n, "Thousand");
  if (n < 10000000n) return part(100000n, "Lakh");
  return part(10000000n, "Crore");
}
/* eslint-enable no-restricted-syntax, no-restricted-globals */

/** Rupees Two Lakh Seventeen Thousand Eight Hundred Only */
export function amountInWords(value: Amount | Dec): string {
  const v = paise(new D(value));
  if (v.isNegative()) throw new RangeError("Amount in words needs a positive amount");
  const [r, p] = v.toFixed(2).split(".").map((x) => BigInt(x));
  const rupees = `Rupees ${r === 0n ? "Zero" : words(r)}`;
  return `${rupees}${p ? ` and ${words(p)} Paise` : ""} Only`;
}
