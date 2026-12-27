import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { admin, as, makeUser, server, type Role, type TestUser } from "./helpers";

const roles: Role[] = ["founder", "accountant", "sales", "store", "ca"];
const u = {} as Record<Role, TestUser>;
let gstinId = "";
let n = 0;
/** Made-up but well-formed GSTIN. */
export function fakeGstin(state = "33") {
  const letters = [...String(process.pid * 100 + n++).padStart(9, "0")].map((d) => "ABCDEFGHIJ"[Number(d)]).join("");
  const base = `${state}${letters.slice(-5)}1234K1Z`;
  return base + gstinCheckDigit(base);
}

beforeAll(async () => {
  for (const r of roles) u[r] = await makeUser(r);
  const [g] = await as(u.founder, (sql) => sql`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency)
    values (${fakeGstin()}, '1 Test Road', 'Chennai', '600001', 'monthly') returning id, state_code`);
  gstinId = g.id;
  expect(g.state_code).toBe("33");
});
afterAll(async () => { await Promise.all([admin.end(), server.end()]); });

const customer = (sql: Parameters<Parameters<typeof as>[1]>[0], name: string) =>
  sql`insert into customers (name, registration) values (${name}, 'unregistered') returning id`;

describe("who may change masters", () => {
  const can: Record<string, Role[]> = {
    customers: ["founder", "accountant", "sales"],
    vendors: ["founder", "accountant"],
    items: ["founder", "accountant"],
    tax: ["founder", "accountant"],
    bank: ["founder"],
    company: ["founder"],
  };
  it.each(roles)("%s", async (r) => {
    const attempts: Record<string, () => Promise<boolean>> = {
      customers: async () => (await as(u[r], (sql) => customer(sql, `C ${r}`))).length === 1,
      vendors: async () => (await as(u[r], (sql) => sql`insert into vendors (name, registration) values ('V', 'unregistered') returning id`)).length === 1,
      items: async () => (await as(u[r], (sql) => sql`insert into items (code, name, kind, hsn, unit, tax_category_id)
        select ${`IT-${r}-${u[r].id.slice(0, 6)}`.toUpperCase()}, 'X', 'goods', '8504', 'NOS', id from tax_categories where code = 'gst_18' returning id`)).length === 1,
      tax: async () => (await as(u[r], (sql) => sql`insert into tax_categories (code, name) values (${`t_${r}_${u[r].id.slice(0, 6)}`}, 'T') returning id`)).length === 1,
      bank: async () => (await as(u[r], (sql) => sql`insert into company_bank_accounts (account_name, bank_name, account_number, ifsc) values ('A', 'Bank', '123456789012', 'TEST0123456')`)).count === 1,
      company: async () => (await as(u[r], (sql) => sql`update company set phone = '1'`)).count === 1,
    };
    for (const [what, attempt] of Object.entries(attempts)) {
      const ok = await attempt().catch((e) => { if (e.code !== "42501") throw e; return false; });
      expect(ok, `${r} ${what}`).toBe(can[what].includes(r));
    }
  });

  it("nobody can delete a master record", async () => {
    for (const t of ["customers", "vendors", "items", "tax_rates", "addresses", "number_series", "company"])
      await expect(as(u.founder, (sql) => sql.unsafe(`delete from ${t}`)), t).rejects.toThrow(/permission denied/);
  });

  it("sales cannot see vendors or their addresses, nor add a vendor address", async () => {
    const [v] = await as(u.founder, (sql) => sql`insert into vendors (name, registration) values ('Secret vendor', 'unregistered') returning id`);
    const add = (who: TestUser) => as(who, (sql) => sql`insert into addresses (vendor_id, kind, line1, city, state_code, pincode) values (${v.id}, 'billing', 'x', 'x', '33', '600001')`);
    await expect(add(u.sales)).rejects.toThrow(/row-level security/);
    await add(u.founder);
    expect((await as(u.sales, (sql) => sql`select 1 from vendors`)).length).toBe(0);
    expect((await as(u.sales, (sql) => sql`select 1 from addresses where vendor_id is not null`)).length).toBe(0);
  });

  it("bank details: full for founder and accountant, last four digits for the CA, nothing for others", async () => {
    const full = (r: Role) => as(u[r], (sql) => sql`select 1 from company_bank_accounts`).then((x) => x.length > 0);
    const masked = (r: Role) => as(u[r], (sql) => sql`select * from app.masked_bank_accounts()`);
    expect([await full("founder"), await full("accountant"), await full("sales"), await full("store"), await full("ca")]).toEqual([true, true, false, false, false]);
    expect((await masked("ca"))[0].account_last4).toBe("9012");
    expect((await masked("sales")).length).toBe(0);
    expect((await as(u.ca, (sql) => sql`select 1 from audit_log where table_name = 'company_bank_accounts'`)).length).toBe(0);
    expect((await as(u.founder, (sql) => sql`select 1 from audit_log where table_name = 'company_bank_accounts'`)).length).toBeGreaterThan(0);
    const [note] = await as(u.founder, (sql) => sql`select body from notifications where kind = 'bank_changed' limit 1`);
    expect(note.body).toContain("9012");
    expect(note.body).not.toContain("123456789012");
  });
});

