import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { admin, gstin, people, replay } from "./helpers";

const errors: string[] = [];
const contexts: BrowserContext[] = [];
let founder: Page, sales: Page, store: Page;
let epcInvoice = "", goodsInvoice = "";
const NAME = "Kaveri Mills";
const OUT = process.env.PDF_OUT; // set to keep the PDFs for looking at

test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  if (!(await admin`select 1 from gstin_registrations`).length)
    await admin`insert into gstin_registrations (gstin, address_line1, city, pincode, return_frequency) values (${gstin("33", "TESTA")}, '1 Test Road', 'Chennai', '600001', 'monthly')`;
  const [c] = await admin`insert into customers (name, registration, gstin, pan, credit_days) values (${NAME}, 'registered', ${gstin("33", "KAVER")}, ${gstin("33", "KAVER").slice(2, 12)}, 30) returning id`;
  await admin`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', '12 Mill Road', 'Coimbatore', '33', '641001')`;
  await admin`insert into contacts (customer_id, name, phone, email) values (${c.id}, 'Buyer', '9876543210', 'buyer@example.com')`;
  const item = (code: string, name: string, kind: string, hsn: string, sac: string | null, cat: string, price: string, stock: boolean) => admin`insert into items (code, name, kind, hsn, service_hsn, unit, sale_price, tax_category_id, track_stock, track_serials)
    select ${code}, ${name}, ${kind}, ${hsn}, ${sac}, 'NOS', ${price}, id, ${stock}, ${stock} from tax_categories where code = ${cat}`;
  await item("INV-T", "Test inverter", "goods", "8504", null, "gst_18", "40000", true);
  await item("AMC-T", "Test yearly service", "service", "9987", null, "gst_18", "1000", false);
  await item("EPC-T", "Test 5 kW rooftop", "solar_epc", "8541", "9954", "solar_epc", "200000", false);
  ({ founder, sales, store } = await people(browser, ["founder", "sales", "store"], errors, contexts));
  for (const p of [founder, sales, store]) p.on("dialog", (d) => void d.accept());
});
test.afterAll(async () => { await Promise.all(contexts.map((c) => c.close())); });

