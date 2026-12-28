import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildGstr1, seriesOf, type Advance, type Gstr1Input, type SaleDoc } from "@/lib/gst/gstr1";
import { read2bJson, read2bSheets } from "@/lib/gst/gstr2b";
import { build3b, setOff, type CreditBill } from "@/lib/gst/gstr3b";
import { amountsOf, followUp, forMonth, lineKey, matchAll, type BookBill, type PortalLine } from "@/lib/gst/match";
import { tallyFiles } from "@/lib/gst/tally";
import { periodLabel, portalPeriod } from "@/lib/gst/types";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { readGrids, writeBook, amt } from "@/server/excel";
import { zipName, zipStream } from "@/server/zip";

const g = (b: string) => b + gstinCheckDigit(b);
const ME = g("33AAAAA0000A1Z"), LOCAL = g("33CCCCC0000C1Z"), AWAY = g("29BBBBB0000B1Z");
const part = (taxable: string, rate: string, kind: "intra" | "inter" | "none" = "intra", hsn = "8504") => {
  const tax = (Number(taxable) * Number(rate)) / 100;
  return { nature: "goods", hsn, taxable, rate, cgst: kind === "intra" ? (tax / 2).toFixed(2) : "0.00", sgst: kind === "intra" ? (tax / 2).toFixed(2) : "0.00", igst: kind === "inter" ? tax.toFixed(2) : "0.00" };
};
let n = 0;
function doc(o: Partial<SaleDoc> & { parts?: ReturnType<typeof part>[]; exempt?: boolean } = {}): SaleDoc {
  const { parts = [part("1000.00", "18")], exempt = false, ...rest } = o;
  const add = (k: "taxable" | "cgst" | "sgst" | "igst") => parts.reduce((a, p) => a + Number(p[k]), 0);
  const s = { taxable: add("taxable"), cgst: add("cgst"), sgst: add("sgst"), igst: add("igst") };
  return { id: `d${++n}`, type: "tax_invoice", number: `PC/${n}`, date: "2026-11-10", buyer: "Buyer", buyerGstin: null, supply: "domestic", underLut: false, reverseCharge: false, place: "33", countsQuantity: true, waitsForIrn: false, original: null,
    lines: [{ name: "Inverter", hsn: "8504", unit: "NOS", quantity: "2.000", exempt, parts }], total: (s.taxable + s.cgst + s.sgst + s.igst).toFixed(2), taxable: s.taxable.toFixed(2), cgst: s.cgst.toFixed(2), sgst: s.sgst.toFixed(2), igst: s.igst.toFixed(2), ...rest };
}
const run = (docs: SaleDoc[], o: Partial<Gstr1Input> = {}) => buildGstr1({ kind: "gstr1", gstin: ME, state: "33", start: "2026-11-01", end: "2026-11-30", docs, advances: [], numbers: [], drafts: 0, iffMonths: [], hsnDigits: 4, b2cLarge: () => "100000", iffCap: "5000000", ...o });
const table = (r: ReturnType<typeof run>, key: string) => r.tables.find((t) => t.key === key)?.money;

