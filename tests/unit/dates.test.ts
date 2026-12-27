import { expect, it } from "vitest";
import { formatDate, formatDateTime } from "@/lib/dates";

it("shows dates in Indian time, also when UTC is still on the previous day", () => {
  expect(formatDate(new Date("2027-03-31T18:29:59Z"))).toBe("31-03-2027");
  expect(formatDate(new Date("2027-03-31T18:30:00Z"))).toBe("01-04-2027");
  expect(formatDateTime(new Date("2026-12-27T18:35:00Z"))).toBe("28-12-2026 00:05");
});
