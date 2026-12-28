import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

type Q = Parameters<Parameters<typeof as>[1]>[0];
const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"];
const u = {} as Record<Role, TestUser>;
const letters = () => [...randomUUID().replace(/\D/g, "").padEnd(5, "7").slice(-5)].map((d) => "ABCDEFGHJK"[Number(d)]).join("");
const gstin = (state: string) => { const b = `${state}${letters()}1234K1Z`; return b + gstinCheckDigit(b); };
const HOUR = 3_600_000, DAY = 24 * HOUR;
const ago = (ms: number) => new Date(Date.now() - ms), ahead = (ms: number) => new Date(Date.now() + ms);
let g = "", mine = "", today = "", goods = "", service = "";
const far = {} as { id: string; bill: string }, near = {} as { id: string; bill: string };
let counter = Math.floor(Math.random() * 1e10);
const number = () => String(330000000000 + ++counter);

beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  today = (await admin`select app.today()::text as d`)[0].d;
  await admin`update company set turnover_band = 'upto_5cr'`;
  await as(u.founder, async (sql) => {
    mine = gstin("33");
    [{ id: g }] = await sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${mine}, 'x', 'Chennai', '600001', 'monthly') returning id`;
    const party = async (state: string, registered: boolean) => {
      const [c] = await sql`insert into customers (name, registration, gstin) values ('Gov buyer', ${registered ? "registered" : "unregistered"}, ${registered ? gstin(state) : null}) returning id`;
      const [a] = await sql`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', 'x', 'Town', ${state}, '560001') returning id`;
      return { id: c.id as string, bill: a.id as string };
    };
    Object.assign(far, await party("29", true)); Object.assign(near, await party("33", false));
    const item = async (kind: string, hsn: string) => (await sql`insert into items (code, name, kind, hsn, unit, tax_category_id) select ${`G${randomUUID().slice(0, 8)}`.toUpperCase()}, 'Gov item', ${kind}, ${hsn}, 'NOS', id from tax_categories where code = 'gst_18' returning id`)[0].id as string;
    goods = await item("goods", "8504"); service = await item("service", "9987");
  });
});
afterAll(async () => { await admin`update company set turnover_band = 'upto_5cr'`; await Promise.all([admin.end(), server.end()]); });

