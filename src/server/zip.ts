import "server-only";
import { crc32, deflateRawSync } from "node:zlib";

export type Part = { name: string; body: () => Promise<Buffer | string> };
const LIMIT = 0xffff_fffe;

/** A plain ZIP, written piece by piece so a month of PDFs is never held in memory at once. */
export function zipStream(parts: Part[], failed: (name: string, e: unknown) => void): ReadableStream<Uint8Array> {
  const now = new Date(Date.now() + 19_800_000); // Indian time
  const time = (now.getUTCHours() << 11) | (now.getUTCMinutes() << 5) | (now.getUTCSeconds() >> 1), date = ((now.getUTCFullYear() - 1980) << 9) | ((now.getUTCMonth() + 1) << 5) | now.getUTCDate();
  const central: Buffer[] = [];
  let at = 0, next = 0;
  const send = (c: ReadableStreamDefaultController<Uint8Array>, b: Buffer) => { at += b.length; if (at > LIMIT) throw new Error("ZIP too large"); c.enqueue(b); };
  return new ReadableStream({
    async pull(c) {
      const p = parts[next++];
      if (!p) {
        const start = at, body = Buffer.concat(central), end = Buffer.alloc(22);
        end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10); end.writeUInt32LE(body.length, 12); end.writeUInt32LE(start, 16);
        send(c, body); send(c, end); c.close();
        return;
      }
      let raw: Buffer;
      // An incomplete pack must not look complete, so one missing file stops the download.
      try { raw = Buffer.from(await p.body()); } catch (e) { failed(p.name, e); c.error(new Error("A file could not be added")); return; }
      const packed = deflateRawSync(raw), name = Buffer.from(p.name, "utf8");
      const common = Buffer.alloc(26);
      common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0800, 2); common.writeUInt16LE(8, 4); common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8);
      common.writeUInt32LE(crc32(raw), 10); common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(raw.length, 18); common.writeUInt16LE(name.length, 22);
      const local = Buffer.alloc(4), head = Buffer.alloc(6), tail = Buffer.alloc(14);
      local.writeUInt32LE(0x04034b50, 0); head.writeUInt32LE(0x02014b50, 0); head.writeUInt16LE(20, 4); tail.writeUInt32LE(at, 10);
      central.push(Buffer.concat([head, common, tail, name]));
      send(c, Buffer.concat([local, common, name, packed]));
    },
  });
}
/** Safe as a file name on Windows too, and never a path. */
export const zipName = (s: string) => s.replace(/[^\p{L}\p{N}. _()-]+/gu, "-").replace(/^[. ]+|[. ]+$/g, "").slice(0, 100) || "file";
