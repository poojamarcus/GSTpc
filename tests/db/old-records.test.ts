import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import type { Sql } from "@/server/db";
import { loadComparison } from "@/server/gst/compare";
import { loadGstr1 } from "@/server/gst/load";
import { loadTally } from "@/server/gst/tally";
import { COLUMNS, prepare, type ImportKind } from "@/server/masters/import";
import { contextFrom } from "@/server/reports/context";
import { loadReport } from "@/server/reports/load";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"], u = {} as Record<Role, TestUser>;
const letters = () => [...randomUUID().replace(/\D/g, "").padEnd(5, "7").slice(-5)].map((d) => "GHIJKLMNOP"[Number(d)]).join("");
const gstin = (state = "33") => { const b = `${state}${letters()}4321K1Z`; return b + gstinCheckDigit(b); };
const plain = postgres(`postgres://app_server:local-only@${process.env.TEST_DB_HOST ?? "127.0.0.1:54322"}/postgres`, { max: 3, prepare: false, types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } } });
const run = <T>(fn: (sql: Sql) => Promise<T>, who = u.accountant): Promise<T> => plain.begin(async (sql) => {
  await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: who.id, session_id: who.sessionId, aal: who.aal })}, true)`;
  await sql`set local role app_user`;
  return fn(sql as unknown as Sql);
}) as Promise<T>;

let today = "", first = "", end = "", g = "", gNo = "", cust = "", custNo = "", far = "", farNo = "", vendorNo = "", item = "", tracked = "", trackedId = "";
const day = (n: number) => `${String(n).padStart(2, "0")}-${first.slice(5, 7)}-${first.slice(0, 4)}`;
const registration = async () => { const no = gstin(); return [(await as(u.founder, (sql) => sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency, track_from) values (${no}, 'x', 'Chennai', '600001', 'monthly', ${first}) returning id`))[0].id as string, no]; };
beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  today = (await admin`select app.today()::text as d`)[0].d;
  const [m] = await admin`select (date_trunc('month', app.today()) - interval '1 month')::date::text as s, (date_trunc('month', app.today()) - interval '1 day')::date::text as e`;
  first = m.s; end = m.e;
  await admin`update company set turnover_band = '5_to_10cr'`; // so that a missing IRN would show
  await as(u.founder, async (sql) => {
    const party = async (t: "customers" | "vendors", state: string) => {
      const no = gstin(state), [c] = await sql`insert into ${sql(t)} (name, registration, gstin, credit_days) values (${`Old ${letters()} ${letters()}`}, 'registered', ${no}, 10) returning id`;
      await sql`insert into addresses ${sql({ [t === "customers" ? "customer_id" : "vendor_id"]: c.id, kind: "billing", line1: "x", city: "Town", state_code: state, pincode: "600001" })}`;
      return [c.id, no] as string[];
    };
    [cust, custNo] = await party("customers", "33"); [far, farNo] = await party("customers", "29"); [, vendorNo] = await party("vendors", "33");
    const make = async (serials: boolean) => { const code = `O${randomUUID().slice(0, 8)}`.toUpperCase(); const [i] = await sql`insert into items (code, name, kind, hsn, unit, tax_category_id, track_stock, track_serials, warranty_months) select ${code}, ${`Thing ${code}`}, 'goods', '8504', 'NOS', id, true, ${serials}, 12 from tax_categories where code = 'gst_18' returning id`; return [code, i.id] as string[]; };
    [item] = await make(false); [tracked, trackedId] = await make(true);
  });
  [g, gNo] = await registration();
});
afterAll(async () => { await admin`update company set turnover_band = 'upto_5cr'`; await Promise.all([admin.end(), server.end(), plain.end()]); });

