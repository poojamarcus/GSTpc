import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

type Q = Parameters<Parameters<typeof as>[1]>[0];
type Row = Record<string, string>;
const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"];
const u = {} as Record<Role, TestUser>;
let g = "", vendor = "", farVendor = "", small = "", plainVendor = "", item = "", serialItem = "", today = "";
const gstin = (state: string) => {
  const b = `${state}${[...randomUUID().replace(/\D/g, "").padEnd(5, "7").slice(-5)].map((d) => "KLMNPQRSTU"[Number(d)]).join("")}1234K1Z`;
  return b + gstinCheckDigit(b);
};
const day = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  today = (await admin`select app.today()::text as d`)[0].d;
  await as(u.founder, async (sql) => {
    [{ id: g }] = await sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin("33")}, 'x', 'Chennai', '600001', 'monthly') returning id`;
    const party = async (registration: string, state: string, more: object = {}) => {
      const [v] = await sql`insert into vendors ${sql({ name: "Vendor", registration, gstin: registration === "registered" ? gstin(state) : null, ...more } as unknown as Row)} returning id`;
      await sql`insert into addresses (vendor_id, kind, line1, city, state_code, pincode) values (${v.id}, 'billing', 'x', 'Town', ${state}, '600001')`;
      return v.id as string;
    };
    vendor = await party("registered", "33");
    farVendor = await party("registered", "27");
    small = await party("registered", "33", { msme_status: "small", credit_days: 60 });
    plainVendor = await party("unregistered", "33");
    const goods = async (serials: boolean) => (await sql`insert into items (code, name, kind, hsn, unit, tax_category_id, track_stock, track_serials)
      select ${`P${randomUUID().slice(0, 8)}`.toUpperCase()}, 'Panel', 'goods', '8541', 'NOS', id, true, ${serials} from tax_categories where code = 'gst_18' returning id`)[0].id as string;
    item = await goods(false);
    serialItem = await goods(true);
  });
});
afterAll(async () => { await Promise.all([admin.end(), server.end()]); });

type Opts = { qty?: number; price?: number; vendor?: string; item?: string | null; name?: string; order?: string | null; receipt?: string | null; number?: string; date?: string; received?: string; rate?: number; extra?: object; line?: object; against?: string };
async function order(sql: Q, o: Opts = {}) {
  const qty = o.qty ?? 10, t = qty * (o.price ?? 100), half = (t * (o.rate ?? 18)) / 200;
  const [d] = await sql`insert into purchase_orders ${sql({ gstin_id: g, vendor_id: o.vendor ?? vendor, document_date: o.date ?? today, delivery_address: "Site", interstate: false, taxable: t, cgst: half, sgst: half, igst: 0, total: t + 2 * half, ...o.extra } as unknown as Row)} returning id, updated_at::text as v`;
  await sql`insert into purchase_order_lines ${sql({ document_id: d.id, position: 1, item_id: o.item === undefined ? item : o.item, name: o.name ?? "Panel", hsn: "8541", unit: "NOS", quantity: qty, unit_price: o.price ?? 100, rate: o.rate ?? 18, taxable: t, cgst: half, sgst: half, igst: 0 } as unknown as Row)}`;
  return { id: d.id as string, v: d.v as string };
}
const sent = async (o: Opts = {}) => { const d = await as(u.founder, (sql) => order(sql, o)); await as(u.founder, (sql) => sql`select app.send_order(${d.id}, ${d.v})`); return d.id; };
const receive = (who: TestUser, orderId: string | null, qty: number, o: { item?: string; serials?: string[]; request?: string; name?: string } = {}) => as(who, (sql) => sql`select app.receive_goods(${o.request ?? randomUUID()}, ${g}, ${vendor}, ${orderId}, ${today}, 'DC1', '', '',
  ${sql.json([{ item_id: o.item ?? item, name: "Panel", unit: "NOS", quantity: String(qty), serials: o.serials ?? [] }])}) as id`).then((r) => r[0].id as string);
async function bill(sql: Q, o: Opts = {}) {
  const qty = o.qty ?? 10, rate = o.rate ?? 18, t = qty * (o.price ?? 100), half = (t * rate) / 200;
  const [d] = await sql`insert into purchase_bills ${sql({ document_type: o.against ? "credit_note" : "bill", against_bill_id: o.against ?? null, gstin_id: g, vendor_id: o.vendor ?? vendor, bill_number: o.number ?? randomUUID(), bill_date: o.date ?? today, received_on: o.received ?? o.date ?? today,
    purchase_order_id: o.order ?? null, receipt_id: o.receipt ?? null, interstate: false, taxable: t, cgst: half, sgst: half, igst: 0, total: t + 2 * half, ...o.extra } as unknown as Row)} returning id, updated_at::text as v`;
  await sql`insert into purchase_bill_lines ${sql({ document_id: d.id, position: 1, item_id: o.item === undefined ? item : o.item, name: o.name ?? "Panel", hsn: "8541", unit: "NOS", quantity: qty, unit_price: o.price ?? 100, rate, taxable: t, cgst: half, sgst: half, igst: 0, ...o.line } as unknown as Row)}`;
  return { id: d.id as string, v: d.v as string };
}
const approve = (d: { id: string; v: string }, note = "", who = u.founder) => as(who, (sql) => sql`select app.approve_bill(${d.id}, ${d.v}, ${note})`);
const approved = async (o: Opts = {}, note = "") => { const d = await as(u.founder, (sql) => bill(sql, o)); await approve(d, note); return d.id; };
const pay = (who: TestUser, amount: number, bills: [string, number][], o: { request?: string; vendor?: string; tds?: number } = {}) => as(who, (sql) => sql`select app.pay_vendor(${o.request ?? randomUUID()}, ${o.vendor ?? vendor}, ${today}, ${amount}, ${o.tds ?? 0}, 'bank', '', '', ${sql.json(bills.map(([bill_id, amount]) => ({ bill_id, amount })))}) as id`).then((r) => r[0].id as string);
const balance = async (id: string) => Number((await as(u.founder, (sql) => sql`select balance from bill_balances where id = ${id}`))[0].balance);
const stock = async (i = item) => Number((await as(u.store, (sql) => sql`select quantity from stock_on_hand where item_id = ${i}`))[0].quantity);
const status = async (id: string) => (await as(u.store, (sql) => sql`select status from order_status where id = ${id}`))[0].status;
const issues = async (id: string) => (await as(u.accountant, (sql) => sql`select issues from app.match_bill(${id})`)).flatMap((r) => r.issues as string[]).sort();

describe("who may do what", () => {
  it("each role can only do its own part", async () => {
    const o = await sent();
    const b = await approved({ order: null });
    const may: [string, Role[], (who: TestUser) => Promise<unknown>][] = [
      ["draft an order", ["founder", "accountant"], (w) => as(w, (sql) => order(sql))],
      ["draft a bill", ["founder", "accountant"], (w) => as(w, (sql) => bill(sql))],
      ["send an order", ["founder", "accountant"], async (w) => { const d = await as(u.founder, (sql) => order(sql)); return as(w, (sql) => sql`select app.send_order(${d.id}, ${d.v})`); }],
      ["approve a bill", ["founder", "accountant"], async (w) => approve(await as(u.founder, (sql) => bill(sql)), "", w)],
      ["receive goods", ["founder", "accountant", "store"], (w) => receive(w, o, 1)],
      ["pay", ["founder", "accountant"], (w) => pay(w, 1, [[b, 1]])],
      ["record an expense", ["founder", "accountant"], (w) => as(w, (sql) => sql`select app.record_expense(${randomUUID()}, ${today}, 'fuel', 'Pump', '', 10, 'cash', '', '{}')`)],
      ["change a legal limit", ["founder"], (w) => as(w, async (sql) => { await sql`select app.set_limit('credit_unpaid', 180, ${day(400)}, 'test')`; throw new Error("undo"); }).catch((e) => { if (e.message !== "undo") throw e; })],
      ["cancel a bill", ["founder", "accountant"], async (w) => { const id = await approved(); return as(w, (sql) => sql`select app.cancel_bill(${id}, 'entered wrongly')`); }],
    ];
    for (const [what, allowed, run] of may) for (const r of roles) {
      const done = await run(u[r]).then(() => true, (e) => { expect(e.code, `${r}: ${what}: ${e.message}`).toBe("42501"); return false; });
      expect(done, `${r}: ${what}`).toBe(allowed.includes(r));
    }
  });
  it("sales sees nothing; store sees orders and receipts but no bills, payments or expenses", async () => {
    await pay(u.founder, 1, []);
    const count = async (r: Role, t: string) => (await as(u[r], (sql) => sql`select 1 from ${sql(t)}`)).length;
    for (const t of ["purchase_orders", "purchase_order_lines", "goods_receipts", "goods_receipt_lines", "purchase_bills", "purchase_bill_lines", "payments_made", "payment_made_allocations", "expenses", "attachments", "bill_balances", "order_status"])
      expect(await count("sales", t), t).toBe(0);
    for (const t of ["purchase_bills", "purchase_bill_lines", "payments_made", "expenses", "bill_balances", "payment_made_balances"]) expect(await count("store", t), t).toBe(0);
    expect(await count("store", "purchase_orders")).toBeGreaterThan(0);
    expect(await count("ca", "purchase_bills")).toBeGreaterThan(0);
  });
  it("nobody can set a status, number or allocation directly, or move a receipt", async () => {
    const d = await as(u.founder, (sql) => bill(sql));
    const tries: ((sql: Q) => Promise<unknown>)[] = [
      (sql) => sql`update purchase_bills set status = 'approved' where id = ${d.id}`, (sql) => sql`update purchase_bills set vendor_key = 'x' where id = ${d.id}`,
      (sql) => sql`insert into payments_made (request_id, vendor_id, paid_on, amount, mode) values (gen_random_uuid(), ${vendor}, ${today}, 1, 'cash')`,
      (sql) => sql`insert into payment_made_allocations (payment_id, bill_id, amount) values (gen_random_uuid(), ${d.id}, 1)`,
      (sql) => sql`insert into goods_receipts (request_id) values (gen_random_uuid())`, (sql) => sql`update expenses set amount = 1`, (sql) => sql`update compliance_limits set value = 900`];
    for (const t of tries) await expect(as(u.founder, t)).rejects.toMatchObject({ code: "42501" });
  });
});

describe("orders and receipts", () => {
  it("part receipts change the status, and stock goes up once even if sent twice", async () => {
    const o = await sent({ qty: 10 });
    const before = await stock();
    expect(await status(o)).toBe("sent");
    const request = randomUUID();
    const first = await Promise.all([receive(u.store, o, 4, { request }), receive(u.store, o, 4, { request })]);
    expect(first[0]).toBe(first[1]);
    expect(await status(o)).toBe("partly_received");
    const second = await receive(u.store, o, 6);
    expect(await status(o)).toBe("received");
    expect(await stock()).toBe(before + 10);
    await as(u.store, (sql) => sql`select app.cancel_receipt(${second}, 'counted wrongly')`);
    expect(await status(o)).toBe("partly_received");
    expect(await stock()).toBe(before + 4);
    await expect(as(u.founder, (sql) => sql`select app.end_order(${o}, 'cancelled', 'not needed')`)).rejects.toThrow(/Close it instead/);
    await as(u.founder, (sql) => sql`select app.end_order(${o}, 'closed', 'rest not coming')`);
    await expect(receive(u.store, o, 1)).rejects.toThrow(/not open/);
  });
  it("refuses items that are not on the order", async () => {
    const o = await sent();
    await expect(receive(u.store, o, 1, { item: serialItem, serials: ["A"] })).rejects.toThrow(/not on this order/);
  });
  it("serial numbers: right count, never twice, and a sold one blocks cancelling", async () => {
    await expect(receive(u.store, null, 2, { item: serialItem, serials: ["R1"] })).rejects.toThrow(/needs 2 serial/);
    const r = await receive(u.store, null, 2, { item: serialItem, serials: ["R1", "R2"] });
    await expect(receive(u.store, null, 1, { item: serialItem, serials: ["R1"] })).rejects.toThrow(/already recorded/);
    await as(u.store, (sql) => sql`select app.cancel_receipt(${r}, 'wrong vendor')`);
    const again = await receive(u.store, null, 2, { item: serialItem, serials: ["R1", "R2"] });
    await as(u.store, (sql) => sql`select app.adjust_stock(${serialItem}, ${today}, -1, 'adjustment', 'broken', '{R2}')`);
    await expect(as(u.store, (sql) => sql`select app.cancel_receipt(${again}, 'wrong vendor')`)).rejects.toThrow(/already left stock/);
    expect(await stock(serialItem)).toBe(1);
  });
  it("a sent order cannot change, and 10 sent together get 10 consecutive numbers", async () => {
    const ds = await Promise.all(Array.from({ length: 10 }, () => as(u.founder, (sql) => order(sql))));
    const n = await Promise.all(ds.map((d) => as(u.founder, (sql) => sql`select app.send_order(${d.id}, ${d.v}) as n`).then((r) => Number(r[0].n.split("/").at(-1)))));
    n.sort((a, b) => a - b);
    expect(n).toEqual(n.map((_, i) => n[0] + i));
    await expect(admin`update purchase_orders set notes = 'x' where id = ${ds[0].id}`).rejects.toThrow(/finalised/);
    await expect(admin`delete from purchase_orders where id = ${ds[0].id}`).rejects.toThrow(/Only a draft/);
  });
});

describe("vendor bills", () => {
  it("knows the same number written differently", async () => {
    const n = async (s: string) => (await admin`select app.normalise_bill(${s}) as n`)[0].n;
    expect(new Set(await Promise.all(["INV-0012/26", "inv 12/26", "INV0012-26", " Inv/12/026"].map(n))).size).toBe(1);
    expect(await n("1/12")).not.toBe(await n("11/2"));
    expect(await n("100")).not.toBe(await n("1"));
  });
  it("refuses a duplicate in the same year, also at the same moment, but not another vendor or a cancelled one", async () => {
    const first = await approved({ number: "AB-007" });
    await expect(as(u.founder, (sql) => bill(sql, { number: "ab7" }))).rejects.toThrow(/duplicate.*AB-007/);
    await as(u.founder, (sql) => bill(sql, { number: "AB-007", vendor: farVendor }));
    await as(u.founder, (sql) => bill(sql, { number: "AB-007", date: day(-400) }));
    await as(u.founder, (sql) => sql`select app.cancel_bill(${first}, 'entered wrongly')`);
    const race = await Promise.allSettled(Array.from({ length: 6 }, () => as(u.founder, (sql) => bill(sql, { number: "AB 7" }))));
    expect(race.filter((r) => r.status === "fulfilled").length).toBe(1);
  });
  it("three-way match flags quantity, price, unordered lines and goods not received", async () => {
    const o = await sent({ qty: 10, price: 100 });
    const d1 = await as(u.founder, (sql) => bill(sql, { order: o, qty: 4 }));
    expect(await issues(d1.id)).toEqual(["not_received"]);
    await receive(u.store, o, 6);
    expect(await issues(d1.id)).toEqual([]);
    await approve(d1);
    const d2 = await as(u.founder, (sql) => bill(sql, { order: o, qty: 7, price: 101 }));
    expect(await issues(d2.id)).toEqual(["not_received", "over_order", "price"]);
    await expect(approve(d2)).rejects.toThrow(/does not match/);
    await approve(d2, "Agreed by phone");
    const d3 = await as(u.founder, (sql) => bill(sql, { order: o, item: null, name: "Freight", qty: 1 }));
    expect(await issues(d3.id)).toEqual(["not_ordered"]);
  });
  it("two bills for the same goods cannot both be approved quietly", async () => {
    const o = await sent({ qty: 5 });
    await receive(u.store, o, 5);
    const ds = await Promise.all([1, 2].map(() => as(u.founder, (sql) => bill(sql, { order: o, qty: 5 }))));
    const r = await Promise.allSettled(ds.map((d) => approve(d)));
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
  });
  it("matches a delivery without an order", async () => {
    const r = await receive(u.store, null, 3);
    const d = await as(u.founder, (sql) => bill(sql, { receipt: r, qty: 4 }));
    expect(await issues(d.id)).toEqual(["not_received"]);
    await expect(approve(await as(u.founder, (sql) => bill(sql, { receipt: r, qty: 1, vendor: farVendor, extra: { interstate: true, cgst: 0, sgst: 0, igst: 18 }, line: { cgst: 0, sgst: 0, igst: 18 } })), "note here")).rejects.toThrow(/another vendor/);
  });
  it("refuses wrong sums, GST from an unregistered vendor and credit for another state's CGST", async () => {
    await expect(as(u.founder, (sql) => bill(sql, { line: { taxable: 999 } }))).rejects.toMatchObject({ constraint_name: "purchase_bill_lines_sums" });
    await expect(approve(await as(u.founder, (sql) => bill(sql, { extra: { taxable: 1100, total: 1280 } })))).rejects.toThrow(/totals do not match/);
    await expect(approve(await as(u.founder, (sql) => bill(sql, { vendor: plainVendor })))).rejects.toThrow(/cannot charge GST/);
    await approve(await as(u.founder, (sql) => bill(sql, { vendor: plainVendor, extra: { reverse_charge: true, total: 1000 }, line: { credit: "reverse_charge" } })));
    await expect(approve(await as(u.founder, (sql) => bill(sql, { vendor: farVendor })))).rejects.toThrow(/another state/);
    await approve(await as(u.founder, (sql) => bill(sql, { vendor: farVendor, line: { credit: "blocked" } })));
  });
  it("undecided input credit can be decided once after approval, and the log shows it", async () => {
    const id = await approved({ line: { credit: "pending" } });
    const [l] = await admin`select id from purchase_bill_lines where document_id = ${id}`;
    const decide = (who: TestUser, claim: boolean) => as(who, (sql) => sql`select app.decide_credit(${l.id}, ${claim})`);
    await expect(decide(u.ca, true)).rejects.toMatchObject({ code: "42501" });
    await decide(u.accountant, true);
    await expect(decide(u.accountant, false)).rejects.toThrow(/already been decided/);
    expect((await admin`select changed_fields from audit_log where row_id = ${l.id} order by id desc limit 1`)[0].changed_fields).toContain("credit");
    await expect(admin`update purchase_bill_lines set quantity = 1 where id = ${l.id}`).rejects.toThrow(/cannot be changed/);
    const far = await approved({ vendor: farVendor, line: { credit: "pending" } });
    const [f] = await admin`select id from purchase_bill_lines where document_id = ${far}`;
    await expect(as(u.founder, (sql) => sql`select app.decide_credit(${f.id}, true)`)).rejects.toThrow(/another state/);
  });
  it("an approved bill cannot change; a stale draft cannot be approved", async () => {
    const id = await approved();
    await expect(admin`update purchase_bills set notes = 'x' where id = ${id}`).rejects.toThrow(/finalised/);
    await expect(admin`delete from purchase_bill_lines where document_id = ${id}`).rejects.toThrow(/cannot be changed/);
    const d = await as(u.founder, (sql) => bill(sql));
    await as(u.accountant, (sql) => sql`update purchase_bills set notes = 'changed' where id = ${d.id}`);
    await expect(approve(d)).rejects.toThrow(/changed while/);
  });
  it("a vendor credit note lowers what we owe, up to the bill", async () => {
    const id = await approved({ qty: 10 });
    await approved({ against: id, qty: 3 });
    expect(await balance(id)).toBe(826);
    await expect(approved({ against: id, qty: 8 })).rejects.toThrow(/At most Rs 826/);
    await expect(as(u.founder, (sql) => sql`select app.cancel_bill(${id}, 'entered wrongly')`)).rejects.toThrow(/credit note/);
  });
});

describe("paying vendors", () => {
  it("never pays a bill twice, whatever is sent together", async () => {
    const id = await approved();
    const r = await Promise.allSettled(Array.from({ length: 5 }, () => pay(u.founder, 1180, [[id, 1180]])));
    expect(r.filter((x) => x.status === "fulfilled").length).toBe(1);
    expect(await balance(id)).toBe(0);
    await expect(as(u.founder, (sql) => sql`select app.cancel_bill(${id}, 'entered wrongly')`)).rejects.toThrow(/has a payment/);
  });
  it("counts TDS, keeps the rest for later, and cancelling makes the bill due again", async () => {
    const id = await approved();
    const request = randomUUID();
    const [p, again] = [await pay(u.founder, 1500, [[id, 1180]], { tds: 10, request }), await pay(u.founder, 1500, [[id, 1180]], { tds: 10, request })];
    expect(again).toBe(p);
    expect(Number((await as(u.ca, (sql) => sql`select unused from payment_made_balances where id = ${p}`))[0].unused)).toBe(330);
    const other = await approved({ vendor: farVendor, line: { credit: "blocked" } });
    await expect(as(u.founder, (sql) => sql`select app.allocate_payment_made(${p}, ${other}, 1)`)).rejects.toThrow(/different vendors/);
    await as(u.founder, (sql) => sql`select app.cancel_payment_made(${p}, 'cheque bounced')`);
    expect(await balance(id)).toBe(1180);
  });
  it("legal dates: 15 days without a written agreement, at most 45 with one, none for others", async () => {
    const id = await approved({ vendor: small, date: day(-20), received: day(-10) });
    const dates = async (b: string) => (await as(u.founder, (sql) => sql`select msme_date::text, credit_date::text from bill_balances where id = ${b}`))[0];
    expect(await dates(id)).toEqual({ msme_date: day(5), credit_date: day(160) });
    await admin`update vendors set msme_agreement = true where id = ${small}`; // agreed 60 days, but the law allows 45
    expect((await dates(id)).msme_date).toBe(day(35));
    expect((await dates(await approved())).msme_date).toBeNull();
  });
});

describe("files", () => {
  const file = (sql: Q, name = "bill.pdf") => sql`insert into attachments (file_name, content_type, size, path, sha256) values (${name}, 'application/pdf', 10, ${`x/${randomUUID()}.pdf`}, ${"a".repeat(64)}) returning id`.then((r) => r[0].id as string);
  it("store sends files in and sees only its own; sales cannot", async () => {
    const mine = await as(u.store, (sql) => file(sql));
    const other = await as(u.founder, (sql) => file(sql));
    const seen = await as(u.store, (sql) => sql`select id from attachments`);
    expect(seen.map((r) => r.id)).toEqual([mine]);
    expect((await as(u.store, (sql) => sql`delete from attachments where id = ${other}`)).count).toBe(0);
    await expect(as(u.sales, (sql) => file(sql))).rejects.toMatchObject({ code: "42501" });
    await expect(as(u.ca, (sql) => file(sql))).rejects.toMatchObject({ code: "42501" });
  });
  it("a discarded draft gives its file back; an approved bill keeps it", async () => {
    const [f1, f2] = await as(u.founder, async (sql) => [await file(sql), await file(sql)]);
    const d = await as(u.founder, (sql) => bill(sql));
    await as(u.founder, (sql) => sql`update attachments set bill_id = ${d.id} where id = ${f1}`);
    await as(u.founder, (sql) => sql`delete from purchase_bills where id = ${d.id}`);
    expect((await as(u.founder, (sql) => sql`select bill_id from attachments where id = ${f1}`))[0].bill_id).toBeNull();
    const d2 = await as(u.founder, (sql) => bill(sql));
    await as(u.founder, (sql) => sql`update attachments set bill_id = ${d2.id} where id = ${f2}`);
    await approve(d2);
    await expect(as(u.founder, (sql) => sql`delete from attachments where id = ${f2}`)).rejects.toThrow(/must be kept/);
    await expect(as(u.founder, (sql) => sql`update attachments set bill_id = null where id = ${f2}`)).rejects.toThrow(/must be kept/);
    await expect(admin`update attachments set path = 'other' where id = ${f1}`).rejects.toThrow(/cannot be replaced/);
  });
  it("an expense is saved once with its file, and is cancelled rather than changed", async () => {
    const f = await as(u.founder, (sql) => file(sql));
    const request = randomUUID();
    const add = () => as(u.founder, (sql) => sql`select app.record_expense(${request}, ${today}, 'fuel', 'Pump', '', 10, 'cash', '', ${[f]}::uuid[]) as id`).then((r) => r[0].id);
    const id = await add();
    expect(await add()).toBe(id);
    expect((await as(u.ca, (sql) => sql`select expense_id from attachments where id = ${f}`))[0].expense_id).toBe(id);
    await as(u.founder, (sql) => sql`select app.cancel_expense(${id}, 'wrong amount')`);
    await expect(as(u.founder, (sql) => sql`select app.cancel_expense(${id}, 'wrong amount')`)).rejects.toThrow(/already been cancelled/);
  });
});