describe("GSTR-1", () => {
  it("puts each kind of sale in its table, and the register equals the tables", () => {
    const r = run([doc({ buyerGstin: LOCAL }), doc({ buyerGstin: AWAY, place: "29", parts: [part("2000.00", "18", "inter")] }), doc(), doc({ place: "29", parts: [part("90000.00", "18", "inter")] }), doc({ place: "29", parts: [part("50000.00", "18", "inter")] }),
      doc({ supply: "export", underLut: true, place: "96", parts: [part("7000.00", "18", "none")] }), doc({ supply: "sez", buyerGstin: AWAY, place: "29", underLut: true, parts: [part("3000.00", "18", "none")] }), doc({ exempt: true, parts: [part("500.00", "0")] }),
      doc({ buyerGstin: LOCAL, reverseCharge: true, parts: [part("400.00", "18", "none")] })]);
    expect(Object.fromEntries(r.tables.map((t) => [t.key, t.money.taxable]))).toEqual({ b2b: "3000.00", b2b_rcm: "400.00", b2cl: "90000.00", exports: "7000.00", sez: "3000.00", b2cs: "51000.00", nil: "500.00" });
    expect(r.register.taxable).toBe("154900.00");
    expect(r.problems.filter((p) => p.level === "error")).toEqual([]);
  });
  it("the large-invoice limit is about the whole invoice, and must be crossed", () => {
    const at = (total: string) => run([doc({ place: "29", total, parts: [part("84745.76", "18", "inter")] })]).tables[0].key;
    expect([at("100000.00"), at("100000.01")]).toEqual(["b2cs", "b2cl"]);
  });
  it("a credit note is negative, follows its invoice's size, and shows in the right table", () => {
    const small = run([doc({ type: "credit_note", original: { date: "2026-10-01", total: "1180.00" } })]);
    expect(table(small, "b2cs")).toMatchObject({ taxable: "-1000.00", cgst: "-90.00" });
    expect(small.json.b2cs).toEqual([{ sply_ty: "INTRA", typ: "OE", pos: "33", rt: 18, txval: -1000, camt: -90, samt: -90, csamt: 0 }]);
    const large = run([doc({ type: "credit_note", place: "29", parts: [part("100.00", "18", "inter")], original: { date: "2026-10-01", total: "200000.00" } }), doc({ type: "debit_note", buyerGstin: LOCAL, original: { date: "2026-10-01", total: "10.00" } })]);
    expect(large.json.cdnur).toMatchObject([{ typ: "B2CL", ntty: "C", pos: "29", itms: [{ num: 1, itm_det: { rt: 18, txval: 100, iamt: 18, csamt: 0 } }] }]);
    expect(large.json.cdnr).toMatchObject([{ ctin: LOCAL, nt: [{ ntty: "D", inv_typ: "R" }] }]);
    expect(large.json).not.toHaveProperty("b2b");
  });
  it("writes the portal file: period, dates, numbers and the solar split", () => {
    const r = run([doc({ number: "PC/1", buyerGstin: LOCAL, parts: [part("70000.00", "5", "intra", "8541"), { ...part("30000.00", "18", "intra", "995442"), nature: "service" }] })]);
    expect(r.json).toMatchObject({ gstin: ME, fp: "112026", b2b: [{ ctin: LOCAL, inv: [{ inum: "PC/1", idt: "10-11-2026", val: 108900, pos: "33", rchrg: "N", inv_typ: "R",
      itms: [{ num: 1, itm_det: { txval: 70000, rt: 5, camt: 1750, samt: 1750, csamt: 0 } }, { num: 2, itm_det: { txval: 30000, rt: 18, camt: 2700, samt: 2700, csamt: 0 } }] }] }] });
    expect(r.hsn.b2b.map((h) => [h.hsn, h.unit, h.quantity, h.taxable])).toEqual([["8541", "NOS", "2.00", "70000.00"], ["995442", "NA", "0.00", "30000.00"]]);
    expect(r.hsn.b2c).toEqual([]);
  });
  it("HSN rows add up to the register, with exports under B2C", () => {
    const r = run([doc({ buyerGstin: LOCAL }), doc({ supply: "export", underLut: true, place: "96", parts: [part("700.00", "18", "none")] }), doc({ type: "credit_note", buyerGstin: LOCAL, parts: [part("100.00", "18")], original: { date: "2026-11-01", total: "1180.00" } })]);
    expect([r.hsn.b2b[0].taxable, r.hsn.b2b[0].quantity, r.hsn.b2c[0].taxable, r.hsn.b2c[0].rate, r.register.taxable]).toEqual(["900.00", "0.00", "700.00", "0", "1600.00"]);
  });
  it("finds errors: GSTIN, HSN, missing numbers, missing IRN, wrong totals, drafts", () => {
    const r = run([doc({ number: "PC/1", buyerGstin: LOCAL.slice(0, 14) + (LOCAL[14] === "A" ? "B" : "A"), waitsForIrn: true, taxable: "999.00" })], { hsnDigits: 6, drafts: 2, numbers: [{ type: "tax_invoice", number: "PC/1", cancelled: false }, { type: "tax_invoice", number: "PC/3", cancelled: false }] });
    const text = r.problems.map((p) => `${p.level}: ${p.text}`).join("\n");
    for (const w of ["error: The sales register", "GSTIN is not valid", "HSN 8504 of Inverter is too short", "needs an IRN", "do not add up", "Numbers are missing between PC/1 and PC/3", "warning: 2 drafts"]) expect(text).toContain(w);
  });
  it("lists documents issued, with cancelled ones counted and challans by purpose", () => {
    const { rows, gaps } = seriesOf([["tax_invoice", "A/09"], ["tax_invoice", "A/10", true], ["bill_of_supply", "B/1"], ["challan_job_work", "C/1"], ["challan_supply", "C/2"], ["challan_job_work", "C/3"]].map(([type, number, c]) => ({ type: type as string, number: number as string, cancelled: !!c })));
    expect(gaps).toEqual([]);
    expect(rows.map((r) => [r.nature, r.from, r.to, r.count, r.cancelled])).toEqual([[1, "A/09", "A/10", 2, 1], [1, "B/1", "B/1", 1, 0], [9, "C/1", "C/1", 1, 0], [9, "C/3", "C/3", 1, 0]]);
  });
  it("an IFF holds registered buyers only, and the quarter does not repeat it but still counts its HSN", () => {
    const docs = [doc({ buyerGstin: LOCAL, date: "2026-10-05" }), doc({ date: "2026-10-06" }), doc({ buyerGstin: LOCAL, date: "2026-12-05" })];
    const iff = run(docs, { kind: "iff", start: "2026-10-01", end: "2026-10-31" });
    expect(iff.tables.map((t) => [t.key, t.count])).toEqual([["b2b", 1]]);
    expect(Object.keys(iff.json)).toEqual(["gstin", "fp", "b2b"]);
    const quarter = run(docs, { start: "2026-10-01", end: "2026-12-31", iffMonths: ["2026-10"] });
    expect(quarter.tables.map((t) => [t.key, t.count])).toEqual([["b2b", 1], ["b2cs", 1], ["in_iff", 1]]);
    expect([quarter.hsn.b2b[0].taxable, quarter.register.taxable, quarter.json.fp]).toEqual(["2000.00", "3000.00", "122026"]);
    expect(run(docs, { kind: "iff", start: "2026-10-01", end: "2026-10-31", iffCap: "999" }).problems[0].text).toMatch(/at most Rs 999.00/);
  });
  it("advances: unused part in 11A, used in a later month in 11B, and shares always add up", () => {
    const a: Advance = { id: "a", number: "RV/1", date: "2026-11-05", buyer: "B", place: "33", total: "100.00", parts: [part("84.74", "18")].map((p) => ({ ...p, cgst: "7.63", sgst: "7.63" })), uses: [{ on: "2026-11-20", amount: "33.33" }, { on: "2026-12-04", amount: "33.33" }] };
    const nov = run([], { advances: [a] }), dec = run([], { advances: [a], start: "2026-12-01", end: "2026-12-31" }), jan = run([], { advances: [a], start: "2027-01-01", end: "2027-01-31" });
    expect([table(nov, "advances")!.taxable, table(dec, "adjusted")!.taxable, jan.tables]).toEqual(["56.50", "-28.25", []]);
    expect(nov.json.at).toMatchObject([{ pos: "33", sply_ty: "INTRA", itms: [{ rt: 18, ad_amt: 56.5 }] }]);
    expect(run([], { advances: [{ ...a, uses: [{ on: "2026-11-20", amount: "100.00" }] }] }).tables).toEqual([]);
  });
});

