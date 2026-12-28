import "server-only";
import { hsnDigits, ITEM_KINDS, itemSchema } from "@/lib/schemas/item";
import { customerSchema, vendorSchema } from "@/lib/schemas/party";
import { gstinProblem, normaliseGstin, stateOfGstin } from "@/lib/tax/gstin";
import { OUTSIDE_INDIA, STATES } from "@/lib/tax/states";
import { check } from "../action";
import type { Sql } from "../db";
import { saveItem, taxOptions, turnoverBand } from "./items";
import { saveParty } from "./parties";

export type ImportKind = "customers" | "vendors" | "items";
export type RowError = { line: number; name: string; problems: string[] };
type Row = { line: number; cells: Record<string, string> };

const PARTY = ["Name", "Type", "GSTIN", "PAN", "Address line 1", "Address line 2", "City", "State", "PIN code", "Contact name", "Phone", "Email", "Credit days", "Opening balance", "Opening balance date"];
export const COLUMNS: Record<ImportKind, string[]> = {
  customers: PARTY,
  vendors: [...PARTY, "MSME status", "Udyam number"],
  items: ["Code", "Name", "Description", "Type", "HSN or SAC", "Installation SAC", "Unit", "Sale price", "Purchase price", "Tax rate", "Track stock", "Track serial numbers", "Low stock level", "Warranty months"],
};
const partyHelp = (types: string) => [
  "Fill the first sheet, one row for each. Do not rename the columns.",
  `Type: ${types}. Leave blank to choose by GSTIN.`,
  "State: the name or the 2-digit code. Leave blank if there is a GSTIN.",
  "Opening balance: what was unpaid on the date you give. Dates: DD-MM-YYYY.",
];
export const HELP: Record<ImportKind, string[]> = {
  customers: partyHelp("registered, unregistered, sez or overseas"),
  vendors: [...partyHelp("registered, unregistered, composition or overseas"), "MSME status: micro, small or medium. Leave blank if not an MSME."],
  items: [
    "Fill the first sheet, one row for each item. Do not rename the columns.",
    "Type: goods, service, solar epc or works (electrical works).",
    "Installation SAC: only for solar epc.",
    "Unit: a 3-letter GST code such as NOS, SET, MTR or KGS.",
    "Tax rate: the exact name from the Tax rates screen.",
    "Track stock and Track serial numbers: yes or no. Opening stock is entered afterwards, on the Stock screen.",
  ],
};

const isoFrom = (s: string) => {
  const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
};
const yes = (s: string) => /^(yes|y|true|1)$/i.test(s);
function stateFrom(s: string, gstin: string) {
  if (!s) return gstin && !gstinProblem(gstin) ? stateOfGstin(gstin) : "";
  const code = /^\d{1,2}$/.test(s) ? s.padStart(2, "0") : "";
  if (code) return code;
  if (/^outside india$/i.test(s)) return OUTSIDE_INDIA;
  return Object.entries(STATES).find(([, n]) => n.toLowerCase() === s.toLowerCase())?.[0] ?? "";
}

function partyFrom(c: Record<string, string>, kind: "customers" | "vendors") {
  const gstin = normaliseGstin(c.GSTIN);
  const registration = c.Type.toLowerCase() || (gstin ? "registered" : "unregistered");
  const overseas = registration === "overseas";
  return {
    id: "", version: "", name: c.Name, registration, gstin, pan: c.PAN, creditDays: c["Credit days"], openingBalance: c["Opening balance"],
    openingDate: isoFrom(c["Opening balance date"]), notes: "", isActive: true,
    addresses: [{ id: "", kind: "billing", label: "", line1: c["Address line 1"], line2: c["Address line 2"], city: c.City,
      stateCode: overseas ? OUTSIDE_INDIA : stateFrom(c.State, gstin), pincode: c["PIN code"].replace(/\s/g, ""), country: overseas ? c.State || "Overseas" : "India" }],
    contacts: c["Contact name"] || c.Phone || c.Email ? [{ id: "", name: c["Contact name"] || c.Name, phone: c.Phone, email: c.Email }] : [],
    ...(kind === "vendors" ? { msmeStatus: c["MSME status"].toLowerCase() || "not_msme", udyamNumber: c["Udyam number"] } : {}),
  };
}

