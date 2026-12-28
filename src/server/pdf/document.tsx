import "server-only";
import { Fragment } from "react";
import { formatDateTime } from "@/lib/dates";
import { TEST_MARK, type EinvoiceRow, type EwayRow } from "@/lib/gov/types";
import { upiLink } from "@/lib/sales/share";
import { CHALLAN_PURPOSES, DOCS, NOTE_REASONS } from "@/lib/sales/types";
import { amountInWords, D, formatINR, sum } from "@/lib/tax/money";
import { isUnionTerritoryWithUtgst } from "@/lib/tax/states";
import { plain, type DocRow, type LineRow, type Snapshot } from "../sales/documents";
import { dmy, Image, loadImages, Party, qr, render, s, Seller, Sheet, Signature, stateName, Text, View } from "./parts";

const COPIES = {
  goods: { original: "ORIGINAL FOR RECIPIENT", duplicate: "DUPLICATE FOR TRANSPORTER", triplicate: "TRIPLICATE FOR SUPPLIER" },
  service: { original: "ORIGINAL FOR RECIPIENT", duplicate: "DUPLICATE FOR SUPPLIER" },
  challan: { original: "ORIGINAL FOR CONSIGNEE", duplicate: "DUPLICATE FOR TRANSPORTER", triplicate: "TRIPLICATE FOR CONSIGNER" },
} as const;
export type Copy = "original" | "duplicate" | "triplicate" | "all";

/** Rule 48: three copies for goods, two for services. Rule 55: three for a challan. */
export function copyLabels(type: DocRow["document_type"], hasGoods: boolean, copy: Copy): (string | null)[] {
  const set: Record<string, string> | null = type === "delivery_challan" ? COPIES.challan : DOCS[type].table === "invoices" ? (hasGoods ? COPIES.goods : COPIES.service) : null;
  if (!set) return [null];
  return copy === "all" ? Object.values(set) : [set[copy] ?? set.original];
}

const W = { no: 18, hsn: 48, qty: 50, price: 56, off: 38, taxable: 64, gst: 32, total: 66 };
const money = (v: string) => formatINR(v);

