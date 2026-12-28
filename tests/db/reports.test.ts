import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonths, lastDay } from "@/lib/gst/types";
import { addDays } from "@/lib/reports/period";
import { REPORTS, reportFor, type ReportName } from "@/lib/reports/types";
import { D, toAmount } from "@/lib/tax/money";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import type { Sql } from "@/server/db";
import { loadGstr1 } from "@/server/gst/load";
import { prepare } from "@/server/masters/import";
import { contextFrom } from "@/server/reports/context";
import { loadDashboard } from "@/server/reports/dashboard";
import { allTables } from "@/server/reports/export";
import { loadReport } from "@/server/reports/load";
import { searchAll } from "@/server/reports/search";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

type Row = Record<string, string>;
const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"], u = {} as Record<Role, TestUser>;
const letters = () => [...randomUUID().replace(/\D/g, "").padEnd(5, "7").slice(-5)].map((d) => "KLMNPQRSTU"[Number(d)]).join("");
const gstin = () => { const b = `33${letters()}1234K1Z`; return b + gstinCheckDigit(b); };
// Dates and amounts as text, like the real server.
const plain = postgres(`postgres://app_server:local-only@${process.env.TEST_DB_HOST ?? "127.0.0.1:54322"}/postgres`, { max: 3, types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } } });
const read = <T>(fn: (sql: Sql) => Promise<T>, who = u.founder): Promise<T> => plain.begin(async (sql) => {
  await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: who.id, session_id: who.sessionId, aal: who.aal })}, true)`;
  await sql`set local role app_user`;
  return fn(sql as unknown as Sql);
}) as Promise<T>;
const report = (name: ReportName, q: Record<string, string> = {}, who = u.founder) => read(async (sql) => loadReport(sql, name, await contextFrom(sql, q, name)), who);
/** Follows a link from the Home page the way the report page does. */
const follow = (href: string) => { const x = new URL(href, "http://x"); return report(x.pathname.split("/")[2] as ReportName, Object.fromEntries(x.searchParams)); };

let today = "", g = "", gNo = "", cust = "", custB = "", bill = "", other = "", otherB = "", vendor = "", item = "", code = "", project = "";
beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  today = (await admin`select app.today()::text as d`)[0].d; gNo = gstin();
  await as(u.founder, async (sql) => {
    await sql`update company set turnover_band = 'upto_5cr'`;
    const party = async (t: "customers" | "vendors", opening = 0) => {
      const [c] = await sql`insert into ${sql(t)} (name, registration, gstin, credit_days, opening_balance, opening_date) values (${`Party ${letters()}`}, 'registered', ${gstin()}, 0, ${opening}, ${opening ? addDays(today, -200) : null}) returning id`;
      const [a] = await sql`insert into addresses ${sql({ [t === "customers" ? "customer_id" : "vendor_id"]: c.id, kind: "billing", line1: "x", city: "Town", state_code: "33", pincode: "600001" })} returning id`;
      return [c.id, a.id] as string[];
    };
    [cust, custB] = await party("customers", 500); [other, otherB] = await party("customers"); [vendor] = await party("vendors", 700); bill = custB;
  });
  g = await registration(gNo);
  [item, code] = await newItem({ track_stock: true, purchase_price: 40 });
  project = await newProject(cust);
});
afterAll(async () => { await Promise.all([admin.end(), server.end(), plain.end()]); });

const registration = async (no: string) => (await as(u.founder, (sql) => sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${no}, 'x', 'Chennai', '600001', 'monthly') returning id`))[0].id as string;
const newItem = (o: Record<string, unknown> = {}) => as(u.founder, async (sql) => { const c = `P${randomUUID().slice(0, 8)}`.toUpperCase(); const [i] = await sql`insert into items ${sql({ code: c, name: `Item ${c}`, kind: "goods", hsn: "8504", unit: "NOS", tax_category_id: (await sql`select id from tax_categories where code = 'gst_18'`)[0].id, ...o } as Row)} returning id`; return [i.id, c] as string[]; });
const newProject = (c: string, name = `Site ${randomUUID().slice(0, 8)}`, who = u.sales) => as(who, async (sql) => (await sql`insert into projects (name, customer_id) values (${name}, ${c}) returning id`)[0].id as string);
type Opts = { date?: string; amount?: number; quantity?: number; project?: string | null; customer?: string; type?: string; invoice?: string; item?: string; due?: string; issue?: boolean };
async function sale(o: Opts = {}) {
  const type = o.type ?? "tax_invoice", note = type.endsWith("note"), t = o.amount ?? 1000, half = t * 0.09, c = o.customer ?? cust, a = c === cust ? bill : otherB, date = o.date ?? today;
  const [table, lines] = note ? ["credit_debit_notes", "credit_debit_note_lines"] : ["invoices", "invoice_lines"], qty = o.quantity ?? 1;
  const d = await as(u.founder, async (sql) => {
    const [d] = await sql`insert into ${sql(table)} ${sql({ document_type: type, gstin_id: g, customer_id: c, billing_address_id: a, document_date: date, supply: "domestic", place_of_supply: "33", taxable: t, cgst: half, sgst: half, igst: 0, total: t + 2 * half, ...(note ? { invoice_id: o.invoice, reason: "return" } : { due_date: o.due ?? date, project_id: o.project ?? null }) } as unknown as Row)} returning id, updated_at::text as v`;
    const part = { nature: "goods", hsn: "8504", taxable: t.toFixed(2), rate: "18", cgst: half.toFixed(2), sgst: half.toFixed(2), igst: "0.00" };
    await sql`insert into ${sql(lines)} (document_id, position, item_id, name, kind, hsn, unit, tax_category_id, quantity, unit_price, gross, discount, invoice_discount, freight, taxable, tax, serials, parts)
      select ${d.id}, 1, id, name, kind, hsn, unit, tax_category_id, ${qty}, ${t / qty}, ${t}, 0, 0, 0, ${t}, ${2 * half}, '{}', ${sql.json([part])} from items where id = ${o.item ?? item}`;
    return d;
  });
  if (o.issue !== false) await as(u.founder, (sql) => sql`select app.issue_document(${type}, ${d.id}, ${d.v})`);
  return d.id as string;
}
async function purchase(o: { date?: string; amount: number; quantity?: number; project?: string | null; credit?: string; item?: string; number?: string; due?: string }) {
  const t = o.amount, half = t * 0.09, date = o.date ?? today;
  const d = await as(u.founder, async (sql) => {
    const [d] = await sql`insert into purchase_bills ${sql({ document_type: "bill", gstin_id: g, vendor_id: vendor, bill_number: o.number ?? randomUUID().slice(0, 16), bill_date: date, received_on: date, due_date: o.due ?? date, interstate: false, taxable: t, cgst: half, sgst: half, igst: 0, total: t + 2 * half, project_id: o.project ?? null } as unknown as Row)} returning id, updated_at::text as v`;
    await sql`insert into purchase_bill_lines ${sql({ document_id: d.id, position: 1, item_id: o.item ?? item, name: "Thing", hsn: "8504", unit: "NOS", quantity: o.quantity ?? 1, unit_price: t / (o.quantity ?? 1), rate: 18, taxable: t, cgst: half, sgst: half, igst: 0, credit: o.credit ?? "eligible" } as unknown as Row)}`;
    return d;
  });
  await as(u.founder, (sql) => sql`select app.approve_bill(${d.id}, ${d.v}, '')`);
  return d.id as string;
}
const stock = (id: string, q: number, reason = "opening") => as(u.store, (sql) => sql`select app.adjust_stock(${id}, ${today}, ${q}, ${reason}, 'test', '{}')`);
const figures = async (p: string) => (await admin`select sold::float8, bought::float8, spent::float8, from_stock::float8, profit::float8 from project_figures where id = ${p}`)[0];

