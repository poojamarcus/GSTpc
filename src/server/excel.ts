import "server-only";
import ExcelJS from "exceljs";
import { D } from "@/lib/tax/money";

/** The only file that touches the Excel library, so it can be replaced. */
export type Cell = string;
export const MAX_ROWS = 2000;

/** Text starting with these can run as a formula in a spreadsheet, so it gets a leading apostrophe. */
export const safeCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export async function writeSheet(name: string, headers: string[], rows: Cell[][], notes: string[] = []): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.addRow(headers).font = { bold: true };
  for (const r of rows) sheet.addRow(r.map(safeCell));
  sheet.columns.forEach((c, i) => { c.width = Math.max(14, headers[i].length + 3); c.numFmt = "@"; });
  if (notes.length) {
    const help = book.addWorksheet("How to fill");
    help.getColumn(1).width = 110;
    for (const n of notes) help.addRow([n]);
  }
  return Buffer.from(await book.xlsx.writeBuffer());
}

function text(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number") return new D(value).toFixed(); // never 1e+21
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((r) => r.text).join("").trim();
    if ("result" in value) return text(value.result as ExcelJS.CellValue);
    if ("text" in value) return text(value.text as ExcelJS.CellValue);
    return "";
  }
  return String(value).trim().replace(/^'(?=[=+\-@])/, "");
}

/** Adds up the unpacked size listed in the zip, so a small file cannot unpack into gigabytes. */
export function unpackedSize(bytes: ArrayBuffer): number {
  const b = Buffer.from(bytes);
  const end = b.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0 || end + 22 > b.length) return Infinity;
  let at = b.readUInt32LE(end + 16);
  let total = 0;
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) return Infinity;
    total += b.readUInt32LE(at + 24);
    at += 46 + b.readUInt16LE(at + 28) + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return total;
}

export class SheetError extends Error {}

/** Reads the first sheet as records keyed by header. */
export async function readSheet(bytes: ArrayBuffer, headers: string[]): Promise<{ line: number; cells: Record<string, Cell> }[]> {
  if (unpackedSize(bytes) > 40 * 1024 * 1024) throw new SheetError("This file is too large when opened, or is damaged. Copy only the filled rows into a fresh template.");
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(bytes); } catch { throw new SheetError("This file could not be read. Save it again as an Excel workbook (.xlsx)."); }
  const sheet = book.worksheets[0];
  if (!sheet) throw new SheetError("The file has no sheets.");
  if (sheet.actualRowCount > MAX_ROWS + 1) throw new SheetError(`Import at most ${MAX_ROWS} rows at a time.`);
  const at = new Map<string, number>();
  sheet.getRow(1).eachCell((c, i) => at.set(text(c.value).toLowerCase(), i));
  const missing = headers.filter((h) => !at.has(h.toLowerCase()));
  if (missing.length) throw new SheetError(`These columns are missing: ${missing.join(", ")}. Use the template without renaming its columns.`);
  const rows: { line: number; cells: Record<string, Cell> }[] = [];
  sheet.eachRow((row, line) => {
    if (line === 1) return;
    const cells = Object.fromEntries(headers.map((h) => [h, text(row.getCell(at.get(h.toLowerCase())!).value)]));
    if (Object.values(cells).some(Boolean)) rows.push({ line, cells });
  });
  if (!rows.length) throw new SheetError("The sheet has no rows below the headings.");
  return rows;
}
