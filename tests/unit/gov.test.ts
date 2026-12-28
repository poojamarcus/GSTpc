import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEinvoice } from "@/lib/gov/einvoice";
import { buildEway, ewayFile } from "@/lib/gov/eway";
import type { Source } from "@/lib/gov/portal";
import { readPortalJson, readPortalRows } from "@/lib/gov/response";
import { forInput, portalTime, timeLeft, validDays, validUntil } from "@/lib/gov/time";
import type { EwayRow } from "@/lib/gov/types";
import { prepareEwaySchema } from "@/lib/schemas/gov";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { gsp, redact } from "@/server/gov/gsp";
import type { GovRequest } from "@/server/gov/adapter";

const g = (b: string) => b + gstinCheckDigit(b);
const SELLER = g("33AAAAA0000A1Z"), BUYER = g("29BBBBB0000B1Z"), LOCAL = g("33CCCCC0000C1Z");
const address = (state: string, pin: string) => ({ line1: "1 Main Road", line2: "", city: "Town", state_code: state, pincode: pin, country: "India" });
type O = { doc?: object; buyer?: object; billing?: object; shipping?: object | null; lines?: object[]; invoice?: object };
const goods = { nature: "goods", hsn: "8504", taxable: "100000.00", rate: "18", cgst: "0.00", sgst: "0.00", igst: "18000.00" };
const source = (o: O = {}) => ({
  doc: { document_type: "tax_invoice", number: "PC/26-27/0001", document_date: "2026-12-20", place_of_supply: "29", supply: "domestic", reverse_charge: false, under_lut: false, purpose: null, total: "118000.00", round_off: "0.00", ...o.doc },
  lines: (o.lines ?? [{ parts: [goods] }]).map((l) => ({ name: "Inverter 5 kW", hsn: "8504", unit: "NOS", quantity: "2.000", ...l })),
  snapshot: { seller: { legal_name: "Seller Private Limited", trade_name: null, gstin: SELLER, state_code: "33", line1: "2 Factory Road", line2: null, city: "Chennai", pincode: "600001" },
    buyer: { name: "Buyer Limited", gstin: BUYER, pan: null, registration: "registered", ...o.buyer }, billing: { ...address("29", "560001"), ...o.billing }, shipping: o.shipping ?? null, bank: null, upi_id: null, ...(o.invoice && { invoice: o.invoice }) },
}) as unknown as Source;
const eway = (o: Partial<EwayRow> = {}) => ({ mode: "road", vehicle_type: "regular", vehicle_number: "TN01AB1234", transporter_id: "", transporter_name: "", transport_document: "", transport_document_date: null, distance_km: 350, from_pincode: "600001", to_pincode: "560001", ship_to_gstin: "", purpose_note: "", ...o }) as EwayRow;
const bill = (s: Source, e = eway(), shipTo = false) => { const r = buildEway(s, e, shipTo); if (!r.ok) throw new Error(r.problems.join(" ")); return r.data; };
const inv = (s: Source) => { const r = buildEinvoice(s); if (!r.ok) throw new Error(r.problems.join(" ")); return r.data; };

describe("validity", () => {
  it("180, 350 and 620 km give 1, 2 and 4 days", () => expect([180, 350, 620].map((k) => validDays(k, 200))).toEqual([1, 2, 4]));
  it("the edges fall on the right side", () => expect([1, 200, 201, 400, 401].map((k) => validDays(k, 200))).toEqual([1, 1, 2, 2, 3]));
  it("oversized loads get a day for every 20 km", () => expect([20, 21, 180].map((k) => validDays(k, 20))).toEqual([1, 2, 9]));
  it("ends at the close of the following day in Indian time", () => {
    expect(forInput(validUntil(new Date("2024-02-25T05:40:00Z"), 180, 200))).toBe("2024-02-26T23:59"); // the portal's own example
    expect(forInput(validUntil(new Date("2026-12-28T19:00:00Z"), 350, 200))).toBe("2026-12-31T23:59"); // already the 29th in India
  });
  it("counts down in words", () => {
    const now = new Date("2026-12-28T00:00:00Z"), left = (min: number) => timeLeft(new Date(+now + min * 60_000), now);
    expect([left(1 * 1440 + 60), left(125), left(1), left(-1)]).toEqual(["1 day 1 hour left", "2 hours left", "1 minute left", "Expired"]);
  });
  it("reads portal times as Indian time and refuses impossible ones", () => {
    expect(portalTime("25/02/2024 11:10:00 AM")?.toISOString()).toBe("2024-02-25T05:40:00.000Z");
    expect(portalTime("26/02/2024 12:05:00 AM")?.toISOString()).toBe("2024-02-25T18:35:00.000Z");
    expect(portalTime("2022-09-16 19:29:00")?.toISOString()).toBe("2022-09-16T13:59:00.000Z");
    for (const bad of ["", "31/02/2026 10:00:00 AM", "2026-12-01 25:00:00", "13/01/2026 13:00:00 PM", "soon"]) expect(portalTime(bad), bad).toBeNull();
  });
});

