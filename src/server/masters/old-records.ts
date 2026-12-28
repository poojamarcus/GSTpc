import "server-only";
import { z } from "zod";
import { purchaseSchema } from "@/lib/schemas/purchases";
import { todayInIndia } from "@/lib/tax/dates";
import { normaliseGstin } from "@/lib/tax/gstin";
import { D, formatINR, sum, toAmount, type Dec } from "@/lib/tax/money";
import { OUTSIDE_INDIA } from "@/lib/tax/states";
import { check } from "../action";
import type { Sql } from "../db";
import { loadVendors, savePurchase } from "../purchases/documents";
import { byId, loadCustomers, loadGstins, loadItems } from "../sales/lists";
import { isoFrom, stateFrom, yes, type Ready, type Row, type RowError } from "./import";

/** This year's documents from before the app. They keep their numbers and their amounts. */
export const SALE_COLUMNS = ["Type", "Number", "Date", "Customer", "Place of supply", "Item code", "HSN or SAC", "Quantity", "Taxable value", "GST rate", "CGST", "SGST", "IGST", "Serial numbers",
  "Document total", "Still unpaid", "Due date", "Invoice corrected", "Reason for note", "Reverse charge", "Cancelled", "Our GSTIN"];
export const BILL_COLUMNS = ["Type", "Vendor", "Bill number", "Date", "Received on", "Description", "HSN or SAC", "Taxable value", "GST rate", "CGST", "SGST", "IGST", "Input credit",
  "Bill total", "Still unpaid", "Due date", "Bill corrected", "Reverse charge", "Our GSTIN"];
const COMMON = [
  "Fill the first sheet. Do not rename the columns. Give a document one row for each item and rate, and repeat its type, number, date and name on each row.",
  "Copy the amounts exactly from the original. Nothing is calculated again. Dates: DD-MM-YYYY.",
];
export const SALE_HELP = [...COMMON,
  "Import customers and items first. Customer: the GSTIN, or the exact name in the app.",
  "Type: invoice, bill of supply, credit note or debit note.",
  "Place of supply: the state name or 2-digit code. Leave blank for the customer's own state.",
  "HSN or SAC: leave blank to use the one on the item. A solar EPC invoice has two rows: the goods part, and the service part with its SAC.",
  "GST rate: 18 for 18%. Fill CGST and SGST, or IGST, as on the invoice.",
  "Document total: the final amount on the document, on its first row. A difference of up to Rs 1 is taken as round-off.",
  "Still unpaid: what the customer still owes on this invoice today, after its notes. Write 0 when it is paid. Leave this amount out of the customer's opening balance, or it counts twice.",
  "Due date: leave blank to use the customer's credit days.",
  "Invoice corrected: only for notes, the number of the invoice. That invoice must be in the same file, even when it is from last year.",
  "Reason for note: return, price, tax, quantity or other.",
  "Cancelled: yes for numbers you cancelled. GSTR-1 lists them, so include them.",
  "Reverse charge: yes only when the customer pays the GST. Our GSTIN: only when you have more than one.",
];
export const BILL_HELP = [...COMMON,
  "Import vendors first. Vendor: the GSTIN, or the exact name in the app.",
  "Type: bill or credit note. Received on: the day the goods or service came. Leave blank for the bill date.",
  "Input credit: claim, blocked or undecided. Leave blank to claim.",
  "Bill total: the final amount on the bill, on its first row.",
  "Still unpaid: what you still owe on this bill today, after its credit notes. Write 0 when it is paid. Leave this amount out of the vendor's opening balance, or it counts twice.",
  "Bill corrected: only for credit notes, the number of the bill. That bill must be in the same file.",
  "Reverse charge: yes when you pay the GST yourself. Our GSTIN: only when you have more than one.",
];

const amount = (s: string) => { const t = s.replace(/[,\s]|^(rs\.?|₹)/gi, ""); return /^\d{1,12}(\.\d{1,2})?$/.test(t) ? new D(t) : null; };
const plus = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const isDate = (s: string) => z.iso.date().safeParse(s).success;
const NOTE_REASON: Record<string, string> = { "": "other", other: "other", return: "return", returned: "return", price: "price_change", tax: "tax_correction", quantity: "quantity_difference" };
type Line = { taxable: Dec; rate: Dec; cgst: Dec; sgst: Dec; igst: Dec };
/** The rows of one document, with the problems of each row. */
type Doc = { rows: Row[]; key: string; name: string; problems: Map<number, string[]>; first: (column: string) => string; say: (text: string, line?: number) => void };