type Cells = Record<string, string>;
const rowsOf = (kind: ImportKind, list: Cells[]) => list.map((c, i) => ({ line: i + 2, cells: Object.fromEntries(COLUMNS[kind].map((h) => [h, c[h] ?? ""])) }));
const sale = (o: Cells = {}): Cells => ({ Type: "Invoice", Number: "OLD/1", Date: day(3), Customer: custNo, "Item code": item, Quantity: "2", "Taxable value": "1,000.00", "GST rate": "18", CGST: "90", SGST: "90", "Document total": "1180", "Still unpaid": "0", "Our GSTIN": gNo, ...o });
const bill = (o: Cells = {}): Cells => ({ Type: "Bill", Vendor: vendorNo, "Bill number": "VB-1", Date: day(4), "Taxable value": "500", "GST rate": "18", CGST: "45", SGST: "45", "Bill total": "590", "Still unpaid": "590", "Our GSTIN": gNo, ...o });
const look = (kind: ImportKind, list: Cells[]) => run((sql) => prepare(sql, kind, rowsOf(kind, list)));
const why = async (kind: ImportKind, list: Cells[]) => (await look(kind, list)).errors.flatMap((e) => e.problems).join(" ");
const bring = (kind: "sales" | "bills", list: Cells[], who = u.accountant) => run(async (sql) => {
  const { ready, errors } = await prepare(sql, kind, rowsOf(kind, list));
  expect(errors).toEqual([]);
  const [b] = await sql`insert into import_batches (kind, file_name, rows, errors) values (${kind}, 'old.xlsx', '[]', '[]') returning id`;
  for (const r of ready) await r.save(sql, b.id);
  await sql`select app.finish_import(${b.id}, ${ready.length})`;
  return b.id as string;
}, who);
const undo = (id: string, who = u.accountant) => run((sql) => sql`select app.withdraw_import(${id}, 'wrong file')`, who);
const doc = async (number: string, gst = g) => (await admin`select i.*, b.balance::float8 as balance, b.paid::float8 as paid from invoices i join invoice_balances b on b.id = i.id where i.number = ${number} and i.gstin_id = ${gst} and not i.withdrawn`)[0];

