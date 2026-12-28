import "server-only";
import path from "node:path";
import { Font, Image, Page, StyleSheet, Text, View, renderToBuffer, Document } from "@react-pdf/renderer";
import QRCode from "qrcode";
import type { ReactElement, ReactNode } from "react";
import { OUTSIDE_INDIA, STATES } from "@/lib/tax/states";
import type { PostalAddress, Snapshot } from "../sales/documents";
import { adminClient } from "../supabase";

const dir = path.join(process.cwd(), "assets", "fonts");
Font.register({ family: "Plex", fonts: [{ src: path.join(dir, "IBMPlexSans-Regular.woff"), fontWeight: 400 }, { src: path.join(dir, "IBMPlexSans-SemiBold.woff"), fontWeight: 600 }] });
Font.registerHyphenationCallback((word) => (word.length > 28 ? word.match(/.{1,14}/g)! : [word]));

const LINE = "#777";
export const s = StyleSheet.create({
  page: { fontFamily: "Plex", fontSize: 8.5, paddingTop: 28, paddingBottom: 44, paddingHorizontal: 32, color: "#000", lineHeight: 1.35 },
  row: { flexDirection: "row" },
  bold: { fontWeight: 600 },
  small: { fontSize: 7.5 },
  title: { fontSize: 15, fontWeight: 600, lineHeight: 1.35 },
  box: { borderWidth: 0.7, borderColor: LINE, padding: 6 },
  label: { fontSize: 7, color: "#333" },
  head: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: "#000", backgroundColor: "#eee", fontWeight: 600, fontSize: 7.5 },
  cell: { paddingHorizontal: 3, paddingVertical: 3 },
  right: { textAlign: "right" },
  body: { flexDirection: "row", borderBottomWidth: 0.4, borderColor: LINE },
  mark: { position: "absolute", top: 380, left: 40, right: 40, textAlign: "center", fontSize: 64, fontWeight: 600, color: "#ddd", transform: "rotate(-35deg)" },
  // Placed from the top: with a page line height, react-pdf drops a fixed view placed from the bottom.
  foot: { position: "absolute", top: 806, left: 32, right: 32, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: "#333", borderTopWidth: 0.4, borderColor: LINE, paddingTop: 4 },
});

export const dmy = (iso: string) => iso.split("-").reverse().join("-");
export const stateName = (code: string) => (code === OUTSIDE_INDIA ? "Outside India (96)" : `${STATES[code]} (${code})`);
const addressText = (a: PostalAddress) => [a.line1, a.line2, [a.city, a.pincode].filter(Boolean).join(" "), a.state_code === OUTSIDE_INDIA ? a.country : stateName(a.state_code)].filter(Boolean).join("\n");

export type Images = { logo?: Buffer; signature?: Buffer };
/** Snapshots keep the file path, and uploads never overwrite, so old documents keep their old logo. */
export async function loadImages(seller: Snapshot["seller"]): Promise<Images> {
  const get = async (p: string | null) => {
    if (!p) return undefined;
    const { data } = await adminClient().storage.from("company").download(p);
    return data ? Buffer.from(await data.arrayBuffer()) : undefined;
  };
  const [logo, signature] = await Promise.all([get(seller.logo_path), get(seller.signature_path)]);
  return { logo, signature };
}
const picture = (data: Buffer) => ({ data, format: data[0] === 0x89 ? ("png" as const) : ("jpg" as const) });

export function Seller({ seller: x, images }: { seller: Snapshot["seller"]; images: Images }) {
  return (
    <View style={[s.row, { flex: 1 }]}>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- PDF image */}
      {images.logo && <Image src={picture(images.logo)} style={{ width: 54, height: 54, objectFit: "contain", marginRight: 8 }} />}
      <View style={{ flex: 1 }}>
        <Text style={[s.bold, { fontSize: 12, lineHeight: 1.35 }]}>{x.legal_name}</Text>
        {x.trade_name && x.trade_name !== x.legal_name && <Text>{x.trade_name}</Text>}
        <Text>{[x.line1, x.line2, `${x.city} ${x.pincode}`].filter(Boolean).join(", ")}</Text>
        <Text>State: {stateName(x.state_code)}</Text>
        <Text style={s.bold}>GSTIN: {x.gstin}</Text>
        {x.cin && <Text>CIN: {x.cin}</Text>}
        {(x.phone || x.email) && <Text>{[x.phone, x.email].filter(Boolean).join("  |  ")}</Text>}
      </View>
    </View>
  );
}
export function Party({ label, name, address, gstin, pan }: { label: string; name: string; address: PostalAddress | null; gstin?: string | null; pan?: string | null }) {
  return (
    <View style={[s.box, { flex: 1 }]}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.bold}>{name}</Text>
      {address?.label ? <Text>{address.label}</Text> : null}
      {address && <Text>{addressText(address)}</Text>}
      {gstin !== undefined && <Text>GSTIN: {gstin ?? "Unregistered"}</Text>}
      {pan && !gstin && <Text>PAN: {pan}</Text>}
    </View>
  );
}
export function Signature({ name, images }: { name: string; images: Images }) {
  return (
    <View style={{ alignItems: "flex-end" }}>
      <Text>For <Text style={s.bold}>{name}</Text></Text>
      {/* eslint-disable-next-line jsx-a11y/alt-text -- PDF image */}
      {images.signature ? <Image src={picture(images.signature)} style={{ height: 36, width: 110, objectFit: "contain", marginVertical: 3 }} /> : <View style={{ height: 38 }} />}
      <Text style={s.small}>Authorised signatory</Text>
    </View>
  );
}
export function Sheet({ children, mark, footer }: { children: ReactNode; mark?: string; footer: string }) {
  return (
    <Page size="A4" style={s.page}>
      {mark && <Text style={mark.length > 10 ? [s.mark, { fontSize: 46 }] : s.mark} fixed>{mark}</Text>}
      {children}
      <View style={s.foot} fixed>
        <Text>{footer}</Text>
        <Text render={({ subPageNumber, subPageTotalPages }) => `Page ${subPageNumber} of ${subPageTotalPages}`} />
      </View>
    </Page>
  );
}
/** A signed QR from the portal is long, so it needs more dots and the lowest error correction to stay readable in print. */
export const qr = (text: string, level: "L" | "M" = "M") => QRCode.toBuffer(text, { margin: level === "L" ? 2 : 1, width: level === "L" ? 1000 : 360, errorCorrectionLevel: level });
export { Image, Text, View };
export const render = (title: string, pages: ReactElement | ReactElement[]) => renderToBuffer(<Document title={title} producer="Power Crest GST">{pages}</Document>);
