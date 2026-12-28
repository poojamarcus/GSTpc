import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

type Q = Parameters<Parameters<typeof as>[1]>[0];
const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"];
const u = {} as Record<Role, TestUser>;
let g = "", cust = "", bill = "", other = "", otherBill = "", goods = "", serial = "", service = "";
let today = "";
const gstin = () => {
  const letters = [...randomUUID().replace(/\D/g, "").padEnd(5, "7").slice(-5)].map((d) => "KLMNPQRSTU"[Number(d)]).join("");
  const b = `33${letters}1234K1Z`;
  return b + gstinCheckDigit(b);
};

beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  today = (await admin`select app.today()::text as d`)[0].d;
  await as(u.founder, async (sql) => {
    [{ id: g }] = await sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin()}, 'x', 'Chennai', '600001', 'monthly') returning id`;
    const party = async (name: string) => {
      const [c] = await sql`insert into customers (name, registration) values (${name}, 'unregistered') returning id`;
      const [a] = await sql`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', 'x', 'Chennai', '33', '600001') returning id`;
      return [c.id, a.id] as string[];
    };
    [cust, bill] = await party("Buyer");
    [other, otherBill] = await party("Someone else");
    const item = async (kind: string, hsn: string, stock: boolean, serials: boolean) => (await sql`insert into items (code, name, kind, hsn, unit, tax_category_id, track_stock, track_serials, warranty_months)
      select ${`S${randomUUID().slice(0, 8)}`.toUpperCase()}, ${`Item ${hsn}`}, ${kind}, ${hsn}, 'NOS', id, ${stock}, ${serials}, 12 from tax_categories where code = 'gst_18' returning id`)[0].id as string;
    goods = await item("goods", "8504", true, false);
    serial = await item("goods", "8507", true, true);
    service = await item("service", "9987", false, false);
  });
});
afterAll(async () => { await Promise.all([admin.end(), server.end()]); });

type Opts = { type?: string; item?: string; qty?: number; date?: string; serials?: string[]; extra?: Record<string, unknown>; tax?: number; customer?: string; billing?: string };
/** A draft of `qty` x 100 at 18%. */
async function draft(sql: Q, o: Opts = {}) {
  const type = o.type ?? "tax_invoice";
  const table = { quotation: "quotations", proforma: "quotations", delivery_challan: "delivery_challans", credit_note: "credit_debit_notes", debit_note: "credit_debit_notes" }[type] ?? "invoices";
  const lines = { quotations: "quotation_lines", delivery_challans: "delivery_challan_lines", invoices: "invoice_lines", credit_debit_notes: "credit_debit_note_lines" }[table]!;
  const qty = o.qty ?? 1, taxable = qty * 100, half = o.tax ?? qty * 9;
  const [d] = await sql`insert into ${sql(table)} ${sql({ document_type: type, gstin_id: g, customer_id: o.customer ?? cust, document_date: o.date ?? today, billing_address_id: o.billing ?? bill,
    supply: "domestic", place_of_supply: "33", taxable, cgst: half, sgst: half, total: taxable + 2 * half, ...o.extra } as unknown as Record<string, string>)} returning id, updated_at::text as v`;
  const item = o.item ?? service;
  await sql`insert into ${sql(lines)} (document_id, position, item_id, name, kind, hsn, unit, tax_category_id, quantity, unit_price, gross, discount, invoice_discount, freight, taxable, tax, serials, parts)
    select ${d.id}, 1, id, name, kind, hsn, unit, tax_category_id, ${qty}, 100, ${taxable}, 0, 0, 0, ${taxable}, ${2 * half}, ${o.serials ?? []},
      ${sql.json([{ nature: "goods", hsn: "8504", taxable: `${taxable}.00`, rate: "18", cgst: `${half}.00`, sgst: `${half}.00`, igst: "0.00" }])} from items where id = ${item}`;
  return { id: d.id as string, v: d.v as string, type };
}
const issue = (who: TestUser, d: { id: string; v: string; type: string }) => as(who, (sql) => sql`select app.issue_document(${d.type}, ${d.id}, ${d.v}) as n`).then((r) => r[0].n as string);
const issued = async (o: Opts = {}, who = u.founder) => { const d = await as(who, (sql) => draft(sql, o)); return { ...d, n: await issue(who, d) }; };
const pay = (who: TestUser, amount: number, invoice: string | null, use = amount, request: string = randomUUID(), tds = 0) => as(who, (sql) => sql`select app.record_payment(${request}, ${g}, ${cust}, ${today}, ${amount}, ${tds}, 'bank', '', '',
  ${sql.json(invoice ? [{ invoice_id: invoice, amount: use }] : [])}, null) as id`).then((r) => r[0].id as string);