const t = (igst: string, cgst: string, sgst: string) => ({ igst, cgst, sgst });
describe("credit set-off", () => {
  it("uses all IGST credit first, on IGST and then where it saves most cash", () => {
    const r = setOff(t("100", "500", "500"), t("400", "500", "300"));
    expect(r.used).toEqual([{ from: "igst", to: "igst", amount: "100.00" }, { from: "igst", to: "sgst", amount: "200.00" }, { from: "igst", to: "cgst", amount: "100.00" }, { from: "cgst", to: "cgst", amount: "400.00" }, { from: "sgst", to: "sgst", amount: "300.00" }]);
    expect([r.cash, r.closing]).toEqual([t("0.00", "0.00", "0.00"), t("0.00", "100.00", "0.00")]);
  });
  it("never pays SGST with CGST credit, or the other way round", () => {
    expect(setOff(t("0", "0", "1000"), t("0", "5000", "0"))).toMatchObject({ used: [], cash: t("0.00", "0.00", "1000.00"), closing: t("0.00", "5000.00", "0.00") });
    expect(setOff(t("0", "1000", "0"), t("0", "0", "5000")).cash).toEqual(t("0.00", "1000.00", "0.00"));
  });
  it("CGST credit pays IGST before SGST credit does, after their own tax", () => {
    expect(setOff(t("1000", "100", "100"), t("0", "400", "800"))).toMatchObject({ used: [{ from: "cgst", to: "cgst", amount: "100.00" }, { from: "sgst", to: "sgst", amount: "100.00" }, { from: "cgst", to: "igst", amount: "300.00" }, { from: "sgst", to: "igst", amount: "700.00" }], cash: t("0.00", "0.00", "0.00"), closing: t("0.00", "0.00", "0.00") });
  });
  it("tax = credit used + cash, and credit = used + left, for many amounts", () => {
    let seed = 7; const r = () => String((seed = (seed * 48271) % 2147483647) % 1000);
    for (let i = 0; i < 300; i++) {
      const l = t(r(), r(), r()), c = t(r(), r(), r()), x = setOff(l, c);
      const used = (k: "from" | "to", h: string) => x.used.filter((u) => u[k] === h).reduce((a, u) => a + Number(u.amount), 0);
      for (const h of ["igst", "cgst", "sgst"] as const) { expect(used("to", h) + Number(x.cash[h])).toBe(Number(l[h])); expect(used("from", h) + Number(x.closing[h])).toBe(Number(c[h])); }
      if (Number(x.closing.igst) > 0) expect(x.cash).toEqual(t("0.00", "0.00", "0.00"));
    }
  });
});

