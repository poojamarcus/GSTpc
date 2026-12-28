import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";
import ExcelJS from "exceljs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { admin, gstin, people, replay } from "./helpers";

// Runs last, so the Home page has every other story's documents to add up.
const errors: string[] = [], contexts: BrowserContext[] = [], requests: Record<string, Request> = {}, SHOTS = process.env.SHOTS;
const ME = gstin("33", "GSTRB"), BUYER = "Nilgiri Tea Works", SELLER = "Palani Cables", SITE = "Nilgiri 40 kW rooftop";
let founder: Page, accountant: Page, sales: Page, store: Page, ca: Page, project = "", invoice = "", g = "";
const shot = async (p: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
const pick = async (p: Page | ReturnType<Page["getByRole"]>, name: string, text: string) => { const s = p.getByLabel(name, { exact: true }); await s.selectOption((await s.locator("option", { hasText: text }).first().getAttribute("value"))!); };
const press = async (p: Page, name: string, keep?: string) => { const r = p.waitForRequest((x) => x.method() === "POST" && !!x.headers()["next-action"]); await p.getByRole("button", { name, exact: true }).click(); const sent = await r; if (keep) requests[keep] = sent; };
const get = (p: Page, path: string) => p.context().request.get(path);
const money = (s: string | null) => Number((s ?? "").replace(/[^\d.-]/g, ""));

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  [{ id: g }] = await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${ME}, '1 Test Road', 'Chennai', '600001', 'monthly') returning id`;
  // A second one, so the choosers show when this file runs alone too.
  if ((await admin`select 1 from gstin_registrations`).length < 2) await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin("33", "TESTA")}, '1 Test Road', 'Chennai', '600001', 'monthly')`;
  const [c] = await admin`insert into customers (name, registration, gstin, credit_days) values (${BUYER}, 'registered', ${gstin("33", "NLGRI")}, 30) returning id`, [v] = await admin`insert into vendors (name, registration, gstin) values (${SELLER}, 'registered', ${gstin("33", "PLANI")}) returning id`;
  await admin`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', '4 Estate Road', 'Ooty', '33', '643001'), (${c.id}, 'shipping', 'Factory roof', 'Ooty', '33', '643002')`;
  await admin`insert into addresses (vendor_id, kind, line1, city, state_code, pincode) values (${v.id}, 'billing', '9 Bazaar', 'Madurai', '33', '625001')`;
  await admin`insert into items (code, name, kind, hsn, unit, sale_price, tax_category_id) select 'RPT-WORK', 'Installation work', 'service', '995461', 'NOS', 1, id from tax_categories where code = 'gst_18'`;
  await admin`insert into items (code, name, kind, hsn, unit, purchase_price, tax_category_id, track_stock, track_serials, low_stock_level) select 'RPT-INV', 'String inverter', 'goods', '8504', 'NOS', 30000, id, true, true, 5 from tax_categories where code = 'gst_18'`;
  ({ founder, accountant, sales, store, ca } = await people(browser, ["founder", "accountant", "sales", "store", "ca"], errors, contexts));
  for (const p of [founder, sales]) p.on("dialog", (x) => void x.accept());
});
test.afterAll(async () => { await Promise.all(contexts.map((c) => c.close())); });

