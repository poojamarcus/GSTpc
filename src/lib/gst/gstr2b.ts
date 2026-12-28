import { z } from "zod";
import "../schemas/common";
import { gstinProblem, normaliseGstin } from "../tax/gstin";
import { D, toAmount } from "../tax/money";

export type Line2b = {
  section: string; kind: "invoice" | "credit_note" | "debit_note" | "import" | "isd"; supplierGstin: string; supplierName: string; number: string; originalNumber: string; date: string;
  value: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string; reverseCharge: boolean; creditAvailable: boolean; reason: string; supplierPeriod: string; supplierFiledOn: string | null;
};
export type File2b = { gstin: string; period: string; generatedOn: string | null; lines: Line2b[] };
export class File2bError extends Error {}

/** "24-11-2016" or "24/11/2016" to "2016-11-24". */
function iso(v: unknown): string | null {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(String(v ?? "").trim());
  const s = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : /^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : "";
  const d = new Date(`${s}T00:00:00Z`);
  return s && !Number.isNaN(+d) && d.toISOString().startsWith(s) ? s : null;
}
const REASONS: Record<string, string> = { P: "The place of supply is the vendor's own state, which is not yours", C: "The vendor filed after the last date for this credit" };
const money = z.preprocess((v) => (v === "" || v === null || v === undefined ? 0 : v), z.union([z.number(), z.string()])).transform((v, c) => {
  try { const d = new D(String(v).replaceAll(",", "")); if (d.isFinite() && d.abs().lt("1e12")) return toAmount(d); } catch { /* not a number */ }
  c.addIssue({ code: "custom", message: "not an amount" }); return z.NEVER;
});
const word = z.preprocess((v) => (v === null || v === undefined ? "" : String(v).trim()), z.string().max(300));
const day = z.unknown().transform((v, c) => iso(v) ?? (c.addIssue({ code: "custom", message: "not a date" }), z.NEVER));
const row = z.object({ number: word.pipe(z.string().min(1)), date: day, value: money, taxable: money, igst: money, cgst: money, sgst: money, cess: money, originalNumber: word, gstin: word, name: word, type: word, reverse: word, available: word, reason: word, supplierPeriod: word, filedOn: z.unknown().optional() });
type Raw = Partial<Record<keyof z.infer<typeof row>, unknown>>;

const SECTIONS = { b2b: "Invoices", b2ba: "Corrected invoices", ecom: "Through e-commerce operators", ecoma: "Corrected, through e-commerce operators", cdnr: "Notes", cdnra: "Corrected notes", isd: "From a head office", isda: "Corrected, from a head office", impg: "Imports", impgsez: "Imports from SEZ" } as const;
type SectionKey = keyof typeof SECTIONS;
export const sectionName = (s: string) => SECTIONS[s as SectionKey] ?? s;

function line(section: SectionKey, raw: Raw): Line2b {
  const r = row.safeParse(raw);
  if (!r.success) throw new File2bError(`An entry under ${SECTIONS[section]}${raw.number ? `, number ${String(raw.number).slice(0, 30)}` : ""} could not be read: ${r.error.issues[0].path.join(".")} is ${r.error.issues[0].message}. Nothing was imported.`);
  const d = r.data, note = section.startsWith("cdnr");
  const kind = section.startsWith("impg") ? "import" : section.startsWith("isd") ? "isd" : note ? (/^d/i.test(d.type) ? "debit_note" : "credit_note") : "invoice";
  return { section, kind, supplierGstin: normaliseGstin(d.gstin), supplierName: d.name, number: d.number, originalNumber: d.originalNumber, date: d.date, value: d.value, taxable: d.taxable, igst: d.igst, cgst: d.cgst, sgst: d.sgst, cess: d.cess,
    reverseCharge: /^y/i.test(d.reverse), creditAvailable: d.available === "" || /^y/i.test(d.available), reason: REASONS[d.reason] ?? d.reason, supplierPeriod: d.supplierPeriod, supplierFiledOn: iso(d.filedOn) };
}
const check = (gstin: string, period: string, generated: unknown, lines: Line2b[]): File2b => {
  const g = normaliseGstin(gstin);
  if (gstinProblem(g) || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(period)) throw new File2bError("This file does not say which GSTIN and month it is for. Download GSTR-2B again from the portal.");
  return { gstin: g, period, generatedOn: iso(generated), lines };
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);

