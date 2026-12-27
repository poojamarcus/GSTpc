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
});

let cached: z.infer<typeof schema> | undefined;

/** Server settings, checked on first use so a missing one gives a clear error. */
export function env() {
  if (cached) return cached;
  const r = schema.safeParse(process.env);
  if (!r.success) {
    throw new Error(`Missing or invalid server settings: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  }
  return (cached = r.data);
}
