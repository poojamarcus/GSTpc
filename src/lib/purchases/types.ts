export const PURCHASES = {
  order: { name: "purchase order", title: "Purchase order", section: "orders" },
  bill: { name: "bill", title: "Vendor bill", section: "bills" },
  credit_note: { name: "vendor credit note", title: "Vendor credit note", section: "bills" },
} as const;
export type PurchaseType = keyof typeof PURCHASES;

export const ISSUES = {
  not_ordered: "Not on the purchase order",
  over_order: "More than ordered",
  not_received: "More than received",
  price: "Price differs from the order",
} as const;
/** Input tax credit on each line of a bill. */
export const CREDITS = { eligible: "Claim it", blocked: "Blocked, cannot claim", reverse_charge: "Claim after paying reverse charge", pending: "Not decided yet", none: "No GST" } as const;
export type Credit = keyof typeof CREDITS;
export const ORDER_STATUS = { draft: "Draft", sent: "Finalised", partly_received: "Partly received", received: "Received", closed: "Closed", cancelled: "Cancelled" } as const;
export const EXPENSE_CATEGORIES = {
  rent: "Rent", travel: "Travel", fuel: "Fuel", salary: "Salary and wages", electricity: "Electricity", phone_internet: "Phone and internet", office: "Office supplies",
  repairs: "Repairs", professional: "Professional fees", bank_charges: "Bank charges", insurance: "Insurance", marketing: "Marketing", other: "Other",
} as const;
/** Dated legal limits: what each means, its unit, and which card in Settings shows it. */
export const LIMITS = {
  msme_no_agreement: { label: "Micro and small vendors: days to pay without a written agreement", unit: "days", card: "vendors" },
  msme_longest: { label: "Micro and small vendors: longest period a written agreement can allow", unit: "days", card: "vendors" },
  credit_unpaid: { label: "Days to pay a vendor before input credit must be returned", unit: "days", card: "vendors" },
  eway_km: { label: "Distance covered by one day of an e-way bill", unit: "km", card: "gov" },
  eway_odc_km: { label: "The same for over-dimensional cargo", unit: "km", card: "gov" },
  eway_document_age: { label: "Oldest invoice or challan an e-way bill can be made for", unit: "days", card: "gov" },
  eway_part_b: { label: "Time to add the first vehicle", unit: "days", card: "gov" },
  eway_cancel: { label: "Time to cancel an e-way bill", unit: "hours", card: "gov" },
  eway_extension_window: { label: "Extension allowed this long before and after expiry", unit: "hours", card: "gov" },
  eway_extension_max: { label: "Longest total life of an e-way bill", unit: "days", card: "gov" },
  einvoice_cancel: { label: "Time to cancel an IRN", unit: "hours", card: "gov" },
  einvoice_report: { label: "Time to register an e-invoice, for turnover of 10 crore or more", unit: "days", card: "gov" },
} as const;

export type BuyVendor = { id: string; name: string; gstin: string | null; registration: "registered" | "unregistered" | "composition" | "overseas"; stateCode: string; creditDays: number };
export type BuyItem = { id: string; code: string; name: string; hsn: string; unit: string; price: string; taxCategoryId: string; trackSerials: boolean };
export type StoredFile = { id: string; name: string; type: string };
export const MAX_FILE = 4 * 1024 * 1024;
