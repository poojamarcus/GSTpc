import { createClient } from "@supabase/supabase-js";
import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
import { TOTP } from "otpauth";
import postgres from "postgres";
import { gstinCheckDigit } from "../../src/lib/tax/gstin";

const admin = postgres("postgres://postgres:postgres@127.0.0.1:54322/postgres", { max: 2 });
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const PASSWORD = "Bright7Turbine9Hill";
const stamp = Date.now();
/** Made-up but well-formed. */
const gstin = (state: string, letters: string) => { const b = `${state}${letters}1234K1Z`; return b + gstinCheckDigit(b); };
const OWN = gstin("33", "TESTA");
const errors: string[] = [];
let founder: Page;
let sales: Page;
const contexts: BrowserContext[] = [];

async function person(page: Page, role: string) {
  const email = `m-${role}-${stamp}@example.com`;
  const auth = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  await admin`insert into profiles (id, email, full_name, role_code, password_set_at) values (${data.user.id}, ${email}, ${`Test ${role}`}, ${role}, now())`;
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (role === "founder") {
    await page.getByRole("button", { name: /show the QR code/ }).click();
    const secret = (await page.getByTestId("totp-secret").textContent())!;
    await page.getByLabel("6-digit code from the app").fill(new TOTP({ secret }).generate());
    await page.getByRole("button", { name: "Finish" }).click();
  }
  await expect(page.getByRole("heading", { name: `Hello, Test ${role}` })).toBeVisible();
}

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  for (const role of ["founder", "sales"]) {
    const c = await browser.newContext({ baseURL: "http://127.0.0.1:3100" });
    contexts.push(c);
    const p = await c.newPage();
    p.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    p.on("pageerror", (e) => errors.push(e.message));
    await person(p, role);
    if (role === "founder") founder = p; else sales = p;
  }
});
test.afterAll(async () => { await Promise.all(contexts.map((c) => c.close())); await admin.end(); });

/** Someone else's request, sent with this person's session. */
async function replay(r: Request, page: Page) {
  const h = await r.allHeaders();
  const res = await page.context().request.post(new URL(r.url()).pathname, {
    headers: { "next-action": h["next-action"], "content-type": h["content-type"], accept: "text/x-component", origin: "http://127.0.0.1:3100" }, data: r.postDataBuffer()! });
  return res.text();
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

test("company settings: GSTIN, numbering, bank, logo", async () => {
  const p = founder;
  await p.getByRole("link", { name: "Company settings" }).click();
  await expect(p.getByText("No GSTIN yet")).toBeVisible();
  const g = p.getByRole("region").or(p.locator("section")).filter({ has: p.getByRole("heading", { name: "GST registrations" }) });
  await g.getByLabel("GSTIN", { exact: true }).fill(OWN.slice(0, 14) + (OWN[14] === "A" ? "B" : "A"));
  await g.getByLabel("GST returns are filed").selectOption("monthly");
  await g.getByLabel("Registered address line 1").fill("1 Test Road");
  await g.getByLabel("City or town").fill("Chennai");
  await g.getByLabel("PIN code").fill("600001");
  await g.getByRole("button", { name: "Add GSTIN" }).click();
  await expect(g.getByText("typing mistake")).toBeVisible();
  await expect(g.getByLabel("City or town")).toHaveValue("Chennai");
  await g.getByLabel("GSTIN", { exact: true }).fill(OWN.toLowerCase());
  await g.getByRole("button", { name: "Add GSTIN" }).click();
  await expect(p.getByText(`${OWN}, Tamil Nadu`)).toBeVisible();

  const series = p.getByRole("listitem").filter({ hasText: "Tax invoice" });
  await series.locator("summary").click();
  await series.getByLabel("Starts with").fill("pce/{fy}/");
  await series.getByLabel("Next number").fill("148");
  const [{ fy }] = await admin`select app.financial_year(app.today()) as fy`;
  await expect(series.getByText(`PCE/`, { exact: false }).first()).toBeVisible();
  await series.getByRole("button", { name: /^Save/ }).click();
  await expect(series.getByText("Numbering saved.")).toBeVisible();
  await p.reload();
  await expect(p.getByText(`PCE/${fy.slice(2)}/0148`)).toBeVisible();

  await p.getByText("Add the bank account").click();
  await p.getByLabel("Name on the account").fill("Test");
  await p.getByLabel("Bank", { exact: true }).fill("Test Bank");
  await p.getByLabel("Account number", { exact: true }).fill("123456789012");
  await p.getByLabel("Account number again").fill("123456789013");
  await p.getByLabel("IFSC").fill("TEST0123456");
  await p.getByRole("button", { name: "Save bank account" }).click();
  await expect(p.getByText("two account numbers are different")).toBeVisible();
  await p.getByLabel("Account number again").fill("123456789012");
  await p.getByRole("button", { name: "Save bank account" }).click();
  await expect(p.getByText("account ending 9012")).toBeVisible();

  const logo = p.getByLabel("Choose a logo image");
  await logo.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("<script>alert(1)</script>") });
  await p.getByRole("button", { name: "Save logo" }).click();
  await expect(p.getByText("Choose a PNG or JPG image.")).toBeVisible();
  await logo.setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
  await p.getByRole("button", { name: "Save logo" }).click();
  const img = p.getByAltText("Company logo");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1);
  await p.goto("/");
  await expect(p.getByText(/bank/i).first()).toBeVisible();
});

