import { describe, expect, it } from "vitest";
import { before, monthsIn, monthSpan, periodChoices, quarterSpan, shift, spanFrom, yearSpan } from "@/lib/reports/period";
import { filtersOf, reportFor, REPORTS, totalsOf, type ReportName } from "@/lib/reports/types";
import { shortINR } from "@/features/reports/chart";

const range = (s: { from: string; to: string }) => [s.from, s.to];
describe("periods", () => {
  it("months, GST quarters and financial years", () => {
    expect(range(monthSpan("2028-02-10"))).toEqual(["2028-02-01", "2028-02-29"]);
    expect(range(quarterSpan("2027-02-10"))).toEqual(["2027-01-01", "2027-03-31"]);
    expect(range(quarterSpan("2026-04-01"))).toEqual(["2026-04-01", "2026-06-30"]);
    expect(range(yearSpan("2027-03-31"))).toEqual(["2026-04-01", "2027-03-31"]);
    expect(range(yearSpan("2027-04-01"))).toEqual(["2027-04-01", "2028-03-31"]);
  });
  it("a link's period is read back; anything odd becomes this month", () => {
    for (const s of periodChoices("2026-12-28").flatMap((g) => g.items)) expect(spanFrom(s.key, "2026-12-28")).toEqual(s);
    expect(range(spanFrom("2026-11-03_2026-11-09", "2026-12-28"))).toEqual(["2026-11-03", "2026-11-09"]);
    for (const bad of [undefined, "", "m2026-13", "2026-02-30_2026-03-01", "2026-03-01_2026-02-01", "x'; drop", "y26"]) expect(spanFrom(bad, "2026-12-28").key).toBe("m2026-12");
  });
  it("a running period is compared with the same days before; a finished one with the whole period", () => {
    const at = (key: string, today: string) => { const b = before(spanFrom(key, today), today); return [range(b.now), range(b.then)]; };
    expect(at("m2026-12", "2026-12-28")).toEqual([["2026-12-01", "2026-12-28"], ["2026-11-01", "2026-11-28"]]);
    expect(at("m2026-11", "2026-12-28")).toEqual([["2026-11-01", "2026-11-30"], ["2026-10-01", "2026-10-31"]]);
    expect(at("m2027-03", "2027-03-30")).toEqual([["2027-03-01", "2027-03-30"], ["2027-02-01", "2027-02-28"]]);
    expect(at("m2026-12", "2026-12-31")).toEqual([["2026-12-01", "2026-12-31"], ["2026-11-01", "2026-11-30"]]);
    expect(at("q2026-10", "2026-12-28")).toEqual([["2026-10-01", "2026-12-28"], ["2026-07-01", "2026-09-28"]]);
    expect(at("y2026", "2026-12-28")).toEqual([["2026-04-01", "2026-12-28"], ["2025-04-01", "2025-12-28"]]);
    expect(at("y2025", "2026-12-28")).toEqual([["2025-04-01", "2026-03-31"], ["2024-04-01", "2025-03-31"]]);
    expect(at("2026-11-11_2026-11-20", "2026-12-28")).toEqual([["2026-11-11", "2026-11-20"], ["2026-11-01", "2026-11-10"]]);
  });
  it("moving by months keeps month ends", () => {
    expect([shift("2026-12-31", -1), shift("2027-03-30", -1), shift("2028-02-29", -12), shift("2026-12-15", -1)]).toEqual(["2026-11-30", "2027-02-28", "2027-02-28", "2026-11-15"]);
    expect(monthsIn({ from: "2026-11-15", to: "2027-01-02" })).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
  });
});
describe("reports", () => {
  it("totals add the money columns exactly", () => {
    expect(totalsOf([{ label: "a", kind: "text" }, { label: "b", kind: "money" }, { label: "c", kind: "qty" }], [{ cells: ["x", "0.10", "1"] }, { cells: ["y", "0.20", "2"] }, { cells: ["z", "", ""] }])).toEqual(["Total", "0.30", ""]);
  });
  it("store staff get none, sales staff nothing about purchases, profit or tax", () => {
    const names = Object.keys(REPORTS) as ReportName[];
    expect(names.filter((n) => reportFor(n, "store"))).toEqual([]);
    expect(names.filter((n) => reportFor(n, "sales"))).toEqual(["sales", "customers", "items", "payments", "collected", "receivables", "open-invoices", "customer-statement"]);
    expect(reportFor("constructor", "founder")).toBeNull();
    expect(names.every((n) => Array.isArray(filtersOf(n)))).toBe(true);
  });
  it("short amounts are only for labels", () => {
    expect([shortINR("420000"), shortINR("12500000"), shortINR("99999.49"), shortINR("0")]).toEqual(["4.2 lakh", "1.25 crore", "99,999", "0"]);
  });
});
