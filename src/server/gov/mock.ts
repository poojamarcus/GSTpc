import "server-only";
import { validUntil } from "@/lib/gov/time";
import { TEST_MARK } from "@/lib/gov/types";
import type { GovAdapter, GovAnswer, GovRequest, GovResult } from "./adapter";

export const MARKER = "MOCK_GOV_ADAPTER"; // scripts/check-bundle.mjs looks for this word in production builds

/** For tests and local development. Its numbers start with TEST- and never have the form of a real one. */
export const mock: GovAdapter = {
  name: "test",
  async send<R extends GovRequest>(request: R, requestId: string): Promise<GovResult<R["action"]>> {
    if (process.env.NODE_ENV === "production") throw new Error("The test adapter cannot run in production.");
    const at = new Date(), id = `TEST-${requestId.slice(0, 13).toUpperCase()}`;
    const answers: Record<GovRequest["action"], () => unknown> = {
      "eway.generate": () => { const b = (request as Extract<GovRequest, { action: "eway.generate" }>).bill; return { number: id, generatedAt: at, validUntil: b.vehicleNo || b.transDocNo ? validUntil(at, b.transDistance, 200) : null }; },
      "eway.vehicle": () => ({ at, validUntil: validUntil(at, 200, 200) }), "eway.extend": () => ({ at, validUntil: validUntil(new Date(+at + 86_400_000), 200, 200) }),
      "eway.cancel": () => ({ at }), "irn.cancel": () => ({ at }), "irn.generate": () => ({ irn: id, ackNumber: id, ackAt: at, signedQr: TEST_MARK }),
    };
    return { by: "provider", ok: true, answer: answers[request.action]() as GovAnswer[R["action"]], trace: { http: 200, attempts: 1, response: { marker: MARKER, mark: TEST_MARK } } };
  },
};
