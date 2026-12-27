import "server-only";

/** Looks at the first bytes, because a file name can say anything. */
export function realType(b: Uint8Array): "image/png" | "image/jpeg" | "application/zip" | null {
  const starts = (...sig: number[]) => sig.every((x, i) => b[i] === x);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "application/zip";
  return null;
}