const M = { taxable: "1000.00", igst: "0.00", cgst: "90.00", sgst: "90.00" };
const bill = (o: Partial<CreditBill> = {}, l: Partial<CreditBill["lines"][0]> = {}): CreditBill => ({ id: "b", number: "V1", date: "2026-11-03", vendor: "V", overseas: false, isCreditNote: false, interstate: false, reverseCharge: false, taxPeriod: "2026-11-01", in2b: true, expected2b: true,
  lines: [{ ...M, rate: "18", credit: "eligible", creditPeriod: "2026-11-01", heldPeriod: null, decidedPeriod: null, ...l }], ...o });
const b3 = (bills: CreditBill[], o: Partial<Parameters<typeof build3b>[0]> = {}) => build3b({ start: "2026-11-01", end: "2026-11-30", sales: [], bills, figures: {}, previousClosing: t("0", "0", "0"), only2b: false, paidInMonths: "0", ...o });
const money = (r: ReturnType<typeof b3>, key: string) => r.lines.find((l) => l.key === key)!.money.cgst;
describe("GSTR-3B sheet", () => {
  it("claims, blocks and holds back credit in the right rows", () => {
    const r = b3([bill(), bill({}, { credit: "blocked" }), bill({}, { credit: "pending" }), bill({ isCreditNote: true })]);
    expect(["4a5", "4b1", "4b2", "4c"].map((k) => money(r, k))).toEqual(["180.00", "90.00", "90.00", "0.00"]);
    expect(r.problems.map((p) => p.text).join()).toMatch(/1 bill line is not decided/);
  });
  it("credit held in a filed month and claimed later: the old month stays the same, the new one shows it", () => {
    const l = { credit: "eligible" as const, heldPeriod: "2026-11-01", decidedPeriod: "2026-12-01" };
    const nov = b3([bill({}, l)]), dec = b3([bill({}, l)], { start: "2026-12-01", end: "2026-12-31" });
    expect(["4a5", "4b2", "4c"].map((k) => money(nov, k))).toEqual(["90.00", "90.00", "0.00"]);
    expect(["4a5", "4d1", "4c"].map((k) => money(dec, k))).toEqual(["90.00", "90.00", "90.00"]);
  });
  it("reverse charge is paid in cash even when there is credit", () => {
    const r = b3([bill({ reverseCharge: true, in2b: false, expected2b: false }, { credit: "reverse_charge" })], { previousClosing: t("0", "9000", "9000") });
    expect([money(r, "3.1d"), money(r, "4a3"), r.cash, r.cashTotal, r.setOff.closing]).toEqual(["90.00", "90.00", t("0.00", "90.00", "90.00"), "180.00", t("0.00", "9090.00", "9090.00")]);
  });
  it("with credit tied to GSTR-2B, a missing bill moves on; without it, there is a warning", () => {
    const b = bill({ in2b: false });
    expect([b3([b], { only2b: true }).carry, money(b3([b], { only2b: true }), "4c")]).toEqual([["b"], "0.00"]);
    expect([b3([b]).carry, money(b3([b]), "4c")]).toEqual([[], "90.00"]);
    expect(b3([b]).problems[0].text).toMatch(/not in GSTR-2B/);
  });
  it("asks for the opening credit once, and takes PMT-06 payments off the cash", () => {
    expect(b3([], { previousClosing: null }).problems[0].level).toBe("error");
    const sales = run([doc()]).entries;
    expect(b3([], { sales, paidInMonths: "100" }).cashTotal).toBe("80.00");
    expect(b3([], { sales, figures: { reversal_permanent: { ...t("0", "10", "0"), note: "x" }, interest: { ...t("0", "1", "1"), note: "x" } } })).toMatchObject({ cash: t("0.00", "101.00", "91.00") });
  });
  it("lists sales to consumers in other states", () => expect(b3([], { sales: run([doc({ place: "29", parts: [part("100.00", "18", "inter")] }), doc({ place: "29", buyerGstin: AWAY, parts: [part("100.00", "18", "inter")] })]).entries }).consumers).toEqual([{ place: "29", taxable: "100.00", igst: "18.00" }]));
});

