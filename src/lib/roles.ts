export const ROLES = ["founder", "accountant", "sales", "store", "ca"] as const;
export type Role = (typeof ROLES)[number];

/** Who may open each screen. The database enforces the same rules again. */
export const SCREENS = [
  { href: "/", label: "Home", roles: ROLES },
  { href: "/customers", label: "Customers", roles: ROLES },
  { href: "/vendors", label: "Vendors", roles: ["founder", "accountant", "store", "ca"] },
  { href: "/items", label: "Items", roles: ROLES },
  { href: "/tax-rates", label: "Tax rates", roles: ["founder", "accountant", "ca"] },
  { href: "/import", label: "Import from Excel", roles: ["founder", "accountant"] },
  { href: "/settings", label: "Company settings", roles: ["founder", "accountant", "ca"] },
  { href: "/users", label: "Users", roles: ["founder"] },
  { href: "/activity", label: "Activity log", roles: ["founder", "ca"] },
  { href: "/account", label: "My account", roles: ROLES },
] as const satisfies readonly { href: string; label: string; roles: readonly Role[] }[];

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
  settings: ["founder"],
} as const satisfies Record<string, readonly Role[]>;
export const canEdit = (role: Role, what: keyof typeof EDITORS) => (EDITORS[what] as readonly Role[]).includes(role);