function gather(rows: Row[], keyOf: (c: Record<string, string>) => string, nameOf: (c: Record<string, string>) => string, header: string[]): Doc[] {
  return [...Map.groupBy(rows, (r) => keyOf(r.cells))].map(([key, list]) => {
    const problems = new Map<number, string[]>();
    const say = (text: string, line = list[0].line) => { problems.set(line, [...(problems.get(line) ?? []), text]); };
    const first = (column: string) => list.map((r) => r.cells[column].trim()).find(Boolean) ?? "";
    for (const h of header) for (const r of list) if (r.cells[h].trim() && r.cells[h].trim() !== first(h)) say(`${h}: differs from row ${list[0].line} of the same document.`, r.line);
    return { rows: list, key, name: nameOf(list[0].cells) || "(no number)", problems, first, say };
  });
}
function readLine(d: Doc, { line, cells: c }: Row): Line {
  const read = (column: string, must = false) => { const v = c[column].trim() ? amount(c[column]) : must ? null : new D(0); if (!v) d.say(`${column}: Enter an amount like 12,000.00.`, line); return v ?? new D(0); };
  const l = { taxable: read("Taxable value", true), rate: /^\d{1,2}(\.\d{1,2})?%?$/.test(c["GST rate"].trim()) ? new D(c["GST rate"].replace("%", "").trim()) : (d.say("GST rate: Enter a number like 18. Use 0 for none.", line), new D(0)), cgst: read("CGST"), sgst: read("SGST"), igst: read("IGST") };
  const tax = l.cgst.plus(l.sgst).plus(l.igst);
  if (!d.problems.get(line)) {
    if (!l.cgst.eq(l.sgst)) d.say("CGST and SGST must be equal.", line);
    else if (!l.cgst.isZero() && !l.igst.isZero()) d.say("Fill CGST and SGST, or IGST, not both.", line);
    else if (l.taxable.times(l.rate).dividedBy(100).minus(tax).abs().gt(1)) d.say(`The tax does not fit the rate. ${l.rate}% of ${formatINR(l.taxable)} is ${formatINR(l.taxable.times(l.rate).dividedBy(100))}.`, line);
  }
  return l;
}
/** Total and unpaid amount, against the lines. */
function readTotal(d: Doc, column: string, lines: Line[], reverse: boolean, needsUnpaid: boolean) {
  const total = amount(d.first(column)), unpaid = needsUnpaid ? amount(d.first("Still unpaid")) : new D(0);
  const before = sum(lines.map((l) => l.taxable.plus(reverse ? 0 : l.cgst.plus(l.sgst).plus(l.igst))));
  if (!total) d.say(`${column}: Enter the final amount on the document.`);
  else if (total.minus(before).abs().gt(1)) d.say(`${column}: the rows add up to ${formatINR(before)}.`);
  if (!unpaid) d.say("Still unpaid: Enter what is still owed today, or 0.");
  return { total: total ?? new D(0), unpaid: unpaid ?? new D(0) };
}
function readDates(d: Doc, today: string, extra: string[] = []) {
  const date = isoFrom(d.first("Date"));
  if (!isDate(date)) d.say("Date: Enter a date like 01-04-2026."); else if (date > today) d.say("Date: It cannot be in the future.");
  return [date, ...extra.map((h) => { const v = isoFrom(d.first(h)); if (v && !isDate(v)) d.say(`${h}: Enter a date like 01-04-2026.`); return v; })];
}
const ourGstin = <G extends { id: string; gstin: string; stateCode: string }>(d: Doc, gstins: G[]): G | undefined => {
  const typed = normaliseGstin(d.first("Our GSTIN")), g = typed ? gstins.find((x) => x.gstin === typed) : gstins.length === 1 ? gstins[0] : undefined;
  if (!g) d.say(gstins.length ? "Our GSTIN: Enter one of your GSTINs from Company settings." : "Add your GSTIN in Company settings first.");
  return g;
};
function finder<P extends { name: string; gstin: string | null }>(list: P[]) {
  const names = Map.groupBy(list, (x) => x.name.trim().toLowerCase());
  return (d: Doc, column: string): P | undefined => {
    const typed = d.first(column), found = list.filter((x) => x.gstin && x.gstin === normaliseGstin(typed)), hits = found.length ? found : names.get(typed.toLowerCase()) ?? [];
    if (hits.length !== 1) d.say(!typed ? `${column}: Enter the GSTIN or the name.` : hits.length ? `${column}: more than one has this name. Use the GSTIN.` : `${column}: "${typed}" is not in the app. Import it first.`);
    return hits.length === 1 ? hits[0] : undefined;
  };
}
const collect = (docs: Doc[]): RowError[] => docs.filter((d) => d.problems.size).flatMap((d) => d.rows.map((r) => ({ line: r.line, name: d.name, problems: d.problems.get(r.line) ?? ["Another row of this document has a problem."] })))
  .sort((a, b) => a.line - b.line);

