import "server-only";
import { amountInWords, D, formatINR } from "@/lib/tax/money";
import { isUnionTerritoryWithUtgst } from "@/lib/tax/states";
import type { Sql } from "../db";
import { loadLines } from "../purchases/documents";
import { plain, type PostalAddress, type Snapshot } from "../sales/documents";
import { dmy, loadImages, Party, render, s, Seller, Sheet, Signature, Text, View } from "./parts";

const W = { no: 18, hsn: 48, qty: 56, price: 60, off: 38, taxable: 66, gst: 32, total: 68 };
type OrderSnapshot = { seller: Snapshot["seller"]; vendor: { name: string; gstin: string | null; pan: string | null; address: PostalAddress } };

/** Only a sent order has a PDF, drawn from the copy saved when it was sent. */
export async function orderPdf(sql: Sql, id: string): Promise<{ file: Buffer; name: string } | null> {
  const [o] = await sql`select * from purchase_orders where id = ${id} and status <> 'draft'`;
  if (!o) return null;
  const { seller, vendor } = o.snapshot as OrderSnapshot;
  const lines = await loadLines(sql, "order", id);
  const images = await loadImages(seller);
  const facts: [string, string][] = [["Order no.", o.number], ["Date", dmy(o.document_date)], ...(o.expected_date ? [["Needed by", dmy(o.expected_date)] as [string, string]] : []), ...(o.vendor_reference ? [["Your reference", o.vendor_reference] as [string, string]] : [])];
  const totals: [string, string][] = [["Value before GST", o.taxable], ...(o.interstate ? [["IGST", o.igst]] : [["CGST", o.cgst], [isUnionTerritoryWithUtgst(seller.state_code) ? "UTGST" : "SGST", o.sgst]]) as [string, string][]];
  const file = await render(`Purchase order ${o.number}`, (
    <Sheet mark={o.status === "cancelled" ? "CANCELLED" : undefined} footer={`Purchase order ${o.number}`}>
      <Text style={[s.title, { marginBottom: 6 }]}>PURCHASE ORDER</Text>
      <View style={[s.row, { marginBottom: 8, gap: 12 }]}>
        <Seller seller={seller} images={images} />
        <View style={{ width: 215 }}>{facts.map(([k, v]) => <View key={k} style={s.row}><Text style={{ width: 82 }}>{k}</Text><Text style={[s.bold, { flex: 1 }]}>{v}</Text></View>)}</View>
      </View>
      <View style={[s.row, { gap: 8, marginBottom: 8 }]}>
        <Party label="Vendor" name={vendor.name} address={vendor.address} gstin={vendor.gstin} pan={vendor.pan} />
        <View style={[s.box, { flex: 1 }]}><Text style={s.label}>Deliver to</Text><Text>{o.delivery_address}</Text></View>
      </View>
      <View style={s.head} fixed>
        <Text style={[s.cell, { width: W.no }]}>#</Text><Text style={[s.cell, { flex: 1 }]}>Description</Text><Text style={[s.cell, { width: W.hsn }]}>HSN/SAC</Text>
        {(["qty", "price", "off", "taxable", "gst", "total"] as const).map((k, i) => <Text key={k} style={[s.cell, s.right, { width: W[k] }]}>{["Quantity", "Price", "Disc.", "Value", "GST", "With GST"][i]}</Text>)}
      </View>
      {lines.map((l, i) => (
        <View key={l.id} style={s.body} wrap={l.description.length > 600}>
          <Text style={[s.cell, { width: W.no }]}>{i + 1}</Text>
          <View style={[s.cell, { flex: 1 }]}><Text style={s.bold}>{l.name}</Text>{l.description ? <Text>{l.description}</Text> : null}</View>
          <Text style={[s.cell, { width: W.hsn }]}>{l.hsn}</Text>
          <Text style={[s.cell, s.right, { width: W.qty }]}>{plain(l.quantity)} {l.unit}</Text>
          <Text style={[s.cell, s.right, { width: W.price }]}>{/\.\d\d0*$/.test(l.unit_price) ? formatINR(l.unit_price) : plain(l.unit_price)}</Text>
          <Text style={[s.cell, s.right, { width: W.off }]}>{new D(l.discount_percent).isZero() ? "-" : `${plain(l.discount_percent)}%`}</Text>
          <Text style={[s.cell, s.right, { width: W.taxable }]}>{formatINR(l.taxable)}</Text>
          <Text style={[s.cell, s.right, { width: W.gst }]}>{plain(l.rate)}%</Text>
          <Text style={[s.cell, s.right, { width: W.total }]}>{formatINR(new D(l.taxable).plus(l.cgst).plus(l.sgst).plus(l.igst))}</Text>
        </View>))}
      <View wrap={false} style={[s.row, { marginTop: 8, gap: 12 }]}>
        <View style={{ flex: 1 }}>
          <Text>Amount in words: <Text style={s.bold}>{amountInWords(o.total)}</Text></Text>
          {o.notes ? <Text style={{ marginTop: 6 }}>{o.notes}</Text> : null}
          {o.terms ? <><Text style={[s.bold, { marginTop: 6 }]}>Terms</Text><Text style={s.small}>{o.terms}</Text></> : null}
        </View>
        <View style={{ width: 190 }}>
          {totals.map(([k, v]) => <View key={k} style={[s.row, { justifyContent: "space-between", paddingVertical: 1.5 }]}><Text>{k}</Text><Text>{formatINR(v)}</Text></View>)}
          <View style={[s.row, s.bold, { justifyContent: "space-between", borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 4, marginTop: 3, marginBottom: 10, fontSize: 11 }]}><Text>Total</Text><Text>₹ {formatINR(o.total)}</Text></View>
          <Signature name={seller.legal_name} images={images} />
        </View>
      </View>
    </Sheet>));
  return { file, name: `${o.number}.pdf` };
}
