import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Line2b } from "@/lib/gst/gstr2b";
import { total } from "@/lib/gst/types";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import type { Sql } from "@/server/db";
import { load3b, loadGstr1, loadMatching, loadSales, type Period } from "@/server/gst/load";
import { loadTally } from "@/server/gst/tally";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

type Q = Parameters<Parameters<typeof as>[1]>[0];
type Row = Record<string, string>;
const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"];
const u = {} as Record<Role, TestUser>;
const letters = () => [...randomUUID().replace(/\D/g, "").padEnd(5, "7").slice(-5)].map((d) => "VWXYZABCDE"[Number(d)]).join("");
const gstin = (state: string) => { const b = `${state}${letters()}1234K1Z`; return b + gstinCheckDigit(b); };
// Dates as text, like the real server.
const plain = postgres(`postgres://app_server:local-only@${process.env.TEST_DB_HOST ?? "127.0.0.1:54322"}/postgres`, { max: 3, types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } } });
const read = <T>(fn: (sql: Sql) => Promise<T>, who = u.ca): Promise<T> => plain.begin(async (sql) => {
  await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: who.id, session_id: who.sessionId, aal: who.aal })}, true)`;
  await sql`set local role app_user`;
  return fn(sql as unknown as Sql);
}) as Promise<T>;

let today = "", last = "", before = "", now = "", buyer = "", buyerBill = "", person = "", personBill = "", vendor = "", vendorGstin = "", goods = "", exempt = "";
const month = (n: number) => { const [y, m] = today.split("-").map(Number); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };
const on = (first: string, d: number) => first.slice(0, 8) + String(d).padStart(2, "0");
const endOf = (first: string) => new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).toISOString().slice(0, 10);

beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  today = (await admin`select app.today()::text as d`)[0].d;
  now = month(0); last = month(-1); before = month(-2);
  await admin`update company set turnover_band = 'upto_5cr'`;
  await as(u.founder, async (sql) => {
    const party = async (table: "customers" | "vendors", state: string, registered: boolean) => {
      const no = registered ? gstin(state) : null;
      const [c] = await sql`insert into ${sql(table)} (name, registration, gstin) values (${`Party ${letters()}`}, ${registered ? "registered" : "unregistered"}, ${no}) returning id`;
      const [a] = await sql`insert into addresses ${sql({ [table === "customers" ? "customer_id" : "vendor_id"]: c.id, kind: "billing", line1: "x", city: "Town", state_code: state, pincode: "560001" })} returning id`;
      return [c.id, a.id, no] as string[];
    };
    [buyer, buyerBill] = await party("customers", "33", true); [person, personBill] = await party("customers", "33", false); [vendor, , vendorGstin] = await party("vendors", "33", true);
    const item = async (cat: string) => (await sql`insert into items (code, name, kind, hsn, unit, tax_category_id) select ${`R${randomUUID().slice(0, 8)}`.toUpperCase()}, 'Thing', 'goods', '8504', 'NOS', id from tax_categories where code = ${cat} returning id`)[0].id as string;
    goods = await item("gst_18"); exempt = await item((await sql`select code from tax_categories where is_exempt limit 1`)[0].code);
  });
});
afterAll(async () => { await Promise.all([admin.end(), server.end(), plain.end()]); });

type Reg = Period & { id: string };
/** A registration of its own for each story, because filed periods stay locked. */
async function registration(from = before, frequency = "monthly", state = "33"): Promise<Reg> {
  const no = gstin(state);
  const [r] = await as(u.founder, (sql) => sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency, track_from) values (${no}, 'x', 'Chennai', '600001', ${frequency}, ${from}) returning id`);
  await as(u.founder, (sql) => sql`select app.ensure_filings()`);
  return { id: r.id, gstinId: r.id, gstin: no, state, start: last, end: endOf(last) };
}
const filing = async (r: Reg, type: string, start: string) => (await admin`select id from gst_filings where gstin_id = ${r.id} and return_type = ${type} and period_start = ${start}`)[0]?.id as string;
const markSql = (sql: Q, id: string, o: { ref?: string; on?: string; amount?: number; carry?: string[]; snap?: object | null } = {}) => sql`select app.file_return(${id}, ${o.ref ?? "AA330112345678X"}, ${o.on ?? today}, ${o.amount ?? null}, '', ${o.snap === null ? null : sql.json((o.snap ?? { digest: "x", closing: { igst: "0.00", cgst: "0.00", sgst: "0.00" } }) as never)}, ${o.carry ?? []}::uuid[])`;
const mark = (id: string, o: Parameters<typeof markSql>[2] = {}, who = u.accountant) => as(who, (sql) => markSql(sql, id, o));
type Opts = { type?: string; date: string; amount?: number; registered?: boolean; exempt?: boolean; invoice?: string; issue?: boolean };
async function sale(r: Reg, o: Opts) {
  const type = o.type ?? (o.exempt ? "bill_of_supply" : "tax_invoice"), note = type.endsWith("note"), amount = o.amount ?? 1000, half = o.exempt ? 0 : amount * 0.09, reg = o.registered ?? true;
  const [table, lines] = note ? ["credit_debit_notes", "credit_debit_note_lines"] : ["invoices", "invoice_lines"];
  const d = await as(u.founder, async (sql) => {
    const [d] = await sql`insert into ${sql(table)} ${sql({ document_type: type, gstin_id: r.id, customer_id: reg ? buyer : person, billing_address_id: reg ? buyerBill : personBill, document_date: o.date, supply: "domestic", place_of_supply: "33", taxable: amount, cgst: half, sgst: half, igst: 0, total: amount + 2 * half, ...(note ? { invoice_id: o.invoice, reason: "return" } : {}) } as unknown as Row)} returning id, updated_at::text as v`;
    const part = { nature: "goods", hsn: "8504", taxable: amount.toFixed(2), rate: o.exempt ? "0" : "18", cgst: half.toFixed(2), sgst: half.toFixed(2), igst: "0.00" };
    await sql`insert into ${sql(lines)} (document_id, position, item_id, name, kind, hsn, unit, tax_category_id, quantity, unit_price, gross, discount, invoice_discount, freight, taxable, tax, serials, parts)
      select ${d.id}, 1, id, name, kind, hsn, unit, tax_category_id, 1, ${amount}, ${amount}, 0, 0, 0, ${amount}, ${2 * half}, '{}', ${sql.json([part])} from items where id = ${o.exempt ? exempt : goods}`;
    return d;
  });
  const issue = () => as(u.founder, (sql) => sql`select app.issue_document(${type}, ${d.id}, ${d.v}) as n`).then((x) => x[0].n as string);
  return { id: d.id as string, type, issue, n: o.issue === false ? "" : await issue(), cancel: () => as(u.founder, (sql) => sql`select app.cancel_document(${type}, ${d.id}, 'wrong entry')`) };
}
async function bill(r: Reg, o: { date: string; amount?: number; number?: string; credit?: string; reverse?: boolean }) {
  const t = o.amount ?? 1000, half = t * 0.09;
  const d = await as(u.founder, async (sql) => {
    const [d] = await sql`insert into purchase_bills ${sql({ document_type: "bill", gstin_id: r.id, vendor_id: vendor, bill_number: o.number ?? randomUUID().slice(0, 16), bill_date: o.date, received_on: o.date, interstate: false, reverse_charge: !!o.reverse, taxable: t, cgst: half, sgst: half, igst: 0, total: o.reverse ? t : t + 2 * half } as unknown as Row)} returning id, updated_at::text as v`;
    await sql`insert into purchase_bill_lines ${sql({ document_id: d.id, position: 1, name: "Thing", hsn: "8504", unit: "NOS", quantity: 1, unit_price: t, rate: 18, taxable: t, cgst: half, sgst: half, igst: 0, credit: o.credit ?? (o.reverse ? "reverse_charge" : "eligible") } as unknown as Row)}`;
    return d;
  });
  await as(u.founder, (sql) => sql`select app.approve_bill(${d.id}, ${d.v}, '')`);
  return d.id as string;
}
const creditMonth = async (id: string) => (await admin`select credit_period::text as m from purchase_bill_lines where document_id = ${id}`)[0].m as string;
const line2b = (o: Partial<Line2b> = {}): Line2b => ({ section: "b2b", kind: "invoice", supplierGstin: vendorGstin, supplierName: "Vendor", number: "V-1", originalNumber: "", date: on(last, 5), value: "1180.00", taxable: "1000.00", igst: "0.00", cgst: "90.00", sgst: "90.00", cess: "0.00", reverseCharge: false, creditAvailable: true, reason: "", supplierPeriod: "", supplierFiledOn: null, ...o });
const import2b = (r: Reg, lines: Line2b[], period = last, who = u.accountant) => as(who, (sql) => sql`select app.import_2b(${r.id}, ${period}, null, 'f.json', ${"0".repeat(64)}, ${sql.json(lines as never)}) as id`).then((x) => x[0].id as string);