export async function prepareSales(sql: Sql, rows: Row[]): Promise<{ ready: Ready; errors: RowError[] }> {
  const today = todayInIndia(), gstins = await loadGstins(sql), find = finder(await loadCustomers(sql)), items = new Map((await loadItems(sql, [], true)).map((i) => [i.code, i]));
  const existing = new Set((await sql`select gstin_id || document_type || financial_year || number as k from invoices where number is not null and not withdrawn union all select gstin_id || document_type || financial_year || number from credit_debit_notes where number is not null and not withdrawn`).map((r) => r.k as string));
  const taken = new Set((await sql`select item_id || ' ' || serial as k from serial_numbers`).map((r) => r.k as string));
  const kindOf = (s: string) => ({ invoice: "tax_invoice", "tax invoice": "tax_invoice", "bill of supply": "bill_of_supply", "credit note": "credit_note", "debit note": "debit_note" })[s.trim().toLowerCase()] ?? "";
  const docs = gather(rows, (c) => [kindOf(c.Type) || c.Type, c.Number.trim().toUpperCase(), normaliseGstin(c["Our GSTIN"]), isoFrom(c.Date)].join("|"), (c) => c.Number.trim().toUpperCase(),
    ["Customer", "Place of supply", "Document total", "Still unpaid", "Due date", "Invoice corrected", "Reason for note", "Reverse charge", "Cancelled"]);
  const read = docs.map((d) => {
    const type = kindOf(d.first("Type")), note = type.endsWith("_note"), number = d.first("Number").toUpperCase(), cancelled = yes(d.first("Cancelled")), reverse = yes(d.first("Reverse charge"));
    if (!type) d.say("Type: Enter invoice, bill of supply, credit note or debit note.");
    if (!/^[A-Z0-9/-]{1,16}$/.test(number)) d.say("Number: At most 16 letters, digits, dashes and slashes.");
    const [date, due] = readDates(d, today, note ? [] : ["Due date"]), gstin = ourGstin(d, gstins), customer = find(d, "Customer");
    if (due && isDate(date) && due < date) d.say("Due date: It is before the date of the document.");
    const lines = d.rows.map((r) => readLine(d, r)), abroad = customer?.registration === "overseas";
    const own = customer?.addresses.find((a) => a.kind === "billing")?.stateCode ?? "", place = abroad ? OUTSIDE_INDIA : d.first("Place of supply") ? stateFrom(d.first("Place of supply"), "") : own;
    if (customer && !place) d.say(`Place of supply: ${d.first("Place of supply") ? "this is not a state name or code." : "the customer has no address. Enter the state."}`);
    if (gstin && place) {
      const intra = customer?.registration !== "sez" && place === gstin.stateCode;
      if (lines.some((l) => !(intra ? l.igst : l.cgst).isZero())) d.say(intra ? "This is a sale inside your state, so it has CGST and SGST. Check the place of supply." : "This is a sale to another state, so it has IGST. Check the place of supply.");
    }
    const sold = d.rows.map(({ line, cells: c }) => {
      const code = c["Item code"].trim().toUpperCase(), item = items.get(code), hsn = c["HSN or SAC"].replace(/\s/g, "") || item?.hsn || "", quantity = c.Quantity.replace(/,/g, "").trim();
      if (!item) d.say(code ? `Item code: no active item has the code ${code}.` : "Item code: Enter the item code.", line);
      if (item && !/^(\d{4}|\d{6}|\d{8})$/.test(hsn)) d.say("HSN or SAC: 4, 6 or 8 digits.", line);
      if (!/^\d{1,9}(\.\d{1,3})?$/.test(quantity) || /^[0.]+$/.test(quantity)) d.say("Quantity: Enter a number above zero, with at most 3 decimals.", line);
      const serials = c["Serial numbers"].toUpperCase().split(/[\s,;]+/).filter(Boolean);
      if (serials.length && (note || (item && !item.trackSerials))) d.say(`Serial numbers: ${note ? "leave blank on a note" : "this item has none"}.`, line);
      else if (!cancelled) for (const s of serials) { const k = `${item?.id} ${s}`; if (s.length > 60) d.say("Serial numbers: One is too long.", line); if (taken.has(k)) d.say(`Serial numbers: ${s} is already recorded or repeated.`, line); taken.add(k); }
      return { item, hsn, quantity, serials };
    });
    const { total, unpaid } = readTotal(d, "Document total", lines, reverse, !note && !cancelled);
    const reason = NOTE_REASON[d.first("Reason for note").toLowerCase()];
    if (note && !reason) d.say("Reason for note: Enter return, price, tax, quantity or other.");
    const year = isDate(date) ? Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0) : 0, key = `${gstin?.id}${type}${year}-${String(year + 1).slice(2)}${number}`;
    if (gstin && existing.has(key)) d.say(`${number} is already in the app for that year.`);
    existing.add(key);
    return { d, type, note, number, cancelled, reverse, date, due, gstin, customer, place, lines, sold, total, unpaid, reason, against: d.first("Invoice corrected").toUpperCase() };
  });
  // Notes find their invoice in the same file, so that "Still unpaid" can take them into account.
  const parents = new Map<unknown, (typeof read)[number]>();
  for (const n of read.filter((x) => x.note)) {
    const hits = read.filter((x) => !x.note && !x.cancelled && x.number === n.against && x.customer === n.customer && x.gstin === n.gstin && x.date <= n.date);
    if (hits.length !== 1) n.d.say(!n.against ? "Invoice corrected: Enter the number of the invoice." : hits.length ? "Invoice corrected: two invoices have this number. Ask for help." : `Invoice corrected: ${n.against} for this customer is not in this file, or is dated later.`);
    else parents.set(n, hits[0]);
  }
  const settled = new Map(read.map((x) => {
    const notes = read.filter((n) => parents.get(n) === x && !n.cancelled), after = notes.reduce((a, n) => (n.type === "credit_note" ? a.minus(n.total) : a.plus(n.total)), x.total);
    if (!x.note && !x.cancelled && x.unpaid.gt(after)) x.d.say(`Still unpaid: after its notes the invoice is ${formatINR(after)}.`);
    return [x, after.minus(x.unpaid)] as const;
  }));
  for (const [n, p] of parents) if ((n as (typeof read)[number]).d.problems.size && !p.d.problems.size) p.d.say(`Its note ${(n as (typeof read)[number]).number} has a problem.`);
  for (const [n, p] of parents) if (p.d.problems.size) (n as (typeof read)[number]).d.say(`The invoice ${p.number} has a problem.`);
  const ids = new Map<unknown, string>();
  const ready: Ready = read.filter((x) => !x.d.problems.size).sort((a, b) => Number(a.note) - Number(b.note) || a.date.localeCompare(b.date)).map((x) => ({
    line: x.d.rows[0].line,
    save: async (tx, batch) => {
      const due = x.due || (x.note ? "" : plus(x.date, x.customer!.creditDays));
      const doc = { type: x.type, number: x.number, date: x.date, due_date: due, gstin_id: x.gstin!.id, customer_id: x.customer!.id, place: x.place, reverse_charge: x.reverse, total: toAmount(x.total), settled: x.note || x.cancelled ? "0" : toAmount(settled.get(x)!),
        cancelled: x.cancelled, reason: x.reason, invoice_id: x.note ? ids.get(parents.get(x))! : null };
      const lines = x.lines.map((l, i) => ({ item_id: x.sold[i].item!.id, hsn: x.sold[i].hsn, quantity: x.sold[i].quantity, serials: x.sold[i].serials, taxable: toAmount(l.taxable), rate: l.rate.toString(), cgst: toAmount(l.cgst), sgst: toAmount(l.sgst), igst: toAmount(l.igst) }));
      const [r] = await tx`select app.import_sale(${batch}, ${tx.json(doc)}, ${tx.json(lines)}) as id`;
      ids.set(x, r.id);
    },
  }));
  return { ready, errors: collect(docs) };
}

