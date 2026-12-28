import { num } from "../gov/portal";
import { gstinProblem } from "../tax/gstin";
import { apportion, D, formatINR, sum, toAmount } from "../tax/money";
import { dmy, HEADS, isZero, portalPeriod, total, within, type Entry, type Money, type Problem } from "./types";

type Part = { nature: string; hsn?: string; taxable: string; rate: string; cgst: string; sgst: string; igst: string };
export type SaleDoc = Money & {
  id: string; type: "tax_invoice" | "bill_of_supply" | "credit_note" | "debit_note"; number: string; date: string; total: string;
  buyer: string; buyerGstin: string | null; supply: "domestic" | "sez" | "export"; underLut: boolean; reverseCharge: boolean; place: string; countsQuantity: boolean; waitsForIrn: boolean;
  lines: { name: string; hsn: string; unit: string; quantity: string; exempt: boolean; parts: Part[] }[];
  /** For a note: the invoice it corrects. */
  original: { date: string; total: string } | null;
};
export type Advance = { id: string; number: string; date: string; buyer: string; place: string; parts: Part[]; total: string; uses: { on: string; amount: string }[] };
/** Every number used in the period, cancelled ones too. */
export type Numbered = { type: string; number: string; cancelled: boolean };
export type Gstr1Input = {
  kind: "gstr1" | "iff"; gstin: string; state: string; start: string; end: string; docs: SaleDoc[]; advances: Advance[]; numbers: Numbered[]; drafts: number;
  /** Months of this quarter already reported through a filed IFF, as "2026-10". */
  iffMonths: string[]; hsnDigits: number; b2cLarge: (date: string) => string; iffCap: string;
};

export const TABLES = {
  b2b: "4A  Registered buyers", b2b_rcm: "4B  Registered buyers, they pay the tax (reverse charge)", b2cl: "5  Large invoices to unregistered buyers in other states", exports: "6A  Exports", sez: "6B  SEZ buyers",
  b2cs: "7  Other sales to unregistered buyers", nil: "8  Exempt sales", cdnr: "9B  Credit and debit notes, registered buyers", cdnur: "9B  Credit and debit notes, large unregistered and exports",
  advances: "11A  Advances received", adjusted: "11B  Earlier advances used on invoices", in_iff: "Already reported in the IFF of this quarter",
} as const;
export type Table = keyof typeof TABLES;
/** Which line of GSTR-3B an entry reaches: 3.1(a), (b), (c), or none for the buyer's reverse charge. */
type SaleEntry = Entry & { figure: Table; to3b: "a" | "b" | "c" | null; place: string; interStateConsumer: boolean };

export type HsnRow = Money & { hsn: string; name: string; unit: string; quantity: string; rate: string };
export type SeriesRow = { nature: number; from: string; to: string; count: number; cancelled: number };
export type Gstr1 = { entries: SaleEntry[]; tables: { key: Table; count: number; money: Money }[]; register: Money; hsn: { b2b: HsnRow[]; b2c: HsnRow[] }; series: SeriesRow[]; problems: Problem[]; json: Record<string, unknown> };

const flip = (m: Money): Money => Object.fromEntries(HEADS.map((h) => [h, toAmount(new D(m[h]).negated())])) as Money;
const rateOf = (p: Part, lut: boolean) => (lut ? "0" : new D(p.rate).toString());
const strip = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => !(Array.isArray(v) && !v.length)));
const group = <T>(list: T[], key: (x: T) => string) => [...Map.groupBy(list, key)].sort(([a], [b]) => (a < b ? -1 : 1));
const byRate = (parts: Part[], lut: boolean) => group(parts, (p) => rateOf(p, lut)).map(([rate, p]) => ({ rate, ...total(p) })).sort((a, b) => new D(a.rate).cmp(b.rate));

/** The tax inside each use of an advance. Shares always add up to the voucher exactly. */
function advanceShares(a: Advance): { on: string | null; parts: Part[] }[] {
  const uses = [...a.uses].sort((x, y) => (x.on < y.on ? -1 : 1));
  const weights = [...uses.map((u) => new D(u.amount)), new D(a.total).minus(sum(uses.map((u) => new D(u.amount))))];
  const cut = a.parts.map((p) => Object.fromEntries(HEADS.map((h) => [h, apportion(new D(p[h]), weights)])) as Record<(typeof HEADS)[number], ReturnType<typeof apportion>>);
  return weights.map((_, i) => ({ on: uses[i]?.on ?? null, parts: a.parts.map((p, n) => ({ ...p, ...(Object.fromEntries(HEADS.map((h) => [h, toAmount(cut[n][h][i])])) as Money) })) }));
}