const V = g("33DDDDD0000D1Z");
const inv2b = (o: object = {}) => ({ inum: "INV-001", typ: "R", dt: "03-11-2026", val: 1180, pos: "33", rev: "N", itcavl: "Y", rsn: "", txval: 1000, igst: 0, cgst: 90, sgst: 90, cess: 0, ...o });
const file2b = (docdata: object) => JSON.stringify({ chksum: "x", data: { gstin: ME, rtnprd: "112026", gendt: "14-12-2026", docdata } });
describe("reading GSTR-2B", () => {
  it("JSON: invoices, corrections, notes, reasons", () => {
    const f = read2bJson(file2b({ b2b: [{ ctin: V, trdnm: "Vendor", supprd: "112026", supfildt: "11-12-2026", inv: [inv2b(), inv2b({ inum: "2", itcavl: "N", rsn: "C" })] }], b2ba: [{ ctin: V, inv: [inv2b({ inum: "3", oinum: "OLD", oidt: "01-10-2026" })] }], cdnr: [{ ctin: V, nt: [{ ...inv2b(), ntnum: "CN1", typ: "C" }, { ...inv2b(), ntnum: "DN1", typ: "D" }] }] }));
    expect([f.gstin, f.period, f.generatedOn]).toEqual([ME, "2026-11-01", "2026-12-14"]);
    expect(f.lines.map((l) => [l.number, l.kind, l.creditAvailable, l.originalNumber])).toEqual([["INV-001", "invoice", true, ""], ["2", "invoice", false, ""], ["3", "invoice", true, "OLD"], ["CN1", "credit_note", true, ""], ["DN1", "debit_note", true, ""]]);
    expect(f.lines[1].reason).toMatch(/after the last date/);
    expect(f.lines[0]).toMatchObject({ date: "2026-11-03", taxable: "1000.00", cgst: "90.00", supplierFiledOn: "2026-12-11" });
  });
  it("adds up the rates in the older layout", () => {
    const { txval, igst, cgst, sgst, cess, ...old } = inv2b(); void [txval, igst, cgst, sgst, cess];
    expect(read2bJson(file2b({ b2b: [{ ctin: V, inv: [{ ...old, items: [{ num: 1, rt: 5, txval: 100, cgst: 2.5, sgst: 2.5 }, { num: 2, rt: 18, txval: 0.2, cgst: 0.02, sgst: 0.02 }] }] }] })).lines[0]).toMatchObject({ taxable: "100.20", cgst: "2.52", igst: "0.00" });
  });
  it("refuses other files, and damaged ones as a whole", () => {
    for (const x of ["nonsense", "{}", '{"data":{"docdata":{}}}', "[]", "null"]) expect(() => read2bJson(x)).toThrow(/not a GSTR-2B file/);
    expect(() => read2bJson(file2b({ b2b: [{ ctin: V, inv: [inv2b(), inv2b({ dt: "31-02-2026" })] }] }))).toThrow(/INV-001.*Nothing was imported/);
    expect(() => read2bJson(file2b({ b2b: [{ ctin: V, inv: [inv2b({ txval: "abc" })] }] }))).toThrow(/not an amount/);
  });
  it("Excel: finds columns by their headings, over two rows", async () => {
    const h1 = ["GSTIN of supplier", "Trade/Legal name", "Invoice Details", "Invoice Details", "Invoice Details", "Invoice Details", "Place of supply", "Supply Attract Reverse Charge", "Taxable Value (₹)", "Tax Amount", "Tax Amount", "Tax Amount", "Tax Amount", "GSTR-1/5 Period", "GSTR-1/5 Filing Date", "ITC Availability", "Reason"];
    const h2 = [...h1]; h2.splice(2, 4, "Invoice number", "Invoice type", "Invoice Date", "Invoice Value(₹)"); h2.splice(9, 4, "Integrated Tax(₹)", "Central Tax(₹)", "State/UT Tax(₹)", "Cess(₹)");
    const book = await writeBook([{ name: "Read me", headers: ["Goods and Services Tax  - GSTR-2B", ""], rows: [["Financial Year", "2026-27"], ["Tax Period", "January"], ["GSTIN", ME], ["Date of generation", "14/02/2027"]] },
      { name: "B2B", headers: h1, rows: [h2, [V, "Vendor", "INV-9", "Regular", "03/01/2027", amt("1180.00"), "Tamil Nadu", "No", amt("1000.00"), amt("0.00"), amt("90.00"), amt("90.00"), amt("0.00"), "Jan'27", "11/02/2027", "Yes", ""]] }]);
    const f = read2bSheets(await readGrids(new Uint8Array(book).buffer, 100));
    expect([f.gstin, f.period, f.generatedOn]).toEqual([ME, "2027-01-01", "2027-02-14"]);
    expect(f.lines).toMatchObject([{ section: "b2b", number: "INV-9", date: "2027-01-03", taxable: "1000.00", cgst: "90.00", creditAvailable: true, reverseCharge: false, supplierFiledOn: "2027-02-11" }]);
  });
});