describe("old invoices", () => {
  it("keep number, date and amounts; count in GSTR-1, registers and balances; move no stock; ask for no IRN or e-way bill", async () => {
    await bring("sales", [
      sale({ Number: "old/1", "Still unpaid": "680", "Taxable value": "60,000", CGST: "5400", SGST: "5400", "Document total": "70800", }),
      sale({ Number: "OLD/2", "Item code": tracked, "Serial numbers": "x1, x2", Customer: farNo, CGST: "", SGST: "", IGST: "180", "Document total": "1180.00", "Still unpaid": "500" }),
      sale({ Number: "OLD/2", "Item code": item, Customer: farNo, "Taxable value": "100", "GST rate": "5", CGST: "", SGST: "", IGST: "5", "Document total": "", "Still unpaid": "", Quantity: "1" }),
      sale({ Number: "OLD/3", Cancelled: "yes" }),
      sale({ Type: "Credit note", Number: "OCN/1", Date: day(9), "Invoice corrected": "OLD/1", "Taxable value": "10000", CGST: "900", SGST: "900", "Document total": "11800", "Still unpaid": "", "Reason for note": "price" }),
    ].map((r) => (r.Number === "OLD/2" && r["Document total"] ? { ...r, "Document total": "1285" } : r)));
    const a = await doc("OLD/1"), b = await doc("OLD/2"), c = await doc("OLD/3");
    expect([a.status, a.total, a.balance, a.settled_before]).toEqual(["issued", "70800.00", 680, "58320.00"]);
    expect([b.igst, b.total, b.balance, b.place_of_supply]).toEqual(["185.00", "1285.00", 500, "29"]);
    expect([c.status, c.balance]).toEqual(["cancelled", 0]);
    expect(new Date(a.due_date).getTime() - new Date(a.document_date).getTime()).toBe(10 * 86_400_000);
    expect((await admin`select 1 from stock_movements where document_id = any(${[a.id, b.id, c.id]})`).length).toBe(0);
    expect((await admin`select status, customer_id from serial_numbers where item_id = ${trackedId} and serial = 'X1'`)[0]).toMatchObject({ status: "out", customer_id: far });
    const g1 = await run((sql) => loadGstr1(sql, { gstinId: g, gstin: gNo, state: "33", start: first, end }));
    expect(g1.register).toEqual({ taxable: "51100.00", igst: "185.00", cgst: "4500.00", sgst: "4500.00" });
    expect(g1.problems.filter((p) => p.level === "error" && !p.text.includes("HSN"))).toEqual([]);
    expect(g1.series.map((s) => [s.nature, s.from, s.to, s.count, s.cancelled])).toEqual([[1, "OLD/1", "OLD/3", 3, 1], [5, "OCN/1", "OCN/1", 1, 0]]);
    expect((await run((sql) => sql`select 1 from eway_movements where id = ${a.id}`)).length).toBe(0);
    const s = await run(async (sql) => loadReport(sql, "customer-statement", await contextFrom(sql, { party: cust, period: `m${first.slice(0, 7)}` }, "customer-statement")));
    expect(s.totals!.at(-1)).toBe("680.00");
    expect(s.rows.some((r) => r.cells[1] === "Paid before this app was in use" && r.cells[4] === "58320.00")).toBe(true);
    expect((await run((sql) => loadTally(sql, { gstinId: g, gstin: gNo, state: "33", start: first, end }))).vouchers).not.toContain("OLD/1");
  });
  it("say exactly what is wrong, and hold back the whole document", async () => {
    expect(await why("sales", [sale({ Number: "E1", CGST: "80", SGST: "80" })])).toMatch(/does not fit the rate. 18% of 1,000.00 is 180.00/);
    expect(await why("sales", [sale({ Number: "E1", CGST: "", SGST: "", IGST: "180" })])).toMatch(/inside your state/);
    expect(await why("sales", [sale({ Number: "E1", "Document total": "1200" })])).toMatch(/rows add up to 1,180.00/);
    expect(await why("sales", [sale({ Number: "E1", "Still unpaid": "" })])).toMatch(/what is still owed today/);
    expect(await why("sales", [sale({ Number: "E1", "Still unpaid": "1181" })])).toMatch(/invoice is 1,180.00/);
    expect(await why("sales", [sale({ Number: "E1", Date: "31-12-2090" })])).toMatch(/future/);
    expect(await why("sales", [sale({ Number: "E1", Customer: "Nobody" })])).toMatch(/"Nobody" is not in the app/);
    expect(await why("sales", [sale({ Number: "OLD/1" })])).toMatch(/already in the app/);
    expect(await why("sales", [sale({ Type: "Credit note", Number: "E2", "Invoice corrected": "OLD/1" })])).toMatch(/not in this file/);
    const r = await look("sales", [sale({ Number: "E1" }), sale({ Number: "E1", "GST rate": "x", "Document total": "", "Still unpaid": "" }), sale({ Number: "E3", Date: day(4) })]);
    expect([r.ready.map((x) => x.line), r.errors.map((x) => x.line)]).toEqual([[4], [2, 3]]);
  });
  it("the app's own numbers go on after the last old one, and a clash is refused", async () => {
    const [id, no] = await registration(), [s] = await admin`select prefix, digits, financial_year from number_series where gstin_id = ${id} and document_type = 'tax_invoice' and financial_year = app.financial_year(${first})`;
    const number = (n: number) => s.prefix.replace("{FY}", s.financial_year.slice(2)) + String(n).padStart(s.digits, "0"), next = async () => (await admin`select next_number from number_series where gstin_id = ${id} and document_type = 'tax_invoice' and financial_year = ${s.financial_year}`)[0].next_number;
    await bring("sales", [sale({ Number: number(41), "Our GSTIN": no }), sale({ Number: number(57), "Our GSTIN": no, Date: day(5) }), sale({ Number: "HAND-900", "Our GSTIN": no })]);
    expect(await next()).toBe(58);
    await admin`select set_config('app.allocating', 'yes', false)`;
    await admin`update number_series set used = true where gstin_id = ${id} and document_type = 'tax_invoice'`.catch(() => admin.begin(async (sql) => { await sql`select set_config('app.allocating', 'yes', true)`; await sql`update number_series set used = true where gstin_id = ${id} and document_type = 'tax_invoice'`; }));
    await expect(bring("sales", [sale({ Number: number(70), "Our GSTIN": no })])).rejects.toThrow(/would get the same number/);
  });
  it("cannot be changed or cancelled one by one, but the whole import can be undone and brought in again", async () => {
    const list = [sale({ Number: "UN/1", "Item code": tracked, "Serial numbers": "u1 u2" }), sale({ Number: "UN/2", Cancelled: "yes" }), sale({ Type: "Debit note", Number: "UD/1", "Invoice corrected": "UN/1", Date: day(8), "Still unpaid": "" })], id = await bring("sales", list), a = await doc("UN/1");
    await expect(as(u.founder, (sql) => sql`select app.cancel_document('tax_invoice', ${a.id}, 'a mistake')`)).rejects.toThrow(/credit or debit note/);
    const single = await bring("sales", [sale({ Number: "UN/9" })]), nine = await doc("UN/9");
    await expect(as(u.founder, (sql) => sql`select app.cancel_document('tax_invoice', ${nine.id}, 'a mistake')`)).rejects.toThrow(/old records/);
    await expect(admin`update invoices set total = 5 where id = ${a.id}`).rejects.toThrow(/cannot be changed/);
    await expect(admin`update invoices set settled_before = 5 where id = ${a.id}`).rejects.toThrow(/cannot be changed/);
    await expect(admin`update invoices set withdrawn = true where id = ${a.id}`).rejects.toThrow(/cannot be changed/);
    await expect(admin`delete from invoices where id = ${a.id}`).rejects.toThrow(/cannot be deleted/);
    for (const who of ["sales", "store", "ca"] as const) await expect(undo(id, u[who])).rejects.toThrow(/Not allowed/);
    await undo(id); await undo(single, u.founder);
    expect((await admin`select status, withdrawn from invoices where import_id = ${id} union all select status, withdrawn from credit_debit_notes where import_id = ${id}`).every((r) => r.status === "cancelled" && r.withdrawn)).toBe(true);
    expect((await admin`select 1 from serial_numbers where document_id = ${a.id}`).length).toBe(0);
    const g1 = await run((sql) => loadGstr1(sql, { gstinId: g, gstin: gNo, state: "33", start: first, end }));
    expect(g1.series.some((s) => s.from.startsWith("UN"))).toBe(false);
    await undo(await bring("sales", list));
    await expect(undo(id)).rejects.toThrow(/in force/);
  });
  it("a payment recorded later, or a filed return, stops the undoing", async () => {
    const [id, no] = await registration(), batch = await bring("sales", [sale({ Number: "PF/1", "Still unpaid": "300", "Our GSTIN": no })]), a = await doc("PF/1", id);
    await as(u.accountant, (sql) => sql`select app.record_payment(${randomUUID()}, ${id}, ${cust}, ${today}, 300, 0, 'bank', '', '', ${sql.json([{ invoice_id: a.id, amount: "300" }])}, null)`);
    expect((await doc("PF/1", id)).balance).toBe(0);
    await expect(undo(batch)).rejects.toThrow(/payment/);
    const filedBatch = await bring("sales", [sale({ Number: "PF/2", "Our GSTIN": no })]);
    await as(u.founder, (sql) => sql`select app.ensure_filings()`);
    const [f] = await admin`select id from gst_filings where gstin_id = ${id} and return_type = 'gstr1' and period_start = ${first}`;
    await as(u.accountant, (sql) => sql`select app.file_return(${f.id}, 'AA330112345678X', ${today}, null, '', ${sql.json({})}, '{}')`);
    await expect(undo(filedBatch)).rejects.toThrow(/filed/);
    await expect(bring("sales", [sale({ Number: "PF/3", "Our GSTIN": no })])).rejects.toThrow(/has been filed/);
  });
});