describe("e-way bill file", () => {
  it("between states: IGST, one tax rate column, totals that add up", () => {
    const b = bill(source());
    expect(b).toMatchObject({ supplyType: "O", subSupplyType: 1, docType: "INV", docDate: "20/12/2026", transType: 1, fromStateCode: 33, toStateCode: 29, totalValue: 100000, igstValue: 18000, cgstValue: 0, OthValue: 0, totInvValue: 118000, transDistance: 350, vehicleNo: "TN01AB1234", vehicleType: "R" });
    expect(b.itemList).toEqual([expect.objectContaining({ itemNo: 1, hsnCode: "8504", quantity: 2, qtyUnit: "NOS", taxableAmount: 100000, igstRate: 18, cgstRate: 0 })]);
    expect(ewayFile([b]).billLists).toHaveLength(1);
  });
  it("within the state: the rate is halved", () => {
    const b = bill(source({ doc: { place_of_supply: "33" }, buyer: { gstin: LOCAL }, billing: { state_code: "33" }, lines: [{ parts: [{ ...goods, cgst: "9000.00", sgst: "9000.00", igst: "0.00" }] }] }));
    expect(b.itemList[0]).toMatchObject({ cgstRate: 9, sgstRate: 9, igstRate: 0 });
  });
  it("services on the same invoice are left out of the goods and shown as other value", () => {
    const b = bill(source({ doc: { total: "129800.00" }, lines: [{ parts: [goods] }, { parts: [{ ...goods, nature: "service", hsn: "9954", taxable: "10000.00", igst: "1800.00" }] }] }));
    expect([b.itemList.length, b.totalValue, b.OthValue, b.totInvValue]).toEqual([1, 100000, 11800, 129800]);
  });
  it("unregistered buyer, SEZ, other delivery address and job work use the portal's codes", () => {
    expect(bill(source({ buyer: { gstin: null, registration: "unregistered" } })).toGstin).toBe("URP");
    expect(bill(source({ buyer: { registration: "sez" }, doc: { supply: "sez" } }))).toMatchObject({ toStateCode: 96, actualToStateCode: 29 });
    const moved = source({ shipping: address("27", "400001") });
    expect(bill(moved, eway({ to_pincode: "400001" }))).toMatchObject({ transType: 2, toStateCode: 29, actualToStateCode: 27 });
    expect(bill(moved)).not.toHaveProperty("shipToGSTIN");
    expect(bill(moved, eway(), true).shipToGSTIN).toBe("URP");
    expect(bill(source({ doc: { document_type: "delivery_challan", purpose: "job_work" } }))).toMatchObject({ docType: "CHL", subSupplyType: 4 });
    expect(bill(source({ doc: { document_type: "delivery_challan", purpose: "other" } }), eway({ purpose_note: "To our own site" }))).toMatchObject({ subSupplyType: 8, subSupplyDesc: "To our own site" });
  });
  it("without a vehicle yet, the vehicle is blank", () => expect(bill(source(), eway({ mode: null, transporter_id: LOCAL }))).toMatchObject({ transMode: 1, vehicleNo: "", transporterId: LOCAL }));
  it("says in words what the portal would refuse", () => {
    const r = buildEway(source({ lines: [{ hsn: "85", parts: [{ ...goods, hsn: "85" }] }] }), eway());
    expect(r.ok ? "" : r.problems.join(" ")).toContain("Line 1: check the HSN code. It has 4, 6 or 8 digits.");
  });
});