const line = (o: Partial<PortalLine> = {}): PortalLine => ({ ...M, id: "l", period: "2026-11-01", section: "b2b", kind: "invoice", supplierGstin: V, supplierName: "Vendor", number: "INV-001", normalised: "INV1", originalNumber: "", originalNormalised: "", date: "2026-11-03", creditAvailable: true, reason: "", supplierPeriod: "", ...o });
const book = (o: Partial<BookBill> = {}): BookBill => ({ ...M, id: "b1", number: "INV/1", normalised: "INV1", date: "2026-11-03", vendorId: "v", vendor: "Vendor", vendorGstin: V, isCreditNote: false, reverseCharge: false, creditPeriod: "2026-11-01", taxPeriod: "2026-11-01", claimed: true, ...o });
const results = (l: PortalLine[], b: BookBill[], d: Parameters<typeof matchAll>[2] = []) => matchAll(l, b, d, "1").map((p) => p.result);
describe("matching GSTR-2B with bills", () => {
  it("matched, mismatch, missing on either side", () => {
    expect(results([line()], [book()])).toEqual(["matched"]);
    expect(results([line({ taxable: "1000.90" })], [book()])).toEqual(["matched"]);
    const p = matchAll([line({ cgst: "95.00" })], [book()], [], "1")[0];
    expect([p.result, p.differences]).toEqual(["mismatch", ["CGST: your bill 90.00, GSTR-2B 95.00"]]);
    expect(results([line()], []).concat(results([], [book()]))).toEqual(["missing_in_books", "missing_in_2b"]);
  });
  it("a credit note never matches an invoice, nor another year's bill with the same number", () => {
    expect(results([line({ kind: "credit_note" })], [book()])).toEqual(["missing_in_books", "missing_in_2b"]);
    expect(results([line({ date: "2026-03-20" })], [book({ date: "2026-04-10", cgst: "80.00" })])).toEqual(["missing_in_books", "missing_in_2b"]);
  });
  it("offers a bill with a mistyped number, but not when two could fit", () => {
    const x = book({ number: "INV/7", normalised: "INV7" });
    expect(matchAll([line()], [x], [], "1")[0]).toMatchObject({ result: "mismatch", differences: ["Number: your bill INV/7, GSTR-2B INV-001"] });
    expect(results([line()], [x, book({ id: "b2", number: "8", normalised: "8" })])).toEqual(["missing_in_books", "missing_in_2b", "missing_in_2b"]);
  });
  it("an accepted difference counts only while the portal's amounts stay the same", () => {
    const l = line({ cgst: "95.00" }), d = [{ id: "d", line_key: lineKey(l), amounts: amountsOf(l), bill_id: "b1", note: "ok" }];
    expect([results([l], [book()], d), results([{ ...l, cgst: "99.00" }], [book()], d)]).toEqual([["matched"], ["mismatch"]]);
  });
  it("a corrected invoice replaces the first one", () => expect(results([line({ cgst: "95.00" }), line({ id: "l2", section: "b2ba", period: "2026-12-01", originalNumber: "INV-001", originalNormalised: "INV1" })], [book()])).toEqual(["matched"]));
  it("ignores vendors without a GSTIN, bills without GST and imports", () => expect(results([line({ kind: "import" })], [book({ vendorGstin: null }), book({ id: "b2", cgst: "0.00", sgst: "0.00" })])).toEqual([]));
  it("a month shows its own lines, and bills still missing by its end", () => {
    const p = matchAll([line(), line({ id: "l3", number: "9", normalised: "9", period: "2026-12-01", date: "2026-12-01" })], [book(), book({ id: "b3", number: "77", normalised: "77", date: "2026-10-01", taxable: "5.00" })], [], "1");
    expect([forMonth(p, "2026-11-01", "2026-11-30").length, forMonth(p, "2026-12-01", "2026-12-31").length]).toEqual([2, 2]);
  });
  it("writes the message to the vendor", () => expect(followUp({ vendor: "Vendor", company: "Us", gstin: ME, period: "November 2026", bills: [book()] })).toContain("- Invoice INV/1 dated 03-11-2026, GST Rs 180.00"));
});