const lineOf = (p: Page, n = 1) => p.getByRole("listitem", { name: `Line ${n}` });
async function pickItem(p: Page, n: number, code: string) {
  const s = lineOf(p, n).getByLabel("Item", { exact: true });
  await s.selectOption((await s.locator("option", { hasText: code }).getAttribute("value"))!);
}
const pickCustomer = async (p: Page) => { const s = p.getByLabel("Customer", { exact: true }); await s.selectOption((await s.locator("option", { hasText: NAME }).getAttribute("value"))!); };
async function issue(p: Page, name: string) {
  await p.getByRole("button", { name: `Issue ${name}` }).click();
  await expect(p.getByText(/^Issued as /)).toBeVisible();
  return (await p.getByRole("heading", { level: 1 }).textContent())!;
}
async function pdf(p: Page, path: string, save: string) {
  const r = await p.context().request.get(path);
  expect(r.status(), path).toBe(200);
  expect(r.headers()["content-type"]).toBe("application/pdf");
  const b = await r.body();
  expect(b.subarray(0, 5).toString()).toBe("%PDF-");
  if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}/${save}.pdf`, b); }
}
const idIn = (p: Page) => new URL(p.url()).pathname.split("/")[2];

test("store enters opening stock with serial numbers", async () => {
  await store.goto("/stock");
  const s = store.getByLabel("Item", { exact: true });
  await s.selectOption((await s.locator("option", { hasText: "INV-T" }).getAttribute("value"))!);
  await store.getByLabel("Quantity").fill("3");
  await store.getByLabel("Serial numbers").fill("SN1, SN2");
  await store.getByRole("button", { name: "Save stock" }).click();
  await expect(store.getByRole("alert")).toBeVisible();
  await store.getByLabel("Serial numbers").fill("SN1, SN2, SN3");
  await store.getByRole("button", { name: "Save stock" }).click();
  await expect(store.getByText("Stock saved.")).toBeVisible();
  await expect(store.getByRole("listitem").filter({ hasText: "Test inverter" })).toContainText("3 NOS");
});

test("quotation saves itself, then becomes a proforma and an invoice", async () => {
  const p = sales;
  await p.goto("/quotations");
  await p.getByRole("link", { name: "New quotation" }).click();
  await p.getByRole("button", { name: "Issue quotation" }).click();
  await expect(p.getByText("Please correct the highlighted fields.")).toBeVisible();
  await pickCustomer(p);
  await pickItem(p, 1, "EPC-T");
  await expect(p.getByTestId("totals")).toContainText("2,17,800.00");
  await expect(p.getByText(/^Draft saved at/)).toBeVisible();
  await expect(p).toHaveURL(/\/quotations\/[0-9a-f-]{36}$/);
  await p.reload();
  await expect(p.getByTestId("totals")).toContainText("2,17,800.00");
  await pdf(p, `/files/documents/quotation/${idIn(p)}`, "draft-quotation");
  await issue(p, "quotation");
  await p.getByRole("button", { name: "Create proforma invoice" }).click();
  await expect(p.getByRole("heading", { name: "Draft proforma invoice" })).toBeVisible();
  await issue(p, "proforma invoice");
  await pdf(p, `/files/documents/proforma/${idIn(p)}`, "proforma");
  await p.getByRole("button", { name: "Create invoice" }).click();
  await expect(p.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
  const number = await issue(p, "invoice");
  expect(number).toMatch(/\/\d+$/);
  epcInvoice = idIn(p);
  await expect(p.getByTestId("balance")).toHaveText("2,17,800.00");
  await expect(p.getByRole("link", { name: "Write WhatsApp message" })).toHaveAttribute("href", /^https:\/\/wa\.me\/919876543210\?text=/);
  await expect(p.getByRole("link", { name: "Write email" })).toHaveAttribute("href", /^mailto:buyer@example\.com/);
  await expect(p.getByRole("link", { name: "Record payment" })).toHaveCount(0);
  await pdf(p, `/files/documents/tax_invoice/${epcInvoice}?copy=all`, "epc-invoice");
});

test("part payment with TDS, then paid in full", async () => {
  const p = founder;
  await p.goto(`/invoices/${epcInvoice}`);
  await p.getByRole("link", { name: "Record payment" }).click();
  await expect(p.getByLabel("Amount received (Rs)")).toHaveValue("217800.00");
  await p.getByLabel("Amount received (Rs)").fill("1,00,000");
  await p.getByLabel("TDS deducted by the customer (Rs)").fill("2,000");
  await p.getByLabel("Reference").fill("=UTR1");
  const captured = p.waitForRequest((r) => r.method() === "POST" && r.url().includes("/payments/new"));
  await p.getByRole("button", { name: "Save payment" }).click();
  await expect(p.getByText("Payment saved.")).toBeVisible();
  const request = await captured;
  expect(await replay(request, sales)).toContain("Your role does not allow this.");
  await replay(request, p); // pressing Save twice records it once
  expect((await admin`select 1 from payments_received where reference = '=UTR1'`).length).toBe(1);
  await p.goto(`/invoices/${epcInvoice}`);
  await expect(p.getByTestId("status")).toHaveText("Partly paid");
  await expect(p.getByTestId("balance")).toHaveText("1,15,800.00");
  await p.getByRole("link", { name: "Record payment" }).click();
  await p.getByRole("button", { name: "Save payment" }).click();
  await expect(p.getByText("Payment saved.")).toBeVisible();
  await p.goto(`/invoices/${epcInvoice}`);
  await expect(p.getByTestId("status")).toHaveText("Paid");
});

test("challan takes stock out once, and its invoice does not take it again", async () => {
  const p = store;
  await p.goto("/challans/new");
  await pickCustomer(p);
  await pickItem(p, 1, "INV-T");
  await lineOf(p).getByLabel("Quantity (NOS)").fill("2");
  await lineOf(p).getByLabel("Serial numbers").fill("SN1 SN2");
  await issue(p, "delivery challan");
  const challan = idIn(p);
  await pdf(p, `/files/documents/delivery_challan/${challan}?copy=all`, "challan");
  await p.goto("/stock");
  await expect(p.getByRole("listitem").filter({ hasText: "Test inverter" })).toContainText("1 NOS");
  await founder.goto(`/challans/${challan}`);
  await founder.getByRole("button", { name: "Create invoice" }).click();
  await expect(founder.getByRole("heading", { name: "Draft invoice" })).toBeVisible();
  await issue(founder, "invoice");
  goodsInvoice = idIn(founder);
  await p.reload();
  await expect(p.getByRole("listitem").filter({ hasText: "Test inverter" })).toContainText("1 NOS");
  await pdf(founder, `/files/documents/tax_invoice/${goodsInvoice}?copy=all`, "goods-invoice");
});

test("credit note brings one inverter back and lowers the balance", async () => {
  const p = founder;
  await p.goto(`/invoices/${goodsInvoice}`);
  await expect(p.getByTestId("balance")).toHaveText("94,400.00");
  await p.getByRole("button", { name: "Create credit note" }).click();
  await expect(p.getByRole("heading", { name: "Draft credit note" })).toBeVisible();
  await lineOf(p).getByLabel("Quantity (NOS)").fill("1");
  await lineOf(p).getByLabel("Serial numbers").fill("SN2");
  await p.getByLabel("Put the returned goods back into stock").check();
  await issue(p, "credit note");
  await pdf(p, `/files/documents/credit_note/${idIn(p)}`, "credit-note");
  await p.goto(`/invoices/${goodsInvoice}`);
  await expect(p.getByTestId("balance")).toHaveText("47,200.00");
  await store.goto("/stock");
  await expect(store.getByRole("listitem").filter({ hasText: "Test inverter" })).toContainText("2 NOS");
});

test("debit note charges more, and cannot say that goods were returned", async () => {
  const p = founder;
  await p.goto(`/invoices/${goodsInvoice}`);
  await p.getByRole("button", { name: "Create debit note" }).click();
  await expect(p.getByRole("heading", { name: "Draft debit note" })).toBeVisible();
  const reason = p.getByLabel("Reason", { exact: true });
  await expect(reason).toHaveValue("price_change");
  await expect(reason.locator("option", { hasText: "Goods returned" })).toHaveCount(0);
  await lineOf(p).getByLabel(/^Price/).fill("750");
  await issue(p, "debit note");
  await expect(p.getByText("Price or discount changed")).toBeVisible();
  await pdf(p, `/files/documents/debit_note/${idIn(p)}`, "debit-note");
  await p.goto(`/invoices/${goodsInvoice}`);
  await expect(p.getByTestId("balance")).toHaveText("48,970.00"); // 47,200 and 2 x 750 with 18% GST
});

test("an advance gets a receipt voucher and is used on a later invoice", async () => {
  const p = founder;
  await p.goto("/payments/new");
  await pickCustomer(p);
  await p.getByLabel("Amount received (Rs)").fill("1180");
  await p.getByLabel("Advance for work or goods not invoiced yet").check();
  await p.getByLabel("Advance for", { exact: true }).fill("Yearly service");
  const gst = p.getByLabel("GST on the advance");
  await gst.selectOption((await gst.locator("option", { hasText: "Standard 18%" }).getAttribute("value"))!);
  await p.getByRole("button", { name: "Save payment" }).click();
  await expect(p.getByText("Payment saved.")).toBeVisible();
  const payment = p.url();
  await pdf(p, `/files/vouchers/${idIn(p)}`, "voucher");
  await sales.goto("/invoices/new");
  await pickCustomer(sales);
  await pickItem(sales, 1, "AMC-T");
  const number = await issue(sales, "invoice");
  await p.goto(payment);
  const inv = p.getByLabel("Invoice", { exact: true });
  await inv.selectOption((await inv.locator("option", { hasText: number }).getAttribute("value"))!);
  await p.getByRole("button", { name: "Use against this invoice" }).click();
  await expect(p.getByRole("link", { name: number })).toBeVisible();
  await sales.reload();
  await expect(sales.getByTestId("status")).toHaveText("Paid");
});

test("cancelling keeps the number; sales cannot cancel; store sees no invoices", async () => {
  await sales.goto("/invoices/new");
  await pickCustomer(sales);
  await pickItem(sales, 1, "AMC-T");
  const number = await issue(sales, "invoice");
  const id = idIn(sales);
  await expect(sales.getByText("Cancel this invoice")).toHaveCount(0);
  await founder.goto(`/invoices/${id}`);
  await founder.getByText("Cancel this invoice").click();
  await founder.getByLabel("Reason").fill("Wrong customer");
  const captured = founder.waitForRequest((r) => r.method() === "POST");
  await founder.route("**/invoices/*", (r) => (r.request().method() === "POST" ? r.abort() : r.continue()), { times: 1 });
  await founder.getByRole("button", { name: "Cancel invoice" }).click();
  expect(await replay(await captured, sales)).toMatch(/not allow/i);
  expect((await admin`select status from invoices where id = ${id}`)[0].status).toBe("issued");
  await expect.poll(() => errors.some((e) => /Failed to fetch/.test(e))).toBe(true); // it may arrive a moment later
  errors.splice(0, errors.length, ...errors.filter((e) => !/ERR_FAILED|Failed to fetch/.test(e))); // the request stopped on purpose above
  await founder.goto(`/invoices/${id}`);
  await founder.getByText("Cancel this invoice").click();
  await founder.getByLabel("Reason").fill("Wrong customer");
  await founder.getByRole("button", { name: "Cancel invoice" }).click();
  await expect(founder.getByTestId("status")).toHaveText("Cancelled");
  await expect(founder.getByRole("heading", { name: number })).toBeVisible();
  await pdf(founder, `/files/documents/tax_invoice/${id}`, "cancelled");

  for (const path of ["/invoices", "/quotations", "/payments", "/notes", `/invoices/${id}`]) {
    await store.goto(path);
    await expect(store.getByText("Your role does not allow that screen.")).toBeVisible();
  }
  for (const path of [`/files/documents/tax_invoice/${id}`, `/files/vouchers/${id}`, `/files/documents/invoices/${id}`, "/files/documents/tax_invoice/x"])
    expect((await store.context().request.get(path)).status(), path).toBe(404);
});

test("a long invoice, for page breaks", async () => {
  const p = founder;
  await p.goto("/invoices/new");
  await pickCustomer(p);
  for (let n = 1; n <= 30; n++) {
    if (n > 1) await p.getByRole("button", { name: "Add line" }).click();
    await pickItem(p, n, n % 3 ? "AMC-T" : "EPC-T");
  }
  await p.getByLabel("Freight (Rs)").fill("500");
  await p.getByLabel("Discount on the whole (Rs)").fill("333.33");
  await issue(p, "invoice");
  await pdf(p, `/files/documents/tax_invoice/${idIn(p)}`, "long-invoice");
});

test("SEZ invoice under LUT, bill of supply, and an unpaid invoice with a UPI code", async () => {
  const p = founder;
  const [c] = await admin`insert into customers (name, registration, gstin, pan) values ('Zone Unit', 'sez', ${gstin("33", "ZONEU")}, ${gstin("33", "ZONEU").slice(2, 12)}) returning id`;
  await admin`insert into addresses (customer_id, kind, line1, city, state_code, pincode) values (${c.id}, 'billing', 'SEZ Block 1', 'Chennai', '33', '600045')`;
  await admin`insert into items (code, name, kind, hsn, unit, sale_price, tax_category_id) select 'NIL-T', 'Test exempt item', 'goods', '0101', 'NOS', 50, id from tax_categories where code = 'nil'`;
  await p.goto("/settings");
  await p.getByLabel("UPI ID for payments").fill("test.firm@okbank");
  await p.getByRole("button", { name: "Save company details" }).click();
  await expect.poll(async () => (await admin`select upi_id from company`)[0].upi_id).toBe("test.firm@okbank");
  await p.goto("/invoices/new");
  await p.getByLabel("Customer", { exact: true }).selectOption(c.id);
  await pickItem(p, 1, "AMC-T");
  await expect(p.getByTestId("totals")).toContainText("IGST");
  await p.getByLabel(/Letter of Undertaking/).check();
  await p.getByRole("button", { name: "Issue invoice" }).click();
  await expect(p.getByText("Please correct the highlighted fields.")).toBeVisible();
  await p.getByLabel("LUT number").fill("LUT-TEST-1");
  await expect(p.getByTestId("totals")).toContainText("1,000.00");
  await issue(p, "invoice");
  await pdf(p, `/files/documents/tax_invoice/${idIn(p)}`, "sez-lut");

  await p.goto("/invoices/new");
  await pickCustomer(p);
  await pickItem(p, 1, "NIL-T");
  await issue(p, "invoice");
  await expect(p.getByText("Bill of supply", { exact: true })).toBeVisible();
  await pdf(p, `/files/documents/bill_of_supply/${idIn(p)}`, "bill-of-supply");
});

test("no browser errors, and phone width does not scroll sideways", async () => {
  await founder.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/quotations", "/quotations/new", "/invoices", "/invoices/new", `/invoices/${epcInvoice}`, "/challans/new", "/notes", "/payments", "/payments/new", "/stock"]) {
    await founder.goto(path);
    expect(await founder.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
  }
  expect(errors).toEqual([]);
});