describe("the list of returns", () => {
  it("monthly: GSTR-1 on the 11th and GSTR-3B on the 20th, from the first tracked month to this one", async () => {
    const r = await registration();
    const rows = await admin`select return_type, period_start::text as s, (due_date - period_end) as after from gst_filings where gstin_id = ${r.id} and frequency = 'monthly' order by 2, 1`;
    expect(rows.map((x) => [x.return_type, x.s, x.after])).toEqual([before, last, now].flatMap((m) => [["gstr1", m, 11], ["gstr3b", m, 20]]));
  });
  it("quarterly: IFF and PMT-06 for two months, then the quarter, with the state's own date", async () => {
    const at = async (state: string) => { const r = await registration("2026-04-01", "quarterly", state); return (await admin`select return_type, period_start::text as s, due_date::text as due from gst_filings where gstin_id = ${r.id} and period_start between '2026-04-01' and '2026-06-30' and frequency = 'quarterly' order by due_date, return_type`).map((x) => `${x.return_type} ${x.s} ${x.due}`); };
    expect(await at("33")).toEqual(["iff 2026-04-01 2026-05-13", "pmt06 2026-04-01 2026-05-25", "iff 2026-05-01 2026-06-13", "pmt06 2026-05-01 2026-06-25", "gstr1 2026-04-01 2026-07-13", "gstr3b 2026-04-01 2026-07-22"]);
    expect((await at("07")).at(-1)).toBe("gstr3b 2026-04-01 2026-07-24");
  });
  it("running it again adds nothing; a new due day in Settings reaches open returns only", async () => {
    const r = await registration();
    const count = async () => (await admin`select count(*)::int as n from gst_filings where gstin_id = ${r.id}`)[0].n;
    const n = await count(); await as(u.ca, (sql) => sql`select app.ensure_filings()`); expect(await count()).toBe(n);
    await mark(await filing(r, "gstr1", before));
    await admin.begin(async (sql) => {
      await sql`update compliance_limits set value = 14 where code = 'due_gstr1_monthly'`;
      await sql`select app.ensure_filings()`;
      const due = await sql`select status, due_date - period_end as d from gst_filings where gstin_id = ${r.id} and return_type = 'gstr1' order by period_start`;
      expect(due.map((x) => [x.status, x.d])).toEqual([["filed", 11], ["open", 14], ["open", 14]]);
      throw new Error("undo");
    }).catch((e) => { if (e.message !== "undo") throw e; });
  });
  it("changing to quarterly changes the present quarter, not what was filed", async () => {
    const r = await registration(month(-5));
    await mark(await filing(r, "gstr1", month(-5)));
    await as(u.founder, (sql) => sql`update gstin_registrations set return_frequency = 'quarterly' where id = ${r.id}`);
    await as(u.founder, (sql) => sql`select app.ensure_filings()`);
    const q = (await admin`select date_trunc('quarter', app.today())::date::text as d`)[0].d;
    const f = await admin`select distinct frequency, period_start >= ${q}::date as this_quarter from gst_filings where gstin_id = ${r.id} and frequency <> 'annual' and (period_start >= ${q}::date or period_start < ${month(-3)}::date) order by 2`;
    expect(f.filter((x) => x.this_quarter).map((x) => x.frequency)).toEqual(["quarterly"]);
    expect(f.filter((x) => !x.this_quarter).map((x) => x.frequency)).toContain("monthly");
  });
});