const cancel = (who: TestUser, d: { id: string; type: string }) => as(who, (sql) => sql`select app.cancel_document(${d.type}, ${d.id}, 'wrong entry')`);
const balance = (id: string) => as(u.founder, (sql) => sql`select balance from invoice_balances where id = ${id}`).then((r) => Number(r[0].balance));
const stock = (item: string) => as(u.founder, (sql) => sql`select quantity from stock_on_hand where item_id = ${item}`).then((r) => Number(r[0].quantity));

describe("who may do what", () => {
  it("each role can draft and issue only its own documents", async () => {
    const may: Record<string, Role[]> = { quotation: ["founder", "accountant", "sales"], tax_invoice: ["founder", "accountant", "sales"], delivery_challan: ["founder", "accountant", "store"], credit_note: ["founder", "accountant"] };
    const base = await issued({ qty: 5 });
    for (const [type, allowed] of Object.entries(may)) for (const r of roles) {
      const extra = type === "credit_note" ? { invoice_id: base.id, reason: "price_change" } : {};
      const mine = await as(u[r], (sql) => draft(sql, { type, extra })).then(() => true, (e) => { expect(e.code).toBe("42501"); return false; });
      expect(mine, `${r} drafts ${type}`).toBe(allowed.includes(r));
      const d = await as(u.founder, (sql) => draft(sql, { type, extra }));
      if (!allowed.includes(r)) await expect(issue(u[r], d), `${r} issues ${type}`).rejects.toThrow(/Not allowed/);
    }
  });
  it("store sees challans but no invoices, quotations, notes or payments", async () => {
    await issued({ type: "delivery_challan" });
    for (const t of ["invoices", "invoice_lines", "quotations", "credit_debit_notes", "payments_received", "payment_allocations", "invoice_balances"])
      expect((await as(u.store, (sql) => sql`select 1 from ${sql(t)}`)).length, t).toBe(0);
    expect((await as(u.store, (sql) => sql`select 1 from delivery_challans`)).length).toBeGreaterThan(0);
  });
  it("nobody can set a number, status or snapshot, record a payment or move stock directly", async () => {
    const d = await as(u.founder, (sql) => draft(sql));
    const refused = [(s: Q) => s`update invoices set number = 'X' where id = ${d.id}`, (s: Q) => s`update invoices set status = 'issued' where id = ${d.id}`, (s: Q) => s`update invoices set snapshot = '{}' where id = ${d.id}`,
      (s: Q) => s`insert into payment_allocations (payment_id, invoice_id, amount) values (${randomUUID()}, ${d.id}, 1)`, (s: Q) => s`insert into stock_movements (item_id, moved_on, quantity, reason) values (${goods}, ${today}, 1, 'adjustment')`,
      (s: Q) => s`update serial_numbers set status = 'in_stock'`, (s: Q) => s`select app.allocate_number(${g}, 'tax_invoice', ${today})`, (s: Q) => s`select app.post_stock('invoice_lines', 'tax_invoice', ${d.id}, ${cust}, ${today}, 1, 'sale')`,
      (s: Q) => s`select app.seller_snapshot(${g}, true)`];
    for (const [i, q] of refused.entries()) await expect(as(u.founder, q), String(i)).rejects.toThrow(/permission denied/);
  });
  it("sales, store and CA cannot record or cancel payments; sales cannot cancel an invoice", async () => {
    const inv = await issued();
    const p = await pay(u.founder, 10, inv.id);
    for (const r of ["sales", "store", "ca"] as Role[]) {
      await expect(pay(u[r], 10, inv.id)).rejects.toThrow(/Not allowed/);
      await expect(as(u[r], (sql) => sql`select app.allocate_payment(${p}, ${inv.id}, 1)`)).rejects.toThrow(/Not allowed/);
      await expect(as(u[r], (sql) => sql`select app.cancel_payment(${p}, 'because')`)).rejects.toThrow(/Not allowed/);
      await expect(cancel(u[r], inv)).rejects.toThrow(/Not allowed/);
    }
    for (const r of ["sales", "ca"] as Role[]) await expect(as(u[r], (sql) => sql`select app.adjust_stock(${goods}, ${today}, 1, 'adjustment', '', '{}')`)).rejects.toThrow(/Not allowed/);
  });
});