export async function documentPdf(doc: DocRow, lines: LineRow[], snapshot: Snapshot, extra: { copy: Copy; balance: string; needsIrn: boolean; irn?: EinvoiceRow; eway?: EwayRow }): Promise<Buffer> {
  const { seller, buyer } = snapshot;
  const type = DOCS[doc.document_type];
  const isInvoice = type.table === "invoices";
  const images = await loadImages(seller);
  const intra = doc.supply === "domestic" && doc.place_of_supply === seller.state_code;
  const stateTax = isUnionTerritoryWithUtgst(seller.state_code) ? "UTGST" : "SGST";
  const parts = lines.flatMap((l) => l.parts);
  const rates = [...Map.groupBy(parts, (p) => p.rate)].sort(([a], [b]) => new D(a).cmp(b)).map(([rate, p]) => {
    const add = (k: "taxable" | "cgst" | "sgst" | "igst") => sum(p.map((x) => new D(x[k]))).toFixed(2);
    return { rate, taxable: add("taxable"), cgst: add("cgst"), sgst: add("sgst"), igst: add("igst") };
  });
  const showQr = isInvoice && doc.status === "issued" && !!snapshot.upi_id && new D(extra.balance).gt(0);
  const payQr = showQr ? await qr(upiLink({ upiId: snapshot.upi_id!, payee: seller.legal_name, amount: extra.balance, invoiceNumber: doc.number! })) : null;
  const { irn, eway } = extra;
  const test = !!irn?.is_test || !!eway?.is_test;
  // The code from the portal, drawn exactly as received. A test record never gets one.
  const signedQr = irn && !irn.is_test ? await qr(irn.signed_qr, "L") : null;
  const mixed = doc.document_type === "tax_invoice" && !buyer.gstin && rates.some((r) => r.rate === "0") && !doc.under_lut;
  const title = mixed ? "Invoice-cum-bill of supply" : type.title;
  const zeroRated = isInvoice && doc.supply !== "domestic";
  const mark = doc.status === "draft" ? "DRAFT" : doc.status === "cancelled" ? "CANCELLED" : test ? TEST_MARK : undefined;
  const hasGoods = parts.some((p) => p.nature === "goods");
  const facts: [string, string][] = [
    [`${type.title === "Tax invoice" ? "Invoice" : type.title} no.`, doc.number ?? "Given when issued"], ["Date", dmy(doc.document_date)],
    ...(doc.due_date ? [[type.table === "quotations" ? "Valid until" : "Payment due", dmy(doc.due_date)] as [string, string]] : []),
    ...(snapshot.invoice ? [["Against invoice", `${snapshot.invoice.number} dated ${dmy(snapshot.invoice.date)}`] as [string, string]] : []),
    ...(doc.reason ? [["Reason", NOTE_REASONS[doc.reason as keyof typeof NOTE_REASONS]] as [string, string]] : []),
    ...(doc.purpose ? [["Purpose", CHALLAN_PURPOSES[doc.purpose as keyof typeof CHALLAN_PURPOSES]] as [string, string]] : []),
    ...(doc.vehicle_number ? [["Vehicle", doc.vehicle_number] as [string, string]] : []),
    ...(eway?.number ? [["E-way bill", `${eway.number}${eway.is_test ? ` ${TEST_MARK}` : ""}`] as [string, string]] : []),
    ...(doc.customer_reference ? [["Your order", [doc.customer_reference, doc.customer_reference_date && `dated ${dmy(doc.customer_reference_date)}`].filter(Boolean).join(" ")] as [string, string]] : []),
    ["Place of supply", stateName(doc.place_of_supply)],
    ["Reverse charge", doc.reverse_charge ? "Yes" : "No"],
    ...(doc.under_lut ? [["LUT", doc.lut_reference] as [string, string]] : []),
  ];

  const page = (label: string | null, key: number) => (
    <Sheet key={key} mark={mark} footer={`${title} ${doc.number ?? "(draft)"}${label ? `  |  ${label}` : ""}`}>
      <View style={[s.row, { justifyContent: "space-between", marginBottom: 6 }]}>
        <Text style={s.title}>{title.toUpperCase()}</Text>
        {label && <Text style={[s.small, s.bold, { borderWidth: 0.7, paddingHorizontal: 6, paddingVertical: 3 }]}>{label}</Text>}
      </View>
      {extra.needsIrn && <Text style={[s.bold, { borderWidth: 1, padding: 5, marginBottom: 6 }]}>NOT A VALID INVOICE YET: e-invoicing applies and there is no IRN from the government portal. Do not send.</Text>}
      {zeroRated && <Text style={[s.small, s.bold, { marginBottom: 6 }]}>{doc.under_lut
        ? "SUPPLY MEANT FOR EXPORT/SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX"
        : "SUPPLY MEANT FOR EXPORT/SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS ON PAYMENT OF INTEGRATED TAX"}</Text>}
      <View style={[s.row, { marginBottom: 8, gap: 12 }]}>
        <Seller seller={seller} images={images} />
        <View style={{ width: 215 }}>
          {facts.map(([k, v]) => <View key={k} style={s.row}><Text style={{ width: 82, color: "#333" }}>{k}</Text><Text style={[s.bold, { flex: 1 }]}>{v}</Text></View>)}
        </View>
      </View>
      {irn && <View style={[s.box, s.row, { gap: 10, marginBottom: 8, alignItems: "center" }]} wrap={false}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- PDF image */}
        {signedQr ? <Image src={{ data: signedQr, format: "png" }} style={{ width: 118, height: 118 }} /> : <Text style={[s.bold, { width: 118, fontSize: 14, textAlign: "center" }]}>{TEST_MARK}</Text>}
        <View style={{ flex: 1 }}>
          <Text style={s.label}>IRN</Text><Text style={s.bold}>{irn.irn.replace(/(.{32})(?=.)/g, "$1\n")}</Text>
          <Text style={[s.label, { marginTop: 4 }]}>Acknowledgement number</Text><Text style={s.bold}>{irn.ack_number}</Text>
          <Text style={[s.label, { marginTop: 4 }]}>Acknowledgement date</Text><Text style={s.bold}>{formatDateTime(irn.ack_at)}</Text>
        </View>
      </View>}
      <View style={[s.row, { gap: 8, marginBottom: 8 }]}>
        <Party label={doc.document_type === "delivery_challan" ? "Consignee" : "Bill to"} name={buyer.name} address={snapshot.billing} gstin={buyer.gstin} pan={buyer.pan} />
        <Party label="Deliver to" name={buyer.name} address={snapshot.shipping ?? snapshot.billing} />
      </View>

      <View style={s.head} fixed>
        <Text style={[s.cell, { width: W.no }]}>#</Text><Text style={[s.cell, { flex: 1 }]}>Description</Text><Text style={[s.cell, { width: W.hsn }]}>HSN/SAC</Text>
        <Text style={[s.cell, s.right, { width: W.qty }]}>Quantity</Text><Text style={[s.cell, s.right, { width: W.price }]}>Price</Text><Text style={[s.cell, s.right, { width: W.off }]}>Disc.</Text>
        <Text style={[s.cell, s.right, { width: W.taxable }]}>Taxable</Text><Text style={[s.cell, s.right, { width: W.gst }]}>GST</Text><Text style={[s.cell, s.right, { width: W.total }]}>With tax</Text>
      </View>
      {lines.map((l) => {
        const split = l.parts.length > 1;
        return (
          <Fragment key={l.id}>
            <View style={s.body} wrap={l.serials.length > 60 || l.description.length > 600}>
              <Text style={[s.cell, { width: W.no }]}>{l.position}</Text>
              <View style={[s.cell, { flex: 1 }]}>
                <Text style={s.bold}>{l.name}</Text>
                {l.description ? <Text>{l.description}</Text> : null}
                {l.serials.length > 0 && <Text style={s.small}>Serial no.: {l.serials.join(", ")}</Text>}
                {split && l.parts.map((p) => <Text key={p.nature} style={s.small}>{p.nature === "goods" ? "Goods part, HSN" : "Service part, SAC"} {p.hsn}: {money(p.taxable)} at {p.rate}%, GST {money(sum([new D(p.cgst), new D(p.sgst), new D(p.igst)]).toFixed(2))}</Text>)}
              </View>
              <Text style={[s.cell, { width: W.hsn }]}>{split ? `${l.hsn}\n${l.service_hsn}` : l.hsn}</Text>
              <Text style={[s.cell, s.right, { width: W.qty }]}>{plain(l.quantity)} {l.unit}</Text>
              <Text style={[s.cell, s.right, { width: W.price }]}>{/\.\d\d0*$/.test(l.unit_price) ? money(l.unit_price) : plain(l.unit_price)}</Text>
              <Text style={[s.cell, s.right, { width: W.off }]}>{new D(l.discount_percent).isZero() ? "-" : `${plain(l.discount_percent)}%`}</Text>
              <Text style={[s.cell, s.right, { width: W.taxable }]}>{money(l.taxable)}</Text>
              <Text style={[s.cell, s.right, { width: W.gst }]}>{l.parts.map((p) => `${p.rate}%`).join("\n")}</Text>
              <Text style={[s.cell, s.right, { width: W.total }]}>{money(new D(l.taxable).plus(l.tax).toFixed(2))}</Text>
            </View>
          </Fragment>
        );
      })}

      <View wrap={false} style={{ marginTop: 8 }}>
        <View style={[s.row, { gap: 12 }]}>
          <View style={{ flex: 1 }}>
            <View style={s.head}>
              {["GST rate", "Taxable", ...(intra ? ["CGST", stateTax] : ["IGST"])].map((h, i) => <Text key={h} style={[s.cell, { flex: 1 }, i ? s.right : {}]}>{h}</Text>)}
            </View>
            {rates.map((r) => (
              <View key={r.rate} style={s.body}>
                <Text style={[s.cell, { flex: 1 }]}>{r.rate}%</Text><Text style={[s.cell, s.right, { flex: 1 }]}>{money(r.taxable)}</Text>
                {intra ? <><Text style={[s.cell, s.right, { flex: 1 }]}>{money(r.cgst)}{"\n"}({new D(r.rate).dividedBy(2).toString()}%)</Text><Text style={[s.cell, s.right, { flex: 1 }]}>{money(r.sgst)}{"\n"}({new D(r.rate).dividedBy(2).toString()}%)</Text></>
                  : <Text style={[s.cell, s.right, { flex: 1 }]}>{money(r.igst)}</Text>}
              </View>
            ))}
            <Text style={{ marginTop: 6 }}>Amount in words: <Text style={s.bold}>{amountInWords(doc.total)}</Text></Text>
            {doc.reverse_charge && <Text style={[s.bold, { marginTop: 3 }]}>The recipient pays the GST shown above to the government under reverse charge.</Text>}
          </View>
          <View style={{ width: 190 }}>
            {([["Taxable value", doc.taxable], ...(intra ? [["CGST", doc.cgst], [stateTax, doc.sgst]] : [["IGST", doc.igst]]), ["Round-off", doc.round_off]] as [string, string][]).map(([k, v]) =>
              <View key={k} style={[s.row, { justifyContent: "space-between", paddingVertical: 1.5 }]}><Text>{k}{doc.reverse_charge && /GST/.test(k) ? " (reverse charge)" : ""}</Text><Text>{money(v)}</Text></View>)}
            {!new D(doc.freight).isZero() && <Text style={s.small}>Taxable value includes freight {money(doc.freight)}</Text>}
            {!new D(doc.invoice_discount).isZero() && <Text style={s.small}>Taxable value is after discount {money(doc.invoice_discount)}</Text>}
            <View style={[s.row, s.bold, { justifyContent: "space-between", borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 4, marginTop: 3, fontSize: 11 }]}><Text>Total</Text><Text>₹ {money(doc.total)}</Text></View>
            {isInvoice && doc.status === "issued" && !new D(extra.balance).eq(doc.total) && (
              <View style={[s.row, { justifyContent: "space-between", paddingTop: 3 }]}><Text>Balance due now</Text><Text style={s.bold}>₹ {money(extra.balance)}</Text></View>)}
          </View>
        </View>
      </View>

      <View wrap={false} style={[s.row, { marginTop: 10, gap: 10 }]}>
        {payQr && (
          <View style={[s.box, { width: 104, alignItems: "center" }]}>
            <Text style={[s.small, s.bold]}>UPI PAYMENT QR</Text>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- PDF image */}
            <Image src={{ data: payQr, format: "png" }} style={{ width: 84, height: 84 }} />
            <Text style={s.small}>Pay ₹ {money(extra.balance)}</Text>
          </View>)}
        <View style={{ flex: 1 }}>
          {(isInvoice || doc.document_type === "proforma") && snapshot.bank && <View style={{ marginBottom: 5 }}>
            <Text style={s.bold}>Bank details</Text>
            <Text>{snapshot.bank.account_name}, {snapshot.bank.bank_name}{snapshot.bank.branch ? `, ${snapshot.bank.branch}` : ""}</Text>
            <Text>Account {snapshot.bank.account_number}  |  IFSC {snapshot.bank.ifsc}</Text>
          </View>}
          {doc.notes ? <Text style={{ marginBottom: 4 }}>{doc.notes}</Text> : null}
          {doc.terms ? <><Text style={s.bold}>Terms</Text><Text style={s.small}>{doc.terms}</Text></> : null}
          {doc.document_type === "proforma" && <Text style={s.small}>This is not a tax invoice. Input tax credit cannot be claimed on it.</Text>}
          {doc.status === "cancelled" && <Text style={s.bold}>Cancelled: {doc.cancel_reason}</Text>}
        </View>
        <Signature name={seller.legal_name} images={images} />
      </View>
    </Sheet>
  );
  return render(`${title} ${doc.number ?? "draft"}`, copyLabels(doc.document_type, hasGoods, extra.copy).map(page));
}