describe("filing and the lock", () => {
  it("only in order, only after the period, and only with a proper ARN", async () => {
    const r = await registration(), g1 = await filing(r, "gstr1", last), first = await filing(r, "gstr1", before), b3 = await filing(r, "gstr3b", before);
    await expect(mark(g1)).rejects.toThrow(/Mark GSTR-1 for .* as filed first/);
    await expect(mark(b3)).rejects.toThrow(/Mark GSTR-1/);
    await expect(mark(first, { ref: "123" })).rejects.toThrow(/ARN has 15/);
    await expect(mark(first, { on: endOf(before) })).rejects.toThrow(/after the end/);
    await expect(mark(first, { on: month(2) })).rejects.toThrow(/not in the future/);
    await expect(mark(first, { snap: null })).rejects.toThrow(/figures are missing/);
    await expect(mark(await filing(r, "gstr1", now))).rejects.toThrow(/after the end/);
    await mark(first, {}, u.ca);
    await expect(mark(first)).rejects.toThrow(/no longer open/);
    await mark(b3);
  });
  it("a filed GSTR-1 blocks new documents and cancelling in that period, but not a credit note later", async () => {
    const r = await registration(last);
    const kept = await sale(r, { date: on(last, 3) }), draft = await sale(r, { date: on(last, 4), issue: false });
    await mark(await filing(r, "gstr1", last));
    await expect(draft.issue()).rejects.toThrow(/has been filed, so nothing more can be dated in it/);
    await expect(kept.cancel()).rejects.toThrow(/has been filed, so this can no longer be cancelled/);
    // Not even the database owner's direct update gets past the trigger.
    await expect(admin`update invoices set status = 'cancelled', cancel_reason = 'x' where id = ${kept.id}`).rejects.toThrow(/filed/);
    expect((await sale(r, { type: "credit_note", date: today, invoice: kept.id, amount: 100 })).n).toBeTruthy();
  });
  it("a filed IFF locks registered buyers only", async () => {
    const r = await registration("2026-10-01", "quarterly");
    if (today < "2026-11-01") return;
    const a = await sale(r, { date: "2026-10-05" }), b = await sale(r, { date: "2026-10-06", registered: false });
    await mark(await filing(r, "iff", "2026-10-01"));
    await expect(a.cancel()).rejects.toThrow(/IFF for October 2026 has been filed/);
    await b.cancel();
  });
  it("issuing waits while someone is marking the return as filed, and then fails", async () => {
    const r = await registration(last), draft = await sale(r, { date: on(last, 4), issue: false }), id = await filing(r, "gstr1", last);
    let release!: () => void; const hold = new Promise<void>((x) => (release = x));
    const marking = as(u.accountant, async (sql) => { await sql`select app.lock_returns(${id})`; await hold; await markSql(sql, id); });
    await new Promise((x) => setTimeout(x, 200));
    // The two may block each other; the server then runs the whole step again, as here.
    const issuing = draft.issue().catch((e) => { if (e.code !== "40P01") throw e; return draft.issue(); }).then(() => "issued", (e) => e.message as string);
    await new Promise((x) => setTimeout(x, 200));
    release(); await marking;
    expect(await issuing).toMatch(/has been filed/);
  });
  it("only the founder can open a return again, only the last one, and founders are told", async () => {
    const r = await registration(), a = await filing(r, "gstr1", before), b = await filing(r, "gstr1", last);
    await mark(a); await mark(b);
    const reopen = (id: string, who: TestUser, why = "Marked by mistake") => as(who, (sql) => sql`select app.reopen_return(${id}, ${why})`);
    await expect(reopen(b, u.accountant)).rejects.toThrow(/Not allowed/);
    await expect(reopen(a, u.founder)).rejects.toThrow(/later return/);
    await expect(reopen(b, u.founder, "")).rejects.toThrow(/reason/);
    await reopen(b, u.founder);
    expect((await admin`select status, reference, snapshot from gst_filings where id = ${b}`)[0]).toEqual({ status: "open", reference: null, snapshot: null });
    expect((await admin`select count(*)::int as n from notifications where kind = 'return_reopened' and user_id = ${u.founder.id}`)[0].n).toBe(1);
  });
  it("GSTR-1 and 3B cannot be skipped; a filed return cannot be deleted", async () => {
    const r = await registration(last), id = await filing(r, "gstr1", last);
    await expect(as(u.founder, (sql) => sql`select app.skip_return(${id}, 'no sales at all')`)).rejects.toThrow(/must be filed even/);
    await mark(id);
    await expect(admin`delete from gst_filings where id = ${id}`).rejects.toThrow(/cannot be deleted/);
  });
  it("an extended date needs its notification and must be later", async () => {
    const r = await registration(last), id = await filing(r, "gstr1", last);
    const plan = (due: string, note: string, who = u.accountant, p: string | null = null) => as(who, (sql) => sql`select app.plan_return(${id}, ${p}, ${due}, ${note})`);
    await expect(plan(month(3), "")).rejects.toThrow(/notification/);
    await expect(plan(on(now, 2), "Notification 1")).rejects.toThrow(/must be later/);
    await expect(plan(month(3), "Notification 1", u.ca)).rejects.toThrow(/Not allowed/);
    await expect(plan(month(3), "Notification 1", u.founder, u.sales.id)).rejects.toThrow(/founder, accountant or CA/);
    await plan(month(3), "Notification 1/2026", u.founder, u.ca.id);
    await as(u.founder, (sql) => sql`select app.ensure_filings()`);
    expect((await admin`select due_date::text as d, responsible_id from gst_filings where id = ${id}`)[0]).toEqual({ d: month(3), responsible_id: u.ca.id });
  });
});

