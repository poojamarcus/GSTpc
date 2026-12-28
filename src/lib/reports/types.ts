import { D, toAmount } from "../tax/money";
import type { Role } from "../roles";

/** money and qty are plain decimals as text; date is YYYY-MM-DD. */
export type Column = { label: string; kind: "text" | "date" | "money" | "qty" };
export type ReportRow = { cells: string[]; href?: string };
export type Report = { title: string; about: string; columns: Column[]; rows: ReportRow[]; totals: string[] | null; notes: string[]; empty: string };

/** Totals are always the sum of the rows shown, never a separate figure. */
export function totalsOf(columns: Column[], rows: ReportRow[]): string[] {
  return columns.map((c, i) => (i === 0 ? "Total" : c.kind !== "money" ? "" : toAmount(rows.reduce((a, r) => (r.cells[i] ? a.plus(r.cells[i]) : a), new D(0)))));
}

const BOOKS = ["founder", "accountant", "ca"] as const, SELLING = ["founder", "accountant", "sales", "ca"] as const;
type Filter = "period" | "gstin" | "customer" | "vendor" | "asAt" | "late";
export const REPORTS = {
  sales: { title: "Sales register", group: "Sales", intro: "Every invoice, credit note and debit note.", roles: SELLING, filters: ["period", "gstin"] },
  customers: { title: "Sales by customer", group: "Sales", intro: "Who buys the most.", roles: SELLING, filters: ["period", "gstin"] },
  items: { title: "Sales by item", group: "Sales", intro: "What sells the most.", roles: SELLING, filters: ["period", "gstin"] },
  payments: { title: "Payments received", group: "Sales", intro: "Money that came in, with TDS.", roles: SELLING, filters: ["period", "gstin"] },
  collected: { title: "Invoiced and collected", group: "Sales", intro: "Month by month: what was billed and what came in.", roles: SELLING, filters: ["period", "gstin"] },
  receivables: { title: "Who owes us", group: "Money owed", intro: "Unpaid invoices of each customer, by how late they are.", roles: SELLING, filters: ["gstin"] },
  "open-invoices": { title: "Unpaid invoices", group: "Money owed", intro: "One line for each unpaid invoice.", roles: SELLING, filters: ["late", "customer", "gstin"] },
  payables: { title: "Whom we owe", group: "Money owed", intro: "Unpaid bills of each vendor, by how late they are.", roles: BOOKS, filters: ["gstin"] },
  "open-bills": { title: "Unpaid bills", group: "Money owed", intro: "One line for each unpaid bill.", roles: BOOKS, filters: ["late", "vendor", "gstin"] },
  "customer-statement": { title: "Customer statement", group: "Money owed", intro: "Invoices, notes and payments of one customer, with the balance.", roles: SELLING, filters: ["customer", "period"] },
  "vendor-statement": { title: "Vendor statement", group: "Money owed", intro: "Bills, credit notes and payments of one vendor, with the balance.", roles: BOOKS, filters: ["vendor", "period"] },
  purchases: { title: "Purchase register", group: "Purchases", intro: "Every approved vendor bill and credit note.", roles: BOOKS, filters: ["period", "gstin"] },
  expenses: { title: "Expenses", group: "Purchases", intro: "Small costs that have no GST bill.", roles: BOOKS, filters: ["period"] },
  duplicates: { title: "Possible duplicate bills", group: "Purchases", intro: "The same vendor and amount within 10 days, under different numbers.", roles: BOOKS, filters: [] },
  tax: { title: "Tax summary", group: "GST", intro: "Tax on sales, input credit and the difference, for each month.", roles: BOOKS, filters: ["period", "gstin"] },
  gst: { title: "Estimated GST", group: "GST", intro: "The documents behind the estimate.", roles: BOOKS, filters: ["period", "gstin"] },
  hsn: { title: "HSN summary", group: "GST", intro: "Sales for each HSN or SAC code and rate, as in GSTR-1.", roles: BOOKS, filters: ["period", "gstin"] },
  "credit-risk": { title: "Input credit at risk", group: "GST", intro: "Bills whose credit is missing or different in GSTR-2B.", roles: BOOKS, filters: ["gstin"] },
  projects: { title: "Project profit", group: "Work", intro: "Sales less costs, for each project from its start.", roles: BOOKS, filters: [] },
  stock: { title: "Stock value", group: "Work", intro: "What is in stock and what it cost.", roles: BOOKS, filters: ["asAt"] },
} as const satisfies Record<string, { title: string; group: string; intro: string; roles: readonly Role[]; filters: readonly Filter[] }>;
export type ReportName = keyof typeof REPORTS;
export const reportFor = (name: string, role: Role): ReportName | null => (Object.hasOwn(REPORTS, name) && (REPORTS[name as ReportName].roles as readonly Role[]).includes(role) ? (name as ReportName) : null);
export const filtersOf = (n: ReportName) => REPORTS[n].filters as readonly Filter[];