describe("who may do what", () => {
  it("store and CA cannot add projects or stages; sales cannot touch purchases", async () => {
    for (const r of ["store", "ca"] as const) {
      await expect(newProject(cust, `No ${r}`, u[r])).rejects.toThrow(/row-level security/);
      await expect(as(u[r], (sql) => sql`insert into project_milestones (project_id, position, name, amount) values (${project}, 9, 'x', 5)`)).rejects.toThrow(/row-level security/);
    }
    const inv = await sale({ issue: false }), b = await purchase({ amount: 10 });
    for (const [r, t, id] of [["store", "invoices", inv], ["ca", "invoices", inv], ["sales", "purchase_bills", b], ["store", "purchase_bills", b], ["ca", "expenses", b]] as const)
      await expect(as(u[r], (sql) => sql`select app.set_project(${t}, ${id}, ${project})`)).rejects.toThrow(/Not allowed/);
    await expect(as(u.founder, (sql) => sql`select app.set_project('company', ${inv}, ${project})`)).rejects.toThrow(/Not allowed/);
    // Contract amounts are for the office and sales, purchases and profit for the office only.
    await as(u.sales, (sql) => sql`insert into project_milestones (project_id, position, name, amount) values (${project}, 1, 'Advance', 100)`);
    expect((await as(u.store, (sql) => sql`select * from project_milestones`)).length).toBe(0);
    for (const v of ["purchase_entries", "stock_purchases"]) for (const r of ["sales", "store"] as const) expect((await as(u[r], (sql) => sql`select * from ${sql(v)}`)).length).toBe(0);
    expect((await as(u.store, (sql) => sql`select * from sales_entries`)).length).toBe(0);
    // Nobody signed in without the second step sees anything.
    expect((await as({ ...u.founder, aal: "aal1" }, (sql) => sql`select * from projects`)).length).toBe(0);
  });
  it("downloads: sales may record a report, only the founder the full copy, and the founder is told", async () => {
    const rec = (r: Role, kind: string) => as(u[r], (sql) => sql`select app.record_export(${kind}, 'Test', null, null)`);
    await expect(rec("store", "report")).rejects.toThrow(/Not allowed/);
    await expect(rec("sales", "ca_pack")).rejects.toThrow(/Not allowed/);
    for (const r of ["accountant", "sales", "ca"] as const) await expect(rec(r, "full_export")).rejects.toThrow(/Not allowed/);
    await rec("sales", "report"); await rec("sales", "report"); await rec("founder", "full_export");
    const told = await admin`select title from notifications where user_id = ${u.founder.id} and kind = 'bulk_export' order by title`;
    expect(told.filter((n) => n.title === "Test sales downloaded reports").length).toBe(1);
    expect(told.map((n) => n.title)).toContain("Test founder downloaded the full copy of all data");
  });
  it("the full copy has every table, and text cannot run as a formula", async () => {
    await admin.begin((sql) => sql`insert into expenses (request_id, spent_on, category, paid_to, amount, mode, description) values (${randomUUID()}, ${today}, 'other', '=cmd()', 12.5, 'cash', 'two, "words"')`);
    const parts = await read((sql) => allTables(sql)), names = parts.map((p) => p.name);
    const tables = (await admin`select tablename from pg_tables where schemaname = 'public'`).map((t) => `tables/${t.tablename}.csv`);
    expect(names.slice(1).sort()).toEqual(tables.sort());
    const text = String(await parts.find((p) => p.name === "tables/expenses.csv")!.body());
    expect(text).toContain("'=cmd()"); expect(text).toContain('"two, ""words"""'); expect(text).toContain("12.50");
  });
  it("search shows each role only what it may open", async () => {
    const name = (await admin`select name from customers where id = ${cust}`)[0].name, vname = (await admin`select name from vendors where id = ${vendor}`)[0].name;
    const groups = async (q: string, r: Role) => (await read((sql) => searchAll(sql, q, r), u[r])).map((h) => h.name);
    await sale();
    expect(await groups(name, "founder")).toEqual(expect.arrayContaining(["Sales documents", "Projects", "Customers"]));
    expect(await groups(name, "store")).not.toContain("Sales documents");
    expect(await groups(vname, "founder")).toEqual(expect.arrayContaining(["Vendors", "Vendor bills"]));
    expect(await groups(vname, "sales")).toEqual([]);
    expect(await groups(code, "store")).toEqual(["Items"]);
    expect(await groups("%_%", "founder")).toEqual([]);
  });
});

