import "server-only";
import type { Sql } from "../db";

export type ProjectPick = { id: string; name: string; customerId: string; customer: string; siteId: string };
/** For the choosers: open projects, and the one already chosen. A site that is the billing address needs no delivery address. */
export const loadProjects = async (sql: Sql, keep = ""): Promise<ProjectPick[]> => (await sql`
  select p.id, p.name, p.customer_id, c.name as customer, a.id as site from projects p join customers c on c.id = p.customer_id
    left join addresses a on a.id = p.site_address_id and a.kind = 'shipping' and a.is_active where p.status = 'open' or p.id = ${keep || null} order by lower(p.name)`)
  .map((p) => ({ id: p.id, name: p.name, customerId: p.customer_id, customer: p.customer, siteId: p.site ?? "" }));

export type Stage = { id: string; name: string; amount: string; due_on: string | null; invoice_id: string | null; number: string | null; invoice_status: string | null; balance: string | null; version: string };
export const loadStages = async (sql: Sql, project: string) => [...(await sql<Stage[]>`
  select m.id, m.name, m.amount, m.due_on, m.updated_at::text as version, i.id as invoice_id, i.number, i.status as invoice_status, b.balance from project_milestones m
    left join invoices i on i.id = m.invoice_id and i.status <> 'cancelled' left join invoice_balances b on b.id = i.id where m.project_id = ${project} order by m.position, m.created_at`)];