describe("old vendor bills", () => {
  it("are approved with their credit in their own month and what is still owed", async () => {
    const id = await bring("bills", [bill(), bill({ "Bill number": "VB-1", "Taxable value": "100", "GST rate": "5", CGST: "2.5", SGST: "2.5", "Input credit": "blocked", "Bill total": "", "Still unpaid": "" })].map((b, i) => (i ? b : { ...b, "Bill total": "695", "Still unpaid": "100" })).concat([
      bill({ Type: "Credit note", "Bill number": "VC-1", "Bill corrected": "vb 1", Date: day(6), "Taxable value": "50", CGST: "4.5", SGST: "4.5", "Bill total": "59", "Still unpaid": "" })]));
    const [b] = await admin`select b.*, x.balance::float8 as balance, (select array_agg(credit order by position) from purchase_bill_lines where document_id = b.id) as credit from purchase_bills b join bill_balances x on x.id = b.id where b.import_id = ${id}`;
    expect([b.status, b.total, b.balance, b.settled_before, b.credit, b.tax_period.toISOString().slice(0, 7)]).toEqual(["approved", "695.00", 100, "536.00", ["eligible", "blocked"], first.slice(0, 7)]);
    expect(await why("bills", [bill()])).toMatch(/already in the app/);
    expect(await why("bills", [bill({ "Bill number": "V9", CGST: "", SGST: "", IGST: "80" })])).toMatch(/does not fit/);
    for (const who of ["sales", "store", "ca"] as const) await expect(undo(id, u[who])).rejects.toThrow(/Not allowed/);
    await undo(id);
    expect((await admin`select distinct status from purchase_bills where import_id = ${id}`).map((r) => r.status)).toEqual(["cancelled"]);
    await undo(await bring("bills", [bill()]));
  });
});

