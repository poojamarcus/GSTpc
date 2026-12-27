import { describe, expect, it } from "vitest";
import { newRateSchema, seriesSchema } from "@/lib/schemas/company";
import { emptyItem, itemSchema } from "@/lib/schemas/item";
import { customerSchema, emptyParty } from "@/lib/schemas/party";
import { gstinCheckDigit } from "@/lib/tax/gstin";
import { MAX_ROWS, readSheet, safeCell, unpackedSize, writeSheet } from "@/server/excel";

const buf = (b: Buffer) => new Uint8Array(b).buffer as ArrayBuffer;
const problems = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) => r.error?.issues.map((i) => i.path.join(".")) ?? [];
const base = "33ABCDE1234K1Z";
const gstin = base + gstinCheckDigit(base);

describe("Excel files", () => {
  it("reads back what it writes, and neutralises formulas", async () => {
    const file = await writeSheet("x", ["Name", "Amount"], [["=HYPERLINK(\"http://evil\")", "00123"], ["+91 98", "5"]], ["help"]);
    const rows = await readSheet(buf(file), ["Name", "Amount"]);
    expect(rows[0]).toEqual({ line: 2, cells: { Name: "=HYPERLINK(\"http://evil\")", Amount: "00123" } });
    expect(rows[1].cells.Name).toBe("+91 98");
    for (const bad of ["=1", "+1", "-1", "@x", "\t=1"]) expect(safeCell(bad)[0]).toBe("'");
  });
  it("explains a wrong, empty, damaged or oversized file", async () => {
    const make = (h: string[], r: string[][]) => writeSheet("x", h, r).then(buf);
    await expect(readSheet(await make(["Name"], [["a"]]), ["Name", "Code"])).rejects.toThrow("missing: Code");
    await expect(readSheet(await make(["Name"], []), ["Name"])).rejects.toThrow("no rows");
    await expect(readSheet(buf(Buffer.from("PK\x03\x04 not really a zip")), ["Name"])).rejects.toThrow(/too large when opened, or is damaged/);
    await expect(readSheet(await make(["Name"], Array.from({ length: MAX_ROWS + 1 }, (_, i) => [`r${i}`])), ["Name"])).rejects.toThrow("at most 2000");
  });
  it("adds up the unpacked size", async () => {
    const file = buf(await writeSheet("x", ["Name"], Array.from({ length: 1500 }, () => ["same text ".repeat(50)])));
    expect(unpackedSize(file)).toBeGreaterThan(file.byteLength * 3);
  });
});

describe("customer details", () => {
  const good = () => ({ ...emptyParty(), name: "Test", gstin, addresses: [{ ...emptyParty().addresses[0], line1: "1", city: "Chennai", stateCode: "33", pincode: "600001" }] });
  it("accepts a correct record with Indian commas", () => {
    const r = customerSchema.safeParse({ ...good(), openingBalance: "1,25,000.50", openingDate: "2026-04-01" });
    expect(problems(r)).toEqual([]);
    expect(r.data?.openingBalance).toBe("125000.50");
  });
  it("finds a wrong state, PAN, missing GSTIN, missing date and a date that does not exist", () => {
    const g = good();
    expect(problems(customerSchema.safeParse({ ...g, addresses: [{ ...g.addresses[0], stateCode: "29" }] }))).toEqual(["addresses.0.stateCode"]);
    expect(problems(customerSchema.safeParse({ ...g, pan: "AAAAA0000A" }))).toEqual(["pan"]);
    expect(problems(customerSchema.safeParse({ ...g, gstin: "" }))).toEqual(["gstin"]);
    expect(problems(customerSchema.safeParse({ ...g, openingBalance: "5" }))).toEqual(["openingDate"]);
    expect(problems(customerSchema.safeParse({ ...g, openingDate: "2026-02-30" }))).toEqual(["openingDate"]);
    expect(problems(customerSchema.safeParse({ ...g, openingBalance: "-5" }))).toContain("openingBalance");
  });
});

it("asks for more HSN digits above 5 crore", () => {
  const item = { ...emptyItem(), code: "a", name: "A", hsn: "8504", taxCategoryId: "7b1f7b1e-0a63-4f0a-9d44-0d3c2f3f9a11" };
  expect(problems(itemSchema(4).safeParse(item))).toEqual([]);
  expect(problems(itemSchema(6).safeParse(item))).toEqual(["hsn"]);
  expect(problems(itemSchema(4).safeParse({ ...item, kind: "service", trackStock: false }))).toEqual(["hsn"]);
});
it("checks numbering length and percentages", () => {
  const id = "7b1f7b1e-0a63-4f0a-9d44-0d3c2f3f9a11";
  expect(problems(seriesSchema.safeParse({ id, prefix: "INV/{FY}/", digits: "4", nextNumber: "148" }))).toEqual([]);
  expect(problems(seriesSchema.safeParse({ id, prefix: "POWERCREST/{FY}/", digits: "4", nextNumber: "1" }))).toEqual(["prefix"]);
  const rate = { categoryId: id, effectiveFrom: "2027-01-01", source: "x" };
  expect(problems(newRateSchema.safeParse({ ...rate, rate: "100" }))).toEqual([]);
  expect(problems(newRateSchema.safeParse({ ...rate, rate: "100.01" }))).toEqual(["rate"]);
});