describe("figures", () => {
  it("the sales register equals GSTR-1, and GSTR-3B takes the same tax", async () => {
    const r = await registration(last);
    const a = await sale(r, { date: on(last, 2), amount: 12345.67 });
    await sale(r, { date: on(last, 3), registered: false, amount: 500 }); await sale(r, { date: on(last, 4), exempt: true, amount: 700 }); await (await sale(r, { date: on(last, 5), amount: 99 })).cancel();
    await sale(r, { type: "credit_note", date: on(last, 6), invoice: a.id, amount: 1000 }); await sale(r, { date: on(last, 7), amount: 5, issue: false }); await sale(r, { date: on(now, 1), amount: 9999 });
    const [g, docs, b3] = await read(async (sql) => [await loadGstr1(sql, r), await loadSales(sql, r), await load3b(sql, r, null)] as const);
    const [sum] = await admin`select sum(s * taxable)::text as taxable, sum(s * cgst)::text as cgst from (select 1 as s, taxable, cgst from invoices where gstin_id = ${r.id} and status = 'issued' and document_date between ${last} and ${r.end}
      union all select -1, taxable, cgst from credit_debit_notes where gstin_id = ${r.id} and status = 'issued' and document_date between ${last} and ${r.end}) x`;
    expect(docs.length).toBe(4);
    expect([g.register.taxable, g.register.cgst]).toEqual([sum.taxable, sum.cgst]);
    expect(total(g.tables.map((t) => t.money))).toEqual(g.register);
    expect(total([...g.hsn.b2b, ...g.hsn.b2c])).toEqual(g.register);
    expect(total(b3.lines.filter((l) => l.key.startsWith("3.1")).map((l) => l.money))).toEqual(g.register);
    expect(g.problems.filter((p) => p.level === "error")).toEqual([]);
    expect(g.problems[0].text).toMatch(/1 draft is/);
    expect(g.series.find((s) => s.nature === 1 && s.cancelled)).toMatchObject({ count: 3, cancelled: 1 });
  });
  it("credit follows the first open return, and a cancelled bill in a filed one is refused", async () => {
    const r = await registration(last), early = await bill(r, { date: on(last, 2) }), undecided = await bill(r, { date: on(last, 3), credit: "pending" }), left = await bill(r, { date: on(last, 4) });
    expect(await creditMonth(early)).toBe(last);
    await mark(await filing(r, "gstr1", last)); await mark(await filing(r, "gstr3b", last), { carry: [left] });
    expect(await creditMonth(left)).toBe(now);
    expect(await creditMonth(await bill(r, { date: on(last, 9) }))).toBe(now);
    await expect(as(u.founder, (sql) => sql`select app.cancel_bill(${early}, 'wrong entry')`)).rejects.toThrow(/has been filed with this bill in it/);
    const [l] = await admin`select id from purchase_bill_lines where document_id = ${undecided}`;
    await as(u.accountant, (sql) => sql`select app.decide_credit(${l.id}, true)`);
    const old = await read((sql) => load3b(sql, r, null)), next = await read((sql) => load3b(sql, { ...r, start: now, end: endOf(now) }, null));
    const at = (x: typeof old, k: string) => x.lines.find((y) => y.key === k)!.money.cgst;
    expect(["4a5", "4b2", "4c"].map((k) => at(old, k))).toEqual(["180.00", "90.00", "90.00"]);
    expect([at(next, "4d1"), at(next, "4c")]).toEqual(["90.00", "270.00"]);
    // Opening the filed return again stays possible while nothing later is filed.
    await as(u.founder, (sql) => sql`select app.reopen_return((select id from gst_filings where gstin_id = ${r.id} and return_type = 'gstr3b' and period_start = ${last}), 'Marked by mistake')`);
  });
  it("credit can be moved ahead, but not back before the bill, nor for reverse charge", async () => {
    const r = await registration(last), id = await bill(r, { date: on(last, 2) }), rc = await bill(r, { date: on(last, 2), reverse: true });
    const move = (x: string, to: string, who = u.accountant) => as(who, (sql) => sql`select app.move_credit(${x}, ${to})`);
    await move(id, now); expect(await creditMonth(id)).toBe(now); await move(id, last);
    await expect(move(id, before)).rejects.toThrow(/from that of the bill/);
    await expect(move(rc, now)).rejects.toThrow(/Reverse charge/);
    await expect(move(id, now, u.ca)).rejects.toThrow(/Not allowed/);
    await expect(as(u.founder, (sql) => sql`update purchase_bill_lines set credit_period = ${now} where document_id = ${id}`)).rejects.toThrow(/permission denied/);
  });
  it("an advance counts from its date, less what its own month's invoices used", async () => {
    const r = await registration(last), parts = [{ nature: "service", rate: "18", hsn: "9987", taxable: "1000.00", cgst: "90.00", sgst: "90.00", igst: "0.00" }];
    const inv = await sale(r, { date: on(last, 10), amount: 500 });
    const [p] = await as(u.accountant, (sql) => sql`select app.record_payment(${randomUUID()}, ${r.id}, ${buyer}, ${on(last, 5)}, 1180, 0, 'bank', '', '', ${sql.json([{ invoice_id: inv.id, amount: "590.00" }])}, ${sql.json({ parts, taxable: "1000.00", cgst: "90.00", sgst: "90.00", igst: "0.00", description: "x", place_of_supply: "33" })}) as id`);
    const g = await read((sql) => loadGstr1(sql, r));
    expect(g.tables.find((t) => t.key === "advances")?.money).toEqual({ taxable: "500.00", cgst: "45.00", sgst: "45.00", igst: "0.00" });
    await mark(await filing(r, "gstr1", last));
    await expect(as(u.accountant, (sql) => sql`select app.cancel_payment(${p.id}, 'wrong entry')`)).rejects.toThrow(/filed with this advance/);
    // Used after filing: it counts today, so the filed return keeps its figures.
    const other = await sale(r, { date: today, amount: 500 });
    await as(u.accountant, (sql) => sql`select app.allocate_payment(${p.id}, ${other.id}, 590)`);
    expect((await read((sql) => loadGstr1(sql, r))).tables.find((t) => t.key === "advances")?.money.taxable).toBe("500.00");
    expect((await read((sql) => loadGstr1(sql, { ...r, start: now, end: endOf(now) }))).tables.find((t) => t.key === "adjusted")?.money.taxable).toBe("-500.00");
  });
  it("the Tally file balances for every kind of entry", async () => {
    const r = await registration(last), a = await sale(r, { date: on(last, 2) });
    await sale(r, { type: "credit_note", date: on(last, 3), invoice: a.id, amount: 100 });
    for (const x of [{}, { reverse: true }, { credit: "blocked" }]) await bill(r, { date: on(last, 2), ...x });
    await as(u.accountant, (sql) => sql`select app.record_payment(${randomUUID()}, ${r.id}, ${buyer}, ${on(last, 5)}, 1000, 20, 'bank', '', '', ${sql.json([{ invoice_id: a.id, amount: "1020.00" }])}, null)`);
    const t = await read((sql) => loadTally(sql, r));
    expect(t.count).toBe(6);
    expect(t.vouchers).toContain("Reverse Charge CGST"); expect(t.vouchers).toContain("GST not claimed"); expect(t.vouchers).toContain("TDS Receivable");
  });
});

