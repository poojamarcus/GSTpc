import { clsx } from "clsx";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Message } from "@/components/ui/message";
import { buttonLink, Card, PageHead, RowList } from "@/components/ui/page";
import { formatDateTime } from "@/lib/dates";
import { forInput, timeLeft, validUntil } from "@/lib/gov/time";
import { EXTEND_REASONS, MODES, TEST_MARK, VEHICLE_REASONS, VEHICLE_TYPES, type EwayRow } from "@/lib/gov/types";
import { canEdit, canOpen } from "@/lib/roles";
import { DOCS, type DocType } from "@/lib/sales/types";
import { formatINR } from "@/lib/tax/money";
import { STATES } from "@/lib/tax/states";
import type { Sql } from "@/server/db";
import { ewayExpiring, ewayNeeded, loadEway, onHoldChanges, pendingIrn } from "@/server/gov/documents";
import { usesProvider } from "@/server/gov/load";
import { loadDocument } from "@/server/sales/documents";
import { requireScreen } from "@/server/session";
import { CancelEway, CloseEway, DiscardEway, ExtendForm, ImportForm, PrepareForm, RecordEway, SendEway, SkipForm, VehicleForm } from "./controls";

type Params = Promise<Record<string, string | string[] | undefined>>;
type Table = "invoices" | "delivery_challans";
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const outline = `${buttonLink} border border-line bg-card hover:border-brand`;
const EWAY_PORTAL = "https://ewaybillgst.gov.in", IRP = "https://einvoice1.gst.gov.in";
const Portal = ({ href, name }: { href: string; name: string }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-brand underline">{name}</a>;
const limits = async (sql: Sql, ...codes: string[]) => { const [r] = await sql`select jsonb_object_agg(code, value) as v from compliance_limits where code = any(${codes}) and app.today() between effective_from and coalesce(effective_to, 'infinity')`; return r.v as Record<string, number>; };

type Listed = EwayRow & { doc_number: string; customer: string; document_type: DocType };
const LIVE = (sql: Sql) => sql`select e.*, coalesce(i.number, c.number) as doc_number, coalesce(i.document_type, c.document_type) as document_type, coalesce(i.snapshot, c.snapshot)->'buyer'->>'name' as customer
  from eway_bills e left join invoices i on i.id = e.invoice_id left join delivery_challans c on c.id = e.challan_id`;

export async function EwayList({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/eway-bills");
  const show = (await searchParams).show, old = show === "old", ending = show === "ending";
  const editor = canEdit(s.role, "eway");
  const { needed, rows, max } = await s.db(async (sql) => {
    const l = await limits(sql, "eway_document_age");
    return {
      max: l.eway_document_age,
      needed: old || ending ? [] : await sql`select source, id, document_type, number, document_date, customer, value, purpose, limit_amount ${ewayNeeded(sql)} order by document_date desc, number desc limit 200`,
      rows: [...(await sql<Listed[]>`${LIVE(sql)} where ${ending ? sql`e.id in (select id from eway_bills where ${ewayExpiring(sql)})` : old ? sql`e.status in ('cancelled', 'closed', 'not_needed') or e.valid_until < now() - interval '1 day'` : sql`e.status = 'prepared' or (e.status = 'active' and (e.valid_until is null or e.valid_until >= now() - interval '1 day'))`}
        order by e.valid_until nulls first, e.created_at desc limit 200`)],
    };
  });
  const prepared = rows.filter((r) => r.status === "prepared"), active = rows.filter((r) => r.status !== "prepared");
  const now = new Date();
  // The store has no access to invoices, so their number and customer are empty for it.
  const about = (r: Listed) => [r.doc_number, r.customer].filter(Boolean).join(", ") || "For an invoice";
  return (
    <>
      <PageHead title="E-way bills" intro="Needed before goods worth more than the limit leave. You make them on the government portal and record the number here." />
      <nav aria-label="Filter" className="mb-4 flex gap-4 text-sm">{[["", "Now"], ["ending", "Ending soon"], ["old", "Finished"]].map(([v, l]) => <Link key={v} href={`/eway-bills${v && `?show=${v}`}`} aria-current={(old ? "old" : ending ? "ending" : "") === v ? "page" : undefined} className={clsx("py-1", (old ? "old" : ending ? "ending" : "") === v ? "font-semibold text-brand underline underline-offset-4" : "text-muted hover:text-ink")}>{l}</Link>)}</nav>
      <div className="space-y-6">
        {!old && !ending && <section aria-label="Needs an e-way bill"><h2 className="mb-2 font-semibold">Needs an e-way bill</h2>
          <RowList empty={`Nothing. Documents of the last ${max} days were checked.`} rows={needed.map((n) => ({ id: n.id, href: editor ? `/eway-bills/new?from=${n.source}&id=${n.id}` : `/${n.source === "invoices" ? "invoices" : "challans"}/${n.id}`, title: n.number, side: `Rs ${formatINR(n.value)}`,
            detail: `${n.customer}, ${dmy(n.document_date)}${n.purpose === "job_work" ? ", job work" : `, limit Rs ${formatINR(n.limit_amount)}`}` }))} /></section>}
        {!old && !ending && <section aria-label="Prepared"><h2 className="mb-2 font-semibold">Prepared, waiting for its number</h2>
          <RowList empty="None." rows={prepared.map((r) => ({ id: r.id, href: `/eway-bills/${r.id}`, title: about(r), detail: `${r.distance_km} km, ${r.mode ? MODES[r.mode].toLowerCase() : "vehicle not known yet"}`, side: `Rs ${formatINR(r.value)}` }))} />
          {editor && <Card className="mt-3" title="Do them together"><div className="grid gap-6 md:grid-cols-2">
            <ol className="list-decimal space-y-2 pl-5 text-sm"><li>{prepared.some((p) => s.role !== "store" || !p.invoice_id) ? <><a href="/files/eway" className="text-brand underline">Download the file</a> with all prepared e-way bills.</> : "Prepare an e-way bill. The file to download then appears here."}</li><li>Sign in to <Portal href={EWAY_PORTAL} name="the e-way bill portal" /> and open E-Waybill, then Generate Bulk.</li><li>Upload the file and press Generate.</li><li>Save the result as Excel, and choose it here.</li></ol>
            {/* Always here, so the report stays after the last one is recorded. */}<ImportForm /></div></Card>}</section>}
        <section aria-label={old ? "Finished" : "On the road"}><h2 className="mb-2 font-semibold">{old ? "Finished" : "In force"}</h2>
          <RowList empty="None." rows={active.map((r) => ({ id: r.id, href: `/eway-bills/${r.id}`, title: r.number ?? "Not needed", detail: about(r), side: r.status === "active" ? (r.valid_until ? timeLeft(r.valid_until, now) : "Add the vehicle") : r.status === "not_needed" ? "" : r.status === "closed" ? "Closed" : "Cancelled" }))} /></section>
      </div>
    </>
  );
}

export async function EwayNew({ searchParams }: { searchParams: Params }) {
  const s = await requireScreen("/eway-bills");
  const q = z.object({ from: z.enum(["invoices", "delivery_challans"]), id: z.uuid() }).safeParse(await searchParams);
  if (!q.success || !canEdit(s.role, "eway") || (s.role === "store" && q.data.from === "invoices")) notFound();
  const table: Table = q.data.from;
  const x = await s.db(async (sql) => {
    const found = await loadDocument(sql, table, q.data.id);
    const [m] = await sql`select * from eway_movements where id = ${q.data.id}`;
    const e = m?.eway_id ? await loadEway(sql, m.eway_id) : null;
    return { found, m, e, l: await limits(sql, "eway_km", "eway_odc_km"), shipTo: await onHoldChanges(sql) };
  });
  if (!x.found?.doc.snapshot || !x.m || (x.e && !["prepared", "not_needed"].includes(x.e.status))) notFound();
  const { doc } = x.found, snap = doc.snapshot!, to = snap.shipping ?? snap.billing, e = x.e?.status === "prepared" ? x.e : null;
  return (
    <>
      <PageHead title={`E-way bill for ${doc.number}`} intro={`${snap.buyer.name}. Goods worth Rs ${formatINR(x.m.value)}, going to ${to.city}.`} />
      {!x.m.required && <div className="mb-4 max-w-xl"><Message tone="info">This is within the limit of Rs {formatINR(x.m.limit_amount)}, so an e-way bill is your choice.</Message></div>}
      <Card><PrepareForm table={table} documentId={doc.id} perDay={x.l.eway_km} odcPerDay={x.l.eway_odc_km} abroad={to.state_code === "96"} askPurpose={doc.purpose === "other"} shipTo={x.shipTo && !!snap.shipping}
        start={{ mode: e ? e.mode ?? "" : "road", vehicleType: e?.vehicle_type ?? "regular", vehicle: e?.vehicle_number ?? doc.vehicle_number?.replace(/[^A-Z0-9]/g, "") ?? "", document: e?.transport_document ?? "", documentDate: e?.transport_document_date ?? "", transporterId: e?.transporter_id ?? "",
          transporterName: e?.transporter_name ?? "", km: String(e?.distance_km ?? ""), fromPin: e?.from_pincode ?? snap.seller.pincode, toPin: e?.to_pincode ?? to.pincode, shipToGstin: e?.ship_to_gstin ?? "", purposeNote: e?.purpose_note ?? "" }} /></Card>
      <div className="mt-4"><SkipForm table={table} documentId={doc.id} /></div>
    </>
  );
}

export async function EwayPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireScreen("/eway-bills");
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const x = await s.db(async (sql) => {
    const [e] = await sql<Listed[]>`${LIVE(sql)} where e.id = ${id}`;
    return e && { e, events: await sql`select * from eway_events where eway_bill_id = ${id} order by happened_at desc, created_at desc`, l: await limits(sql, "eway_km", "eway_odc_km", "eway_cancel", "eway_extension_window", "eway_part_b"), closing: await onHoldChanges(sql) };
  });
  if (!x) notFound();
  const { e, events, l } = x;
  const editor = canEdit(s.role, "eway") && (s.role !== "store" || !e.invoice_id);
  const api = usesProvider(), now = new Date(), nowText = forInput(now);
  const hour = 3_600_000, per = e.vehicle_type === "odc" ? l.eway_odc_km : l.eway_km;
  const expected = e.distance_km ? forInput(validUntil(now, e.distance_km, per)) : "";
  const until = e.valid_until ? +e.valid_until : null, window = l.eway_extension_window * hour;
  const canCancel = !!e.generated_at && +now <= +e.generated_at + l.eway_cancel * hour;
  const canExtend = until !== null && +now >= until - window && +now <= until + window;
  const doc = { href: e.invoice_id ? `/invoices/${e.invoice_id}` : `/challans/${e.challan_id}`, open: canOpen(s.role, e.invoice_id ? "/invoices" : "/challans") };
  const start = { mode: e.mode ?? "road", vehicle: e.vehicle_number, document: e.transport_document };
  const facts: [string, string][] = [
    ["Goods, with tax", `Rs ${formatINR(e.value)}`], ...(e.distance_km ? [["Distance", `${e.distance_km} km, PIN ${e.from_pincode} to ${e.to_pincode}`] as [string, string]] : []),
    ...(e.status !== "not_needed" ? [["Travels by", e.mode ? [MODES[e.mode], e.vehicle_number, e.transport_document].filter(Boolean).join(", ") : "Not known yet"] as [string, string]] : []), ...(e.vehicle_type === "odc" ? [["Load", VEHICLE_TYPES.odc] as [string, string]] : []),
    ...(e.transporter_id || e.transporter_name ? [["Transporter", [e.transporter_name, e.transporter_id].filter(Boolean).join(", ")] as [string, string]] : []),
    ...(e.generated_at ? [["Made on", formatDateTime(e.generated_at)] as [string, string]] : []), ...(e.valid_until ? [["Valid until", formatDateTime(e.valid_until)] as [string, string]] : []),
    ...(e.reason ? [["Reason", e.reason] as [string, string]] : []),
  ];
  const left = e.status === "active" ? (until ? timeLeft(e.valid_until!, now) : "Not valid yet: no vehicle") : e.status === "prepared" ? "Prepared, no number yet" : { cancelled: "Cancelled", closed: "Closed", not_needed: "Not needed" }[e.status];
  return (
    <>
      <PageHead title={e.number ? `E-way bill ${e.number}` : e.status === "not_needed" ? "No e-way bill needed" : "E-way bill"} intro={[e.doc_number && `For ${DOCS[e.document_type].name} ${e.doc_number}`, e.customer].filter(Boolean).join(", ")} />
      {e.is_test && <div className="mb-4"><Message tone="error"><strong className="text-lg">{TEST_MARK}</strong></Message></div>}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card><p className={clsx("mb-4 text-lg font-semibold", left === "Expired" || e.status === "cancelled" ? "text-danger" : e.status === "active" && until ? "text-ok" : "")} data-testid="status">{left}</p>
            <dl className="grid gap-3 sm:grid-cols-2">{facts.map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="break-words">{v}</dd></div>)}</dl>
            {doc.open && <p className="mt-4"><Link href={doc.href} className="text-brand underline">Open the {DOCS[e.document_type].name}</Link></p>}</Card>
          {e.status === "prepared" && editor && <Card title="Make it on the portal"><div className="space-y-5">
            {api && <SendEway id={e.id} />}
            <ol className="list-decimal space-y-2 pl-5"><li><a href={`/files/eway?id=${e.id}`} className="text-brand underline">Download the file for the portal</a>.</li><li>Sign in to <Portal href={EWAY_PORTAL} name="the e-way bill portal" /> and open E-Waybill, then Generate Bulk.</li><li>Upload the file and press Generate. The portal shows a 12-digit number.</li><li>Record that number here.</li></ol>
            <RecordEway id={e.id} now={nowText} expected={expected} partB={!!e.mode} /></div></Card>}
          {events.length > 0 && <Card title="Changes on the way"><ul className="divide-y divide-line">{events.map((v) => <li key={v.id} className="py-3"><p className="font-medium">{v.kind === "extension" ? `Extended to ${formatDateTime(v.valid_until)}` : `Vehicle ${[v.vehicle_number, v.transport_document].filter(Boolean).join(", ")}`}</p>
            <p className="text-sm text-muted">{formatDateTime(v.happened_at)} at {v.place}, {STATES[v.state_code]}. {v.kind === "extension" ? EXTEND_REASONS[v.reason as keyof typeof EXTEND_REASONS] : VEHICLE_REASONS[v.reason as keyof typeof VEHICLE_REASONS]}{v.note && `: ${v.note}`}{v.remaining_km && `, ${v.remaining_km} km left`}</p></li>)}</ul></Card>}
        </div>
        {editor && (e.status === "prepared" || e.status === "active" || e.status === "not_needed") && <aside><Card title="Actions"><div className="space-y-4">
          {e.status === "prepared" && <><Link href={`/eway-bills/new?from=${e.invoice_id ? "invoices" : "delivery_challans"}&id=${e.invoice_id ?? e.challan_id}`} className={`${outline} w-full justify-center`}>Change details</Link><DiscardEway id={e.id} label="Discard" /></>}
          {e.status === "not_needed" && <DiscardEway id={e.id} label="It is needed after all" />}
          {e.status === "active" && <>
            {(until === null || +now <= until) && <VehicleForm id={e.id} now={nowText} api={api} first={until === null} expected={expected} start={start} />}
            {canExtend ? <ExtendForm id={e.id} now={nowText} api={api} start={start} /> : until !== null && <p className="text-sm text-muted">{+now > until ? "The time to extend it has passed. If the goods are still on the way, ask your CA." : `It can be extended from ${formatDateTime(new Date(until - window))}.`}</p>}
            {canCancel ? <CancelEway id={e.id} now={nowText} api={api} /> : <p className="text-sm text-muted">It can no longer be cancelled. That is possible only within {l.eway_cancel} hours.</p>}
            {x.closing && <CloseEway id={e.id} />}</>}
        </div></Card></aside>}
      </div>
    </>
  );
}

