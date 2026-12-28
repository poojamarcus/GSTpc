import { Card, PageHead } from "@/components/ui/page";
import { canEdit } from "@/lib/roles";
import { BUSINESS_TYPES, TURNOVER } from "@/lib/schemas/company";
import { LimitForm } from "@/features/purchases/controls";
import { LIMITS } from "@/lib/purchases/types";
import { todayInIndia } from "@/lib/tax/dates";
import { STATES } from "@/lib/tax/states";
import { requireScreen } from "@/server/session";
import { BankForm, CompanyForm, GstinForm, ImageForm, SeriesForm } from "./controls";

export const metadata = { title: "Company settings" };

export default async function Settings() {
  const s = await requireScreen("/settings");
  const editor = canEdit(s.role, "settings");
  const [[c], gstins, banks, series, limits] = await s.db(async (sql) => {
    if (editor) await sql`select app.prepare_series()`;
    return [
      await sql`select * from company`, await sql`select * from gstin_registrations where is_active order by created_at`, await sql`select * from app.masked_bank_accounts()`,
      await sql`select n.id, n.prefix, n.digits, n.next_number, n.used, n.financial_year, t.name, g.gstin from number_series n join document_types t on t.code = n.document_type
        join gstin_registrations g on g.id = n.gstin_id where n.financial_year = app.financial_year(app.today()) order by g.created_at, t.sort_order`,
      await sql`select * from compliance_limits where effective_to is null order by code desc`,
    ] as const;
  });
  const facts: [string, string | null][] = [
    ["Legal name", c.legal_name], ["Trade name", c.trade_name], ["Business type", BUSINESS_TYPES[c.business_type as keyof typeof BUSINESS_TYPES]], ["PAN", c.pan], ["CIN", c.cin],
    ["Highest turnover since 2017-18", TURNOVER[c.turnover_band as keyof typeof TURNOVER]], ["UPI ID", c.upi_id],
  ];
  return (
    <>
      <PageHead title="Company settings" intro="These details are printed on your documents. Changing them later does not alter documents already issued." />
      <div className="space-y-6">
        <Card title="Company">
          {editor ? <CompanyForm c={{ legalName: c.legal_name, tradeName: c.trade_name ?? "", businessType: c.business_type ?? "", pan: c.pan ?? "", cin: c.cin ?? "", email: c.email ?? "", phone: c.phone ?? "",
              turnoverBand: c.turnover_band ?? "", upiId: c.upi_id ?? "", invoiceTerms: c.invoice_terms }} />
            : <dl className="grid gap-3 md:grid-cols-2">{facts.map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd>{v || "Not entered yet"}</dd></div>)}</dl>}
        </Card>
        <Card title="GST registrations">
          {gstins.length === 0 && <p className="mb-4 text-muted">No GSTIN yet. Copy it from your GST registration certificate.</p>}
          <div className="space-y-4">
            {gstins.map((g) => (
              <div key={g.id}>
                <p className="font-medium">{g.gstin}, {STATES[g.state_code]}</p>
                <p className="text-sm text-muted">{[g.address_line1, g.address_line2, g.city, g.pincode].filter(Boolean).join(", ")}. Files {g.return_frequency}.</p>
                {editor && <details className="mt-2"><summary className="cursor-pointer text-sm font-medium text-brand">Change address or filing for {g.gstin}</summary>
                  <GstinForm g={{ id: g.id, gstin: g.gstin, line1: g.address_line1, line2: g.address_line2 ?? "", city: g.city, pincode: g.pincode, returnFrequency: g.return_frequency }} /></details>}
              </div>
            ))}
          </div>
          {editor && <details open={gstins.length === 0} className={gstins.length ? "mt-4 border-t border-line pt-3" : ""}><summary className="cursor-pointer text-sm font-medium text-brand">Add a GSTIN</summary><GstinForm /></details>}
        </Card>
        <Card title="Bank account">
          {banks.length ? banks.map((b) => <p key={b.id}>{b.bank_name}, account ending {b.account_last4}, IFSC {b.ifsc}</p>) : <p className="text-muted">No bank account yet.</p>}
          {editor && <details className="mt-3"><summary className="cursor-pointer text-sm font-medium text-brand">{banks.length ? "Replace the bank account" : "Add the bank account"}</summary><BankForm /></details>}
        </Card>
        {(["logo", "signature"] as const).map((k) => (
          <Card key={k} title={k === "logo" ? "Logo" : "Signature"}>
            {/* eslint-disable-next-line @next/next/no-img-element -- private image, served after an access check */}
            {c[`${k}_path`] ? <img src={`/files/company/${k}?v=${encodeURIComponent(c[`${k}_path`])}`} alt={`Company ${k}`} className="max-h-24 max-w-60 rounded border border-line p-2" /> : <p className="text-muted">No {k} yet.</p>}
            {editor && <ImageForm kind={k} />}
          </Card>
        ))}
        <Card title={`Document numbers${series[0] ? ` for ${series[0].financial_year}` : ""}`}>
          {series.length === 0 ? <p className="text-muted">Add a GSTIN first. Each GSTIN has its own numbers.</p> : <>
            <p className="mb-4 max-w-prose text-sm text-muted">To continue your existing invoices, copy the way you number them now and set the next number. {"{FY}"} becomes the year, such as 26-27. Numbering cannot be changed once the app has issued a document with it.</p>
            <ul className="divide-y divide-line">
              {series.map((n) => <li key={n.id} className="py-3"><SeriesForm n={{ id: n.id, name: n.name, gstin: gstins.length > 1 ? n.gstin : "", prefix: n.prefix, digits: n.digits, next: n.next_number, used: n.used, fy: n.financial_year }} readOnly={!editor} /></li>)}
            </ul>
          </>}
        </Card>
        {limits.length > 0 && <Card title="Legal limits for paying vendors"><ul className="divide-y divide-line">{limits.map((l) => <li key={l.id} className="py-3">
          <div className="flex justify-between gap-4"><span>{LIMITS[l.code as keyof typeof LIMITS]}</span><span className="font-semibold whitespace-nowrap">{l.days} days</span></div>
          {editor && <LimitForm code={l.code} days={l.days} from={todayInIndia()} source={l.source} />}</li>)}</ul></Card>}
      </div>
    </>
  );
}
