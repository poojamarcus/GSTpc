"use server";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { EDITORS } from "@/lib/roles";
import { emptyDraft, emptyLine, draftSchema } from "@/lib/schemas/sales";
import { billStageSchema, linkStageSchema, projectSchema, setProjectSchema, stageIdSchema, stageSchema } from "@/lib/schemas/projects";
import { todayInIndia } from "@/lib/tax/dates";
import { check, explain, fail, failField, protectedAction, STALE, type ActionResult } from "../action";
import { plain, saveDraft } from "../sales/documents";
import { loadCustomers } from "../sales/lists";

type Prev = ActionResult | null;
const EDIT = EDITORS.projects;
const done = (message?: string): ActionResult => { refresh(); return { ok: true, message }; };

const save = protectedAction(EDIT, projectSchema, async (s, p): Promise<ActionResult> => {
  const row = { name: p.name, customer_id: p.customerId, site_address_id: p.siteId as string | null, starts_on: p.startsOn as string | null, ends_on: p.endsOn as string | null, notes: p.notes };
  try {
    const [r] = await s.db((sql) => (p.id
      ? sql`update projects set ${sql({ ...row, status: p.closed ? "closed" : "open" })} where id = ${p.id as string} and updated_at::text = ${p.version} returning id`
      : sql`insert into projects ${sql(row)} returning id`));
    return r ? { ok: true, data: r.id } : fail(STALE);
  } catch (e) { return (e as { constraint_name?: string }).constraint_name === "projects_name" ? failField("name", "Another project already has this name.") : explain(e); }
});
export async function saveProject(p: Prev, f: FormData): Promise<ActionResult> {
  const r = await save(p, f);
  if (r.ok) redirect(`/projects/${r.data}?saved=1`);
  return r;
}

const stage = protectedAction(EDIT, stageSchema, async (s, m) => {
  const row = { name: m.name, amount: m.amount, due_on: m.dueOn as string | null };
  const r = await s.db((sql) => (m.id ? sql`update project_milestones set ${sql(row)} where id = ${m.id as string} and project_id = ${m.projectId} returning id`
    : sql`insert into project_milestones (project_id, position, name, amount, due_on) select ${m.projectId}, coalesce(max(position), 0) + 1, ${m.name}, ${m.amount}, ${m.dueOn as string | null} from project_milestones where project_id = ${m.projectId} returning id`));
  return r.length ? done(m.id ? "Stage saved." : "Stage added.") : fail(STALE);
});
export async function saveStage(p: Prev, f: FormData) { return stage(p, f); }
const remove = protectedAction(EDIT, stageIdSchema, async (s, m) => {
  const r = await s.db((sql) => sql`delete from project_milestones where id = ${m.id} and project_id = ${m.projectId}`);
  return r.count ? done("Stage removed.") : fail(STALE);
});
export async function removeStage(p: Prev, f: FormData) { return remove(p, f); }

/** A draft invoice for one stage. The stage and the draft are saved together, so a stage is never billed twice. */
const bill = protectedAction(EDIT, billStageSchema, (s, b) => s.db(async (sql): Promise<ActionResult> => {
  const [m] = await sql`select m.*, (select status from invoices i where i.id = m.invoice_id) as billed from project_milestones m where m.id = ${b.id} and m.project_id = ${b.projectId} for update of m`;
  if (!m) return fail(STALE);
  if (m.billed && m.billed !== "cancelled") return fail("This stage already has an invoice.");
  const [p] = await sql`select p.customer_id, a.id as site from projects p left join addresses a on a.id = p.site_address_id and a.kind = 'shipping' and a.is_active where p.id = ${b.projectId}`;
  const [item] = await sql`select track_stock from items where id = ${b.itemId} and is_active`;
  // The goods themselves leave on delivery challans; a stage is only money.
  if (!item || item.track_stock) return failField("itemId", "Choose a service, or an item without stock.");
  const [company] = await sql`select invoice_terms from company`, [customer] = await loadCustomers(sql, [p.customer_id]), today = todayInIndia();
  const { data, problem } = check(draftSchema, { ...emptyDraft("tax_invoice", today, b.gstinId, company.invoice_terms), customerId: p.customer_id, projectId: b.projectId, shippingAddressId: p.site ?? "",
    dueDate: new Date(Date.parse(`${today}T00:00:00Z`) + (customer?.creditDays ?? 0) * 86_400_000).toISOString().slice(0, 10), lines: [{ ...emptyLine(), itemId: b.itemId, description: m.name, unitPrice: plain(m.amount) }] });
  if (problem) return problem;
  const saved = await saveDraft(sql, data);
  if (!saved.ok) return fail([saved.error, ...Object.values(saved.fields ?? {})].join(" "));
  await sql`update project_milestones set invoice_id = ${saved.data!.id} where id = ${b.id}`;
  return { ok: true, data: saved.data!.id };
}));
export async function billStage(p: Prev, f: FormData): Promise<ActionResult> {
  const r = await bill(p, f);
  if (r.ok) redirect(`/invoices/${r.data}`);
  return r;
}
const link = protectedAction(EDIT, linkStageSchema, async (s, m) => {
  const r = await s.db((sql) => sql`update project_milestones set invoice_id = ${m.invoiceId} where id = ${m.id} and project_id = ${m.projectId}`);
  return r.count ? done("Invoice linked to the stage.") : fail(STALE);
});
export async function linkStage(p: Prev, f: FormData) { return link(p, f); }

// The database decides who may label which kind of record.
const label = protectedAction(["founder", "accountant", "sales", "store"], setProjectSchema, async (s, x) => {
  await s.db((sql) => sql`select app.set_project(${x.table}, ${x.id}, ${x.projectId as string | null})`);
  return done(x.projectId ? "Project saved." : "No longer part of a project.");
});
export async function setProject(p: Prev, f: FormData) { return label(p, f); }