const LABEL: Record<string, string> = {
  name: "Name", registration: "Type", gstin: "GSTIN", pan: "PAN", creditDays: "Credit days", openingBalance: "Opening balance", openingDate: "Opening balance date",
  line1: "Address line 1", line2: "Address line 2", city: "City", stateCode: "State", pincode: "PIN code", country: "Country", phone: "Phone", email: "Email", msmeStatus: "MSME status", udyamNumber: "Udyam number",
  code: "Code", description: "Description", kind: "Type", hsn: "HSN or SAC", serviceHsn: "Installation SAC", unit: "Unit", salePrice: "Sale price", purchasePrice: "Purchase price", taxCategoryId: "Tax rate",
  trackStock: "Track stock", trackSerials: "Track serial numbers", lowStockLevel: "Low stock level", warrantyMonths: "Warranty months",
};

/** Checks every row. Returns those ready to save, and what is wrong with the rest. */
export async function prepare(sql: Sql, kind: ImportKind, rows: Row[]) {
  const errors: RowError[] = [];
  const ready: { line: number; save: (sql: Sql) => Promise<string> }[] = [];
  const seen = new Map<string, number>();
  const existing = new Set<string>();
  const taxes = kind === "items" ? await taxOptions(sql) : [];
  const units = new Set(kind === "items" ? (await sql`select code from units`).map((u) => u.code as string) : []);
  const digits = kind === "items" ? hsnDigits(await turnoverBand(sql)) : 4;
  if (kind === "items") for (const r of await sql`select code from items`) existing.add(r.code);
  else for (const r of await sql`select gstin, lower(name) as name from ${sql(kind)} where is_active`) existing.add(r.gstin ?? r.name);

  for (const { line, cells: c } of rows) {
    const problems: string[] = [];
    let key = "";
    let save: ((sql: Sql) => Promise<string>) | undefined;
    const collect = (fields: Record<string, string> | undefined) => {
      for (const [f, m] of Object.entries(fields ?? {})) problems.push(`${LABEL[f.split(".").at(-1)!] ?? f}: ${m}`);
    };
    if (kind === "items") {
      key = c.Code.trim().toUpperCase();
      const type = c.Type.toLowerCase().replace(/[\s-]+/g, "_");
      const itemKind = type === "electrical_works" ? "works" : type;
      const tax = taxes.find((t) => t.name.toLowerCase() === c["Tax rate"].toLowerCase());
      const unit = c.Unit.toUpperCase();
      const { data, problem } = check(itemSchema(digits), {
        id: "", version: "", code: c.Code, name: c.Name, description: c.Description, kind: itemKind, hsn: c["HSN or SAC"], serviceHsn: c["Installation SAC"], unit,
        salePrice: c["Sale price"], purchasePrice: c["Purchase price"], taxCategoryId: tax?.id ?? "", trackStock: yes(c["Track stock"]), trackSerials: yes(c["Track serial numbers"]),
        lowStockLevel: c["Low stock level"], warrantyMonths: c["Warranty months"], isActive: true,
      });
      collect(problem && !problem.ok ? problem.fields : undefined);
      if (!tax && c["Tax rate"]) problems.push(`Tax rate: "${c["Tax rate"]}" is not on the Tax rates screen.`);
      if (unit && !units.has(unit)) problems.push(`Unit: ${unit} is not a known unit code.`);
      if (tax && itemKind in ITEM_KINDS && tax.isSplit !== (itemKind === "solar_epc")) problems.push("Tax rate: the 70:30 rate goes only with solar epc.");
      if (data) save = (tx) => saveItem(tx, data);
    } else {
      const raw = partyFrom(c, kind);
      key = raw.gstin || c.Name.trim().toLowerCase();
      const { data, problem } = check(kind === "customers" ? customerSchema : vendorSchema, raw);
      collect(problem && !problem.ok ? problem.fields : undefined);
      if (data) save = (tx) => saveParty(tx, kind, data);
    }
    if (key && existing.has(key)) problems.push(`${kind === "items" ? "Code" : "Name or GSTIN"}: already in the app.`);
    else if (key && seen.has(key)) problems.push(`Same as row ${seen.get(key)}.`);
    if (key) seen.set(key, line);
    if (problems.length || !save) errors.push({ line, name: c.Name || c.Code || "(no name)", problems });
    else ready.push({ line, save });
  }
  return { ready, errors };
}