describe("who may do it, and the comparison", () => {
  it("no other role can call the functions, and nobody can use another person's upload", async () => {
    const [b] = await as(u.accountant, (sql) => sql`insert into import_batches (kind, file_name, rows, errors) values ('sales', 'x', '[]', '[]') returning id`);
    for (const who of ["sales", "store", "ca"] as const) {
      await expect(as(u[who], (sql) => sql`select app.import_sale(${b.id}, '{}', '[]')`)).rejects.toThrow(/Not allowed/);
      await expect(as(u[who], (sql) => sql`select app.finish_import(${b.id}, 1)`)).rejects.toThrow(/Not allowed/);
      await expect(as(u[who], (sql) => sql`select app.approve_imported_bill(${b.id}, ${randomUUID()}, 0)`)).rejects.toThrow(/Not allowed/);
      expect((await as(u[who], (sql) => sql`select 1 from import_batches`)).length).toBe(0);
    }
    await expect(as(u.founder, (sql) => sql`select app.import_sale(${b.id}, '{}', '[]')`)).rejects.toThrow(/not found/);
    await expect(as(u.founder, (sql) => sql`insert into invoices (import_id) values (${b.id})`)).rejects.toThrow(/permission denied/);
  });
  it("shows where the app and the filed return differ", async () => {
    const [id, no] = await registration();
    await bring("sales", [sale({ Number: "CP/1", "Our GSTIN": no })]);
    const at = async () => (await run((sql) => loadComparison(sql))).find((r) => r.gstinId === id && r.start === first)!;
    expect(await at()).toMatchObject({ count: 1, filed: null, differs: false, over: true });
    const save = (taxable: string, who = u.accountant) => as(who, (sql) => sql`insert into filed_totals (gstin_id, period_start, period_end, taxable, igst, cgst, sgst) values (${id}, ${first}, ${end}, ${taxable}, 0, 90, 90) on conflict (gstin_id, period_start, period_end) do update set taxable = excluded.taxable`);
    await save("1500"); expect(await at()).toMatchObject({ differs: true, gap: { taxable: "-500.00" } });
    await save("1000"); expect((await at()).differs).toBe(false);
    for (const who of ["sales", "store", "ca"] as const) await expect(save("1", u[who])).rejects.toThrow();
    expect((await as(u.store, (sql) => sql`select 1 from filed_totals`)).length).toBe(0);
  });
});