describe("e-invoice file", () => {
  it("has the totals of the document", () => {
    const e = inv(source());
    expect(e).toMatchObject({ Version: "1.1", TranDtls: { SupTyp: "B2B", RegRev: "N" }, DocDtls: { Typ: "INV", No: "PC/26-27/0001", Dt: "20/12/2026" }, BuyerDtls: { Pos: "29", Stcd: "29", Pin: 560001 }, ValDtls: { AssVal: 100000, IgstVal: 18000, TotInvVal: 118000 } });
    expect(e.ItemList[0]).toMatchObject({ IsServc: "N", Qty: 2, UnitPrice: 50000, TotAmt: 100000, GstRt: 18, TotItemVal: 118000 });
  });
  it("a solar 70:30 line becomes a goods line and a service line", () => {
    const e = inv(source({ doc: { total: "108900.00" }, lines: [{ kind: "solar_epc", quantity: "1", parts: [{ ...goods, hsn: "8541", taxable: "70000.00", rate: "5", igst: "3500.00" }, { ...goods, nature: "service", hsn: "9954", taxable: "30000.00", igst: "5400.00" }] }] }));
    expect(e.ItemList.map((i) => [i.SlNo, i.IsServc, i.HsnCd, i.AssAmt, i.GstRt, i.IgstAmt])).toEqual([["1", "N", "8541", 70000, 5, 3500], ["2", "Y", "9954", 30000, 18, 5400]]);
    expect(e.ValDtls).toMatchObject({ AssVal: 100000, IgstVal: 8900, TotInvVal: 108900 });
  });
  it("SEZ, export and a credit note use the right types", () => {
    expect(inv(source({ buyer: { registration: "sez" }, doc: { under_lut: true, total: "100000.00" }, lines: [{ parts: [{ ...goods, igst: "0.00" }] }] })).TranDtls.SupTyp).toBe("SEZWOP");
    const x = inv(source({ buyer: { gstin: null, registration: "overseas" }, billing: { state_code: "96", pincode: "10115" }, doc: { place_of_supply: "96" } }));
    expect(x).toMatchObject({ TranDtls: { SupTyp: "EXPWP" }, BuyerDtls: { Gstin: "URP", Pin: 999999, Stcd: "96", Pos: "96" } });
    expect(inv(source({ doc: { document_type: "credit_note" }, invoice: { number: "PC/26-27/0001", date: "2026-12-01" } }))).toMatchObject({ DocDtls: { Typ: "CRN" }, RefDtls: { PrecDocDtls: [{ InvNo: "PC/26-27/0001", InvDt: "01/12/2026" }] } });
  });
});

describe("the prepare form", () => {
  const good = { table: "invoices", documentId: "3f0e8a54-6d0c-4b8e-9c55-1f1c5b1e7a10", mode: "road", vehicleType: "regular", vehicle: "tn 01 ab-1234", document: "", documentDate: "", transporterId: "", transporterName: "", km: "350", fromPin: "600001", toPin: "560001" };
  const errors = (o: object) => { const r = prepareEwaySchema.safeParse({ ...good, ...o }); return r.success ? [] : r.error.issues.map((i) => i.path[0]); };
  it("tidies the vehicle number", () => expect(prepareEwaySchema.parse(good).vehicle).toBe("TN01AB1234"));
  it("asks for what the mode needs and checks the distance", () => {
    expect(errors({ vehicle: "" })).toEqual(["vehicle"]); expect(errors({ mode: "rail", vehicle: "" })).toEqual(["document"]); expect(errors({ mode: "", vehicle: "" })).toEqual(["transporterId"]);
    expect(errors({ km: "0" })).toEqual(["km"]); expect(errors({ km: "4001" })).toEqual(["km"]); expect(errors({ toPin: "600001" })).toEqual(["km"]);
  });
});