test("a customer with a delivery site; two people editing do not overwrite each other", async () => {
  const p = founder;
  const g = gstin("29", "CUSTA");
  await p.goto("/customers");
  await p.getByRole("link", { name: "Add customer" }).click();
  await p.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("Enter the name.")).toBeVisible();
  await p.getByLabel("Name", { exact: true }).fill("Anand Traders");
  await p.getByLabel("GSTIN", { exact: true }).fill(g);
  await p.getByLabel("GSTIN", { exact: true }).blur();
  await expect(p.getByLabel("PAN", { exact: true })).toHaveValue(g.slice(2, 12));
  const billing = p.getByRole("group", { name: "Billing address" });
  await expect(billing.getByLabel("State")).toHaveValue("29");
  await billing.getByLabel("Address line 1").fill("5 Market Road");
  await billing.getByLabel("City or town").fill("Mysuru");
  await billing.getByLabel("PIN code").fill("570001");
  await p.getByRole("button", { name: "Add delivery address" }).click();
  const site = p.getByRole("group", { name: "Delivery address 1" });
  await site.getByLabel("Site or branch name").fill("Roof site");
  await site.getByLabel("Address line 1").fill("Plot 9");
  await site.getByLabel("City or town").fill("Hosur");
  await site.getByLabel("PIN code").fill("635109");
  await site.getByLabel("State").selectOption("33");
  await p.getByLabel("Opening balance they owe (Rs)").fill("1,25,000.50");
  await p.getByLabel("Opening balance date").fill("2026-04-01");
  await p.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("Saved.")).toBeVisible();
  await expect(p.getByText("Opening Rs 1,25,000.50")).toBeVisible();

  await sales.goto("/customers");
  await sales.getByRole("link", { name: /Anand Traders/ }).click();
  await p.getByRole("link", { name: /Anand Traders/ }).click();
  await expect(p.getByLabel("Opening balance date")).toHaveValue("2026-04-01");
  await expect(p.getByRole("group", { name: "Delivery address 1" }).getByLabel("Site or branch name")).toHaveValue("Roof site");
  await sales.getByLabel("Credit period (days)").fill("30");
  await sales.getByRole("button", { name: "Save" }).click();
  await expect(sales.getByText("Saved.")).toBeVisible();
  await p.getByLabel("Credit period (days)").fill("45");
  await p.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("Someone else changed this record")).toBeVisible();
  expect((await admin`select credit_days from customers where name = 'Anand Traders'`)[0].credit_days).toBe(30);
});

test("sales cannot reach vendors, rates, settings or files, even with the founder's own request", async () => {
  await founder.goto("/vendors/new");
  await founder.getByLabel("Name", { exact: true }).fill("Panel Maker");
  await founder.getByLabel("Type").selectOption("unregistered");
  const b = founder.getByRole("group", { name: "Billing address" });
  await b.getByLabel("Address line 1").fill("1");
  await b.getByLabel("City or town").fill("Pune");
  await b.getByLabel("PIN code").fill("411001");
  await b.getByLabel("State").selectOption("27");
  await founder.getByLabel("MSME status").selectOption("small");
  const captured = founder.waitForRequest((r) => r.method() === "POST" && r.url().endsWith("/vendors/new"));
  await founder.getByRole("button", { name: "Save" }).click();
  const request = await captured;
  await expect(founder.getByText("Saved.")).toBeVisible();
  expect(await replay(request, sales)).toContain("Your role does not allow this.");
  expect((await admin`select 1 from vendors where name = 'Panel Maker'`).length).toBe(1);

  for (const path of ["/vendors", "/tax-rates", "/settings", "/import"]) {
    await sales.goto(path);
    await expect(sales.getByText("Your role does not allow that screen.")).toBeVisible();
  }
  for (const path of ["/files/templates/customers", "/files/import-errors/7b1f7b1e-0a63-4f0a-9d44-0d3c2f3f9a11"])
    expect((await sales.context().request.get(path)).status()).toBe(404);
  await sales.goto("/items");
  await expect(sales.getByRole("link", { name: "Add item" })).toHaveCount(0);
});

