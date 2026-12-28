import "server-only";
import { Document, Page, renderToBuffer, Text, View } from "@react-pdf/renderer";
import type { Column, Report } from "@/lib/reports/types";
import { D, formatINR } from "@/lib/tax/money";
import { dmy, s } from "./parts";

export const PDF_ROWS = 1500;
const WEIGHT: Record<Column["kind"], number> = { text: 1.7, date: 1, qty: 0.9, money: 1.25 };
const show = (c: Column, v: string) => (v === "" ? "" : c.kind === "date" ? dmy(v) : c.kind === "money" ? formatINR(v) : c.kind === "qty" ? new D(v).toFixed() : v);

/** Any report as a plain table. Wide ones are printed sideways. */
export function reportPdf(r: Report, company: string, made: string): Promise<Buffer> {
  const wide = r.columns.length > 7, right = (c: Column) => (c.kind === "money" || c.kind === "qty" ? s.right : {});
  const cell = (c: Column) => [s.cell, { flexGrow: WEIGHT[c.kind], flexBasis: 0, fontSize: r.columns.length > 11 ? 6.2 : 7.5 }, right(c)];
  return renderToBuffer(
    <Document title={r.title} producer="Power Crest GST">
      <Page size="A4" orientation={wide ? "landscape" : "portrait"} style={s.page}>
        <Text style={s.bold}>{company}</Text>
        <Text style={s.title}>{r.title}</Text>
        <Text style={{ marginBottom: 8 }}>{r.about}</Text>
        <View style={s.head} fixed>{r.columns.map((c) => <Text key={c.label} style={cell(c)}>{c.label}</Text>)}</View>
        {r.rows.length === 0 && <Text style={{ paddingVertical: 8 }}>{r.empty}</Text>}
        {r.rows.map((x, n) => <View key={n} style={s.body} wrap={false}>{r.columns.map((c, i) => <Text key={i} style={cell(c)}>{show(c, x.cells[i])}</Text>)}</View>)}
        {r.totals && <View style={[s.body, s.bold]} wrap={false}>{r.columns.map((c, i) => <Text key={i} style={cell(c)}>{r.columns[i].kind === "date" ? r.totals![i] : show(c, r.totals![i])}</Text>)}</View>}
        {r.notes.map((n) => <Text key={n} style={[s.small, { marginTop: 6 }]}>{n}</Text>)}
        <View style={[s.foot, wide ? { top: 559 } : {}]} fixed><Text>{r.title}, made on {made}</Text><Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} /></View>
      </Page>
    </Document>,
  );
}
