import type { Credit } from "../purchases/types";
import { D, sum, toAmount, type Dec } from "../tax/money";
import type { Gstr1 } from "./gstr1";
import { HEADS, isZero, taxOf, total, within, zero, type Entry, type FigureKind, type Money, type Problem } from "./types";

export type TaxHead = "igst" | "cgst" | "sgst";
export const TAXES: TaxHead[] = ["igst", "cgst", "sgst"];
type Tax = Record<TaxHead, string>;
export type CreditBill = {
  id: string; number: string; date: string; vendor: string; overseas: boolean; isCreditNote: boolean; interstate: boolean; reverseCharge: boolean; taxPeriod: string; in2b: boolean; expected2b: boolean;
  lines: (Money & { rate: string; credit: Credit; creditPeriod: string | null; heldPeriod: string | null; decidedPeriod: string | null })[];
};
export type Figures = Partial<Record<FigureKind, Tax & { note: string }>>;
export const LINES_3B = {
  "3.1a": "3.1(a)  Taxable sales", "3.1b": "3.1(b)  Exports and SEZ", "3.1c": "3.1(c)  Exempt sales", "3.1d": "3.1(d)  Purchases on which you pay the tax (reverse charge)",
  "4a1": "4(A)(1)  Import of goods", "4a2": "4(A)(2)  Import of services", "4a3": "4(A)(3)  Reverse charge", "4a5": "4(A)(5)  All other input credit",
  "4b1": "4(B)(1)  Given up for good, with blocked credit", "4b2": "4(B)(2)  Given back or held for now", "4c": "4(C)  Net input credit", "4d1": "4(D)(1)  Held earlier, claimed now (already inside 4(A)(5))",
  "5inter": "5  Exempt purchases from other states", "5intra": "5  Exempt purchases inside the state",
} as const;
export type Line3b = keyof typeof LINES_3B;
export type SetOff = { liability: Tax; credit: Tax; used: { from: TaxHead; to: TaxHead; amount: string }[]; cash: Tax; closing: Tax };

/** Sections 49(5), 49A, 49B and rule 88A: IGST credit goes first and completely; then CGST and SGST each to itself, then to IGST. CGST never pays SGST, or the other way round. */
export function setOff(liability: Tax, credit: Tax): SetOff {
  const due = Object.fromEntries(TAXES.map((t) => [t, new D(liability[t])])) as Record<TaxHead, Dec>;
  const have = Object.fromEntries(TAXES.map((t) => [t, new D(credit[t])])) as Record<TaxHead, Dec>;
  const used = new Map<string, Dec>();
  const pay = (from: TaxHead, to: TaxHead, most: Dec = due[to]) => {
    const a = D.min(have[from], due[to], most);
    if (a.lte(0)) return;
    have[from] = have[from].minus(a); due[to] = due[to].minus(a);
    used.set(`${from} ${to}`, (used.get(`${from} ${to}`) ?? new D(0)).plus(a));
  };
  pay("igst", "igst");
  // Any order is allowed here. First where the state or central credit falls short, so the least cash is needed.
  for (const t of ["cgst", "sgst"] as const) pay("igst", t, D.max(due[t].minus(have[t]), 0));
  for (const t of ["cgst", "sgst"] as const) pay("igst", t);
  for (const t of ["cgst", "sgst"] as const) pay(t, t);
  for (const t of ["cgst", "sgst"] as const) pay(t, "igst");
  const text = (r: Record<TaxHead, Dec>) => Object.fromEntries(TAXES.map((t) => [t, toAmount(r[t])])) as Tax;
  return { liability, credit, used: [...used].map(([k, a]) => ({ from: k.split(" ")[0] as TaxHead, to: k.split(" ")[1] as TaxHead, amount: toAmount(a) })), cash: text(due), closing: text(have) };
}

export type Gstr3b = {
  entries: Entry[]; lines: { key: Line3b; money: Money; typed: Money | null }[]; consumers: { place: string; taxable: string; igst: string }[];
  opening: Tax; setOff: SetOff; reverseCharge: Tax; interest: Tax; lateFee: Tax; cash: Tax; cashTotal: string; carry: string[]; problems: Problem[];
};

