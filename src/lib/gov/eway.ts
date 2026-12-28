import { z } from "zod";
import { D } from "../tax/money";
import { add, clean, docNumber, dmy, inspect, money, num, party, pin, place, str, withTax, type Built, type Source } from "./portal";
import { portalDate } from "./time";
import { MODE_CODE, type EwayRow } from "./types";

/**
 * The e-way bill portal's bulk upload file. Field names and version as used by current billing software;
 * the portal's own schema page refuses this workspace, so docs/GST_RULES.md lists this as not confirmed.
 * When the portal publishes a new version, change this file only.
 */
export const EWAY_FILE_VERSION = "1.0.0621";
const rate = z.number().min(-1).max(100);
const state = z.number().int().min(1).max(99);
export const ewayBillSchema = z.strictObject({
  userGstin: party, supplyType: z.enum(["O", "I"]), subSupplyType: z.number().int().min(1).max(12), subSupplyDesc: z.string().max(20),
  docType: z.enum(["INV", "BIL", "CHL", "CNT", "BOE", "OTH"]), docNo: docNumber, docDate: dmy, transType: z.number().int().min(1).max(4),
  fromGstin: party, fromTrdName: str(1, 100), fromAddr1: str(1, 120), fromAddr2: z.string().max(120), fromPlace: str(1, 50), fromPincode: pin, fromStateCode: state, actualFromStateCode: state,
  toGstin: party, toTrdName: str(1, 100), toAddr1: str(1, 120), toAddr2: z.string().max(120), toPlace: str(1, 50), toPincode: pin, toStateCode: state, actualToStateCode: state,
  shipToGSTIN: party.optional(), shipToTradeName: z.string().max(100).optional(),
  totalValue: money, cgstValue: money, sgstValue: money, igstValue: money, cessValue: money, TotNonAdvolVal: money, OthValue: z.number(), totInvValue: money,
  transMode: z.number().int().min(1).max(4), transDistance: z.number().int().min(1).max(4000), transporterName: z.string().max(100), transporterId: z.string().regex(/^(\d{2}[A-Z0-9]{13})?$/),
  transDocNo: z.string().max(15), transDocDate: z.union([z.literal(""), dmy]), vehicleNo: z.string().regex(/^([A-Z0-9]{4,15})?$/), vehicleType: z.enum(["R", "O"]), mainHsnCode: z.string().regex(/^\d{4,8}$/),
  itemList: z.array(z.strictObject({
    itemNo: z.number().int().min(1), productName: z.string().max(100), productDesc: str(1, 100), hsnCode: z.string().regex(/^(\d{4}|\d{6}|\d{8})$/, "It has 4, 6 or 8 digits."), quantity: z.number().min(0), qtyUnit: z.string().regex(/^[A-Z]{3}$/),
    taxableAmount: money, sgstRate: rate, cgstRate: rate, igstRate: rate, cessRate: rate, cessNonAdvol: z.number(),
  })).min(1, "There are no goods.").max(250, "The portal accepts at most 250 lines."),
});
export type EwayBill = z.infer<typeof ewayBillSchema>;
export const ewayFileSchema = z.strictObject({ version: z.literal(EWAY_FILE_VERSION), billLists: z.array(ewayBillSchema).min(1) });

const half = (r: string) => num(new D(r).dividedBy(2));
/** shipTo: whether the July 2026 changes, now on hold, have come into force. */
export function buildEway({ doc, lines, snapshot }: Source, e: EwayRow, shipTo = false): Built<EwayBill> {
  const { seller, buyer, billing } = snapshot;
  const to = snapshot.shipping ?? billing;
  const goods = lines.flatMap((l) => l.parts.filter((p) => p.nature === "goods").map((p) => ({ l, p })));
  const parts = goods.map((g) => g.p);
  const charged = !doc.reverse_charge;
  const tax = (k: "cgst" | "sgst" | "igst") => (charged ? add(parts, k) : new D(0));
  const known = charged ? withTax(parts) : add(parts, "taxable");
  const challan = doc.document_type === "delivery_challan";
  const [kind, why] = buyer.registration === "overseas" ? [3, ""] : !challan || doc.purpose === "supply" ? [1, ""] : doc.purpose === "job_work" ? [4, ""] : [8, clean(e.purpose_note, 20) || "On approval"];
  const sez = buyer.registration === "sez";
  const intra = doc.supply === "domestic" && doc.place_of_supply === seller.state_code;
  const different = !!snapshot.shipping;
  return inspect(ewayBillSchema, {
    userGstin: seller.gstin, supplyType: "O", subSupplyType: kind, subSupplyDesc: why, docType: challan ? "CHL" : doc.document_type === "bill_of_supply" ? "BIL" : "INV", docNo: doc.number, docDate: portalDate(doc.document_date), transType: different ? 2 : 1,
    fromGstin: seller.gstin, fromTrdName: clean(seller.legal_name), fromAddr1: clean(seller.line1, 120), fromAddr2: clean(seller.line2, 120), fromPlace: clean(seller.city, 50), fromPincode: Number(e.from_pincode),
    fromStateCode: Number(seller.state_code), actualFromStateCode: Number(seller.state_code),
    toGstin: buyer.gstin ?? "URP", toTrdName: clean(buyer.name), toAddr1: clean(to.line1, 120), toAddr2: clean(to.line2, 120), toPlace: clean(to.city, 50), toPincode: place(to).state === "96" ? 999999 : Number(e.to_pincode),
    // The portal treats an SEZ customer as outside the state system for billing, but not for delivery.
    toStateCode: sez ? 96 : Number(doc.place_of_supply), actualToStateCode: Number(place(to).state),
    ...(shipTo && different ? { shipToGSTIN: e.ship_to_gstin || "URP", shipToTradeName: clean(buyer.name) } : {}),
    totalValue: num(add(parts, "taxable")), cgstValue: num(tax("cgst")), sgstValue: num(tax("sgst")), igstValue: num(tax("igst")), cessValue: 0, TotNonAdvolVal: 0,
    // Round-off, and any services on the same invoice, so the total equals the printed one.
    OthValue: num(new D(doc.total).minus(known)), totInvValue: num(doc.total),
    transMode: MODE_CODE[e.mode ?? "road"], transDistance: e.distance_km, transporterName: clean(e.transporter_name), transporterId: e.transporter_id, transDocNo: e.transport_document,
    transDocDate: e.transport_document_date ? portalDate(e.transport_document_date) : "", vehicleNo: e.mode ? e.vehicle_number : "", vehicleType: e.vehicle_type === "odc" ? "O" : "R", mainHsnCode: goods[0]?.p.hsn ?? goods[0]?.l.hsn,
    itemList: goods.map(({ l, p }, i) => ({
      itemNo: i + 1, productName: "", productDesc: clean(l.name), hsnCode: p.hsn ?? l.hsn, quantity: num(l.quantity), qtyUnit: l.unit, taxableAmount: num(p.taxable),
      sgstRate: charged && intra ? half(p.rate) : 0, cgstRate: charged && intra ? half(p.rate) : 0, igstRate: charged && !intra ? num(p.rate) : 0, cessRate: 0, cessNonAdvol: 0,
    })),
  });
}
export const ewayFile = (bills: EwayBill[]) => ewayFileSchema.parse({ version: EWAY_FILE_VERSION, billLists: bills });
