import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { PageHead, RowList, Search } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { reportFor } from "@/lib/reports/types";
import { emptyParty, REGISTRATIONS, type PartyKind } from "@/lib/schemas/party";
import { formatINR } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import { loadParty } from "@/server/masters/parties";
import { requireScreen } from "@/server/session";
import { PartyForm } from "./form";

const WORD = { customers: { title: "Customers", one: "customer" }, vendors: { title: "Vendors", one: "vendor" } } as const;
const LIMIT = 200;
type Search = Promise<Record<string, string | string[] | undefined>>;

export async function PartyList({ kind, searchParams }: { kind: PartyKind; searchParams: Search }) {
  const s = await requireScreen(`/${kind}`);
  const p = await searchParams;
  const q = typeof p.q === "string" ? p.q.trim().slice(0, 100) : "";
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const owner = kind === "customers" ? "customer_id" : "vendor_id";
  const rows = await s.db((sql) => sql`select p.id, p.name, p.gstin, p.registration, p.is_active, p.opening_balance, a.city, a.state_code
    from ${sql(kind)} p left join addresses a on a.${sql(owner)} = p.id and a.kind = 'billing' and a.is_active
    where p.name ilike ${like} or p.gstin ilike ${like} order by p.is_active desc, lower(p.name) limit ${LIMIT + 1}`);
  const w = WORD[kind];
  const editor = canEdit(s.role, kind);
  return (
    <>
      <PageHead title={w.title} action={editor ? { href: `/${kind}/new`, label: `Add ${w.one}` } : undefined} />
      {p.saved && <div className="mb-4"><Message tone="ok">Saved.</Message></div>}
      <Search q={q} label="Search by name or GSTIN" />
      <RowList empty={q ? `Nothing matches "${q}".` : `No ${kind} yet.${editor ? ` Add your first ${w.one}, or bring in a list with Import from Excel.` : ""}`}
        rows={rows.slice(0, LIMIT).map((r) => ({
          id: r.id, href: `/${kind}/${r.id}`, title: r.name, off: !r.is_active,
          detail: [r.gstin ?? (REGISTRATIONS[kind] as Record<string, string>)[r.registration], r.city, STATES[r.state_code]].filter(Boolean).join(", "),
          side: Number(r.opening_balance) ? `Opening Rs ${formatINR(r.opening_balance)}` : undefined,
        }))} />
      {rows.length > LIMIT && <p className="mt-3 text-sm text-muted">Showing the first {LIMIT}. Search to find others.</p>}
    </>
  );
}

export async function PartyNew({ kind }: { kind: PartyKind }) {
  const s = await requireScreen(`/${kind}`);
  if (!canEdit(s.role, kind)) notFound();
  return <><PageHead title={`Add ${WORD[kind].one}`} /><PartyForm kind={kind} values={emptyParty()} readOnly={false} /></>;
}

export async function PartyEdit({ kind, params }: { kind: PartyKind; params: Promise<{ id: string }> }) {
  const s = await requireScreen(`/${kind}`);
  const { id } = await params;
  const values = z.uuid().safeParse(id).success ? await s.db((sql) => loadParty(sql, kind, id)) : null;
  if (!values) notFound();
  const report = kind === "customers" ? "customer-statement" : "vendor-statement";
  return <><PageHead title={values.name} />{reportFor(report, s.role) && <p className="-mt-4 mb-4"><Link href={`/reports/${report}?party=${id}`} className="text-brand underline">Statement of account</Link></p>}<PartyForm key={values.version} kind={kind} values={values} readOnly={!canEdit(s.role, kind)} /></>;
}