test("a project with billing stages, and an invoice from one stage", async () => {
  const p = sales;
  await p.goto("/projects");
  await p.getByRole("link", { name: "New project" }).click();
  await p.getByLabel("Project or site name").fill(SITE); await pick(p, "Customer", BUYER); await pick(p, "Site address", "Factory roof");
  await press(p, "Save project", "project");
  await expect(p.getByText("Project saved.")).toBeVisible();
  project = new URL(p.url()).pathname;
  for (const [name, amount] of [["Advance", "100000"], ["Handover", "50000.50"]]) {
    await p.getByLabel("Stage", { exact: true }).last().fill(name); await p.getByLabel("Amount before GST (Rs)").last().fill(amount);
    await press(p, "Add stage", "stage");
    await expect(p.getByRole("listitem", { name, exact: true })).toBeVisible();
    if (!(await p.getByLabel("Stage", { exact: true }).last().isVisible())) await p.getByText("Add a stage").click();
  }
  await expect(p.getByText("1,50,000.50").first()).toBeVisible();
  const row = p.getByRole("listitem", { name: "Advance", exact: true });
  await row.getByText("Create the invoice").click();
  await pick(row, "Bill it as", "Installation work"); await pick(row, "Your GSTIN", ME);
  await row.getByRole("button", { name: "Create draft invoice" }).click();
  await expect(p).toHaveURL(/\/invoices\//);
  await expect(p.getByTestId("totals")).toContainText("1,18,000.00");
  await expect(p.getByLabel("Project", { exact: true }).locator("option:checked")).toHaveText(SITE);
  await p.getByRole("button", { name: "Issue invoice" }).click();
  await expect(p.getByText(/^Issued as /)).toBeVisible();
  invoice = (await p.getByRole("heading", { level: 1 }).textContent())!;
  await p.goto(project);
  await expect(p.getByRole("listitem", { name: "Advance", exact: true })).toContainText("1,18,000.00 still to come");
  await expect(p.getByText("Left to invoice")).toBeVisible();
  await expect(p.getByText("Profit so far")).toHaveCount(0); // sales staff do not see costs
});

test("a bill and an expense for the project give its profit", async () => {
  const p = accountant;
  await p.goto(project);
  await p.getByRole("link", { name: "Enter a vendor bill" }).click();
  await pick(p, "Your GSTIN", ME); await pick(p, "Vendor", SELLER);
  await expect(p.getByLabel("Bought for project").locator("option:checked")).toHaveText(SITE);
  await p.getByLabel("Bill number").fill("PC/77"); 
  const [{ d }] = await admin`select app.today()::text as d`;
  await p.getByLabel("Bill date").fill(d); await p.getByLabel("Goods or work accepted on").fill(d);
  const line = p.getByRole("listitem", { name: "Line 1" });
  await pick(line, "Item", "RPT-WORK"); await line.getByLabel("Price (Rs)").fill("20000");
  await p.getByLabel("Total to pay (Rs)").fill("23600");
  await p.getByRole("button", { name: "Check and approve" }).click(); await p.getByRole("button", { name: "Approve" }).click();
  await expect(p.getByText("Input credit counted in")).toBeVisible();
  await expect(p.getByRole("link", { name: SITE })).toBeVisible();
  await p.goto(project);
  await p.getByRole("link", { name: "Add expense" }).click();
  await expect(p.getByLabel("Project", { exact: true }).locator("option:checked")).toHaveText(SITE);
  await p.getByLabel("Paid to").fill("Crane hire"); await p.getByLabel("Amount (Rs)").fill("4000"); await p.getByLabel("What for").selectOption({ index: 1 });
  await press(p, "Save expense");
  await expect(p.getByRole("heading", { level: 1 })).not.toHaveText(/New expense/);
  await p.goto(project);
  await expect(p.getByTestId("profit")).toHaveText("Rs 76,000.00");
  await shot(p, "project");
});

test("opening stock from Excel, the ledger, and finding a serial number", async () => {
  const p = accountant, book = new ExcelJS.Workbook();
  await book.xlsx.load((await (await get(p, "/files/templates/stock")).body()) as unknown as ArrayBuffer);
  const [{ d }] = await admin`select to_char(app.today(), 'DD-MM-YYYY') as d`;
  book.worksheets[0].addRow(["RPT-INV", "3", d, "nil-1, nil-2, nil-3"]); book.worksheets[0].addRow(["NO-SUCH", "1", d, ""]);
  await p.goto("/import");
  await p.getByLabel("What is in the file?").selectOption({ label: "Opening stock" });
  await p.getByLabel("Excel file").setInputFiles({ name: "stock.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await book.xlsx.writeBuffer()) });
  await p.getByRole("button", { name: "Check the file" }).click();
  await expect(p.getByText("2 rows checked: 1 ready, 1 to correct.")).toBeVisible();
  await p.getByRole("button", { name: "Import stock of 1 item" }).click();
  await expect(p.getByText("Opening stock of 1 item imported.")).toBeVisible();
  await p.goto("/stock?show=low");
  await p.getByRole("link", { name: /String inverter/ }).click();
  await expect(p.getByTestId("on-hand")).toHaveText("3 NOS"); await expect(p.getByText("Worth Rs 90,000.00")).toBeVisible();
  await shot(p, "stock-item");
  await store.goto("/serials?q=NIL-2");
  await expect(store.getByRole("listitem", { name: "NIL-2" })).toContainText("In stock");
  await store.goto("/stock");
  await expect(store.getByText("Value of all stock")).toHaveCount(0);
  await expect(store.getByRole("link", { name: /String inverter/ })).toContainText("Low, level 5");
  await store.goto("/"); // the visit sends the alert
  await expect(store.getByText("String inverter is low in stock")).toBeVisible();
  await shot(store, "home-store");
});

test("each figure on the Home page opens a report with the same total", async () => {
  const p = founder;
  for (const q of ["", `?gstin=${g}`]) {
    await p.goto(`/${q}`);
    const seen: [string, number, string][] = [];
    for (const id of ["sales", "year", "receivable", "payable", "week", "gst", "risk"]) { const a = p.getByTestId(id); seen.push([id, money(await a.textContent()), (await a.getAttribute("href"))!]); }
    for (const [id, value, href] of seen) {
      await p.goto(href);
      const cells = p.getByTestId("totals").locator("td"), n = await cells.count();
      const total = n ? money(await cells.nth(["sales", "year"].includes(id) ? 6 : n - 1).textContent()) : 0;
      expect(Math.abs(total), `${id} ${href}`).toBe(value);
    }
    if (q) expect(seen.find((x) => x[0] === "sales")![1]).toBe(100000);
  }
  await p.goto("/");
  await expect(p.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(p.getByRole("link", { name: /low in stock/ }).first()).toBeVisible();
  await shot(p, "home");
  await p.getByLabel("GSTIN").selectOption({ label: ME }); await p.getByRole("button", { name: "Show" }).click();
  await expect(p.getByTestId("sales")).toHaveText("Rs 1,00,000.00");
  await expect(p.getByRole("link", { name: BUYER })).toBeVisible();
});

test("every report opens and downloads as Excel and PDF with the same total", async () => {
  const p = accountant;
  await p.goto("/reports");
  const links = await p.getByRole("main").getByRole("link").evaluateAll((l) => l.map((a) => a.getAttribute("href")!));
  expect(links.length).toBe(20);
  await Promise.all(links.map(async (href) => {
    const page = await get(p, href);
    expect(page.status(), href).toBe(200);
    for (const [f, start] of [["xlsx", "PK"], ["pdf", "%PDF"]]) { const r = await get(p, `/files${href}?format=${f}`); expect(r.status(), `${href} ${f}`).toBe(200); expect((await r.body()).subarray(0, 4).toString("latin1")).toContain(start); }
  }));
  await p.goto(`/reports/sales?gstin=${g}`);
  await expect(p.getByTestId("report")).toContainText(invoice);
  await shot(p, "sales-register");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await (await get(p, (await p.getByRole("link", { name: "Excel", exact: true }).getAttribute("href"))!)).body()) as unknown as ArrayBuffer);
  const rows = wb.worksheets[0].getSheetValues() as unknown[][];
  expect(rows.at(-1)!.slice(7)).toEqual([100000, 0, 9000, 9000, 118000]);
  if (SHOTS) for (const [n, h] of [["register", `/files/reports/sales?format=pdf&period=y${new Date().getMonth() < 3 ? new Date().getFullYear() - 1 : new Date().getFullYear()}`], ["ageing", "/files/reports/receivables?format=pdf"]]) writeFileSync(`${SHOTS}/${n}.pdf`, await (await get(p, h)).body());
  await p.goto("/reports/customer-statement"); await pick(p, "Customer", BUYER); await p.getByRole("button", { name: "Show" }).first().click();
  await expect(p.getByTestId("totals").locator("td").last()).toHaveText("1,18,000.00");
  await shot(p, "statement");
});

test("search finds a document, a name, a GSTIN and a serial number", async () => {
  const p = founder;
  const find = async (who: Page, q: string) => { await who.getByRole("searchbox", { name: "Search everything" }).first().fill(q); await who.getByRole("button", { name: "Find" }).click(); await expect(who.getByRole("heading", { name: "Search", level: 1 })).toBeVisible(); await expect(who).toHaveURL(new RegExp(`q=`)); };
  await p.goto("/"); await find(p, invoice);
  await p.getByRole("region", { name: "Sales documents" }).getByRole("link", { name: new RegExp(invoice) }).first().click();
  await expect(p.getByRole("heading", { level: 1, name: invoice })).toBeVisible();
  await find(p, gstin("33", "NLGRI")); await expect(p.getByRole("region", { name: "Customers" }).getByRole("link", { name: new RegExp(BUYER) })).toBeVisible();
  await find(p, "nil-3"); await expect(p.getByRole("region", { name: "Serial numbers" })).toContainText("String inverter");
  await store.goto("/"); await find(store, BUYER);
  await expect(store.getByRole("region", { name: "Projects" })).toBeVisible(); await expect(store.getByRole("region", { name: "Sales documents" })).toHaveCount(0);
});

test("the copy of all data is for the founder, and each one is reported", async () => {
  await founder.goto("/export"); await shot(founder, "export");
  const r = await get(founder, "/files/export?files=1"), dir = mkdtempSync(`${tmpdir()}/copy-`);
  expect(r.status()).toBe(200);
  writeFileSync(`${dir}/a.zip`, await r.body());
  execFileSync("unzip", ["-tq", `${dir}/a.zip`]);
  const csv = execFileSync("unzip", ["-p", `${dir}/a.zip`, "tables/projects.csv"]).toString();
  expect(csv).toContain(SITE);
  await founder.goto("/"); await expect(founder.getByText("Test founder downloaded the full copy of all data").first()).toBeVisible();
  for (const p of [accountant, sales, store, ca]) expect((await get(p, "/files/export")).status()).toBe(404);
});

test("roles are held to the same rules when requests are sent by hand", async () => {
  for (const path of ["purchases", "projects", "gst", "stock", "vendor-statement"]) { expect((await get(sales, `/files/reports/${path}?format=xlsx`)).status(), path).toBe(404); expect((await get(sales, `/reports/${path}`)).status(), path).toBe(404); }
  expect((await get(store, "/files/reports/sales?format=pdf")).status()).toBe(404);
  await store.goto("/reports"); await expect(store.getByText("Your role does not allow that screen.")).toBeVisible();
  for (const p of [store, ca]) for (const r of ["project", "stage"]) expect(await replay(requests[r], p)).toContain("does not allow");
  expect((await admin`select count(*)::int as n from project_milestones`)[0].n).toBe(2);
});

test("on a phone nothing runs off the side", async () => {
  await founder.setViewportSize({ width: 375, height: 800 });
  for (const path of ["/", project, "/reports", "/reports/sales", "/reports/receivables", "/stock", "/serials", "/export", `/search?q=${BUYER}`]) {
    await founder.goto(path);
    expect(await founder.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
  }
  await founder.goto("/"); await shot(founder, "home-phone");
  expect(errors.filter((e) => !/404|422/.test(e))).toEqual([]);
});