describe("the database refuses wrong data", () => {
  it("checks the GSTIN digit, and agrees with the app", async () => {
    for (let i = 0; i < 300; i++) {
      const g = fakeGstin(["33", "07", "29", "97"][i % 4]);
      const wrong = g.slice(0, 14) + (g[14] === "A" ? "B" : "A");
      const [r] = await admin`select app.gstin_valid(${g}) as good, app.gstin_valid(${wrong}) as bad`;
      expect(r).toEqual({ good: true, bad: false });
    }
  });
  it("needs a GSTIN for registered customers, with the matching PAN, once only", async () => {
    const g = fakeGstin();
    const add = (gstin: string | null, pan: string | null) => as(u.sales, (sql) => sql`insert into customers (name, registration, gstin, pan) values ('R', 'registered', ${gstin}, ${pan})`);
    await expect(add(null, null)).rejects.toThrow(/check constraint/);
    await expect(add(g, "AAAAA0000A")).rejects.toThrow(/check constraint/);
    await add(g, g.slice(2, 12));
    await expect(add(g, g.slice(2, 12))).rejects.toThrow(/customers_gstin/);
  });
  it("allows the 70:30 rate only on Solar EPC items", async () => {
    const add = (kind: string, hsn: string, svc: string | null, cat: string) => as(u.founder, (sql) => sql`
      insert into items (code, name, kind, hsn, service_hsn, unit, tax_category_id) select ${`K${Date.now()}${n++}`}, 'X', ${kind}, ${hsn}, ${svc}, 'NOS', id from tax_categories where code = ${cat}`);
    await expect(add("works", "995461", null, "solar_epc")).rejects.toThrow(/70:30/);
    await expect(add("solar_epc", "8541", "9954", "gst_5")).rejects.toThrow(/70:30/);
    await add("solar_epc", "8541", "9954", "solar_epc");
    await add("works", "995461", null, "gst_18");
  });
});

describe("tax rates by date", () => {
  const rate = (code: string, date: string) => admin`select (app.rate_on(id, ${date})).rate as r from tax_categories where code = ${code}`.then((x) => x[0].r);
  it("the document date decides", async () => {
    expect(await rate("solar_devices", "2025-09-21")).toBe("12.00");
    expect(await rate("solar_devices", "2025-09-22")).toBe("5.00");
    await expect(rate("solar_devices", "2020-01-01")).rejects.toThrow(/No tax rate is recorded for 01-01-2020/);
  });
  it("rates cannot overlap or be rewritten", async () => {
    await expect(as(u.founder, (sql) => sql`insert into tax_rates (category_id, rate, effective_from, source) select id, 9, '2026-01-01', 'x' from tax_categories where code = 'solar_devices'`)).rejects.toThrow(/no_overlap/);
    await expect(as(u.founder, (sql) => sql`update tax_rates set rate = 1 where rate = 5`)).rejects.toThrow(/cannot be changed/);
  });
});

describe("document numbers", () => {
  const take = (date: string, type = "tax_invoice") => admin.begin((sql) => sql`select app.allocate_number(${gstinId}, ${type}, ${date}) as n`).then((r) => r[0].n as string);

  it("20 people at the same moment get 20 consecutive numbers", async () => {
    const got = await Promise.all(Array.from({ length: 20 }, () => take("2026-12-28")));
    expect(got.sort()).toEqual(Array.from({ length: 20 }, (_, i) => `INV/26-27/${String(i + 1).padStart(4, "0")}`));
  });
  it("a failed document gives its number back", async () => {
    await expect(admin.begin(async (sql) => { await sql`select app.allocate_number(${gstinId}, 'tax_invoice', '2026-12-28')`; throw new Error("failed"); })).rejects.toThrow("failed");
    expect(await take("2026-12-28")).toBe("INV/26-27/0021");
  });
  it("a new financial year starts a new series", async () => {
    expect(await take("2027-03-31")).toBe("INV/26-27/0022");
    expect(await take("2027-04-01")).toBe("INV/27-28/0001");
  });
  it("the founder can continue an old series, until the app has used it", async () => {
    const set = (type: string) => as(u.founder, (sql) => sql`update number_series set prefix = ${`OLD-${type.slice(0, 2).toUpperCase()}-`}, next_number = 148, digits = 3 where gstin_id = ${gstinId} and document_type = ${type} and financial_year = '2026-27'`);
    await set("credit_note");
    expect(await take("2026-12-28", "credit_note")).toBe("OLD-CR-148");
    await expect(set("tax_invoice")).rejects.toThrow(/already been used/);
    await expect(as(u.founder, (sql) => sql`update number_series set prefix = 'TOO-LONG-PREFIX-' where gstin_id = ${gstinId} and document_type = 'quotation'`)).rejects.toThrow(/check constraint/);
  });
  it("users cannot take a number directly", async () => {
    await expect(as(u.founder, (sql) => sql`select app.allocate_number(${gstinId}, 'tax_invoice', '2026-12-28')`)).rejects.toThrow(/permission denied/);
  });
});