const NATURE: Record<string, number> = { tax_invoice: 1, bill_of_supply: 1, debit_note: 4, credit_note: 5, receipt_voucher: 6, challan_job_work: 9, challan_approval: 10, challan_other: 12 };
export const NATURES: Record<number, string> = { 1: "Invoices", 4: "Debit notes", 5: "Credit notes", 6: "Receipt vouchers", 9: "Challans for job work", 10: "Challans on approval", 12: "Other challans" };
/** Table 13: unbroken runs of numbers of one kind. */
export function seriesOf(numbers: Numbered[]): { rows: SeriesRow[]; gaps: string[] } {
  const split = (n: string) => { const m = /^(.*?)(\d+)$/.exec(n); return m ? { prefix: m[1], at: Number(m[2]) } : { prefix: n, at: 0 }; };
  // Challans share one series whatever their purpose, so gaps are looked for before leaving any out.
  const rows: SeriesRow[] = [], gaps: string[] = [];
  for (const [, list] of group(numbers.map((n) => ({ ...n, ...split(n.number) })), (n) => `${n.type.startsWith("challan") ? "challan" : n.type} ${n.prefix}`)) {
    list.sort((a, b) => a.at - b.at);
    let last: (typeof list)[number] | null = null, run: SeriesRow | null = null;
    for (const n of list) {
      if (last && n.at !== last.at + 1) { gaps.push(`${last.number} and ${n.number}`); run = null; }
      const nature = NATURE[n.type] ?? 0;
      if (!nature) run = null;
      else if (run && run.nature === nature) { run.to = n.number; run.count++; if (n.cancelled) run.cancelled++; }
      else { run = { nature, from: n.number, to: n.number, count: 1, cancelled: n.cancelled ? 1 : 0 }; rows.push(run); }
      last = n;
    }
  }
  return { rows: rows.sort((a, b) => a.nature - b.nature || (a.from < b.from ? -1 : 1)), gaps };
}

