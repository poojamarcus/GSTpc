import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import ExcelJS from "exceljs";
import jsQR from "jsqr";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { forInput, validUntil } from "../../src/lib/gov/time";
import { admin, gstin, people } from "./helpers";

// The whole business in one go, through the screens only, in last month's period and under a GSTIN of its own.
const errors: string[] = [], contexts: BrowserContext[] = [], SHOTS = process.env.SHOTS;
const ME = gstin("33", "STORY"), OLD = gstin("33", "OLDRC"), BUYER = "Amaravathi Foods", BUYER_NO = gstin("29", "AMRAV"), SELLER = "Noyyal Electricals", SELLER_NO = gstin("33", "NOYYL"), UPI = "story-test@upi";
let founder: Page, id = "", old = "", month = "";
const d = (n: number) => `${month}-${String(n).padStart(2, "0")}`, dots = (iso: string) => iso.split("-").reverse().join("-");
const pick = async (p: Page | Locator, name: string, text: string) => { const s = p.getByLabel(name, { exact: true }); await s.selectOption((await s.locator("option", { hasText: text }).first().getAttribute("value"))!); };
const shot = async (p: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
const line = (p: Page) => p.getByRole("listitem", { name: "Line 1" }), idIn = (p: Page) => new URL(p.url()).pathname.split("/")[2];
const get = async (p: Page, path: string) => { const r = await p.context().request.get(path); expect(r.status(), path).toBe(200); return r.body(); };
const money = (s: string | null) => Number((s ?? "").replace(/[^\d.-]/g, ""));
async function address(p: Page, state: string, city: string, pin: string) {
  const a = p.getByRole("group", { name: "Billing address" });
  await expect(a.getByLabel("State")).toHaveValue(state);
  await a.getByLabel("Address line 1").fill("5 Market Road"); await a.getByLabel("City or town").fill(city); await a.getByLabel("PIN code").fill(pin);
}
/** What a phone would read from the printed code. */
function readQr(pdf: Buffer) {
  const dir = mkdtempSync(`${tmpdir()}/qr-`);
  writeFileSync(`${dir}/a.pdf`, pdf);
  execFileSync("pdftoppm", ["-r", "200", "-gray", "-f", "1", "-l", "1", "-singlefile", `${dir}/a.pdf`, `${dir}/a`]);
  const b = readFileSync(`${dir}/a.pgm`), head = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1"))!, w = Number(head[1]), h = Number(head[2]), rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = b[head[0].length + i]; rgba[4 * i] = rgba[4 * i + 1] = rgba[4 * i + 2] = v; rgba[4 * i + 3] = 255; }
  return jsQR(rgba, w, h)?.data ?? "";
}

test.describe.configure({ mode: "serial" });
test.use({ actionTimeout: 10_000 });
test.beforeAll(async ({ browser }) => {
  const [t] = await admin`select to_char(app.today() - interval '1 month', 'YYYY-MM') as m`;
  month = t.m;
  await admin`update company set turnover_band = 'upto_5cr', pan = null`; // the PAN must fit the GSTINs, and other tests have their own
  const add = async (no: string) => (await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency, track_from) values (${no}, '1 Test Road', 'Chennai', '600001', 'monthly', ${`${month}-01`}) returning id`)[0].id as string;
  id = await add(ME); old = await add(OLD);
  ({ founder } = await people(browser, ["founder"], errors, contexts));
  founder.setDefaultTimeout(10_000);
  founder.on("dialog", (x) => void x.accept());
});
test.afterAll(async () => { await Promise.all(contexts.map((c) => c.close())); });

test("the whole story, from a new customer to a locked month", async () => {
  test.setTimeout(150_000);
  const p = founder;
  await test.step("UPI ID, customer, vendor and item", async () => {
    await p.goto("/settings");
    const form = p.locator("form").filter({ has: p.getByLabel("UPI ID") });
    await form.getByLabel("UPI ID").fill(UPI); if (!(await form.getByLabel("Legal name").inputValue())) await form.getByLabel("Legal name").fill("Power Crest Energy Systems");
    await form.getByRole("button", { name: "Save" }).click(); await expect(form.getByText("Saved.")).toBeVisible();
    for (const [page, name, no, state, city, pin] of [["customers", BUYER, BUYER_NO, "29", "Mysuru", "570001"], ["vendors", SELLER, SELLER_NO, "33", "Tiruppur", "641601"]]) {
      await p.goto(`/${page}/new`);
      await p.getByLabel("Name", { exact: true }).fill(name);
      await p.getByLabel("GSTIN", { exact: true }).fill(no); await p.getByLabel("GSTIN", { exact: true }).blur();
      await address(p, state, city, pin);
      await p.getByRole("button", { name: "Save" }).click(); await expect(p.getByText("Saved.")).toBeVisible();
    }
    await p.goto("/items/new");
    await p.getByLabel("Code", { exact: true }).fill("STORY-1"); await p.getByLabel("Name", { exact: true }).fill("Control panel");
    await p.getByLabel("HSN code").fill("8537"); await p.getByLabel("Sale price before tax (Rs)").fill("60,000");
    await pick(p, "Tax rate", "18%");
    await p.getByRole("button", { name: "Save" }).click(); await expect(p.getByText("STORY-1 Control panel")).toBeVisible();
  });
  let invoice = "", number = "";
  await test.step("quotation, then invoice", async () => {
    await p.goto("/quotations/new");
    await pick(p, "Your GSTIN", ME); await pick(p, "Customer", BUYER); await p.getByLabel("Date", { exact: true }).fill(d(3)); await pick(line(p), "Item", "STORY-1");
    await expect(p.getByTestId("totals")).toContainText("70,800.00");
    await shot(p, "story-quotation");
    await p.getByRole("button", { name: "Issue quotation" }).click(); await expect(p.getByText(/^Issued as /)).toBeVisible();
    await p.getByRole("button", { name: "Create invoice" }).click();
    await expect(p.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
    await p.getByLabel("Date", { exact: true }).fill(d(4));
    await p.getByRole("button", { name: "Issue invoice" }).click(); await expect(p.getByText(/^Issued as /)).toBeVisible();
    number = (await p.getByRole("heading", { level: 1 }).textContent())!; invoice = idIn(p);
    await shot(p, "story-invoice");
  });
  await test.step("the PDF's UPI code asks for exactly this money", async () => {
    const pdf = await get(p, `/files/documents/tax_invoice/${invoice}`);
    if (SHOTS) writeFileSync(`${SHOTS}/story-invoice.pdf`, pdf);
    const link = new URL(readQr(pdf));
    expect([link.protocol, link.searchParams.get("pa"), link.searchParams.get("am"), link.searchParams.get("cu")]).toEqual(["upi:", UPI, "70800.00", "INR"]);
    expect(link.searchParams.get("tn")).toContain(number);
  });
  await test.step("e-way bill by hand", async () => {
    await p.getByRole("link", { name: "Prepare e-way bill" }).click();
    await p.getByLabel("Distance in km").fill("350"); await p.getByLabel("Vehicle number").fill("TN01AB1234");
    await p.getByRole("button", { name: "Prepare e-way bill" }).click(); await expect(p.getByTestId("status")).toHaveText("Prepared, no number yet");
    expect(JSON.parse((await get(p, `/files/eway?id=${idIn(p)}`)).toString()).billLists[0]).toMatchObject({ docNo: number, totInvValue: 70800 });
    await p.getByLabel("E-way bill number").fill("331000009999"); await p.getByLabel("Made on").fill(forInput(new Date(Date.now() - 60_000))); await p.getByLabel("Valid until").fill(forInput(validUntil(new Date(), 350, 200)));
    await p.getByRole("button", { name: "Record e-way bill" }).click(); await expect(p.getByRole("heading", { name: "E-way bill 331000009999" })).toBeVisible();
  });
  await test.step("part payment", async () => {
    await p.goto(`/invoices/${invoice}`); await p.getByRole("link", { name: "Record payment" }).click();
    await p.getByLabel("Amount received (Rs)").fill("50,000"); await p.getByRole("button", { name: "Save payment" }).click(); await expect(p.getByText("Payment saved.")).toBeVisible();
    await p.goto(`/invoices/${invoice}`); await expect(p.getByTestId("balance")).toHaveText("20,800.00");
  });
  await test.step("purchase order, goods, and the vendor's bill with its photo", async () => {
    await p.goto("/orders/new");
    await pick(p, "Your GSTIN", ME); await pick(p, "Vendor", SELLER); await p.getByLabel("Date", { exact: true }).fill(d(5)); await pick(line(p), "Item", "STORY-1"); await line(p).getByLabel("Price (Rs)").fill("20000");
    await p.getByRole("button", { name: "Finalise order" }).click(); await expect(p.getByText(/Order finalised as/)).toBeVisible();
    const order = idIn(p), orderNo = (await p.getByRole("heading", { level: 1 }).textContent())!;
    await p.getByRole("link", { name: "Goods have arrived" }).click();
    await p.getByRole("button", { name: "Save receipt" }).click(); await expect(p.getByText("Receipt saved.")).toBeVisible();
    await p.goto("/bill-inbox");
    await p.locator("input[type=file]").setInputFiles({ name: "story-bill.png", mimeType: "image/png", buffer: Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"), Buffer.from("story")]) }); // a few bytes of its own: the app refuses the same photo twice
    await p.getByRole("listitem").filter({ hasText: "story-bill" }).getByRole("link", { name: "Enter this bill" }).click();
    await pick(p, "Your GSTIN", ME); await pick(p, "Vendor", SELLER); await pick(p, "Purchase order", orderNo);
    await p.getByLabel("Bill number").fill("NE/77"); await p.getByLabel("Bill date").fill(d(7)); await p.getByLabel("Goods or work accepted on").fill(d(7)); await p.getByLabel("Total to pay (Rs)").fill("23600");
    await p.getByRole("button", { name: "Check and approve" }).click(); await expect(p.getByRole("listitem", { name: "Compare Control panel" })).toContainText("Matches");
    await p.getByRole("button", { name: "Approve" }).click(); await expect(p.getByText("Approved.", { exact: true })).toBeVisible();
    await p.goto(`/orders/${order}`); await expect(p.getByTestId("status")).toHaveText(/received/i);
  });
  await test.step("GSTR-2B agrees with the bill", async () => {
    await p.goto(`/reconcile?gstin=${id}&month=${month}`);
    const period = month.slice(5) + month.slice(0, 4), inv = { inum: "NE/77", typ: "R", dt: dots(d(7)), val: 23600, pos: "33", rev: "N", itcavl: "Y", rsn: "", txval: 20000, igst: 0, cgst: 1800, sgst: 1800, cess: 0 };
    await p.getByLabel("GSTR-2B file").setInputFiles({ name: "2b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ data: { gstin: ME, rtnprd: period, version: "4.0", gendt: dots(d(14)), docdata: { b2b: [{ ctin: SELLER_NO, trdnm: "NOYYAL", supprd: period, supfildt: dots(d(10)), inv: [inv] }] } } })) });
    await p.getByRole("button", { name: "Import GSTR-2B" }).click(); await expect(p.getByRole("link", { name: "Matched (1)" })).toBeVisible();
    await expect(p.getByRole("link", { name: "Missing in GSTR-2B (0)" })).toBeVisible();
  });
  const [g1] = await admin`select id from gst_filings where gstin_id = ${id} and return_type = 'gstr1' and period_start = ${d(1)}`;
  await test.step("GSTR-1 file, marked as filed, month locked", async () => {
    await p.goto(`/returns/${g1.id}`); await expect(p.getByRole("row", { name: /Sales register/ })).toContainText("60,000.00");
    expect(JSON.parse((await get(p, `/files/returns/${g1.id}?as=json`)).toString()).b2b[0].inv[0]).toMatchObject({ inum: number, val: 70800, itms: [{ itm_det: { txval: 60000, iamt: 10800 } }] });
    await p.getByLabel("ARN from the portal").fill("AA330112345678X"); await p.getByLabel("The figures on the portal are the same as here").check();
    await p.getByRole("button", { name: "Mark as filed" }).click(); await expect(p.getByTestId("status")).toHaveText("Filed");
    await p.goto("/invoices/new"); await pick(p, "Your GSTIN", ME); await pick(p, "Customer", BUYER); await p.getByLabel("Date", { exact: true }).fill(d(20)); await pick(line(p), "Item", "STORY-1");
    await p.getByRole("button", { name: "Issue invoice" }).click(); await expect(p.getByText(/has been filed, so nothing more can be dated in it/)).toBeVisible();
  });
  await test.step("the Home page says the same as the documents", async () => {
    await p.goto(`/?gstin=${id}`);
    const at = async (x: string) => money(await p.getByTestId(x).textContent());
    expect([await at("receivable"), await at("payable")]).toEqual([20800, 23600]);
    const href = (await p.getByTestId("receivable").getAttribute("href"))!;
    await p.goto(href); expect(money(await p.getByTestId("totals").locator("td").last().textContent())).toBe(20800);
    await p.goto(`/reports/sales?gstin=${id}&period=m${month}`);
    await expect(p.getByTestId("totals")).toContainText("60,000.00"); await expect(p.getByTestId("totals")).toContainText("10,800.00");
  });
});

test("this year's old invoices and bills: import, compare with the filed return, lock, or undo", async () => {
  const p = founder;
  const upload = async (kind: string, rows: Record<string, string>[]) => {
    const book = new ExcelJS.Workbook(); await book.xlsx.load(await get(p, `/files/templates/${kind}`) as unknown as ArrayBuffer);
    const s = book.worksheets[0], heads = (s.getRow(1).values as string[]).slice(1);
    for (const r of rows) { for (const k of Object.keys(r)) expect(heads).toContain(k); s.addRow(heads.map((h) => r[h] ?? "")); }
    await p.goto("/import"); await p.getByLabel("What is in the file?").selectOption(kind);
    await p.getByLabel("Excel file").setInputFiles({ name: `old-${kind}.xlsx`, mimeType: "application/octet-stream", buffer: Buffer.from(await book.xlsx.writeBuffer()) });
    await p.getByRole("button", { name: "Check the file" }).click();
  };
  const sale = { Type: "Invoice", Number: "PC/OLD/9", Date: dots(d(8)), Customer: BUYER_NO, "Item code": "STORY-1", Quantity: "1", "Taxable value": "50000", "GST rate": "18", IGST: "9000", "Document total": "59000", "Still unpaid": "9000", "Our GSTIN": OLD };
  await upload("sales", [sale, { ...sale, Number: "PC/OLD/10", IGST: "8000" }]);
  await expect(p.getByText("2 rows checked: 1 document ready, 1 row to correct.")).toBeVisible();
  await shot(p, "old-check");
  await upload("sales", [{ ...sale, "Taxable value": "40000", IGST: "7200", "Document total": "47200" }]);
  await p.getByRole("button", { name: "Import 1 old document" }).click(); await expect(p.getByText("1 old document imported.")).toBeVisible();
  await p.getByRole("link", { name: "compare with the returns you filed", exact: true }).click();
  const card = p.locator("section").filter({ hasText: OLD, has: p.getByTestId(`agree-${month}`) }), agree = card.getByTestId(`agree-${month}`);
  for (const [k, v] of [["Before tax", "50,000"], ["IGST", "9,000"], ["CGST", "0"], ["SGST", ""]]) await card.getByLabel(`Filed: ${k}`).fill(v);
  await card.getByRole("button", { name: "Compare" }).click(); await expect(agree).toHaveText("Does not agree"); await expect(card).toContainText("-10,000.00");
  await shot(p, "old-compare");
  // The file was wrong: undo it all, bring in the right one.
  await p.goto("/import"); const batch = p.getByRole("listitem").filter({ hasText: "old-sales.xlsx" }).first();
  await batch.getByText("Undo this import").click(); await batch.getByLabel("Why?").fill("Wrong amount in the file"); await batch.getByRole("button", { name: "Undo the import" }).click();
  await expect(p.getByRole("listitem").filter({ hasText: "old-sales.xlsx" }).first()).toContainText("undone");
  await upload("sales", [sale]); await p.getByRole("button", { name: "Import 1 old document" }).click(); await expect(p.getByText("1 old document imported.")).toBeVisible();
  await p.goto("/import/compare"); await expect(agree).toHaveText("Agrees");
  await card.getByRole("link", { name: /mark GSTR-1/ }).click();
  await p.getByLabel("ARN from the portal").fill("AA330112345679X"); await p.getByLabel("The figures on the portal are the same as here").check(); await p.getByRole("button", { name: "Mark as filed" }).click(); await expect(p.getByTestId("status")).toHaveText("Filed");
  await upload("bills", [{ Type: "Bill", Vendor: SELLER_NO, "Bill number": "NE/OLD/1", Date: dots(d(9)), "Taxable value": "1000", "GST rate": "18", CGST: "90", SGST: "90", "Bill total": "1180", "Still unpaid": "0", "Our GSTIN": OLD }]);
  await p.getByRole("button", { name: "Import 1 old document" }).click(); await expect(p.getByText("1 old document imported.")).toBeVisible();
  // The imported invoice: in the books, but never printed or cancelled from here.
  const [i] = await admin`select id from invoices where number = 'PC/OLD/9' and gstin_id = ${old} and not withdrawn`;
  await p.goto(`/invoices/${i.id}`);
  await expect(p.getByText("From your old records.")).toBeVisible(); await expect(p.getByTestId("balance")).toHaveText("9,000.00");
  await expect(p.getByRole("link", { name: "Open PDF" })).toHaveCount(0); await expect(p.getByRole("button", { name: /Cancel/ })).toHaveCount(0); await expect(p.getByRole("main").getByText(/e-way bill/i)).toHaveCount(0);
  await expect(p.getByRole("link", { name: "Record payment" })).toBeVisible();
  expect((await p.context().request.get(`/files/documents/tax_invoice/${i.id}`)).status()).toBe(404);
  await shot(p, "old-invoice");
  await p.setViewportSize({ width: 375, height: 800 });
  for (const path of ["/import", "/import/compare"]) { await p.goto(path); expect(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true); }
  await shot(p, "old-compare-phone");
  expect(errors.filter((e) => !/status of 404/.test(e))).toEqual([]);
});