export function build3b(x: { start: string; end: string; sales: Gstr1["entries"]; bills: CreditBill[]; figures: Figures; previousClosing: Tax | null; only2b: boolean; paidInMonths: string }): Gstr3b {
  const entries: Entry[] = [], problems: Problem[] = [], carry: string[] = [];
  const add = (figure: Line3b, e: Omit<Entry, "figure">) => entries.push({ ...e, figure });
  for (const { to3b, place, interStateConsumer, ...e } of x.sales) { void place; void interStateConsumer; if (to3b) add(`3.1${to3b}` as Line3b, e); }

  let undecided = 0;
  for (const b of x.bills) {
    const sign = b.isCreditNote ? -1 : 1;
    const base = { source: "bill" as const, id: b.id, number: b.number, date: b.date, party: b.vendor };
    const put = (figure: Line3b, lines: CreditBill["lines"], keep: (typeof HEADS)[number][] = [...HEADS]) => {
      const m = total(lines);
      const signed = Object.fromEntries(HEADS.map((h) => [h, keep.includes(h) ? toAmount(new D(m[h]).times(sign)) : "0.00"])) as Money;
      if (!isZero(signed)) add(figure, { ...base, ...signed });
    };
    if (within(b.taxPeriod, x.start, x.end)) {
      if (b.reverseCharge) put("3.1d", b.lines.filter((l) => !new D(l.rate).isZero()));
      put(b.interstate ? "5inter" : "5intra", b.lines.filter((l) => new D(l.rate).isZero()), ["taxable"]);
    }
    const now = b.lines.filter((l) => within(l.creditPeriod, x.start, x.end));
    const later = b.lines.filter((l) => within(l.decidedPeriod, x.start, x.end) && (l.credit === "eligible" || l.credit === "reverse_charge"));
    if (now.length && x.only2b && b.expected2b && !b.in2b && !b.reverseCharge) { carry.push(b.id); continue; }
    const row: Line3b = b.reverseCharge ? (b.overseas ? "4a2" : "4a3") : "4a5";
    put(row, now);
    put("4b1", now.filter((l) => l.credit === "blocked" && !l.heldPeriod));
    const held = now.filter((l) => l.heldPeriod || l.credit === "pending");
    put("4b2", held);
    undecided += now.filter((l) => l.credit === "pending").length;
    put("4a5", later); put("4d1", later);
  }

  const typed = (k: FigureKind): Money | null => (x.figures[k] ? { ...zero, ...Object.fromEntries(TAXES.map((t) => [t, toAmount(new D(x.figures[k]![t]))])) } : null);
  const extra: Partial<Record<Line3b, Money | null>> = { "4a1": typed("import_credit"), "4b1": typed("reversal_permanent"), "4b2": typed("reversal_temporary"), "4a5": typed("reclaimed"), "4d1": typed("reclaimed") };
  const sums = new Map((Object.keys(LINES_3B) as Line3b[]).map((k) => [k, total([...entries.filter((e) => e.figure === k), ...(extra[k] ? [extra[k]!] : [])])]));
  const minus = (a: Money, b: Money) => Object.fromEntries(HEADS.map((h) => [h, toAmount(new D(a[h]).minus(b[h]))])) as Money;
  sums.set("4c", { ...minus(minus(total((["4a1", "4a2", "4a3", "4a5"] as const).map((k) => sums.get(k)!)), sums.get("4b1")!), sums.get("4b2")!), taxable: "0.00" });
  const lines = (Object.keys(LINES_3B) as Line3b[]).map((key) => ({ key, money: sums.get(key)!, typed: extra[key] ?? null }));

  const pick = (m: Tax) => Object.fromEntries(TAXES.map((t) => [t, toAmount(new D(m[t]))])) as Tax;
  const opening = pick(typed("opening_credit") ?? { ...zero, ...x.previousClosing });
  const output = total([sums.get("3.1a")!, sums.get("3.1b")!]), net = sums.get("4c")!;
  const liability = { ...zero } as Tax, credit = { ...zero } as Tax;
  for (const t of TAXES) {
    const have = new D(opening[t]).plus(net[t]);
    // Credit notes above the sales, or more credit given back than there was.
    if (new D(output[t]).isNegative()) problems.push({ level: "warning", text: `Credit notes are more than the sales for ${t.toUpperCase()}. The portal carries the difference to the next return.` });
    if (have.isNegative()) problems.push({ level: "warning", text: `More ${t.toUpperCase()} credit is given back than there is. The difference is added to the tax to pay.` });
    liability[t] = toAmount(D.max(output[t], 0).plus(D.max(have.negated(), 0)));
    credit[t] = toAmount(D.max(have, 0));
  }
  const off = setOff(liability, credit);
  const reverseCharge = pick(sums.get("3.1d")!), interest = pick(typed("interest") ?? zero), lateFee = pick(typed("late_fee") ?? zero);
  const cash = Object.fromEntries(TAXES.map((t) => [t, toAmount(sum([off.cash[t], D.max(reverseCharge[t], 0), interest[t], lateFee[t]].map((v) => new D(v))))])) as Tax;
  const cashTotal = toAmount(D.max(taxOf({ ...zero, ...cash }).minus(x.paidInMonths), 0));

  if (!x.figures.opening_credit && !x.previousClosing) problems.unshift({ level: "error", text: "Enter the credit balance from the portal's electronic credit ledger, even if it is zero." });
  if (undecided) problems.push({ level: "warning", text: `The credit on ${undecided} ${undecided === 1 ? "bill line is" : "bill lines are"} not decided. It is held back in 4(B)(2) until you decide.` });
  if (carry.length) problems.push({ level: "warning", text: `${carry.length} ${carry.length === 1 ? "bill is" : "bills are"} not in GSTR-2B. The credit is left out and moves to the next return.` });
  const missing = x.only2b ? 0 : x.bills.filter((b) => b.expected2b && !b.in2b && !b.isCreditNote && b.lines.some((l) => l.credit === "eligible" && within(l.creditPeriod, x.start, x.end))).length;
  if (missing) problems.push({ level: "warning", text: `Credit is counted for ${missing} ${missing === 1 ? "bill that is" : "bills that are"} not in GSTR-2B. Open GSTR-2B matching to check, or to claim it later.` });
  const consumers = [...Map.groupBy(x.sales.filter((e) => e.interStateConsumer), (e) => e.place)].sort(([a], [b]) => (a < b ? -1 : 1)).map(([place, l]) => { const m = total(l); return { place, taxable: m.taxable, igst: m.igst }; });
  return { entries, lines, consumers, opening, setOff: off, reverseCharge, interest, lateFee, cash, cashTotal, carry, problems };
}