test("items: 70:30 only for solar EPC, warning for inverters", async () => {
  const p = founder;
  await p.goto("/items/new");
  const rate = p.getByLabel("Tax rate");
  await p.getByLabel("HSN code").fill("850440");
  await expect(p.getByText(/lists 8504 at 18%/)).toBeVisible();
  await expect(rate.locator("option", { hasText: "70:30" })).toHaveCount(0);
  await p.getByLabel("Type").selectOption("works");
  await expect(p.getByText("The 70:30 solar split does not apply.")).toBeVisible();
  await expect(rate.locator("option", { hasText: "70:30" })).toHaveCount(0);
  await p.getByLabel("Type").selectOption("solar_epc");
  await p.getByLabel("Code", { exact: true }).fill("epc-5kw");
  await p.getByLabel("Name", { exact: true }).fill("5 kW rooftop system");
  await p.getByLabel("HSN code of the goods").fill("8541");
  await p.getByLabel("SAC code of the installation").fill("9954");
  await p.getByLabel("Sale price before tax (Rs)").fill("2,00,000");
  await p.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("Choose the tax rate.")).toBeVisible();
  await rate.selectOption({ index: 1 });
  await p.getByRole("button", { name: "Save" }).click();
  await expect(p.getByText("EPC-5KW 5 kW rooftop system")).toBeVisible();
  await expect(p.getByText("Rs 2,00,000.00 per NOS")).toBeVisible();
});

test("a new tax rate closes the old one", async () => {
  const p = founder;
  await p.goto("/tax-rates");
  const card = p.locator("section").filter({ has: p.getByRole("heading", { name: "Standard 18%" }) });
  await card.getByText("Add a new rate for").click();
  await card.getByLabel("Rate (%)").fill("20");
  await card.getByLabel("Applies from").fill("2020-01-01");
  await card.getByLabel("Source").fill("Test only");
  await card.getByRole("button", { name: "Save new rate" }).click();
  await expect(card.getByText("Choose a date after the start")).toBeVisible();
  await card.getByLabel("Applies from").fill("2030-04-01");
  await card.getByRole("button", { name: "Save new rate" }).click();
  await expect(card.getByText("to 31-03-2030")).toBeVisible();
  await expect(card.getByText("from 01-04-2030")).toBeVisible();
});

test("Excel import: preview, error report, import once", async () => {
  const p = founder;
  await p.goto("/import");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("link", { name: "Template for customers" }).click()]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await dl.path());
  const sheet = book.worksheets[0];
  const good = gstin("27", "IMPOR");
  sheet.addRow(["Import One", "", good, "", "1 Road", "", "Pune", "", "411001", "", "", "", "30", "5000", "01-04-2026"]);
  sheet.addRow(["Import Two", "", "", "", "2 Road", "", "Chennai", "Tamil Nadu", 600002]);
  sheet.addRow(["Bad GSTIN", "", good.slice(0, 14) + (good[14] === "A" ? "B" : "A"), "", "3 Road", "", "Pune", "Maharashtra", "411001"]);
  sheet.addRow(["Import One again", "", good, "", "1 Road", "", "Pune", "", "411001"]);
  const buffer = Buffer.from(await book.xlsx.writeBuffer());

  await p.getByLabel("What is in the file?").selectOption("customers");
  await p.getByLabel("Excel file").setInputFiles({ name: "fake.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("hello") });
  await p.getByRole("button", { name: "Check the file" }).click();
  await expect(p.getByText("Choose an Excel workbook")).toBeVisible();
  await p.getByLabel("Excel file").setInputFiles({ name: "customers.xlsx", mimeType: "application/octet-stream", buffer });
  await p.getByRole("button", { name: "Check the file" }).click();
  await expect(p.getByText("4 rows checked: 2 ready, 2 to correct.")).toBeVisible();
  await expect(p.getByText("Same as row 2.")).toBeVisible();
  expect((await admin`select 1 from customers where name like 'Import%'`).length).toBe(0);

  const [report] = await Promise.all([p.waitForEvent("download"), p.getByRole("link", { name: "Download the rows to correct" }).click()]);
  const out = new ExcelJS.Workbook();
  await out.xlsx.readFile(await report.path());
  expect(out.worksheets[0].getCell("P2").text).toContain("typing mistake");

  const captured = p.waitForRequest((r) => r.method() === "POST");
  await p.getByRole("button", { name: "Import 2 customers" }).click();
  await expect(p.getByText("2 customers imported.")).toBeVisible();
  expect(await replay(await captured, p)).toContain("already been imported");
  const rows = await admin`select c.name, c.opening_balance, c.opening_date, a.state_code from customers c join addresses a on a.customer_id = c.id where c.name like 'Import%' order by 1`;
  expect(rows.map((r) => [r.name, r.opening_balance, r.state_code])).toEqual([["Import One", "5000.00", "27"], ["Import Two", "0.00", "33"]]);
});

test("no browser errors, and phone width does not scroll sideways", async () => {
  await founder.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/customers", "/customers/new", "/vendors", "/items", "/items/new", "/tax-rates", "/settings", "/import", "/activity"]) {
    await founder.goto(path);
    expect(await founder.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
  expect(errors).toEqual([]);
});