const IRN = "a".repeat(64);
const qrText = (docNo: string) => `e30.${Buffer.from(JSON.stringify({ data: JSON.stringify({ DocNo: docNo, Irn: IRN }) })).toString("base64url")}.c2ln`;
describe("files that come back from the portal", () => {
  it("finds e-way bills and IRNs, however deep, and says what it could not read", () => {
    const f = readPortalJson({ result: [{ docNo: "A-1", ewayBillNo: 331000000001, ewayBillDate: "25/02/2024 11:10:00 AM", validUpto: "26/02/2024 11:59:00 PM" }, { DocDtls: { No: "A-2" }, govt: { Irn: IRN.toUpperCase(), AckNo: 112010000011474, AckDt: "2022-09-16 19:29:00", SignedQRCode: qrText("A-2") } }, { DocNo: "A-3", EwbNo: "12", EwbDt: "" }] });
    expect(f.records).toEqual([expect.objectContaining({ kind: "eway", docNo: "A-1", number: "331000000001" }), expect.objectContaining({ kind: "irn", docNo: "A-2", irn: IRN, ackNumber: "112010000011474" })]);
    expect(f.unread).toHaveLength(1);
  });
  it("takes the document number from the signed QR when the file leaves it out", () => expect(readPortalRows([{ IRN, "Ack No": "1", "Ack Date": "2022-09-16 19:29:00", "Signed QR Code": qrText("Z-9") }]).records[0].docNo).toBe("Z-9"));
  it("reads the Excel columns", () => expect(readPortalRows([{ "Doc.No": "B-1", "EWB No": "331000000001", "EWB Date": "25/02/2024 11:10:00 AM", "Valid Till": "" }]).records[0]).toMatchObject({ docNo: "B-1", validUntil: null }));
  it("survives odd files", () => { let deep: unknown = 1; for (let i = 0; i < 5000; i++) deep = [deep]; for (const x of [null, 5, "x", [], {}, deep]) expect(readPortalJson(x).records).toEqual([]); });
});