describe("projects", () => {
  it("an issued invoice can change its project and nothing else, and only to the same customer's project", async () => {
    const id = await sale(), theirs = await newProject(other);
    await as(u.sales, (sql) => sql`select app.set_project('invoices', ${id}, ${project})`);
    await expect(as(u.sales, (sql) => sql`select app.set_project('invoices', ${id}, ${theirs})`)).rejects.toThrow(/another customer/);
    // Straight at the table, an issued document is out of reach for everyone, and even the owner of the database is stopped.
    expect((await as(u.founder, (sql) => sql`update invoices set project_id = null, notes = 'x' where id = ${id}`)).count).toBe(0);
    await expect(admin`update invoices set project_id = null, notes = 'x' where id = ${id}`).rejects.toThrow(/cannot be changed/);
    await expect(as(u.sales, (sql) => sql`update projects set customer_id = ${other}, site_address_id = null where id = ${project}`)).rejects.toThrow(/customer cannot change/);
    await expect(as(u.sales, (sql) => sql`update projects set site_address_id = ${otherB} where id = ${project}`)).rejects.toThrow(/customer's addresses/);
    await as(u.sales, (sql) => sql`select app.set_project('invoices', ${id}, null)`);
  });
  it("a billed stage stays as it is until its invoice is cancelled", async () => {
    const p = await newProject(cust), id = await sale({ project: p }), stray = await sale();
    const [m] = await as(u.sales, (sql) => sql`insert into project_milestones (project_id, position, name, amount) values (${p}, 1, 'Delivery', 1000) returning id`);
    const link = (inv: string) => as(u.sales, (sql) => sql`update project_milestones set invoice_id = ${inv} where id = ${m.id}`);
    await expect(link(stray)).rejects.toThrow(/does not belong/);
    await link(id);
    await expect(as(u.founder, (sql) => sql`update project_milestones set amount = 5 where id = ${m.id}`)).rejects.toThrow(/has an invoice/);
    await expect(as(u.founder, (sql) => sql`delete from project_milestones where id = ${m.id}`)).rejects.toThrow(/has an invoice/);
    await expect(as(u.founder, (sql) => sql`select app.set_project('invoices', ${id}, null)`)).rejects.toThrow(/stays with that project/);
    await as(u.founder, (sql) => sql`select app.cancel_document('tax_invoice', ${id}, 'wrong')`);
    await as(u.sales, (sql) => sql`delete from project_milestones where id = ${m.id}`);
  });
  it("profit is sales less bills, expenses and goods from general stock", async () => {
    const p = await newProject(cust), [i] = await newItem({ track_stock: true, purchase_price: 70 });
    await stock(i, 10);
    await purchase({ item: i, amount: 300, quantity: 3 }); // general stock: average price 100
    await purchase({ item: i, amount: 200, quantity: 2, project: p, credit: "blocked" }); // 236 with the GST that cannot be claimed
    const inv = await sale({ item: i, amount: 5000, quantity: 5, project: p });
    await admin.begin((sql) => sql`insert into expenses (request_id, spent_on, category, paid_to, amount, mode, project_id) values (${randomUUID()}, ${today}, 'travel', 'Cab', 150, 'cash', ${p})`);
    // Average over both bills: (300 + 236) / 5 = 107.20; three pieces came from general stock.
    expect(await figures(p)).toEqual({ sold: 5000, bought: 236, spent: 150, from_stock: 321.6, profit: 4292.4 });
    await sale({ type: "credit_note", invoice: inv, item: i, amount: 1000, quantity: 1 });
    expect(await figures(p)).toMatchObject({ sold: 4000, profit: 4000 - 236 - 150 - Number((await figures(p)).from_stock) });
    const row = (await report("projects")).rows.find((r) => r.href === `/projects/${p}`)!;
    expect(row.cells[7]).toBe(toAmount(new D((await figures(p)).profit)));
  });
});

describe("stock", () => {
  it("what is left is valued at the latest bills, then at the item's own price", async () => {
    const [i] = await newItem({ track_stock: true, purchase_price: 5 });
    await stock(i, 10);
    await purchase({ item: i, amount: 40, quantity: 4, date: addDays(today, -20) }); await purchase({ item: i, amount: 90, quantity: 3, date: addDays(today, -10) });
    const value = async (d = today) => (await as(u.ca, (sql) => sql`select quantity::float8 as q, value::float8 as v, unpriced from app.stock_value(${d}) where item_id = ${i}`))[0];
    expect(await value()).toEqual({ q: 10, v: 90 + 40 + 3 * 5, unpriced: false });
    await stock(i, -5, "adjustment");
    expect(await value()).toEqual({ q: 5, v: 90 + 2 * 10, unpriced: false });
    expect((await value(addDays(today, -1))).q).toBe(0);
    const [free] = await newItem({ track_stock: true }); await stock(free, 2);
    expect((await as(u.ca, (sql) => sql`select unpriced from app.stock_value(${today}) where item_id = ${free}`))[0].unpriced).toBe(true);
  });
  it("one alert for each time an item falls low, not one for each visit", async () => {
    const [i] = await newItem({ track_stock: true, low_stock_level: 5 });
    const alerts = async () => { await as(u.store, (sql) => sql`select app.send_stock_alerts()`); return (await admin`select count(*)::int as n from notifications where user_id = ${u.store.id} and href = ${`/stock/${i}`}`)[0].n; };
    await stock(i, 20); expect(await alerts()).toBe(0);
    await stock(i, -16, "adjustment"); expect(await alerts()).toBe(1);
    await stock(i, -1, "adjustment"); expect(await alerts()).toBe(1);
    await stock(i, 20, "adjustment"); expect(await alerts()).toBe(1);
    await stock(i, -20, "adjustment"); expect(await alerts()).toBe(2);
  });
  it("opening stock from Excel is checked row by row", async () => {
    const [, a] = await newItem({ track_stock: true }), [, s] = await newItem({ track_stock: true, track_serials: true }), [, no] = await newItem();
    const row = (line: number, Code: string, Quantity: string, d: string, serials = "") => ({ line, cells: { Code, Quantity, Date: d, "Serial numbers": serials } }), day = today.split("-").reverse().join("-");
    const rows = [row(2, a.toLowerCase(), "12.5", day), row(3, s, "2", day, "sn1, sn2"), row(4, no, "1", day), row(5, "NOPE", "1", day), row(6, a, "0", "31-02-2026"), row(7, s, "2", day, "SN1")];
    await read(async (sql) => {
      const { ready, errors } = await prepare(sql, "stock", rows);
      expect(ready.map((r) => r.line)).toEqual([2, 3]);
      expect(errors.map((e) => e.line)).toEqual([4, 5, 6, 7]);
      expect(errors[2].problems.join()).toMatch(/Quantity.*Date/);
      for (const r of ready) await r.save(sql, "");
    }, u.accountant);
    expect((await admin`select h.quantity::float8 as q from stock_on_hand h join items i on i.id = h.item_id where i.code in (${a}, ${s}) order by 1`).map((r) => r.q)).toEqual([2, 12.5]);
    expect((await read((sql) => prepare(sql, "stock", [rows[0]]))).errors[0].problems.join()).toMatch(/entered already/);
  });
});

describe("every figure on the Home page opens records that add up to it", () => {
  it("sales, money owed, GST and the reports they open agree, and equal GSTR-1", async () => {
    g = await registration(gNo = gstin()); // one of its own, because numbers must follow the dates
    const back = lastDay(addMonths(today, -1)), old = addDays(today, -45);
    await sale({ amount: 1500, date: old, due: old, customer: other }); await sale({ amount: 700, date: back, due: back }); const a = await sale({ amount: 4000 }); await sale({ type: "credit_note", invoice: a, amount: 500 });
    await purchase({ amount: 900, due: addDays(today, 3) }); await purchase({ amount: 300, date: old });
    await as(u.accountant, (sql) => sql`select app.record_payment(${randomUUID()}, ${g}, ${other}, ${today}, 1000, 0, 'bank', 'UTR1', '', '[]', null)`);
    for (const q of [{}, { gstin: g }, { period: `y${Number(today.slice(5, 7)) > 3 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}` }] as Record<string, string>[]) {
      const { c, d } = await read(async (sql) => { const c = await contextFrom(sql, q); return { c, d: await loadDashboard(sql, c, "founder") }; });
      const last = async (href: string) => { const r = await follow(href); return r.totals?.at(-1) ?? "0.00"; };
      const sales = await follow(`/reports/sales?${d.q}`);
      expect(sales.totals![6]).toBe(d.sales!.amount);
      expect(await last(`/reports/receivables?${d.g}`)).toBe(d.receivable!.total); expect(await last(`/reports/payables?${d.g}`)).toBe(d.payable!.total);
      for (const i of [0, 1, 2, 3, 4]) { expect(await last(`/reports/open-invoices?late=${i}&${d.g}`)).toBe(d.receivable!.buckets[i]); expect(await last(`/reports/open-bills?late=${i}&${d.g}`)).toBe(d.payable!.buckets[i]); }
      expect(await last(`/reports/open-bills?late=week&${d.g}`)).toBe(d.payable!.week);
      expect(await last(`/reports/gst?${d.q}`)).toBe(toAmount(new D(d.gst!.output).minus(d.gst!.credit)));
      expect((await follow(`/reports/tax?${d.q}`)).totals!.at(-1)).toBe(toAmount(new D(d.gst!.output).minus(d.gst!.credit)));
      expect(await last(`/reports/credit-risk?${d.g}`)).toBe(d.risk!.total);
      const chart = await follow(`/reports/collected?from=${d.chart!.from}&to=${d.chart!.to}&${d.g}`), sum = (k: "invoiced" | "collected") => toAmount(d.chart!.months.reduce((x, m) => x.plus(m[k]), new D(0)));
      expect(chart.totals!.slice(1)).toEqual([sum("invoiced"), sum("collected")]);
      expect((await follow(`/reports/customers?${d.q}`)).totals!.slice(2)).toEqual([sales.totals![6], sales.totals!.at(-1)]);
      expect((await follow(`/reports/items?${d.q}`)).totals!.at(-1)).toBe(sales.totals![6]);
      if (q.gstin) {
        // The register, the return and the HSN summary are three separate routes to one total.
        const r1 = await read((sql) => loadGstr1(sql, { gstinId: g, gstin: gNo, state: "33", start: c.span.from, end: c.span.to })), hsn = await follow(`/reports/hsn?${d.q}`);
        expect(toAmount([...r1.hsn.b2b, ...r1.hsn.b2c].reduce((x, h) => x.plus(h.taxable), new D(0)))).toBe(sales.totals![6]);
        expect(hsn.totals!.slice(6)).toEqual(sales.totals!.slice(6, 10));
      }
    }
  }, 60_000); // works through every GSTIN that the other tests left behind
  it("a statement closes at what the ageing report says, with opening balance and unused money", async () => {
    await as(u.accountant, (sql) => sql`select app.record_payment(${randomUUID()}, ${g}, ${cust}, ${today}, 250, 10, 'bank', 'UTR2', '', '[]', null)`);
    for (const [list, name, id] of [["receivables", "customer-statement", cust], ["receivables", "customer-statement", other], ["payables", "vendor-statement", vendor]] as const) {
      const row = (await report(list)).rows.find((r) => r.href!.endsWith(id))!, s = await report(name, { party: id });
      expect(s.totals!.at(-1)).toBe(row.cells.at(-1));
      expect(s.rows.at(-1)!.cells[5]).toBe(s.totals!.at(-1));
    }
    // Cutting the period never loses anything: the earlier part is brought forward.
    const whole = await report("customer-statement", { party: cust, from: "2020-01-01", to: today }), day = await report("customer-statement", { party: cust, from: today, to: today });
    expect(day.totals!.at(-1)).toBe(whole.totals!.at(-1)); expect(whole.rows[0].cells[5]).toBe("0.00"); expect(whole.rows[1].cells[1]).toBe("Balance from before this app");
  });
  it("credit counts as at risk only when that month's GSTR-2B is in", async () => {
    const day = lastDay(addMonths(today, -1)), id = await purchase({ amount: 2000, date: day }), no = (await admin`select bill_number from purchase_bills where id = ${id}`)[0].bill_number;
    const has = async () => { const r = await report("credit-risk", { gstin: g }); return { row: r.rows.find((x) => x.cells[0] === no), note: r.notes.join(" ") }; };
    expect((await has()).row).toBeUndefined(); expect((await has()).note).toMatch(/Not checked yet/);
    await as(u.accountant, (sql) => sql`select app.import_2b(${g}, ${addMonths(today, -1)}, null, 'f.json', ${"1".repeat(64)}, '[]'::jsonb)`);
    expect((await has()).row!.cells.slice(3)).toEqual(["Missing in GSTR-2B", "360.00", "360.00"]);
  });
  it("lookalike bills are listed; the same number is refused by the database", async () => {
    await purchase({ amount: 777, number: "DUP-1" }); await purchase({ amount: 777, number: "DUP-01X", date: addDays(today, -2) });
    const r = await report("duplicates");
    expect(r.rows.some((x) => [x.cells[0], x.cells[3]].sort().join() === "DUP-01X,DUP-1")).toBe(true);
    await expect(purchase({ amount: 778, number: "dup 1" })).rejects.toThrow(/unique|already/i);
  });
  it("every role's Home page and every allowed report load", async () => {
    for (const r of roles) {
      await read(async (sql) => { const d = await loadDashboard(sql, await contextFrom(sql, {}), r); expect(d.sales === null).toBe(r === "store"); expect(d.payable === null).toBe(r === "sales" || r === "store"); }, u[r]);
      for (const n of Object.keys(REPORTS) as ReportName[]) if (reportFor(n, r)) { const x = await report(n, { party: n.startsWith("vendor") ? vendor : cust }, u[r]); for (const row of x.rows) expect(row.cells.length).toBe(x.columns.length); }
    }
  }, 60_000);
});