export async function EinvoiceList() {
  const s = await requireScreen("/e-invoices");
  const x = await s.db(async (sql) => ({
    band: (await sql`select turnover_band from company`)[0].turnover_band as string | null, pending: [...(await pendingIrn(sql))], l: await limits(sql, "einvoice_report"),
    recent: await sql`select r.*, coalesce(i.id, n.id) as doc_id, coalesce(i.number, n.number) as number, coalesce(i.document_type, n.document_type) as document_type, coalesce(i.status, n.status) as doc_status, coalesce(i.snapshot, n.snapshot)->'buyer'->>'name' as customer
      from einvoice_records r left join invoices i on i.id = r.invoice_id left join credit_debit_notes n on n.id = r.note_id order by r.ack_at desc limit 200`,
  }));
  const off = x.band === "upto_5cr", big = x.band === "above_10cr", editor = canEdit(s.role, "einvoice");
  const link = (type: string, id: string) => `/${DOCS[type as DocType].section}/${id}`;
  return (
    <>
      <PageHead title="E-invoices" intro="Invoices and notes registered on the government portal, which gives each one an IRN and a signed QR." />
      <div className="space-y-6">
        {off && <Card title="Not needed at your turnover"><p className="max-w-prose">E-invoicing applies once your turnover has crossed Rs 5 crore in any year since 2017-18. Your setting says it has not. If that changes, change it in <Link href="/settings" className="text-brand underline">Company settings</Link> and this page starts working at once.</p></Card>}
        {!off && <section aria-label="Waiting for an IRN"><h2 className="mb-2 font-semibold">Waiting for an IRN</h2>
          <p className="mb-2 max-w-prose text-sm text-muted">These are not valid invoices until they are registered. Do not send them to the customer.</p>
          <RowList empty="None." rows={x.pending.map((p) => { const left = x.l.einvoice_report - p.age; return { id: p.id, href: link(p.document_type, p.id), title: p.number, detail: `${p.customer}, ${dmy(p.document_date)}`, side: big ? (left < 0 ? "Too late to register" : `${left} ${left === 1 ? "day" : "days"} left`) : `Rs ${formatINR(p.total)}` }; })} />
          {editor && <Card className="mt-3" title="Register them on the portal"><div className="grid gap-6 md:grid-cols-2">
            <ol className="list-decimal space-y-2 pl-5 text-sm"><li>{x.pending.length > 0 ? <><a href="/files/einvoice" className="text-brand underline">Download the file</a> with everything that is waiting.</> : "Issue an invoice. The file to download then appears here."}</li><li>Sign in to <Portal href={IRP} name="the e-invoice portal" /> and open E-Invoice, then Bulk Upload.</li><li>Upload the file.</li><li>Download the result, and choose it here.</li></ol>
            <ImportForm /></div></Card>}</section>}
        {(!off || x.recent.length > 0) && <section aria-label="Registered"><h2 className="mb-2 font-semibold">Registered</h2>
          <RowList empty="None yet." rows={x.recent.map((r) => ({ id: r.id, href: link(r.document_type, r.doc_id), title: r.number, detail: `${r.customer}, acknowledged ${formatDateTime(r.ack_at)}`, side: r.is_test ? TEST_MARK : r.status === "cancelled" ? (r.doc_status === "issued" ? "IRN cancelled: cancel the document too" : "Cancelled") : "" }))} /></section>}
      </div>
    </>
  );
}