describe("GSTR-2B and IMS records", () => {
  it("a newer file replaces the month; matching and accepted differences survive it", async () => {
    const r = await registration(last), id = await bill(r, { date: on(last, 5), number: "V/001" });
    await import2b(r, [line2b({ cgst: "95.00" })]);
    const results = async () => (await read((sql) => loadMatching(sql, r.id, r.end))).pairs.map((p) => p.result);
    expect(await results()).toEqual(["mismatch"]);
    const key = [vendorGstin, "bill", "V1", (await admin`select app.financial_year(${on(last, 5)}) as y`)[0].y].join("|");
    await expect(as(u.accountant, (sql) => sql`select app.accept_match(${r.id}, ${key}, 'x', ${id}, '')`)).rejects.toThrow(/Write why/);
    await as(u.accountant, (sql) => sql`select app.accept_match(${r.id}, ${key}, ${`1000.00|0.00|95.00|90.00|${on(last, 5)}`}, ${id}, 'Vendor will correct')`);
    expect(await results()).toEqual(["matched"]);
    await import2b(r, [line2b({ cgst: "95.00" }), line2b({ number: "V-2" })]);
    expect((await results()).sort()).toEqual(["matched", "missing_in_books"]);
    expect((await admin`select count(*) filter (where is_current)::int as n, count(*)::int as all from gstr2b_imports where gstin_id = ${r.id}`)[0]).toEqual({ n: 1, all: 2 });
    await expect(admin`update gstr2b_lines set cgst = 0 where import_id in (select id from gstr2b_imports where gstin_id = ${r.id})`).rejects.toThrow(/cannot be changed/);
  });
  it("the 3B sheet warns when a rejected bill is claimed", async () => {
    const r = await registration(last); await bill(r, { date: on(last, 5), number: "V/007" }); await import2b(r, [line2b({ number: "V-7" })]);
    const key = [vendorGstin, "bill", "V7", (await admin`select app.financial_year(${on(last, 5)}) as y`)[0].y].join("|");
    const ims = (action: string, note: string, who = u.accountant) => as(who, (sql) => sql`select app.record_ims(${r.id}, ${key}, ${vendorGstin}, 'V', 'invoice', 'V-7', ${on(last, 5)}, 180, ${action}, ${note})`);
    await expect(ims("rejected", "")).rejects.toThrow(/Write why/);
    await expect(ims("accepted", "", u.ca)).rejects.toThrow(/Not allowed/);
    await ims("rejected", "Not ours");
    expect((await read((sql) => load3b(sql, r, null))).problems.map((p) => p.text).join()).toMatch(/you rejected this in IMS/);
  });
});

