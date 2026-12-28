import { z } from "zod";
import { D } from "../tax/money";
import { abroad, add, clean, docNumber, dmy, inspect, money, num, party, pin, place, put, str, withTax, type Built, type Source } from "./portal";
import { portalDate } from "./time";

/**
 * FORM GST INV-01, schema version 1.1. Which fields must be there and how long they may be: read in Notification 60/2020-Central Tax.
 * The short JSON names: as used by current billing software, because the portal's own page refuses this workspace.
 */
export const EINVOICE_VERSION = "1.1";
const stateText = z.string().regex(/^\d{1,2}$/);
const address = { Addr1: str(1, 100), Addr2: str(1, 100).optional(), Loc: str(1, 50), Pin: pin, Stcd: stateText };
export const einvoiceSchema = z.strictObject({
  Version: z.literal(EINVOICE_VERSION),
  TranDtls: z.strictObject({ TaxSch: z.literal("GST"), SupTyp: z.enum(["B2B", "SEZWP", "SEZWOP", "EXPWP", "EXPWOP", "DEXP"]), RegRev: z.enum(["Y", "N"]) }),
  DocDtls: z.strictObject({ Typ: z.enum(["INV", "CRN", "DBN"]), No: docNumber, Dt: dmy }),
  SellerDtls: z.strictObject({ Gstin: party, LglNm: str(3, 100), TrdNm: str(3, 100).optional(), ...address }),
  BuyerDtls: z.strictObject({ Gstin: party, LglNm: str(3, 100), Pos: stateText, ...address }),
  ShipDtls: z.strictObject({ LglNm: str(3, 100), ...address }).optional(),
  ItemList: z.array(z.strictObject({
    SlNo: str(1, 6), PrdDesc: str(3, 300), IsServc: z.enum(["Y", "N"]), HsnCd: z.string().regex(/^(\d{4}|\d{6}|\d{8})$/, "It has 4, 6 or 8 digits."), Qty: z.number().min(0), Unit: z.string().regex(/^[A-Z]{3}$/), UnitPrice: money, TotAmt: money, Discount: money, AssAmt: money,
    GstRt: z.number().min(0).max(100), CgstAmt: money, SgstAmt: money, IgstAmt: money, CesRt: money, CesAmt: money, CesNonAdvlAmt: money, OthChrg: money, TotItemVal: money,
  })).min(1).max(1000, "The portal accepts at most 1000 lines."),
  ValDtls: z.strictObject({ AssVal: money, CgstVal: money, SgstVal: money, IgstVal: money, CesVal: money, Discount: money, OthChrg: money, RndOffAmt: z.number().min(-99.99).max(99.99), TotInvVal: money }),
  RefDtls: z.strictObject({ PrecDocDtls: z.array(z.strictObject({ InvNo: docNumber, InvDt: dmy })) }).optional(),
});
export type Einvoice = z.infer<typeof einvoiceSchema>;

export function buildEinvoice({ doc, lines, snapshot }: Source): Built<Einvoice> {
  const { seller, buyer, billing, shipping } = snapshot;
  const at = (a: { line1: string; line2: string | null; city: string; state_code: string; pincode: string }) => ({ Addr1: clean(a.line1), ...put("Addr2", clean(a.line2)), Loc: clean(a.city, 50), Pin: place(a).pin, Stcd: place(a).state });
  const parts = lines.flatMap((l) => l.parts);
  const pay = doc.under_lut ? "WOP" : "WP";
  return inspect(einvoiceSchema, {
    Version: EINVOICE_VERSION,
    TranDtls: { TaxSch: "GST", SupTyp: abroad(snapshot) ? `EXP${pay}` : buyer.registration === "sez" ? `SEZ${pay}` : "B2B", RegRev: doc.reverse_charge ? "Y" : "N" },
    DocDtls: { Typ: ({ tax_invoice: "INV", credit_note: "CRN", debit_note: "DBN" } as Record<string, string>)[doc.document_type], No: doc.number, Dt: portalDate(doc.document_date) },
    SellerDtls: { Gstin: seller.gstin, LglNm: clean(seller.legal_name), ...put("TrdNm", clean(seller.trade_name)), ...at(seller) },
    BuyerDtls: { Gstin: buyer.gstin ?? "URP", LglNm: clean(buyer.name), Pos: doc.place_of_supply, ...at(billing) },
    ...(shipping ? { ShipDtls: { LglNm: clean(buyer.name), ...at(shipping) } } : {}),
    // A solar 70:30 line becomes two lines, because each part has its own code and rate.
    ItemList: lines.flatMap((l) => l.parts.map((p) => ({ l, p }))).map(({ l, p }, i) => ({
      SlNo: String(i + 1), PrdDesc: clean(l.name, 300), IsServc: p.nature === "service" ? "Y" : "N", HsnCd: p.hsn ?? l.hsn, Qty: num(l.quantity), Unit: l.unit,
      UnitPrice: num(new D(p.taxable).dividedBy(l.quantity).toDecimalPlaces(3)), TotAmt: num(p.taxable), Discount: 0, AssAmt: num(p.taxable),
      GstRt: num(p.rate), CgstAmt: num(p.cgst), SgstAmt: num(p.sgst), IgstAmt: num(p.igst), CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, OthChrg: 0, TotItemVal: num(doc.reverse_charge ? p.taxable : withTax([p])),
    })),
    ValDtls: { AssVal: num(add(parts, "taxable")), CgstVal: num(add(parts, "cgst")), SgstVal: num(add(parts, "sgst")), IgstVal: num(add(parts, "igst")), CesVal: 0, Discount: 0, OthChrg: 0, RndOffAmt: num(doc.round_off), TotInvVal: num(doc.total) },
    ...(snapshot.invoice ? { RefDtls: { PrecDocDtls: [{ InvNo: snapshot.invoice.number, InvDt: portalDate(snapshot.invoice.date) }] } } : {}),
  });
}