describe("issuing", () => {
  it("20 people issue at the same moment: 20 consecutive numbers", async () => {
    const ds = await as(u.founder, async (sql) => { const list = []; for (let i = 0; i < 20; i++) list.push(await draft(sql)); return list; });
    const people = [u.founder, u.accountant, u.sales];
    const got = (await Promise.all(ds.map((d, i) => issue(people[i % 3], d)))).map((n) => Number(n.split("/").at(-1))).sort((a, b) => a - b);
    expect(got).toEqual(Array.from({ length: 20 }, (_, i) => got[0] + i));
  });
  it("a refused invoice uses no number", async () => {
    const a = await issued();
    await expect(issued({ tax: 8 })).rejects.toThrow(/tax on .* is not right/);
    const b = await issued();
    expect(Number(b.n.split("/").at(-1))).toBe(Number(a.n.split("/").at(-1)) + 1);
  });
  it("one draft pressed twice is issued once, and a changed draft is refused", async () => {
    const d = await as(u.founder, (sql) => draft(sql));
    const r = await Promise.allSettled([issue(u.founder, d), issue(u.founder, d)]);
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
    const e = await as(u.founder, (sql) => draft(sql));
    await as(u.founder, (sql) => sql`update invoices set notes = 'changed' where id = ${e.id}`);
    await expect(issue(u.founder, e)).rejects.toThrow(/changed while you had it open/);
  });
  it("an issued invoice cannot be changed or deleted by anyone, even the database owner", async () => {
    const d = await issued();
    expect((await as(u.founder, (sql) => sql`update invoices set notes = 'x' where id = ${d.id}`)).count).toBe(0);
    expect((await as(u.founder, (sql) => sql`delete from invoices where id = ${d.id}`)).count).toBe(0);
    await expect(as(u.founder, (sql) => sql`delete from invoice_lines where document_id = ${d.id}`)).rejects.toThrow(/cannot be changed/);
    await expect(admin`update invoices set total = 1 where id = ${d.id}`).rejects.toThrow(/cannot be changed/);
    await expect(admin`update invoice_lines set quantity = 9 where document_id = ${d.id}`).rejects.toThrow(/cannot be changed/);
    await expect(admin`delete from invoices where id = ${d.id}`).rejects.toThrow(/cannot be deleted/);
  });
  it("later changes to the customer do not reach the issued invoice", async () => {
    const d = await issued({ customer: other, billing: otherBill });
    await as(u.founder, (sql) => sql`update customers set name = 'New name' where id = ${other}`);
    expect((await admin`select snapshot->'buyer'->>'name' as n from invoices where id = ${d.id}`)[0].n).toBe("Someone else");
  });
  it("refuses a future date, an earlier date than the last one, another customer's address and the wrong kind of GST", async () => {
    const day = async (n: number) => (await admin`select (app.today() + ${n}::int)::text as d`)[0].d as string;
    await expect(issued({ date: await day(1) })).rejects.toThrow(/future/);
    await expect(issued({ date: await day(-1) })).rejects.toThrow(/Numbers must follow the dates|later document/);
    await expect(issued({ billing: otherBill })).rejects.toThrow(/another customer/);
    await expect(issued({ extra: { place_of_supply: "29" } })).rejects.toThrow(/kind of GST/);
  });
  it("31 March and 1 April get different series", async () => {
    const [{ id: g2 }] = await as(u.founder, (sql) => sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin()}, 'x', 'Chennai', '600001', 'monthly') returning id`);
    expect((await issued({ date: "2026-03-31", extra: { gstin_id: g2 } })).n).toBe("INV/25-26/0001");
    expect((await issued({ date: "2026-04-01", extra: { gstin_id: g2 } })).n).toBe("INV/26-27/0001");
  });
});

describe("payments", () => {
  it("part payment, TDS, then full; never more than is due", async () => {
    const d = await issued({ qty: 10 }); // 1,180
    await pay(u.accountant, 500, d.id);
    expect(await balance(d.id)).toBe(680);
    await expect(pay(u.accountant, 700, d.id)).rejects.toThrow(/Only Rs 680.00 is due/);
    await pay(u.accountant, 660, d.id, 680, randomUUID(), 20);
    expect(await balance(d.id)).toBe(0);
  });
  it("the same form sent twice is saved once, also at the same moment", async () => {
    const d = await issued({ qty: 10 });
    const request = randomUUID();
    const ids = await Promise.all([1, 2, 3].map(() => pay(u.founder, 100, d.id, 100, request)));
    expect(new Set(ids).size).toBe(1);
    expect(await balance(d.id)).toBe(1080);
  });
  it("many payments at once cannot overpay an invoice", async () => {
    const d = await issued({ qty: 10 });
    const r = await Promise.allSettled(Array.from({ length: 8 }, () => pay(u.founder, 400, d.id)));
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(2);
    expect(await balance(d.id)).toBe(380);
  });
  it("an advance is used later, cancelling frees the invoice, and entries cannot be edited", async () => {
    const d = await issued({ qty: 1 });
    const p = await pay(u.founder, 200, null);
    await as(u.founder, (sql) => sql`select app.allocate_payment(${p}, ${d.id}, 118)`);
    const d2 = await issued({ qty: 1 });
    await expect(as(u.founder, (sql) => sql`select app.allocate_payment(${p}, ${d2.id}, 100)`)).rejects.toThrow(/Only Rs 82.00/);
    await expect(cancel(u.founder, d)).rejects.toThrow(/has a payment/);
    await as(u.founder, (sql) => sql`select app.cancel_payment(${p}, 'cheque bounced')`);
    expect(await balance(d.id)).toBe(118);
    await cancel(u.founder, d);
    await expect(admin`update payments_received set amount = 1 where id = ${p}`).rejects.toThrow(/cannot be changed/);
    await expect(admin`delete from payments_received where id = ${p}`).rejects.toThrow(/cannot be changed/);
  });
});

describe("notes and cancelling", () => {
  const note = (inv: string, qty: number, more: Record<string, unknown> = {}) => issued({ type: "credit_note", item: goods, qty, extra: { invoice_id: inv, reason: "return", return_to_stock: true, ...more } });
  it("credit notes reduce the balance, return stock and cannot exceed the invoice", async () => {
    const before = await stock(goods);
    const d = await issued({ item: goods, qty: 10 });
    expect(await stock(goods)).toBe(before - 10);
    await note(d.id, 4);
    expect(await stock(goods)).toBe(before - 6);
    expect(await balance(d.id)).toBe(708);
    await expect(note(d.id, 7)).rejects.toThrow(/more than was invoiced/);
    await expect(note(d.id, 7, { reason: "price_change", return_to_stock: false })).rejects.toThrow(/At most Rs 708.00/);
    await expect(cancel(u.founder, d)).rejects.toThrow(/credit or debit note/);
  });
  it("cancelling keeps the number, returns stock and alerts the founder", async () => {
    const before = await stock(goods);
    const d = await issued({ item: goods, qty: 3 });
    await cancel(u.accountant, d);
    expect(await stock(goods)).toBe(before);
    expect((await admin`select number, status from invoices where id = ${d.id}`)[0]).toEqual({ number: d.n, status: "cancelled" });
    expect((await as(u.founder, (sql) => sql`select 1 from notifications where kind = 'document_cancelled' and title like ${`%${d.n}%`}`)).length).toBe(1);
    await expect(cancel(u.accountant, d)).rejects.toThrow(/Only an issued/);
  });
});

describe("stock and serial numbers", () => {
  const s = () => `SN${randomUUID().slice(0, 8)}`.toUpperCase();
  it("a serial number is sold once, needs the right count, and comes back on return", async () => {
    const [a, b] = [s(), s()];
    await as(u.store, (sql) => sql`select app.adjust_stock(${serial}, ${today}, 2, 'opening', '', ${[a, b]})`);
    await expect(as(u.store, (sql) => sql`select app.adjust_stock(${serial}, ${today}, 1, 'opening', '', ${[s()]})`)).rejects.toThrow(/once/);
    await expect(issued({ item: serial, qty: 2, serials: [a] })).rejects.toThrow(/needs 2 serial/);
    const d = await issued({ item: serial, qty: 1, serials: [a] });
    await expect(issued({ item: serial, qty: 1, serials: [a] })).rejects.toThrow(/already left stock/);
    expect((await admin`select warranty_until is not null as w, customer_id from serial_numbers where serial = ${a}`)[0]).toEqual({ w: true, customer_id: cust });
    await issued({ type: "credit_note", item: serial, qty: 1, serials: [a], extra: { invoice_id: d.id, reason: "return", return_to_stock: true } });
    expect(await stock(serial)).toBe(2);
    await issued({ item: serial, qty: 1, serials: [a] });
  });
  it("two people cannot sell the same serial number at once", async () => {
    const x = s();
    const r = await Promise.allSettled([1, 2, 3].map(() => issued({ item: serial, qty: 1, serials: [x] })));
    expect(r.filter((v) => v.status === "fulfilled").length).toBe(1);
  });
  it("goods sent on a challan leave stock once", async () => {
    const before = await stock(goods);
    const c = await issued({ type: "delivery_challan", item: goods, qty: 2 }, u.store);
    const d = await issued({ item: goods, qty: 2, extra: { challan_id: c.id } });
    expect(await stock(goods)).toBe(before - 2);
    await expect(cancel(u.store, c)).rejects.toThrow(/invoice was made/);
    await expect(issued({ item: goods, qty: 2, extra: { challan_id: c.id } })).rejects.toThrow(/one_invoice_per_challan/);
    await cancel(u.founder, d);
    expect(await stock(goods)).toBe(before - 2);
    await cancel(u.store, c);
    expect(await stock(goods)).toBe(before);
  });
});