describe("entries that may never change", () => {
  it("the guard works on every table that has it, with or without free columns", async () => {
    const tables = await admin`select tgrelid::regclass::text as t from pg_trigger t join pg_proc p on p.oid = t.tgfoid where p.proname = 'guard_ledger' and not tgisinternal`;
    let tried = 0;
    for (const { t } of tables) {
      const [row] = await admin`select id from ${admin(t)} where coalesce(to_jsonb(${admin(t)})->>'status', '') <> 'cancelled' limit 1`;
      if (!row) continue;
      await expect(admin`update ${admin(t)} set id = gen_random_uuid() where id = ${row.id}`, t).rejects.toThrow(/cannot be changed/); tried++;
    }
    expect(tried).toBeGreaterThan(3);
  });
});

describe("reminders", () => {
  /** Runs the job as if the due date were n days from today, then undoes everything. */
  const at = (id: string, left: number[], check: (keys: string[], titles: string[]) => void, who = u.founder, before: (sql: Q) => Promise<unknown> = async () => {}) => admin.begin(async (sql) => {
    await sql`delete from notifications where href = ${`/returns/${id}`}`;
    await before(sql);
    for (const n of left) { await sql`update gst_filings set due_date = app.today() + ${n}::int, due_note = 'test' where id = ${id}`; await sql`select app.send_filing_reminders()`; await sql`select app.send_filing_reminders()`; }
    const rows = await sql`select once_key, title from notifications where user_id = ${who.id} and href = ${`/returns/${id}`} order by id`;
    check(rows.map((r) => r.once_key.slice(37)).sort(), rows.map((r) => r.title));
    throw new Error("undo");
  }).catch((e) => { if (e.message !== "undo") throw e; });
  it("7, 3 and 1 day before, then once a day while late, never twice", async () => {
    const r = await registration(last), id = await filing(r, "gstr1", last);
    await at(id, [8], (k) => expect(k).toEqual([]));
    await at(id, [7, 6, 3, 2, 1, 0], (k) => expect(k).toEqual(["1", "3", "7"]));
    await at(id, [-1], (k, t) => { expect(k).toEqual([`late ${today}`]); expect(t[0]).toMatch(/is overdue$/); });
    await at(id, [5], (k, t) => { expect(k).toEqual(["7"]); expect(t[0]).toMatch(/is due in 5 days$/); });
  });
  it("goes to the founder and the person responsible, or to accountants when there is none", async () => {
    const r = await registration(last), id = await filing(r, "gstr3b", last);
    await at(id, [3], (k) => expect(k.length).toBe(1), u.accountant);
    await at(id, [3], (k) => expect(k.length).toBe(0), u.ca);
    const give = (sql: Q) => sql`update gst_filings set responsible_id = ${u.ca.id} where id = ${id}`;
    await at(id, [3], (k) => expect(k.length).toBe(1), u.ca, give);
    await at(id, [3], (k) => expect(k.length).toBe(0), u.accountant, give);
    await at(id, [3], (k) => expect(k.length).toBe(0), u.sales);
  });
  it("the daily job can run it without a person, and nothing else", async () => {
    expect(typeof (await server`select app.send_filing_reminders() as n`)[0].n).toBe("number");
    await expect(server`select app.ensure_filings()`).rejects.toThrow(/permission denied/);
  });
});

