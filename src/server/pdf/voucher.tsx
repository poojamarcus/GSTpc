import "server-only";
import { amountInWords, D, formatINR } from "@/lib/tax/money";
import { PAYMENT_MODES } from "@/lib/sales/types";
import type { Snapshot } from "../sales/documents";
import { dmy, loadImages, Party, render, s, Seller, Sheet, Signature, stateName, Text, View } from "./parts";

export type Voucher = Snapshot & { description: string; place_of_supply: string; taxable: string; cgst: string; sgst: string; igst: string; parts: { rate: string; taxable: string; cgst: string; sgst: string; igst: string }[] };
export type PaymentRow = { voucher_number: string; received_on: string; amount: string; tds_amount: string; mode: keyof typeof PAYMENT_MODES; reference: string; status: string; cancel_reason: string | null; voucher: Voucher };

export async function voucherPdf(p: PaymentRow): Promise<Buffer> {
  const v = p.voucher;
  const images = await loadImages(v.seller);
  const total = new D(p.amount).plus(p.tds_amount).toFixed(2);
  const facts = [["Voucher no.", p.voucher_number], ["Date", dmy(p.received_on)], ["Received by", [PAYMENT_MODES[p.mode], p.reference].filter(Boolean).join(", ")],
    ["Place of supply", v.place_of_supply ? stateName(v.place_of_supply) : "Not known, treated as inter-state"], ["Reverse charge", "No"]];
  const rows: [string, string][] = [["Value before tax", v.taxable], ...v.parts.flatMap((x): [string, string][] => [
    ...(new D(x.igst).isZero() ? [] : [[`IGST at ${x.rate}% on ${formatINR(x.taxable)}`, x.igst] as [string, string]]),
    ...(new D(x.cgst).isZero() ? [] : [[`CGST at ${new D(x.rate).dividedBy(2)}% on ${formatINR(x.taxable)}`, x.cgst], [`SGST/UTGST at ${new D(x.rate).dividedBy(2)}% on ${formatINR(x.taxable)}`, x.sgst]] as [string, string][])])];
  return render(`Receipt voucher ${p.voucher_number}`, (
    <Sheet mark={p.status === "cancelled" ? "CANCELLED" : undefined} footer={`Receipt voucher ${p.voucher_number}`}>
      <Text style={[s.title, { marginBottom: 6 }]}>RECEIPT VOUCHER</Text>
      <View style={[s.row, { gap: 12, marginBottom: 8 }]}>
        <Seller seller={v.seller} images={images} />
        <View style={{ width: 215 }}>{facts.map(([k, x]) => <View key={k} style={s.row}><Text style={{ width: 82 }}>{k}</Text><Text style={[s.bold, { flex: 1 }]}>{x}</Text></View>)}</View>
      </View>
      <View style={s.row}><Party label="Received from" name={v.buyer.name} address={v.billing} gstin={v.buyer.gstin} pan={v.buyer.pan} /></View>
      <View style={[s.box, { marginTop: 8 }]}>
        <Text style={s.label}>Advance for</Text><Text style={[s.bold, { marginBottom: 6 }]}>{v.description}</Text>
        {rows.map(([k, x]) => <View key={k} style={[s.row, { justifyContent: "space-between", paddingVertical: 2 }]}><Text>{k}</Text><Text>{formatINR(x)}</Text></View>)}
        {!v.parts.length && <Text style={s.small}>Advance for goods. GST is charged on the invoice.</Text>}
        <View style={[s.row, s.bold, { justifyContent: "space-between", borderTopWidth: 1, paddingTop: 4, marginTop: 4, fontSize: 11 }]}><Text>Advance received</Text><Text>₹ {formatINR(total)}</Text></View>
        {!new D(p.tds_amount).isZero() && <Text style={s.small}>Includes TDS deducted by the customer: {formatINR(p.tds_amount)}</Text>}
        <Text style={{ marginTop: 4 }}>{amountInWords(total)}</Text>
        {p.cancel_reason && <Text style={s.bold}>Cancelled: {p.cancel_reason}</Text>}
      </View>
      <View style={{ marginTop: 14 }}><Signature name={v.seller.legal_name} images={images} /></View>
    </Sheet>
  ));
}
