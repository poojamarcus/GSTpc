import "server-only";
import { z } from "zod";

const schema = z.object({
  APP_URL: z.url(),
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_SECRET_KEY: z.string().min(1),
  DATABASE_URL: z.string().startsWith("postgres"),
  DATABASE_CA_CERT: z.string().optional(),
  PWNED_PASSWORDS_URL: z.url().default("https://api.pwnedpasswords.com"),
  /** Lets the daily job call /api/jobs/daily. Without it that address answers "not found". */
  CRON_SECRET: z.string().min(32).optional(),
  /** How e-way bills and e-invoices reach the government: "manual" (files and typing) or "gsp" (a provider account). */
  GOV_ADAPTER: z.enum(["manual", "gsp", "mock"]).default("manual"),
  GSP_BASE_URL: z.url({ protocol: /^https$/ }).optional(),
  GSP_CLIENT_ID: z.string().min(1).optional(), GSP_CLIENT_SECRET: z.string().min(1).optional(),
  GSP_USERNAME: z.string().min(1).optional(), GSP_PASSWORD: z.string().min(1).optional(),
}).superRefine((e, c) => {
  const gsp = ["GSP_BASE_URL", "GSP_CLIENT_ID", "GSP_CLIENT_SECRET", "GSP_USERNAME", "GSP_PASSWORD"] as const;
  if (e.GOV_ADAPTER === "gsp") for (const k of gsp) if (!e[k]) c.addIssue({ code: "custom", path: [k], message: "Needed for GOV_ADAPTER=gsp" });
  // The test adapter is not even part of a production build; this makes the mistake visible at once.
  if (e.GOV_ADAPTER === "mock" && process.env.NODE_ENV === "production") c.addIssue({ code: "custom", path: ["GOV_ADAPTER"], message: "The test adapter cannot run in production" });
});

let cached: z.infer<typeof schema> | undefined;

/** Server settings, checked on first use so a missing one gives a clear error. */
export function env() {
  if (cached) return cached;
  // A line left empty in .env means "not set".
  const r = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
  if (!r.success) {
    throw new Error(`Missing or invalid server settings: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  }
  return (cached = r.data);
}
