import { D, sum, toAmount } from "../tax/money";

/** One voucher for Tally: who, and which ledgers. Debits are positive, credits negative, and together they must be zero. */
export type Voucher = { type: "Sales" | "Purchase" | "Credit Note" | "Debit Note" | "Receipt" | "Payment"; number: string; date: string; party: string; reference: string; narration: string; entries: { ledger: string; amount: string }[] };
export type Party = { name: string; group: "Sundry Debtors" | "Sundry Creditors" | "Indirect Expenses"; gstin: string | null; state: string };

export const GROUPS: Record<string, string> = { "Output CGST": "Duties & Taxes", "Output SGST": "Duties & Taxes", "Output IGST": "Duties & Taxes", "Input CGST": "Duties & Taxes", "Input SGST": "Duties & Taxes", "Input IGST": "Duties & Taxes",
  "Reverse Charge CGST": "Duties & Taxes", "Reverse Charge SGST": "Duties & Taxes", "Reverse Charge IGST": "Duties & Taxes", Sales: "Sales Accounts", Purchases: "Purchase Accounts", "Round Off": "Indirect Expenses", "GST not claimed": "Indirect Expenses",
  "TDS Receivable": "Current Assets", "TDS Payable": "Duties & Taxes", Cash: "Cash-in-Hand", "Bank (choose yours)": "Bank Accounts" };

// XML 1.0 does not allow control characters at all, not even escaped.
const xml = (s: string) => [...s].filter((c) => c >= " " || c === "\n" || c === "\t").join("").replace(/[￾￿]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const tag = (name: string, v: string) => `<${name}>${xml(v)}</${name}>`;
const day = (iso: string) => iso.replaceAll("-", "");
const message = (inner: string) => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${inner}</TALLYMESSAGE>`;
const envelope = (report: string, company: string, body: string[]) =>
  `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES>${tag("SVCURRENTCOMPANY", company)}</STATICVARIABLES></REQUESTDESC><REQUESTDATA>\n${body.join("\n")}\n</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

/** Two files, as Tally imports masters and vouchers separately. */
export function tallyFiles(company: string, parties: Party[], vouchers: Voucher[]): { masters: string; vouchers: string } {
  const used = new Set(vouchers.flatMap((v) => v.entries.map((e) => e.ledger)));
  const names = new Set(parties.map((p) => p.name));
  const masters = [
    ...Object.entries(GROUPS).filter(([n]) => used.has(n)).map(([n, g]) => message(`<LEDGER NAME="${xml(n)}" ACTION="Create">${tag("NAME", n)}${tag("PARENT", g)}</LEDGER>`)),
    ...parties.map((p) => message(`<LEDGER NAME="${xml(p.name)}" ACTION="Create">${tag("NAME", p.name)}${tag("PARENT", p.group)}${p.group === "Indirect Expenses" ? "</LEDGER>" : `${tag("ISBILLWISEON", "Yes")}${tag("COUNTRYOFRESIDENCE", "India")}${tag("LEDSTATENAME", p.state)}${tag("GSTREGISTRATIONTYPE", p.gstin ? "Regular" : "Unregistered")}${p.gstin ? tag("PARTYGSTIN", p.gstin) : ""}</LEDGER>`}`)),
  ];
  const list = vouchers.map((v) => {
    if (!sum(v.entries.map((e) => new D(e.amount))).isZero()) throw new Error(`Voucher ${v.number} does not balance`);
    for (const e of v.entries) if (!names.has(e.ledger) && !GROUPS[e.ledger]) throw new Error(`Voucher ${v.number} uses an unknown ledger`);
    const entries = v.entries.filter((e) => !new D(e.amount).isZero()).map((e) => {
      const debit = new D(e.amount).isPositive();
      // Tally writes debits as negative amounts.
      return `<ALLLEDGERENTRIES.LIST>${tag("LEDGERNAME", e.ledger)}${tag("ISDEEMEDPOSITIVE", debit ? "Yes" : "No")}${tag("AMOUNT", toAmount(new D(e.amount).negated()))}</ALLLEDGERENTRIES.LIST>`;
    });
    return message(`<VOUCHER VCHTYPE="${v.type}" ACTION="Create" OBJVIEW="Accounting Voucher View">${tag("DATE", day(v.date))}${tag("EFFECTIVEDATE", day(v.date))}${tag("VOUCHERTYPENAME", v.type)}${tag("VOUCHERNUMBER", v.number)}${v.reference ? tag("REFERENCE", v.reference) : ""}${tag("PARTYLEDGERNAME", v.party)}${tag("NARRATION", v.narration)}${entries.join("")}</VOUCHER>`);
  });
  return { masters: `<?xml version="1.0" encoding="UTF-8"?>\n${envelope("All Masters", company, masters)}`, vouchers: `<?xml version="1.0" encoding="UTF-8"?>\n${envelope("Vouchers", company, list)}` };
}
