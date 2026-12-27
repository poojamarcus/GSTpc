import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env } from "@/lib/env";
import { sessionCookie } from "@/lib/session-cookie";

/** Sign-in client bound to the visitor's cookies. The browser never holds a key. */
export async function authClient() {
  const jar = await cookies();
  return createServerClient(env().SUPABASE_URL, env().SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: sessionCookie,
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list) => {
        try {
          for (const c of list) jar.set(c.name, c.value, c.options);
        } catch {
          // Pages cannot write cookies; src/proxy.ts refreshes them instead.
        }
      },
    },
  });
}

/** A one-off client with no cookies, for re-checking a password. */
export const throwawayClient = () =>
  createClient(env().SUPABASE_URL, env().SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

/** Service key. User administration only; it has no rights on business tables. */
export const adminClient = () =>
  createClient(env().SUPABASE_URL, env().SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
