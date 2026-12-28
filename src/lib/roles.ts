export const ROLES = ["founder", "accountant", "sales", "store", "ca"] as const;
export type Role = (typeof ROLES)[number];

/** Who may open each screen. The database enforces the same rules again. */
export const SCREENS = [
  { href: "/", label: "Home", group: "", roles: ROLES },
  { href: "/quotations", label: "Quotations", group: "Sales", roles: ["founder", "accountant", "sales", "ca"] },
  { href: "/invoices", label: "Invoices", group: "Sales", roles: ["founder", "accountant", "sales", "ca"] },
  { href: "/payments", label: "Payments", group: "Sales", roles: ["founder", "accountant", "sales", "ca"] },
  { href: "/notes", label: "Credit and debit notes", group: "Sales", roles: ["founder", "accountant", "sales", "ca"] },
  { href: "/challans", label: "Delivery challans", group: "Sales", roles: ROLES },
  { href: "/orders", label: "Purchase orders", group: "Purchases", roles: ["founder", "accountant", "store", "ca"] },
  { href: "/receipts", label: "Goods receipts", group: "Purchases", roles: ["founder", "accountant", "store", "ca"] },
  { href: "/bill-inbox", label: "Bills to enter", group: "Purchases", roles: ["founder", "accountant", "store"] },
  { href: "/bills", label: "Vendor bills", group: "Purchases", roles: ["founder", "accountant", "ca"] },
  { href: "/payables", label: "What we owe", group: "Purchases", roles: ["founder", "accountant", "ca"] },
  { href: "/vendor-payments", label: "Vendor payments", group: "Purchases", roles: ["founder", "accountant", "ca"] },
  { href: "/expenses", label: "Expenses", group: "Purchases", roles: ["founder", "accountant", "ca"] },
  { href: "/projects", label: "Projects", group: "Work", roles: ROLES },
  { href: "/stock", label: "Stock", group: "Work", roles: ROLES },
  { href: "/serials", label: "Serial numbers", group: "Work", roles: ROLES },
  { href: "/reports", label: "Reports", group: "Work", roles: ["founder", "accountant", "sales", "ca"] },
  { href: "/eway-bills", label: "E-way bills", group: "GST", roles: ROLES },
  { href: "/e-invoices", label: "E-invoices", group: "GST", roles: ["founder", "accountant", "ca"] },
  { href: "/returns", label: "GST returns", group: "GST", roles: ["founder", "accountant", "ca"] },
  { href: "/reconcile", label: "GSTR-2B matching", group: "GST", roles: ["founder", "accountant", "ca"] },
  { href: "/ims", label: "IMS record", group: "GST", roles: ["founder", "accountant", "ca"] },
  { href: "/ca-pack", label: "CA pack", group: "GST", roles: ["founder", "accountant", "ca"] },
  { href: "/customers", label: "Customers", group: "Records", roles: ROLES },
  { href: "/vendors", label: "Vendors", group: "Records", roles: ["founder", "accountant", "store", "ca"] },
  { href: "/items", label: "Items", group: "Records", roles: ROLES },
  { href: "/tax-rates", label: "Tax rates", group: "Set-up", roles: ["founder", "accountant", "ca"] },
  { href: "/import", label: "Import from Excel", group: "Set-up", roles: ["founder", "accountant"] },
  { href: "/settings", label: "Company settings", group: "Set-up", roles: ["founder", "accountant", "ca"] },
  { href: "/export", label: "Copy of all data", group: "Set-up", roles: ["founder"] },
  { href: "/users", label: "Users", group: "Set-up", roles: ["founder"] },
  { href: "/activity", label: "Activity log", group: "Set-up", roles: ["founder", "ca"] },
  { href: "/account", label: "My account", group: "Set-up", roles: ROLES },
] as const satisfies readonly { href: string; label: string; group: string; roles: readonly Role[] }[];

export type ScreenPath = (typeof SCREENS)[number]["href"];

export const canOpen = (role: Role, href: ScreenPath) =>
  (SCREENS.find((s) => s.href === href)!.roles as readonly Role[]).includes(role);

/** Who may add or change records. */
export const EDITORS = {
  customers: ["founder", "accountant", "sales"],
  vendors: ["founder", "accountant"],
  items: ["founder", "accountant"],
  taxRates: ["founder", "accountant"],
  import: ["founder", "accountant"],
  payments: ["founder", "accountant"],
  projects: ["founder", "accountant", "sales"],
  stock: ["founder", "accountant", "store"],
  purchases: ["founder", "accountant"],
  receipts: ["founder", "accountant", "store"],
  eway: ["founder", "accountant", "store"],
  einvoice: ["founder", "accountant"],
  returns: ["founder", "accountant"],
  filing: ["founder", "accountant", "ca"],
  settings: ["founder"],
} as const satisfies Record<string, readonly Role[]>;
export const canEdit = (role: Role, what: keyof typeof EDITORS) => (EDITORS[what] as readonly Role[]).includes(role);
