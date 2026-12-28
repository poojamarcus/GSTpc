import "server-only";
import type { Role } from "@/lib/roles";
import { loadSession, type Session } from "./session";

/** For file downloads: same checks as an action. Answers 404 so nothing is revealed. */
export async function routeSession(roles: readonly Role[]): Promise<Session | null> {
  const s = await loadSession();
  return "id" in s && s.status === "ready" && roles.includes(s.role) ? s : null;
}
export const notFound = () => new Response("Not found", { status: 404 });
export const xlsx = (body: Buffer, name: string) => new Response(new Uint8Array(body), {
  headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}"` } });
export const pdf = (body: Buffer, name: string) => new Response(new Uint8Array(body), {
  headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName(name)}"` } });
const fileName = (name: string) => name.replace(/[^\w.-]+/g, "-");
export const json = (body: unknown, name: string) => new Response(JSON.stringify(body, null, 2), {
  headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="${fileName(name)}"` } });
export const plainText = (body: string) => new Response(body, { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
export const zip = (body: ReadableStream<Uint8Array>, name: string) => new Response(body, {
  headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${fileName(name)}"` } });
