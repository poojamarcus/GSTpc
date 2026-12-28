import "server-only";
import type { Einvoice } from "@/lib/gov/einvoice";
import type { EwayBill } from "@/lib/gov/eway";

/** One interface for every way of reaching the e-way bill and e-invoice portals. */
export type GovRequest =
  | { action: "eway.generate"; gstin: string; bill: EwayBill }
  | { action: "eway.vehicle"; gstin: string; body: Record<string, string | number> }
  | { action: "eway.extend"; gstin: string; body: Record<string, string | number> }
  | { action: "eway.cancel"; gstin: string; body: Record<string, string | number> }
  | { action: "irn.generate"; gstin: string; invoice: Einvoice }
  | { action: "irn.cancel"; gstin: string; body: Record<string, string | number> };
export type GovAction = GovRequest["action"];

export type EwayAnswer = { number: string; generatedAt: Date; validUntil: Date | null };
export type IrnAnswer = { irn: string; ackNumber: string; ackAt: Date; signedQr: string };
export type GovAnswer = {
  "eway.generate": EwayAnswer; "eway.vehicle": { at: Date; validUntil: Date | null }; "eway.extend": { at: Date; validUntil: Date };
  "eway.cancel": { at: Date }; "irn.generate": IrnAnswer; "irn.cancel": { at: Date };
};
/** What happened on the wire, for the request log. Never holds a password, key or token. */
export type Trace = { http: number | null; attempts: number; response: unknown };
export type GovResult<A extends GovAction> =
  /** The person does this on the portal and records the result. */
  | { by: "person" }
  | { by: "provider"; ok: true; answer: GovAnswer[A]; trace: Trace }
  | { by: "provider"; ok: false; error: string; trace: Trace };

export interface GovAdapter {
  readonly name: "manual" | "gsp" | "test";
  /** requestId stays the same when a request is repeated, so the provider can recognise it. */
  send<R extends GovRequest>(request: R, requestId: string): Promise<GovResult<R["action"]>>;
}

/** The default. Files are downloaded and results typed in or imported, so nothing is sent anywhere. */
export const manual: GovAdapter = { name: "manual", send: async () => ({ by: "person" }) };