describe("what each role cannot do", () => {
  const tables = ["gst_filings", "gstr3b_figures", "gstr2b_imports", "gstr2b_lines", "reconciliation_matches", "ims_actions", "export_log"];
  it.each(["sales", "store"] as Role[])("%s sees nothing of the GST centre and can start nothing", async (role) => {
    const r = await registration(last), id = await filing(r, "gstr1", last);
    await import2b(r, [line2b()]);
    for (const t of tables) expect((await as(u[role], (sql) => sql`select * from ${sql(t)}`)).length, t).toBe(0);
    for (const go of [(sql: Q) => markSql(sql, id), (sql: Q) => sql`select app.skip_return(${id}, 'long enough')`, (sql: Q) => sql`select app.lock_returns(${id})`, (sql: Q) => sql`select app.record_export('ca_pack', 'x', null, null)`, (sql: Q) => sql`select app.attach_acknowledgement(${id}, 'a.pdf', 'application/pdf', 1, 'p', ${"0".repeat(64)})`])
      await expect(as(u[role], go as (sql: Q) => Promise<unknown>)).rejects.toThrow(/Not allowed/);
    expect((await as(u[role], (sql) => sql`select * from app.filing_people()`)).length).toBe(0);
  });
  it("the CA reads, files and exports, but changes no figures", async () => {
    const r = await registration(last), id = await filing(r, "gstr3b", last);
    expect((await as(u.ca, (sql) => sql`select id from gst_filings where id = ${id}`)).length).toBe(1);
    await expect(as(u.ca, (sql) => sql`select app.set_3b_figure(${id}, 'interest', 1, 0, 0, 'why')`)).rejects.toThrow(/Not allowed/);
    await expect(import2b(r, [line2b()], last, u.ca)).rejects.toThrow(/Not allowed/);
    await expect(as(u.ca, (sql) => sql`select app.accept_match(${r.id}, 'k', 'a', ${id}, 'long enough')`)).rejects.toThrow(/Not allowed/);
    await as(u.ca, (sql) => sql`select app.record_export('ca_pack', ${`pack ${r.gstin}`}, null, null)`);
    expect((await admin`select title from notifications where kind = 'bulk_export' and body = ${`pack ${r.gstin}`} and user_id = ${u.founder.id}`)[0].title).toBe("Test ca downloaded the CA pack");
  });
  it("nobody writes to these tables directly, and without 2FA nobody reads them", async () => {
    const r = await registration(last), id = await filing(r, "gstr1", last);
    for (const role of roles) {
      await expect(as(u[role], (sql) => sql`update gst_filings set status = 'filed', reference = 'x', filed_on = app.today() where id = ${id}`)).rejects.toThrow(/permission denied/);
      await expect(as(u[role], (sql) => sql`insert into export_log (kind, detail) values ('tally', 'x')`)).rejects.toThrow(/permission denied/);
      await expect(as(u[role], (sql) => sql`delete from gst_filings where id = ${id}`)).rejects.toThrow(/permission denied/);
    }
    const weak = await makeUser("founder", { aal: "aal1" });
    expect((await as(weak, (sql) => sql`select * from gst_filings`)).length).toBe(0);
    await expect(as(weak, (sql) => markSql(sql, id))).rejects.toThrow(/Not allowed/);
  });
  it("typed figures are locked once filed, and an acknowledgement cannot be removed", async () => {
    const r = await registration(last), g1 = await filing(r, "gstr1", last), id = await filing(r, "gstr3b", last);
    const set = (v: number) => as(u.accountant, (sql) => sql`select app.set_3b_figure(${id}, 'interest', ${v}, 0, 0, 'Portal')`);
    await set(5); await set(0); expect((await admin`select * from gstr3b_figures where filing_id = ${id}`).length).toBe(0); await set(7);
    const attach = () => as(u.ca, (sql) => sql`select app.attach_acknowledgement(${id}, 'a.pdf', 'application/pdf', 1, ${randomUUID()}, ${"0".repeat(64)})`);
    await expect(attach()).rejects.toThrow(/Mark the return as filed first/);
    await mark(g1); await mark(id); await attach();
    await expect(set(9)).rejects.toThrow(/no longer open/);
    expect((await as(u.founder, (sql) => sql`delete from attachments where filing_id = ${id}`).catch((e) => e.message))).toMatch(/must be kept/);
    expect((await as(u.store, (sql) => sql`select * from attachments where filing_id = ${id}`)).length).toBe(0);
  });
});