type Opts = { type?: string; amount?: number; date?: string; local?: boolean; nature?: "goods" | "service"; extra?: Record<string, unknown> };
/** Issues one line worth `amount` plus 18%. */
async function issued(o: Opts = {}) {
  const type = o.type ?? "tax_invoice", amount = o.amount ?? 50000, tax = amount * 0.18, to = o.local ? near : far;
  const [table, lines] = ({ delivery_challan: ["delivery_challans", "delivery_challan_lines"], credit_note: ["credit_debit_notes", "credit_debit_note_lines"] } as Record<string, string[]>)[type] ?? ["invoices", "invoice_lines"];
  const split = o.local ? { cgst: tax / 2, sgst: tax / 2, igst: 0 } : { cgst: 0, sgst: 0, igst: tax };
  let from = g, seller = mine;
  // Numbers must follow the dates, so an older document gets a registration of its own.
  if (o.date && o.date !== today) { seller = gstin("33"); [{ id: from }] = await as(u.founder, (sql) => sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${seller}, 'x', 'Chennai', '600001', 'monthly') returning id`) as unknown as { id: string }[]; }
  const d = await as(u.founder, async (sql) => {
    const [d] = await sql`insert into ${sql(table)} ${sql({ document_type: type, gstin_id: from, customer_id: to.id, billing_address_id: to.bill, document_date: o.date ?? today, supply: "domestic", place_of_supply: o.local ? "33" : "29", taxable: amount, ...split, total: amount + tax, ...o.extra } as unknown as Record<string, string>)} returning id, updated_at::text as v`;
    const part = { nature: o.nature ?? "goods", hsn: "8504", taxable: amount.toFixed(2), rate: "18", cgst: split.cgst.toFixed(2), sgst: split.sgst.toFixed(2), igst: split.igst.toFixed(2) };
    await sql`insert into ${sql(lines)} (document_id, position, item_id, name, kind, hsn, unit, tax_category_id, quantity, unit_price, gross, discount, invoice_discount, freight, taxable, tax, serials, parts)
      select ${d.id}, 1, id, name, kind, hsn, unit, tax_category_id, 1, ${amount}, ${amount}, 0, 0, 0, ${amount}, ${tax}, '{}', ${sql.json([part])} from items where id = ${o.nature === "service" ? service : goods}`;
    return d;
  });
  const n = (await as(u.founder, (sql) => sql`select app.issue_document(${type}, ${d.id}, ${d.v}) as n`))[0].n as string;
  return { id: d.id as string, n, type, table, seller, total: amount + tax };
}
type Doc = Awaited<ReturnType<typeof issued>>;
const carry = { mode: "road", vehicle_type: "regular", vehicle_number: "TN01AB1234", transporter_id: "", transporter_name: "", transport_document: "", transport_document_date: null, distance_km: 350, from_pincode: "600001", to_pincode: "560001", ship_to_gstin: "", purpose_note: "" };
const prepare = (d: Doc, o: object = {}, who = u.founder) => as(who, (sql) => sql`select app.prepare_eway(${d.table}, ${d.id}, ${sql.json({ ...carry, ...o })}) as id`).then((r) => r[0].id as string);
const record = (id: string, o: { n?: string; at?: Date; until?: Date | null; source?: string } = {}, who = u.founder) => as(who, (sql) => sql`select app.record_eway(${id}, ${o.n ?? number()}, ${o.at ?? ago(60_000)}, ${o.until === undefined ? ahead(2 * DAY) : o.until}, ${o.source ?? "typed"})`);
const live = async (d?: Doc, o: Parameters<typeof record>[1] = {}, p: object = {}) => { const id = await prepare(d ?? await issued(), p); await record(id, o); return id; };
const move = (id: string, o: { at?: Date; valid?: Date | null } = {}, who = u.founder) => as(who, (sql) => sql`select app.change_eway_vehicle(${id}, ${sql.json({ mode: "road", vehicle_number: "KA01XY9999", transport_document: "", transport_document_date: null, place: "Hosur", state_code: "33", reason: "breakdown", note: "" })}, ${o.at ?? new Date()}, ${o.valid ?? null})`);
const extend = (id: string, valid: Date | null, o: { at?: Date; km?: number } = {}, who = u.founder) => as(who, (sql) => sql`select app.extend_eway(${id}, ${sql.json({ mode: "road", vehicle_number: "KA01XY9999", transport_document: "", place: "Hosur", state_code: "33", pincode: "635109", remaining_km: o.km ?? 100, reason: "accident", note: "" })}, ${o.at ?? new Date()}, ${valid})`);
const cancel = (id: string, who = u.founder, at = new Date()) => as(who, (sql) => sql`select app.cancel_eway(${id}, 'Order cancelled', ${at})`);
const cancelDoc = (d: Doc) => as(u.founder, (sql) => sql`select app.cancel_document(${d.type}, ${d.id}, 'wrong entry')`);
const movement = (d: Doc) => as(u.founder, (sql) => sql`select * from eway_movements where id = ${d.id}`).then((r) => r[0]);
/** Rewrites times as the database owner, with triggers off, to stand in for time passing. */
const shift = (id: string, made: Date, until: Date | null) => admin.begin(async (sql) => { await sql`set local session_replication_role = replica`; await sql`update eway_bills set generated_at = ${made}, valid_until = ${until} where id = ${id}`; });
const daysAgo = async (n: number) => (await admin`select (app.today() - ${n}::int)::text as d`)[0].d as string;

describe("when an e-way bill is needed", () => {
  it("counts tax, and only above the limit", async () => {
    expect(await movement(await issued({ amount: 42000 }))).toMatchObject({ required: false, value: "49560.00", limit_amount: "50000.00" });
    expect(await movement(await issued({ amount: 43000 }))).toMatchObject({ required: true, value: "50740.00" });
  });
  it("services do not count, and job work to another state always does", async () => {
    expect(await movement(await issued({ nature: "service" }))).toBeUndefined();
    expect((await movement(await issued({ type: "delivery_challan", amount: 100, extra: { purpose: "job_work" } }))).required).toBe(true);
    expect((await movement(await issued({ type: "delivery_challan", amount: 100, local: true, extra: { purpose: "job_work" } }))).required).toBe(false);
  });
  it("a state's own limit applies only inside that state, from its date, and only the founder sets it", async () => {
    const set = (who: TestUser, from = today) => as(who, (sql) => sql`select app.set_state_limit('33', 100000, ${from}, 'Test notification')`);
    for (const r of roles.filter((r) => r !== "founder")) await expect(set(u[r]), r).rejects.toThrow(/Not allowed/);
    const local = await issued({ local: true }), away = await issued();
    expect((await movement(local)).required).toBe(true);
    await set(u.founder);
    try {
      expect(await movement(local)).toMatchObject({ required: false, limit_amount: "100000.00" });
      expect((await movement(away)).required).toBe(true);
      expect((await movement(await issued({ local: true, date: await daysAgo(1) }))).required).toBe(true);
    } finally { await admin.begin(async (sql) => { await sql`set local session_replication_role = replica`; await sql`delete from state_eway_limits where state_code = '33'`; }); }
  });
});

describe("who may do what", () => {
  it("office does all, the store only challans, others nothing", async () => {
    const may: Record<string, Role[]> = { invoice: ["founder", "accountant"], challan: ["founder", "accountant", "store"] };
    for (const [kind, allowed] of Object.entries(may)) for (const r of roles) {
      const d = await issued(kind === "challan" ? { type: "delivery_challan", extra: { purpose: "supply" } } : {});
      const ready = await issued(kind === "challan" ? { type: "delivery_challan", extra: { purpose: "supply" } } : {});
      const active = await live(ready);
      const tries: [string, () => Promise<unknown>][] = [
        ["prepare", () => prepare(d, {}, u[r])], ["skip", () => as(u[r], (sql) => sql`select app.skip_eway(${d.table}, ${d.id}, 'By hand')`)], ["vehicle", () => move(active, {}, u[r])], ["cancel", () => cancel(active, u[r])],
      ];
      for (const [what, run] of tries) if (allowed.includes(r)) await run(); else await expect(run(), `${r} ${what} ${kind}`).rejects.toThrow(/Not allowed/);
      if (!allowed.includes(r)) { const p = await prepare(d); await expect(record(p, {}, u[r])).rejects.toThrow(/Not allowed/); await expect(as(u[r], (sql) => sql`select app.discard_eway(${p})`)).rejects.toThrow(/Not allowed/); await expect(extend(active, ahead(5 * DAY), {}, u[r])).rejects.toThrow(/Not allowed/); }
    }
  });
  it("nobody can write to the tables directly, and nobody without 2FA sees them", async () => {
    const id = await live(), weak = await makeUser("founder", { aal: "aal1" });
    for (const r of roles) for (const q of [(s: Q) => s`update eway_bills set valid_until = now() + interval '1 year' where id = ${id}`, (s: Q) => s`delete from eway_bills where id = ${id}`, (s: Q) => s`insert into einvoice_records (irn) values ('x')`,
      (s: Q) => s`insert into document_sends (document_type) values ('tax_invoice')`, (s: Q) => s`update gov_request_log set response = null`, (s: Q) => s`insert into app.environment (name) values ('x')`]) await expect(as(u[r], q), r).rejects.toThrow(/permission denied/);
    for (const t of ["eway_bills", "eway_movements", "state_eway_limits"]) expect(await as(weak, (sql) => sql`select 1 from ${sql(t)}`), t).toHaveLength(0);
  });
  it("even the database owner cannot quietly change or delete one the portal issued", async () => {
    const id = await live();
    await expect(admin`update eway_bills set number = '999999999999' where id = ${id}`).rejects.toThrow();
    await expect(admin`delete from eway_bills where id = ${id}`).rejects.toThrow();
  });
});

describe("life of an e-way bill", () => {
  it("one per document, one document per number", async () => {
    const d = await issued(), n = number(), id = await prepare(d);
    expect(await prepare(d, { distance_km: 10 })).toBe(id); // preparing again changes it
    await record(id, { n });
    await expect(prepare(d)).rejects.toThrow(/already has/);
    await expect(record(await prepare(await issued()), { n })).rejects.toMatchObject({ constraint_name: "eway_number" });
    await cancel(id);
    await prepare(d); // after a cancellation a new one may be made
  });
  it("refuses documents older than 180 days, drafts, services and invoices made from a challan", async () => {
    await expect(prepare(await issued({ date: await daysAgo(181) }))).rejects.toThrow(/more than 180 days/);
    await prepare(await issued({ date: await daysAgo(180) }));
    await expect(prepare(await issued({ nature: "service" }))).rejects.toThrow(/no goods/);
    const c = await issued({ type: "delivery_challan", extra: { purpose: "supply" } });
    await expect(prepare(await issued({ extra: { challan_id: c.id } }))).rejects.toThrow(/from the challan/);
  });
  it("checks the number and the dates", async () => {
    const id = await prepare(await issued());
    await expect(record(id, { n: "123" })).rejects.toMatchObject({ constraint_name: "eway_number_form" });
    await expect(record(id, { at: ahead(HOUR) })).rejects.toThrow(/future/); await expect(record(id, { at: ago(3 * DAY) })).rejects.toThrow(/older than its document/);
    await expect(record(id, { until: null })).rejects.toThrow(/until when/); await expect(record(id, { until: ahead(361 * DAY) })).rejects.toThrow(/Check the date/);
  });
  it("Part A only: valid once the vehicle is added, within 15 days", async () => {
    const id = await live(undefined, { until: null }, { mode: "", vehicle_number: "", transporter_id: gstin("33") });
    await expect(extend(id, ahead(DAY))).rejects.toThrow(/Add the vehicle first/); await expect(move(id)).rejects.toThrow(/until when/);
    await shift(id, ago(16 * DAY), null); await expect(move(id, { valid: ahead(DAY) })).rejects.toThrow(/within 15 days/);
    await shift(id, ago(14 * DAY), null); await move(id, { valid: ahead(DAY) });
    expect((await admin`select vehicle_number, valid_until is not null as ok from eway_bills where id = ${id}`)[0]).toEqual({ vehicle_number: "KA01XY9999", ok: true });
  });
  it("cancelled only within 24 hours", async () => {
    const id = await live();
    await shift(id, ago(25 * HOUR), ahead(DAY)); await expect(cancel(id)).rejects.toThrow(/within 24 hours/);
    await shift(id, ago(23 * HOUR), ahead(DAY)); await cancel(id);
    await expect(move(id)).rejects.toThrow(/has changed/);
  });
  it("extended only 8 hours around expiry, up to 360 days, never for a longer distance", async () => {
    const id = await live();
    await shift(id, ago(2 * DAY), ahead(9 * HOUR)); await expect(extend(id, ahead(2 * DAY))).rejects.toThrow(/8 hours/);
    await shift(id, ago(2 * DAY), ago(9 * HOUR)); await expect(extend(id, ahead(2 * DAY))).rejects.toThrow(/8 hours/); await expect(move(id)).rejects.toThrow(/expired/);
    await shift(id, ago(2 * DAY), ago(7 * HOUR)); await expect(extend(id, ahead(2 * DAY), { km: 351 })).rejects.toThrow(/350 km/); await expect(extend(id, ago(8 * HOUR))).rejects.toThrow(/later/);
    await extend(id, ahead(2 * DAY));
    await shift(id, ago(359 * DAY), ahead(HOUR)); await expect(extend(id, ahead(2 * DAY))).rejects.toThrow(/360 days/); await extend(id, ahead(20 * HOUR));
    expect((await admin`select count(*)::int as n from eway_events where eway_bill_id = ${id}`)[0].n).toBe(2);
  });
  it("closing waits for the founder's switch", async () => {
    const id = await live(), close = () => as(u.founder, (sql) => sql`select app.close_eway(${id}, now())`);
    await expect(close()).rejects.toThrow(/not in force/);
    for (const r of roles.filter((r) => r !== "founder")) expect((await as(u[r], (sql) => sql`update settings set value = 'true' where key = 'eway_ship_to_and_closure'`).catch(() => ({ count: 0 }))).count, r).toBe(0);
    await as(u.founder, (sql) => sql`update settings set value = 'true' where key = 'eway_ship_to_and_closure'`);
    try { await close(); } finally { await as(u.founder, (sql) => sql`update settings set value = 'false' where key = 'eway_ship_to_and_closure'`); }
  });
  it("an invoice cannot be cancelled while its e-way bill is in force", async () => {
    const d = await issued(), id = await live(d);
    await expect(cancelDoc(d)).rejects.toThrow(/is in force/);
    await cancel(id); await cancelDoc(d);
    const p = await issued(); await prepare(p); await cancelDoc(p);
    expect(await admin`select 1 from eway_bills where invoice_id = ${p.id}`).toHaveLength(0);
  });
  it("is in the audit log", async () => { const id = await live(); expect((await admin`select count(*)::int as n from audit_log where table_name = 'eway_bills' and row_id = ${id}`)[0].n).toBeGreaterThanOrEqual(2); });
});

const IRN = () => [...Array(4)].map(() => randomUUID().replaceAll("-", "")).join("").slice(0, 64);
const qr = (d: Doc, irn: string, o: object = {}) => ["e30", Buffer.from(JSON.stringify({ data: JSON.stringify({ SellerGstin: d.seller, DocNo: d.n, TotInvVal: d.total, Irn: irn, ...o }) })).toString("base64url"), "c2ln"].join(".");
const register = (d: Doc, o: { irn?: string; text?: string; at?: Date; source?: string; who?: TestUser } = {}) => { const irn = o.irn ?? IRN(); return as(o.who ?? u.founder, (sql) => sql`select app.record_einvoice(${d.type}, ${d.id}, ${irn}, '112010000011474', ${o.at ?? ago(1000)}, ${o.text ?? qr(d, irn)}, ${o.source ?? "typed"}) as id`).then((r) => r[0].id as string); };
const sent = (d: Doc, who = u.founder) => as(who, (sql) => sql`select app.mark_sent(${d.type}, ${d.id}, 'email')`);
const band = (b: string) => admin`update company set turnover_band = ${b}`;

describe("e-invoices", () => {
  it("below 5 crore: no IRN is taken, and an invoice can be marked as sent", async () => {
    await band("upto_5cr");
    const d = await issued();
    await expect(register(d)).rejects.toThrow(/does not apply/);
    await sent(d, u.sales); await expect(sent(d, u.store)).rejects.toThrow(/Not allowed/); await expect(sent(d, u.ca)).rejects.toThrow(/Not allowed/);
  });
  describe("above 5 crore", () => {
    beforeAll(async () => { await band("5_to_10cr"); });
    afterAll(async () => { await band("upto_5cr"); });
    it("a business invoice cannot be marked as sent without an IRN; a consumer one can", async () => {
      const d = await issued();
      await expect(sent(d)).rejects.toThrow(/not a valid invoice without an IRN/);
      await register(d); await sent(d);
      await sent(await issued({ local: true }));
    });
    it("only founder and accountant may record one", async () => {
      const d = await issued();
      for (const r of ["sales", "store", "ca"] as const) await expect(register(d, { who: u[r] }), r).rejects.toThrow(/Not allowed/);
      await register(d, { who: u.accountant });
      expect(await as(u.store, (sql) => sql`select 1 from einvoice_records`)).toHaveLength(0);
    });
    it("refuses a signed QR that belongs to something else", async () => {
      const d = await issued(), irn = IRN();
      const cases: [string, RegExp][] = [["hello", /not the signed QR/], ["a.b.c", /not the signed QR/], [qr(d, IRN()), /different IRN/], [qr(d, irn, { DocNo: "X-1" }), /is for document X-1/], [qr(d, irn, { SellerGstin: "33AAAAA0000A1Z5" }), /is for document/], [qr(d, irn, { TotInvVal: 1 }), /registered Rs 1/]];
      for (const [text, error] of cases) await expect(register(d, { irn, text }), text.slice(0, 20)).rejects.toThrow(error);
      await expect(register(d, { irn: "abc", text: qr(d, "abc") })).rejects.toMatchObject({ constraint_name: "irn_form" });
      await register(d, { irn }); await expect(register(d)).rejects.toThrow(/already has an IRN/);
    });
    it("cancelled within 24 hours, after the e-way bill, and before the invoice", async () => {
      const d = await issued(), r = await register(d), e = await live(d);
      const drop = (at = new Date(), who = u.founder) => as(who, (sql) => sql`select app.cancel_einvoice(${r}, 'Mistake', ${at})`);
      for (const x of ["sales", "store", "ca"] as const) await expect(drop(new Date(), u[x])).rejects.toThrow(/Not allowed/);
      await expect(cancelDoc(d)).rejects.toThrow(/has an IRN/); await expect(drop()).rejects.toThrow(/e-way bill first/);
      await cancel(e); await drop(); await expect(sent(d)).rejects.toThrow(/without an IRN/); await expect(register(d)).rejects.toThrow(/only once/); await cancelDoc(d);
    });
    it("too late to cancel after 24 hours", async () => {
      const d = await issued({ date: await daysAgo(3) }), r = await register(d, { at: ago(25 * HOUR) });
      await expect(as(u.founder, (sql) => sql`select app.cancel_einvoice(${r}, 'Mistake', now())`)).rejects.toThrow(/within 24 hours/);
    });
    it("a credit note needs its own IRN", async () => {
      const i = await issued(), n = await issued({ type: "credit_note", amount: 1000, extra: { invoice_id: i.id, reason: "price_change" } });
      await expect(sent(n)).rejects.toThrow(/without an IRN/); await register(n); await sent(n);
    });
  });
});

describe("test numbers and the request log", () => {
  it("test numbers are refused unless this is a development database", async () => {
    const id = await prepare(await issued());
    await admin.begin(async (sql) => {
      await sql`delete from app.environment`;
      await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: u.founder.id, session_id: u.founder.sessionId, aal: "aal2" })}, true)`;
      await expect(sql.savepoint((s) => s`select app.record_eway(${id}, 'TEST-1', now(), now() + interval '1 day', 'test')`)).rejects.toThrow(/not accepted here/);
      throw new Error("undo");
    }).catch((e) => { if (e.message !== "undo") throw e; });
    await expect(record(id, { n: "TEST-1", source: "typed" })).rejects.toMatchObject({ constraint_name: "eway_number_form" });
    await record(id, { n: `TEST-${randomUUID().slice(0, 8).toUpperCase()}`, source: "test" });
    expect((await admin`select is_test from eway_bills where id = ${id}`)[0].is_test).toBe(true);
  });
  it("one request at a time for the same thing, answered only by its sender, seen only by the office", async () => {
    const subject = randomUUID(), start = (who = u.founder) => as(who, (sql) => sql`select app.start_gov_request('gsp', 'eway.generate', ${subject}, '{}') as id`).then((r) => r[0].id as string);
    for (const r of ["sales", "ca"] as const) await expect(start(u[r])).rejects.toThrow(/Not allowed/);
    const results = await Promise.allSettled([start(), start(), start()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const id = (results.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<string>).value;
    const finish = (who: TestUser) => as(who, (sql) => sql`select app.finish_gov_request(${id}, true, 200, 1, '{}', null)`);
    await expect(finish(u.accountant)).rejects.toThrow(/Not allowed/); await finish(u.founder); await start();
    for (const r of roles) expect((await as(u[r], (sql) => sql`select 1 from gov_request_log where subject_id = ${subject}`)).length > 0, r).toBe(["founder", "accountant"].includes(r));
  });
});