describe("files", () => {
  it("Tally: balanced vouchers, escaped text, debit negative", () => {
    const entries = [{ ledger: "A & B <Ltd>", amount: "118.00" }, { ledger: "Sales", amount: "-99.60" }, { ledger: "Output CGST", amount: "-9.00" }, { ledger: "Output SGST", amount: "-9.00" }, { ledger: "Round Off", amount: "-0.40" }];
    const f = tallyFiles("Us", [{ name: "A & B <Ltd>", group: "Sundry Debtors", gstin: LOCAL, state: "Tamil Nadu" }], [{ type: "Sales", number: "1", date: "2026-11-05", party: "A & B <Ltd>", reference: "", narration: "x\u0001", entries }]);
    expect(f.vouchers).toContain("<LEDGERNAME>A &amp; B &lt;Ltd&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-118.00</AMOUNT>");
    expect(f.vouchers).toContain("<LEDGERNAME>Round Off</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>0.40</AMOUNT>");
    expect(f.vouchers).toContain("<DATE>20261105</DATE>");
    expect(f.vouchers).toContain("<NARRATION>x</NARRATION>");
    expect(f.masters).toContain(`<PARTYGSTIN>${LOCAL}</PARTYGSTIN>`);
    expect(() => tallyFiles("Us", [], [{ type: "Sales", number: "1", date: "2026-11-05", party: "x", reference: "", narration: "", entries: [{ ledger: "Sales", amount: "1.00" }] }])).toThrow(/does not balance/);
  });
  it("ZIP: files come back the same, and a failure stops it", async () => {
    const read = async (s: ReadableStream<Uint8Array>) => Buffer.from(await new Response(s).arrayBuffer());
    const z = await read(zipStream([{ name: "a/one.txt", body: async () => "hello ".repeat(50) }, { name: "रिपोर्ट.txt", body: async () => Buffer.alloc(0) }], () => {}));
    const nameLen = z.readUInt16LE(26), size = z.readUInt32LE(18);
    expect(z.subarray(30, 30 + nameLen).toString()).toBe("a/one.txt");
    expect(inflateRawSync(z.subarray(30 + nameLen, 30 + nameLen + size)).toString()).toBe("hello ".repeat(50));
    expect([z.readUInt32LE(z.length - 22), z.readUInt16LE(z.length - 12)]).toEqual([0x06054b50, 2]);
    const seen: string[] = [];
    await expect(read(zipStream([{ name: "bad", body: async () => { throw new Error("no"); } }], (n) => seen.push(n)))).rejects.toThrow();
    expect(seen).toEqual(["bad"]);
    expect([zipName("../../PC/26-27/1.pdf"), zipName("...")]).toEqual(["-..-PC-26-27-1.pdf", "file"]);
  });
  it("names periods as the portal does", () => expect([periodLabel("2026-11-01", "2026-11-30"), periodLabel("2026-10-01", "2026-12-31"), periodLabel("2026-04-01", "2027-03-31"), portalPeriod("2026-12-31")]).toEqual(["November 2026", "October to December 2026", "2026-27", "122026"]));
});
