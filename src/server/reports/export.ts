import "server-only";
import { adminClient } from "../supabase";
import type { Sql } from "../db";
import { safeCell } from "../excel";
import { zipName, type Part } from "../zip";

const quote = (v: string) => (/[",\r\n]/.test(v) || v !== v.trim() ? `"${v.replaceAll('"', '""')}"` : v);
/** Every table this person may read, as CSV. Text that could run as a formula gets an apostrophe; numbers stay as they are. */
export async function allTables(sql: Sql): Promise<Part[]> {
  const columns = await sql<{ t: string; c: string; plain: boolean }[]>`select k.relname as t, a.attname as c, format_type(a.atttypid, null) in ('numeric', 'integer', 'bigint', 'smallint', 'boolean', 'date', 'uuid', 'timestamp with time zone') as plain
    from pg_class k join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped where k.relnamespace = 'public'::regnamespace and k.relkind = 'r' and has_table_privilege(k.oid, 'select') order by k.relname, a.attnum`;
  const parts: Part[] = [], counts = ["Table,Rows"];
  for (const [t, cols] of Map.groupBy(columns, (x) => x.t)) {
    // Names come from the database's own catalogue and are quoted by the driver.
    const list = cols.map((c) => sql`${sql(c.c)}::text as ${sql(c.c)}`).reduce((a, b) => sql`${a}, ${b}`);
    const rows = await sql`select ${list} from ${sql(t)}`;
    counts.push(`${t},${rows.length}`);
    const text = [cols.map((c) => c.c).join(","), ...rows.map((r) => cols.map((c) => { const v = r[c.c] as string | null; return v === null ? "" : quote(c.plain ? v : safeCell(v)); }).join(","))].join("\r\n");
    parts.push({ name: `tables/${t}.csv`, body: async () => Buffer.from(`\ufeff${text}\r\n`, "utf8") });
  }
  parts.unshift({ name: "README.txt", body: async () => Buffer.from(["This is a copy of everything recorded in the app.", "", "tables/ has one file for each kind of record. Open them with Excel.", "files/ has the uploaded bills and proofs, when you chose to include them.", "Dates are written year first. An apostrophe before a text that starts with = + - or @ stops Excel from running it.", "Keep this copy safe: it holds bank details, customer details and prices.", "", "This is not a backup that can be put back by itself.", "", ...counts].join("\r\n")) });
  return parts;
}
export async function allFiles(sql: Sql): Promise<Part[]> {
  const get = (bucket: string, path: string) => async () => { const { data, error } = await adminClient().storage.from(bucket).download(path); if (!data) throw error ?? new Error("File missing"); return Buffer.from(await data.arrayBuffer()); };
  const uploads = await sql<{ id: string; path: string; file_name: string }[]>`select id, path, file_name from attachments order by created_at`, [c] = await sql`select logo_path, signature_path from company`;
  return [...uploads.map((a) => ({ name: `files/${a.id.slice(0, 8)} ${zipName(a.file_name)}`, body: get("purchases", a.path) })), ...[["logo", c.logo_path], ["signature", c.signature_path]].filter(([, p]) => p).map(([n, p]) => ({ name: `files/company ${n}.${String(p).split(".").at(-1)}`, body: get("company", p as string) }))];
}
