import { portalTime } from "./time";

/** What a portal file or a provider's answer says about one document. */
export type PortalRecord =
  | { kind: "eway"; docNo: string; number: string; generatedAt: Date; validUntil: Date | null }
  | { kind: "irn"; docNo: string; irn: string; ackNumber: string; ackAt: Date; signedQr: string };
export type Found = { records: PortalRecord[]; unread: string[] };

/** Different portal files spell the same column differently, so capitals, spaces and signs are ignored. */
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const COLUMNS: Record<string, string[]> = {
  docNo: ["docno", "documentno", "documentnumber", "invoiceno", "invno"],
  eway: ["ewbno", "ewaybillno", "ewaybillnumber", "ewbnumber"], ewayDate: ["ewbdate", "ewaybilldate", "ewbdt", "generateddate"], valid: ["validupto", "ewbvalidtill", "validtill", "ewbvalidupto", "validuntil"],
  irn: ["irn"], ackNo: ["ackno", "acknowledgementno", "acknumber"], ackDate: ["ackdt", "ackdate", "acknowledgementdate"], qr: ["signedqrcode", "signedqr", "qrcode"],
};
/** The document number inside a signed QR. */
export function qrDocNo(qr: string): string {
  try {
    const p = JSON.parse(Buffer.from(qr.split(".")[1], "base64url").toString("utf8"));
    const d = typeof p.data === "string" ? JSON.parse(p.data) : p.data;
    return String(d.DocNo ?? "");
  } catch { return ""; }
}

export function readRow(row: Record<string, unknown>): PortalRecord | string | null {
  const flat = new Map(Object.entries(row).filter(([, v]) => typeof v === "string" || typeof v === "number").map(([k, v]) => [key(k), String(v).trim()]));
  const get = (c: string) => COLUMNS[c].map((n) => flat.get(n)).find((v) => v) ?? "";
  const irn = get("irn").toLowerCase(), eway = get("eway").replace(/\s/g, "");
  if (irn) {
    const signedQr = get("qr"), ackAt = portalTime(get("ackDate"));
    const docNo = get("docNo") || qrDocNo(signedQr);
    if (!/^[0-9a-f]{64}$/.test(irn) || !get("ackNo") || !ackAt || !signedQr || !docNo) return `${docNo || "One entry"}: the IRN, acknowledgement number, date or signed QR is missing.`;
    return { kind: "irn", docNo, irn, ackNumber: get("ackNo"), ackAt, signedQr };
  }
  if (eway) {
    const generatedAt = portalTime(get("ewayDate")), docNo = get("docNo");
    if (!/^\d{12}$/.test(eway) || !generatedAt || !docNo) return `${docNo || eway}: the e-way bill number, its date or the document number is missing.`;
    return { kind: "eway", docNo, number: eway, generatedAt, validUntil: portalTime(get("valid")) };
  }
  return null;
}

/** Looks through a JSON file for anything that carries an IRN or an e-way bill number, however deep. */
export function readPortalJson(data: unknown): Found {
  const out: Found = { records: [], unread: [] };
  let seen = 0;
  const walk = (v: unknown, docNo: string, depth: number) => {
    if (depth > 12 || ++seen > 200_000 || typeof v !== "object" || v === null) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, docNo, depth + 1));
    const row = v as Record<string, unknown>;
    // The document number may stand one level up from the answer, or in DocDtls beside it.
    const own = Object.entries(row).find(([k, x]) => COLUMNS.docNo.includes(key(k)) && x)?.[1] ?? (row.DocDtls as { No?: unknown } | undefined)?.No;
    const doc = own ? String(own) : docNo;
    const r = readRow({ ...(doc && { docNo: doc }), ...row });
    if (typeof r === "string") out.unread.push(r);
    else if (r) return void out.records.push(r);
    Object.values(row).forEach((x) => walk(x, doc, depth + 1));
  };
  walk(data, "", 0);
  return out;
}
export function readPortalRows(rows: Record<string, string>[]): Found {
  const out: Found = { records: [], unread: [] };
  for (const row of rows) { const r = readRow(row); if (typeof r === "string") out.unread.push(r); else if (r) out.records.push(r); }
  return out;
}
