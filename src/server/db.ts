import "server-only";
import postgres from "postgres";
import { SUPABASE_CA } from "@/lib/supabase-ca";
import { env } from "@/lib/env";

export type Sql = postgres.TransactionSql;
export type Claims = { sub: string; session_id: string; aal: string };

const store = globalThis as unknown as { pool?: postgres.Sql };

/** Connects as app_server, which cannot bypass Row Level Security. */
export function pool(): postgres.Sql {
  if (store.pool) return store.pool;
  const { DATABASE_URL, DATABASE_CA_CERT } = env();
  const local = ["127.0.0.1", "localhost"].includes(new URL(DATABASE_URL).hostname);
  store.pool = postgres(DATABASE_URL, {
    prepare: false, // required by the transaction pooler
    max_pipeline: 1, // the pooler can mix up answers when a query is sent before the last one is answered
    max: 5,
    idle_timeout: 20,
    ssl: local ? false : { ca: DATABASE_CA_CERT ?? SUPABASE_CA, rejectUnauthorized: true },
    // Calendar dates stay as "YYYY-MM-DD" text, so no time zone can shift them.
    types: { date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x } },
    onnotice: () => {},
  }) as unknown as postgres.Sql;
  return store.pool;
}

const RETRY = new Set(["40P01", "40001"]); // deadlock, serialization failure

/** Run queries as the signed-in person: RLS and the audit log both see them. */
export async function withUser<T>(claims: Claims, ip: string | null, fn: (sql: Sql) => Promise<T>): Promise<T> {
  const json = JSON.stringify({ sub: claims.sub, session_id: claims.session_id, aal: claims.aal });
  for (let attempt = 1; ; attempt++) {
    try {
      return (await pool().begin(async (sql) => {
        await sql`select set_config('request.jwt.claims', ${json}, true), set_config('app.ip', ${ip ?? ""}, true)`;
        await sql`set local role app_user`;
        return fn(sql);
      })) as T;
    } catch (e) {
      if (attempt < 3 && RETRY.has((e as { code?: string }).code ?? "")) continue;
      throw e;
    }
  }
}