// A stand-in for the provider. It proves how our side behaves, not that a real account works.
describe("provider adapter", () => {
  const settings = { baseUrl: "https://gsp.example", clientId: "client-id-1", clientSecret: "s3cret-value", username: "api_user", password: "p4ssword" };
  type Reply = { status?: number; body?: unknown } | Error;
  const setup = (...replies: Reply[]) => {
    const calls: { url: string; headers: Record<string, string>; body: string; redirect?: string }[] = [];
    let signIns = 0;
    const f = (async (url: URL, init: RequestInit) => {
      if (String(url).includes("authenticate")) { signIns++; return Response.json({ access_token: `token-${signIns}`, expires_in: 3600 }); }
      calls.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body), redirect: init.redirect });
      const r = replies.shift()!;
      if (r instanceof Error) throw r;
      return new Response(typeof r.body === "string" ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
    }) as unknown as typeof fetch;
    return { calls, signIns: () => signIns, a: gsp(settings, { fetch: f, wait: async () => undefined }) };
  };
  const generate = (): GovRequest & { action: "eway.generate" } => ({ action: "eway.generate", gstin: SELLER, bill: bill(source()) });
  const good = { body: { success: true, result: { ewayBillNo: 331000000001, ewayBillDate: "25/02/2024 11:10:00 AM", validUpto: "26/02/2024 11:59:00 PM" } } };
  it("sends once and reads the answer", async () => {
    const x = setup(good);
    const r = await x.a.send(generate(), "req-1");
    expect(r).toMatchObject({ ok: true, answer: { number: "331000000001" }, trace: { attempts: 1, http: 200 } });
    expect(JSON.parse(x.calls[0].body)).toMatchObject({ transactionType: 1, actFromStateCode: 33, otherValue: 0 });
    expect(x.calls[0].redirect).toBe("error");
  });
  it("repeats after a network fault or a server error with the same request id", async () => {
    const x = setup(new TypeError("fetch failed"), { status: 503, body: "<html>busy</html>" }, good);
    expect(await x.a.send(generate(), "req-2")).toMatchObject({ ok: true, trace: { attempts: 3 } });
    expect(new Set(x.calls.map((c) => c.headers.requestid))).toEqual(new Set(["req-2"]));
    expect(x.signIns()).toBe(1);
  });
  it("gives up after three tries and says to look on the portal", async () => {
    const x = setup(...Array.from({ length: 5 }, () => ({ status: 500, body: {} })));
    const r = await x.a.send(generate(), "req-3");
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Look on the portal"), trace: { attempts: 3 } });
    expect(x.calls).toHaveLength(3);
  });
  it("does not repeat a refusal, and explains it", async () => {
    const x = setup({ body: { success: false, message: "604: E-way bill already generated for this document number" } });
    expect(await x.a.send(generate(), "req-4")).toMatchObject({ ok: false, error: expect.stringContaining("already made"), trace: { attempts: 1 } });
  });
  it("signs in again when the token is refused", async () => {
    const x = setup({ status: 401, body: { message: "Invalid Token" } }, good);
    expect(await x.a.send(generate(), "req-5")).toMatchObject({ ok: true });
    expect(x.signIns()).toBe(2);
  });
  it("a duplicate IRN returns the first registration", async () => {
    const x = setup({ body: { success: false, message: "2150 : Duplicate IRN", result: [{ InfCd: "DUPIRN", Desc: { Irn: IRN, AckNo: 1120, AckDt: "2022-09-16 19:29:00", SignedQRCode: "a.b.c" } }] } });
    expect(await x.a.send({ action: "irn.generate", gstin: SELLER, invoice: inv(source()) }, "req-6")).toMatchObject({ ok: true, answer: { irn: IRN, ackNumber: "1120", signedQr: "a.b.c" } });
  });
  it("never invents a result from an answer it cannot read", async () => {
    const x = setup({ body: { success: true, result: {} } });
    expect(await x.a.send(generate(), "req-7")).toMatchObject({ ok: false });
  });
  it("keeps secrets out of what is logged", async () => {
    const x = setup({ body: { success: false, message: "user api_user with p4ssword refused", access_token: "abc", nested: [{ Password: "x", note: "s3cret-value token-1" }] } });
    const log = JSON.stringify((await x.a.send(generate(), "req-8") as { trace: unknown }).trace);
    for (const secret of ["p4ssword", "s3cret-value", "api_user", "token-1", '"abc"']) expect(log).not.toContain(secret);
    expect(redact({ clientId: "a", ok: 1 }, [])).toEqual({ clientId: "[removed]", ok: 1 });
  });
});

describe("test adapter", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  it("gives numbers that cannot be mistaken for real ones", async () => {
    const { mock } = await import("@/server/gov/mock");
    const r = await mock.send({ action: "irn.generate", gstin: SELLER, invoice: inv(source()) }, "3f0e8a54-6d0c-4b8e-9c55-1f1c5b1e7a10");
    expect(r).toMatchObject({ answer: { irn: expect.stringMatching(/^TEST-/), signedQr: "TEST - NOT VALID" } });
  });
  it("refuses to run in production, by itself and through the settings", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { mock } = await import("@/server/gov/mock");
    await expect(mock.send({ action: "eway.cancel", gstin: SELLER, body: {} }, "x")).rejects.toThrow(/production/);
    for (const [k, v] of Object.entries({ APP_URL: "https://a.example", SUPABASE_URL: "https://b.example", SUPABASE_PUBLISHABLE_KEY: "x", SUPABASE_SECRET_KEY: "x", DATABASE_URL: "postgres://x", GSP_BASE_URL: "" })) vi.stubEnv(k, v);
    const load = async (adapter: string) => { vi.resetModules(); vi.stubEnv("GOV_ADAPTER", adapter); return (await import("@/lib/env")).env; };
    const [bad, none, half] = [await load("mock"), await load("manual"), await load("gsp")];
    vi.stubEnv("GOV_ADAPTER", "mock"); expect(bad).toThrow("server settings: GOV_ADAPTER");
    vi.stubEnv("GOV_ADAPTER", "manual"); expect(none().GOV_ADAPTER).toBe("manual");
    vi.stubEnv("GOV_ADAPTER", "gsp"); expect(half).toThrow("GSP_BASE_URL, GSP_CLIENT_ID, GSP_CLIENT_SECRET, GSP_USERNAME, GSP_PASSWORD");
  });
});