const FIELD: Record<string, string> = { number: "Bill number", documentDate: "Date", receivedOn: "Received on", dueDate: "Due date", cgst: "CGST", igst: "IGST", total: "Bill total" };
export async function prepareBills(sql: Sql, rows: Row[]): Promise<{ ready: Ready; errors: RowError[] }> {
  const today = todayInIndia(), gstins = await loadGstins(sql), vendors = await loadVendors(sql), find = finder(vendors), known = byId(vendors);
  const existing = new Set((await sql`select vendor_id || document_type || financial_year || normalised_number as k from purchase_bills where status <> 'cancelled'`).map((r) => r.k as string));
  const plain = await sql`select n, app.normalise_bill(n) as v from unnest(${rows.flatMap((r) => [r.cells["Bill number"].trim(), r.cells["Bill corrected"].trim()])}::text[]) n`, normal = new Map(plain.map((r) => [r.n as string, r.v as string]));
  const filed = await sql`select gstin_id, period_start, period_end from gst_filings where return_type = 'gstr3b' and status = 'filed'`;
  const kindOf = (s: string) => ({ bill: "bill", invoice: "bill", "credit note": "credit_note" })[s.trim().toLowerCase()] ?? "";
  const docs = gather(rows, (c) => [kindOf(c.Type) || c.Type, c.Vendor.trim().toLowerCase(), c["Bill number"].trim().toUpperCase(), isoFrom(c.Date)].join("|"), (c) => c["Bill number"].trim(),
    ["Received on", "Bill total", "Still unpaid", "Due date", "Bill corrected", "Reverse charge", "Our GSTIN"]);
  const read = docs.map((d) => {
    const type = kindOf(d.first("Type")), note = type === "credit_note", number = d.first("Bill number"), reverse = yes(d.first("Reverse charge"));
    if (!type) d.say("Type: Enter bill or credit note.");
    if (!number) d.say("Bill number: Enter the number printed on it.");
    const [date, got, due] = readDates(d, today, ["Received on", ...(note ? [] : ["Due date"])]), gstin = ourGstin(d, gstins), vendor = find(d, "Vendor"), received = got || date;
    if (isDate(received) && received > today) d.say("Received on: It cannot be in the future.");
    const lines = d.rows.map((r) => readLine(d, r)), add = (k: keyof Line) => sum(lines.map((l) => l[k]));
    if (lines.some((l) => !l.igst.isZero()) && lines.some((l) => !l.cgst.isZero())) d.say("One bill has either CGST and SGST, or IGST.");
    const interstate = !add("igst").isZero() || (add("cgst").isZero() && !!vendor?.stateCode && vendor.stateCode !== gstin?.stateCode);
    const credits = d.rows.map(({ line, cells: c }) => {
      const credit = ({ "": "eligible", claim: "eligible", blocked: "blocked", undecided: "pending" } as Record<string, "eligible" | "blocked" | "pending">)[c["Input credit"].trim().toLowerCase()];
      if (!credit) d.say("Input credit: Enter claim, blocked or undecided.", line);
      return credit ?? "eligible";
    });
    const { total, unpaid } = readTotal(d, "Bill total", lines, reverse, !note);
    const month = isDate(date) && isDate(received) ? (received > date ? received : date) : "";
    if (month && filed.some((f) => f.gstin_id === gstin?.id && month >= f.period_start && month <= f.period_end)) d.say("GSTR-3B of this month is marked as filed in the app. Bring old bills in before marking returns as filed.");
    const { data, problem } = check(purchaseSchema, {
      id: "", version: "", type: note ? "credit_note" : "bill", gstinId: gstin?.id ?? "", vendorId: vendor?.id ?? "", number, documentDate: date, receivedOn: received, dueDate: note || !isDate(date) ? "" : due || plus(date, vendor?.creditDays ?? 0), orderId: "", receiptId: "", againstId: "", projectId: "",
      deliveryAddress: "", vendorReference: "", interstate, reverseCharge: reverse, notes: "", terms: "", cgst: interstate ? "" : toAmount(add("cgst")), igst: interstate ? toAmount(add("igst")) : "", total: toAmount(total), files: [],
      // One line for each rate. The quantity of an old bill is not needed for tax or balances, and old bills move no stock.
      lines: lines.map((l, i) => ({ itemId: "", name: d.rows[i].cells.Description.trim() || "As on the bill", description: "", hsn: d.rows[i].cells["HSN or SAC"].replace(/\s/g, ""), unit: "OTH", quantity: "1", unitPrice: toAmount(l.taxable), discountPercent: "0", rate: l.rate.toString(), credit: credits[i] })),
    });
    if (vendor && gstin && isDate(date) && problem && !problem.ok) for (const [f, m] of Object.entries(problem.fields ?? {})) if (f !== "vendorId" && f !== "gstinId") d.say(`${FIELD[f] ?? (f.endsWith("hsn") ? "HSN or SAC" : "Row")}: ${m}`, f.startsWith("lines.") ? d.rows[Number(f.split(".")[1])].line : undefined);
    const year = isDate(date) ? Number(date.slice(0, 4)) - (date.slice(5, 7) < "04" ? 1 : 0) : 0, key = `${vendor?.id}${type}${year}-${String(year + 1).slice(2)}${normal.get(number) ?? ""}`;
    if (vendor && number && existing.has(key)) d.say("This bill is already in the app, or twice in this file.");
    existing.add(key);
    return { d, note, number, date, gstin, vendor, total, unpaid, data, against: d.first("Bill corrected") };
  });
  const parents = new Map<unknown, (typeof read)[number]>();
  for (const n of read.filter((x) => x.note)) {
    const hits = read.filter((x) => !x.note && x.vendor === n.vendor && x.gstin === n.gstin && x.date <= n.date && normal.get(x.number) === normal.get(n.against));
    if (hits.length !== 1) n.d.say(!n.against ? "Bill corrected: Enter the number of the bill." : `Bill corrected: ${n.against} of this vendor is not in this file, or is dated later.`);
    else parents.set(n, hits[0]);
  }
  const settled = new Map(read.map((x) => {
    const after = read.filter((n) => parents.get(n) === x).reduce((a, n) => a.minus(n.total), x.total);
    if (!x.note && x.unpaid.gt(after)) x.d.say(`Still unpaid: after its credit notes the bill is ${formatINR(after)}.`);
    return [x, after.minus(x.unpaid)] as const;
  }));
  for (const [n, p] of parents) if ((n as (typeof read)[number]).d.problems.size && !p.d.problems.size) p.d.say(`Its credit note ${(n as (typeof read)[number]).number} has a problem.`);
  for (const [n, p] of parents) if (p.d.problems.size) (n as (typeof read)[number]).d.say(`The bill ${p.number} has a problem.`);
  const ids = new Map<unknown, string>();
  const ready: Ready = read.filter((x) => !x.d.problems.size && x.data && known.has(x.vendor!.id)).sort((a, b) => Number(a.note) - Number(b.note) || a.date.localeCompare(b.date)).map((x) => ({
    line: x.d.rows[0].line,
    save: async (tx, batch) => {
      const r = await savePurchase(tx, { ...x.data!, againstId: x.note ? ids.get(parents.get(x))! : null } as typeof x.data & object);
      if (!r.ok) throw Object.assign(new Error(`Bill ${x.number}: ${r.error} ${Object.values(r.fields ?? {}).join(" ")}`.trim()), { code: "P0001" });
      ids.set(x, r.data!.id);
      await tx`select app.approve_imported_bill(${batch}, ${r.data!.id}, ${x.note ? "0" : toAmount(settled.get(x)!)})`;
    },
  }));
  return { ready, errors: collect(docs) };
}
