export const ROLES = ["founder", "accountant", "sales", "store", "ca"] as const;
export type Role = (typeof ROLES)[number];

/** Who may open each screen. The database enforces the same rules again. */
export const SCREENS = [
  { href: "/", label: "Home", roles: ROLES },
  { href: "/users", label: "Users", roles: ["founder"] },
  { href: "/activity", label: "Activity log", roles: ["founder", "ca"] },
  { href: "/account", label: "My account", roles: ROLES },
] as const satisfies readonly { href: string; label: string; roles: readonly Role[] }[];

export type ScreenPath = (typeof SCREENS)[number]["href"];

export const canOpen = (role: Role, href: ScreenPath) =>
  (SCREENS.find((s) => s.href === href)!.roles as readonly Role[]).includes(role);