export function buildGstr1(x: Gstr1Input): Gstr1 {
  const iff = x.kind === "iff";
  const entries: SaleEntry[] = [], problems: Problem[] = [];
  const b2b: [SaleDoc, Part[]][] = [], cdnr: [SaleDoc, Part[]][] = [], cdnur: [SaleDoc, Part[], string][] = [], b2cl: [SaleDoc, Part[]][] = [], exp: [SaleDoc, Part[]][] = [];
  const small: (Money & { place: string; rate: string })[] = [], exempt: { code: string; amount: string }[] = [], hsnLines: (HsnRow & { registered: boolean })[] = [];
  const docs = x.docs.filter((d) => within(d.date, x.start, x.end) && (!iff || d.buyerGstin));

  for (const d of docs) {
    const isNote = d.type === "credit_note" || d.type === "debit_note", minus = d.type === "credit_note";
    const registered = !!d.buyerGstin, interState = d.supply !== "domestic" || d.place !== x.state;
    const signed = (m: Money): Money => (minus ? flip(m) : total([m]));
    const base = { source: isNote ? ("note" as const) : ("invoice" as const), id: d.id, number: d.number, date: d.date, party: d.buyer, place: d.place };
    const href = `/${isNote ? "notes" : "invoices"}/${d.id}`;
    const wrong = (text: string, level: Problem["level"] = "error") => problems.push({ level, text: `${d.number}: ${text}`, href });

    const free = d.supply === "domestic" ? d.lines.filter((l) => l.exempt) : [];
    const taxed = d.lines.filter((l) => !free.includes(l)).flatMap((l) => l.parts);
    if (free.length && !iff) {
      const m = signed(total(free.flatMap((l) => l.parts)));
      entries.push({ ...base, figure: "nil", to3b: "c", interStateConsumer: false, ...m });
      exempt.push({ code: `${interState ? "INTR" : "INTRA"}${registered ? "B2B" : "B2C"}`, amount: m.taxable });
    }
    if (taxed.length) {
      const m = signed(total(taxed));
      const large = !registered && d.supply === "domestic" && interState && new D((isNote ? d.original! : d).total).gt(x.b2cLarge(isNote ? d.original!.date : d.date));
      let figure: Table;
      if (registered && x.iffMonths.includes(d.date.slice(0, 7))) figure = "in_iff";
      else if (isNote) {
        figure = registered ? "cdnr" : large || d.supply === "export" ? "cdnur" : "b2cs";
        if (registered) cdnr.push([d, taxed]); else if (figure === "cdnur") cdnur.push([d, taxed, large ? "B2CL" : d.underLut ? "EXPWOP" : "EXPWP"]);
      } else if (registered) { figure = d.supply === "sez" ? "sez" : d.reverseCharge ? "b2b_rcm" : "b2b"; b2b.push([d, taxed]); }
      else if (d.supply === "export") { figure = "exports"; exp.push([d, taxed]); }
      else if (large) { figure = "b2cl"; b2cl.push([d, taxed]); }
      else figure = "b2cs";
      if (figure === "b2cs") for (const r of byRate(taxed, false)) small.push({ place: d.place, rate: r.rate, ...signed(r) });
      entries.push({ ...base, figure, to3b: d.supply !== "domestic" ? "b" : d.reverseCharge ? null : "a", interStateConsumer: !registered && d.supply === "domestic" && interState, ...m });
    }

    for (const l of d.lines) for (const p of l.parts) {
      const code = p.hsn ?? l.hsn, service = p.nature !== "goods";
      if (code.length < x.hsnDigits) wrong(`HSN ${code || "is missing"}${code ? ` of ${l.name} is too short` : ` for ${l.name}`}. At least ${x.hsnDigits} digits are needed.`, registered ? "error" : "warning");
      const q = service || !d.countsQuantity ? new D(0) : new D(l.quantity);
      hsnLines.push({ registered, hsn: code, name: l.name, unit: service ? "NA" : l.unit, quantity: (minus ? q.negated() : q).toString(), rate: rateOf(p, d.underLut), ...signed(total([p])) });
    }
    if (registered && gstinProblem(d.buyerGstin!)) wrong("The buyer's GSTIN is not valid.");
    if (!/^[A-Za-z0-9/-]{1,16}$/.test(d.number)) wrong("The number may have at most 16 letters, digits, dashes and slashes.");
    if (d.waitsForIrn) wrong("It still needs an IRN from the e-invoice portal.");
    if (d.supply === "export" && !isNote) wrong("Add the port code and shipping bill on the portal once you have them.", "warning");
    const sums = total(d.lines.flatMap((l) => l.parts));
    if (HEADS.some((h) => sums[h] !== toAmount(new D(d[h])))) wrong("Its lines do not add up to its total.");
  }

  const received: Part2[] = [], used: Part2[] = [];
  if (!iff) for (const a of x.advances) {
    const before = a.date < x.start, inside = within(a.date, x.start, x.end);
    const parts = advanceShares(a).filter((s) => (inside ? !within(s.on, x.start, x.end) : before && within(s.on, x.start, x.end))).flatMap((s) => s.parts);
    const m = total(parts);
    if (!parts.length || isZero(m)) continue;
    (inside ? received : used).push(...parts.map((p) => ({ ...p, place: a.place })));
    entries.push({ figure: inside ? "advances" : "adjusted", source: "advance", id: a.id, number: a.number, date: a.date, party: a.buyer, place: a.place, to3b: "a", interStateConsumer: false, ...(inside ? m : flip(m)) });
  }

  // The register is added up from the documents themselves, the tables from their lines. Both must agree.
  const register = total(docs.map((d) => (d.type === "credit_note" ? flip(d) : total([d]))));
  const reported = total(entries.filter((e) => e.source !== "advance"));
  const left = iff ? total(docs.filter((d) => d.supply === "domestic").map((d) => { const m = total(d.lines.filter((l) => l.exempt).flatMap((l) => l.parts)); return d.type === "credit_note" ? flip(m) : m; })) : total([]);
  if (HEADS.some((h) => !new D(register[h]).eq(new D(reported[h]).plus(left[h])))) problems.unshift({ level: "error", text: `The sales register (Rs ${formatINR(register.taxable)}) and this return (Rs ${formatINR(reported.taxable)}) do not agree. Do not file. Report this.` });

  const hsnRows = (registered: boolean): HsnRow[] => group(hsnLines.filter((l) => l.registered === registered), (l) => `${l.hsn} ${l.unit} ${l.rate.padStart(8, "0")}`)
    .map(([, l]) => ({ hsn: l[0].hsn, name: l[0].name, unit: l[0].unit, rate: l[0].rate, quantity: toAmount(sum(l.map((y) => new D(y.quantity)))), ...total(l) }));
  const hsn = { b2b: iff ? [] : hsnRows(true), b2c: iff ? [] : hsnRows(false) };
  const { rows: series, gaps } = iff ? { rows: [], gaps: [] } : seriesOf(x.numbers);
  for (const g of gaps) problems.push({ level: "error", text: `Numbers are missing between ${g}.` });
  if (x.drafts) problems.push({ level: "warning", text: `${x.drafts} ${x.drafts === 1 ? "draft is" : "drafts are"} dated in this period and not included. Issue them before filing, or give them a later date.` });
  if (iff && new D(total(entries).taxable).gt(x.iffCap)) problems.push({ level: "error", text: `An IFF can hold at most Rs ${formatINR(x.iffCap)}. Report the rest in GSTR-1 of the quarter.` });

  const tax = (m: Money, inter: boolean) => (inter ? { iamt: num(m.igst) } : { camt: num(m.cgst), samt: num(m.sgst) });
  const interOf = (d: { supply: string; place: string }) => d.supply !== "domestic" || d.place !== x.state;
  const items = (d: SaleDoc, parts: Part[]) => byRate(parts, d.underLut).map((r, i) => ({ num: i + 1, itm_det: { txval: num(r.taxable), rt: num(r.rate), ...tax(r, interOf(d)), csamt: 0 } }));
  const typeOf = (d: SaleDoc) => (d.supply === "sez" ? (d.underLut ? "SEWOP" : "SEWP") : "R");
  const noteOf = (d: SaleDoc) => ({ ntty: d.type === "credit_note" ? "C" : "D", nt_num: d.number, nt_dt: dmy(d.date), val: num(d.total) });
  const advanceRows = (list: Part2[]) => group(list, (p) => p.place).map(([pos, p]) => ({ pos, sply_ty: pos === x.state ? "INTRA" : "INTER", itms: byRate(p, false).map((r) => ({ rt: num(r.rate), ad_amt: num(r.taxable), ...tax(r, pos !== x.state), csamt: 0 })) }));
  const hsnJson = (rows: HsnRow[]) => rows.map((r, i) => ({ num: i + 1, hsn_sc: r.hsn, desc: r.name.normalize("NFKD").replace(/[^A-Za-z0-9 -]/g, " ").replace(/\s+/g, " ").trim().slice(0, 30).trim(), uqc: r.unit, qty: num(r.quantity), rt: num(r.rate), txval: num(r.taxable), iamt: num(r.igst), camt: num(r.cgst), samt: num(r.sgst), csamt: 0 }));
  const json = {
    gstin: x.gstin, fp: portalPeriod(x.end),
    ...strip({
      b2b: group(b2b, ([d]) => d.buyerGstin!).map(([ctin, list]) => ({ ctin, inv: list.map(([d, p]) => ({ inum: d.number, idt: dmy(d.date), val: num(d.total), pos: d.place, rchrg: d.reverseCharge ? "Y" : "N", inv_typ: typeOf(d), itms: items(d, p) })) })),
      b2cl: group(b2cl, ([d]) => d.place).map(([pos, list]) => ({ pos, inv: list.map(([d, p]) => ({ inum: d.number, idt: dmy(d.date), val: num(d.total), itms: items(d, p) })) })),
      exp: group(exp, ([d]) => (d.underLut ? "WOPAY" : "WPAY")).map(([exp_typ, list]) => ({ exp_typ, inv: list.map(([d, p]) => ({ inum: d.number, idt: dmy(d.date), val: num(d.total), itms: byRate(p, d.underLut).map((r) => ({ txval: num(r.taxable), rt: num(r.rate), iamt: num(r.igst), csamt: 0 })) })) })),
      b2cs: group(small, (r) => `${r.place} ${r.rate}`).map(([, l]) => ({ m: total(l), pos: l[0].place, rate: l[0].rate })).filter((r) => !isZero(r.m)).map(({ m, pos, rate }) => ({ sply_ty: pos === x.state ? "INTRA" : "INTER", typ: "OE", pos, rt: num(rate), txval: num(m.taxable), ...tax(m, pos !== x.state), csamt: 0 })),
      cdnr: group(cdnr, ([d]) => d.buyerGstin!).map(([ctin, list]) => ({ ctin, nt: list.map(([d, p]) => ({ ...noteOf(d), pos: d.place, rchrg: d.reverseCharge ? "Y" : "N", inv_typ: typeOf(d), itms: items(d, p) })) })),
      cdnur: cdnur.map(([d, p, typ]) => ({ typ, ...noteOf(d), ...(typ === "B2CL" ? { pos: d.place } : {}), itms: items(d, p) })),
      at: advanceRows(received), txpd: advanceRows(used),
    }),
    ...(exempt.length ? { nil: { inv: group(exempt, (e) => e.code).map(([sply_ty, l]) => ({ sply_ty, expt_amt: num(sum(l.map((e) => new D(e.amount)))), nil_amt: 0, ngsup_amt: 0 })) } } : {}),
    ...(hsn.b2b.length || hsn.b2c.length ? { hsn: strip({ hsn_b2b: hsnJson(hsn.b2b), hsn_b2c: hsnJson(hsn.b2c) }) } : {}),
    ...(series.length ? { doc_issue: { doc_det: group(series, (s) => String(s.nature).padStart(2, "0")).map(([n, l]) => ({ doc_num: Number(n), docs: l.map((s, i) => ({ num: i + 1, from: s.from, to: s.to, totnum: s.count, cancel: s.cancelled, net_issue: s.count - s.cancelled })) })) } } : {}),
  };
  const tables = (Object.keys(TABLES) as Table[]).map((key) => { const e = entries.filter((y) => y.figure === key); return { key, count: e.length, money: total(e) }; }).filter((t) => t.count);
  problems.sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  return { entries, tables, register, hsn, series, problems, json };
}
type Part2 = Part & { place: string };