export function read2bJson(text: string): File2b {
  let root: Obj;
  try { root = obj(JSON.parse(text)); } catch { throw new File2bError("This is not a GSTR-2B file. If the portal gave you a ZIP, open it and choose the file inside."); }
  let d = obj(root.data);
  if (d.data) d = obj(d.data);
  const docs = obj(d.docdata), rtn = String(d.rtnprd ?? "");
  if (!d.rtnprd || !("docdata" in d)) throw new File2bError("This is not a GSTR-2B file. On the portal open Returns, GSTR-2B, Download, and choose the details file.");
  const out: Line2b[] = [];
  // Files up to 2023 give the amounts for each rate; newer ones give one amount for the document.
  const amounts = (i: Obj): Obj => { const items = list(i.items); return items.length && i.txval === undefined ? { ...i, ...Object.fromEntries(["txval", "igst", "cgst", "sgst", "cess"].map((k) => [k, items.reduce((a, x) => a.plus(money.parse(x[k])), new D(0)).toFixed(2)])) } : i; };
  const common = (s: Obj, raw: Obj): Raw => { const i = amounts(raw); return { gstin: s.ctin, name: s.trdnm, supplierPeriod: s.supprd, filedOn: s.supfildt, taxable: i.txval, igst: i.igst, cgst: i.cgst, sgst: i.sgst, cess: i.cess, reverse: i.rev, available: i.itcavl, reason: i.rsn }; };
  for (const k of ["b2b", "b2ba", "ecom", "ecoma"] as const) for (const s of list(docs[k])) for (const i of list(s.inv)) out.push(line(k, { ...common(s, i), number: i.inum, originalNumber: i.oinum, date: i.dt, value: i.val }));
  for (const k of ["cdnr", "cdnra"] as const) for (const s of list(docs[k])) for (const i of list(s.nt)) out.push(line(k, { ...common(s, i), number: i.ntnum, originalNumber: i.ontnum, date: i.dt, value: i.val, type: i.typ }));
  for (const k of ["isd", "isda"] as const) for (const s of list(docs[k])) for (const i of list(s.doclist)) out.push(line(k, { ...common(s, i), number: i.docnum, originalNumber: i.odocnum, date: i.docdt, available: i.itcelg }));
  for (const i of list(docs.impg)) out.push(line("impg", { number: i.boenum, date: i.boedt, taxable: i.txval, igst: i.igst, cess: i.cess }));
  for (const s of list(docs.impgsez)) for (const i of list(s.boe)) out.push(line("impgsez", { gstin: s.ctin, name: s.trdnm, number: i.boenum, date: i.boedt, taxable: i.txval, igst: i.igst, cess: i.cess }));
  return check(String(d.gstin ?? ""), `${rtn.slice(2)}-${rtn.slice(0, 2)}-01`, d.gendt, out);
}

export type Grid = { name: string; rows: string[][] };
const SHEETS: Record<string, SectionKey> = { B2B: "b2b", B2BA: "b2ba", "B2B-CDNR": "cdnr", "B2B-CDNRA": "cdnra", ECO: "ecom", ECOA: "ecoma", ISD: "isd", ISDA: "isda", IMPG: "impg", IMPGSEZ: "impgsez" };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** The portal's Excel file. Its headings take two or three rows, and merged cells repeat their text in each column. */
export function read2bSheets(grids: Grid[]): File2b {
  const about = grids.find((g) => /^read\s*me$/i.test(g.name))?.rows ?? [];
  const fact = (label: RegExp) => { const r = about.find((c) => label.test(c[0] ?? "")); return r?.slice(1).find((c) => c && !label.test(c)) ?? ""; };
  const m = MONTHS.indexOf(fact(/^tax period/i).toLowerCase()), fy = /^(\d{4})/.exec(fact(/^financial year/i))?.[1];
  if (m < 0 || !fy) throw new File2bError("This is not a GSTR-2B Excel file. On the portal open Returns, GSTR-2B, Download, and choose Excel or JSON.");
  const out: Line2b[] = [];
  for (const g of grids) {
    const section = SHEETS[g.name.trim().toUpperCase()];
    if (!section) continue;
    const from = g.rows.findIndex((r) => r.some((c) => /GSTIN of|Icegate/i.test(c))), last = g.rows.findLastIndex((r, i) => i <= from + 3 && r.some((c) => /^Integrated Tax/i.test(c)));
    if (from < 0 || last < 0) continue;
    // Start one row higher when the first row only says "Original Details" and "Revised Details".
    const top = from > 0 && g.rows[from - 1].some((c) => /Original Details/i.test(c)) ? from - 1 : from;
    const width = Math.max(...g.rows.slice(top, last + 1).map((r) => r.length));
    const heads = Array.from({ length: width }, (_, i) => [...new Set(g.rows.slice(top, last + 1).map((r) => r[i] ?? "").filter(Boolean))].join(" "));
    const amended = heads.some((h) => /Original Details/i.test(h));
    const at = (label: RegExp, original = false) => heads.findIndex((h) => label.test(h) && (!amended || /Original Details/i.test(h) === original) && !/declared by taxpayer/i.test(h));
    const NUMBER = /(Invoice|Note|Document|ISD Document) number|Bill of Entry.* Number$/i, DATE = /(Invoice|Note|Document|ISD Document) date|Bill of Entry.* Date$/i;
    const col = { gstin: at(/GSTIN of/i), name: at(/Trade\/Legal/i), number: at(NUMBER), date: at(DATE), originalNumber: amended ? at(NUMBER, true) : -1, type: at(/Note type/i), value: at(/(Invoice|Note) Value/i), reverse: at(/Reverse Charge/i), taxable: at(/Taxable Value/i),
      igst: at(/Integrated Tax/i), cgst: at(/Central Tax/i), sgst: at(/State\/UT Tax/i), cess: at(/Cess/i), supplierPeriod: at(/Period/i), filedOn: at(/Filing Date/i), available: at(/ITC Availability|Eligibility/i), reason: at(/^Reason/i) };
    if (col.number < 0 || col.date < 0) throw new File2bError(`The columns of the sheet ${g.name} are not the ones expected. Use the JSON file instead. Nothing was imported.`);
    for (const r of g.rows.slice(last + 1)) if (r[col.number]) out.push(line(section, Object.fromEntries(Object.entries(col).map(([k, i]) => [k, i < 0 ? "" : (r[i] ?? "")])) as Raw));
  }
  const year = m < 3 ? Number(fy) + 1 : Number(fy);
  return check(fact(/^GSTIN/i), `${year}-${String(m + 1).padStart(2, "0")}-01`, fact(/^date of generation/i), out);
}
