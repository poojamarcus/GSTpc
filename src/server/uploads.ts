import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { MAX_FILE } from "@/lib/purchases/types";
import { fail, type ActionResult } from "./action";
import { realType } from "./files";
import { adminClient } from "./supabase";

const EXT = { "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg" } as const;
export type Upload = { bytes: Uint8Array; type: keyof typeof EXT; name: string; path: string; sha256: string };

/** Checks size and what the file really is, whatever its name says. */
export async function readUpload(file: File): Promise<Upload | { error: string }> {
  if (!file.size) return { error: "Choose a file first." };
  if (file.size > MAX_FILE) return { error: "The file must be smaller than 4 MB. Scan it in black and white, or take a photo instead." };
  const bytes = new Uint8Array(await file.arrayBuffer()), type = realType(bytes);
  if (type !== "application/pdf" && type !== "image/png" && type !== "image/jpeg") return { error: "Choose a PDF, JPG or PNG file." };
  return { bytes, type, name: file.name.replace(/[^\p{L}\p{N}._ ()-]/gu, "_").slice(-120).trim() || `file.${EXT[type]}`, path: `${randomUUID()}.${EXT[type]}`, sha256: createHash("sha256").update(bytes).digest("hex") };
}
/** Stores the file in the private bucket, and takes it away again if the record cannot be saved. */
export async function storeUpload<T>(f: Upload, save: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const store = adminClient().storage.from("purchases");
  const { error } = await store.upload(f.path, f.bytes, { contentType: f.type });
  if (error) return fail("The file could not be stored. Please try again.");
  try { return await save(); } catch (e) { await store.remove([f.path]); throw e; }
}
