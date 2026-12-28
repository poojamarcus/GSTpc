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
export const LIMITS = {
  msme_no_agreement: "Micro and small vendors: days to pay without a written agreement",
  msme_longest: "Micro and small vendors: longest period a written agreement can allow",
  credit_unpaid: "Days to pay a vendor before input credit must be returned",
} as const;

export type BuyVendor = { id: string; name: string; gstin: string | null; registration: "registered" | "unregistered" | "composition" | "overseas"; stateCode: string; creditDays: number };
export type BuyItem = { id: string; code: string; name: string; hsn: string; unit: string; price: string; taxCategoryId: string; trackSerials: boolean };
export type StoredFile = { id: string; name: string; type: string };
export const MAX_FILE = 4 * 1024 * 1024;
