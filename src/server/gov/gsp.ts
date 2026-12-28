import "server-only";
import { portalTime } from "@/lib/gov/time";
import type { EwayAnswer, GovAction, GovAdapter, GovAnswer, GovRequest, GovResult, IrnAnswer, Trace } from "./adapter";

export type GspSettings = { baseUrl: string; clientId: string; clientSecret: string; username: string; password: string };
type Json = Record<string, unknown>;
type Reply = { http: number | null; body: Json | null };

/**
 * A provider that wraps the government API in plain JSON ("enriched" API, as offered by Adaequare and firms with the same layout).
 * Built from that layout as used in current billing software. Not yet run against a real account.
 */
const PATH: Record<GovAction, string> = {
  "eway.generate": "/enriched/ewb/ewayapi?action=GENEWAYBILL", "eway.vehicle": "/enriched/ewb/ewayapi?action=VEHEWB", "eway.extend": "/enriched/ewb/ewayapi?action=EXTENDVALIDITY",
  "eway.cancel": "/enriched/ewb/ewayapi?action=CANEWB", "irn.generate": "/enriched/ei/api/invoice", "irn.cancel": "/enriched/ei/api/invoice/cancel",
};
const SECRET = /pass(word)?|secret|token|authori[sz]ation|app_?key|\bsek\b|client_?id|user_?name/i;
/** Removes anything secret by name, and by value wherever it turns up. */
export function redact(v: unknown, secrets: string[]): unknown {
  if (typeof v === "string") return secrets.reduce((t, x) => (x ? t.replaceAll(x, "[removed]") : t), v);
  if (Array.isArray(v)) return v.map((x) => redact(x, secrets));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET.test(k) ? "[removed]" : redact(x, secrets)]));
  return v;
}

const WORDS: [RegExp, string][] = [
  [/\b(604|already generated)/i, "An e-way bill was already made for this document number. Find it on the portal and record its number here."],
  [/\b(238|1005|invalid (auth )?token)/i, "The provider did not accept the sign-in. Try again. If it goes on, check the account settings."],
  [/\b(3028|3029|gstin is (invalid|not active))/i, "The portal says a GSTIN on this document is not valid or not active. Check the customer."],
];
export const explain = (message: string) => WORDS.find(([r]) => r.test(message))?.[1] ?? `The portal refused this: ${message.replace(/\s+/g, " ").trim().slice(0, 300) || "no reason was given"}`;

const text = (o: Json, ...keys: string[]) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return String(o[k]); return ""; };
const late = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");

export function gsp(s: GspSettings, opt: { fetch?: typeof fetch; wait?: (ms: number) => Promise<unknown>; now?: () => Date } = {}): GovAdapter {
  const call = opt.fetch ?? fetch, wait = opt.wait ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))), now = opt.now ?? (() => new Date());
  const secrets = [s.clientSecret, s.password, s.clientId, s.username];
  let token: { value: string; until: number } | null = null;

  // The address is fixed by the server's settings and redirects are refused, so a request can go nowhere else.
  async function post(path: string, headers: Record<string, string>, body?: unknown): Promise<Reply> {
    const r = await call(new URL(s.baseUrl.replace(/\/+$/, "") + path), { method: "POST", headers: { accept: "application/json", "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(30_000), cache: "no-store" });
    const raw = await r.text();
    let json: unknown = null;
    try { json = JSON.parse(raw); } catch { /* an error page, not an answer */ }
    return { http: r.status, body: json && typeof json === "object" ? (json as Json) : null };
  }
  async function signIn(): Promise<string> {
    if (token && token.until > +now()) return token.value;
    const r = await post("/gsp/authenticate?grant_type=token", { gspappid: s.clientId, gspappsecret: s.clientSecret });
    const value = r.body && text(r.body, "access_token");
    if (!value) throw Object.assign(new Error("sign-in"), { http: r.http });
    token = { value, until: +now() + Math.max(60, Number(r.body!.expires_in) || 3600) * 1000 - 60_000 };
    secrets.push(value);
    return value;
  }

  function read(action: GovAction, body: Json): GovAnswer[GovAction] | null {
    const result = (Array.isArray(body.result) ? body.result[0] : body.result) as Json | undefined;
    if (!result || typeof result !== "object") return null;
    // Asked twice, the portal answers "duplicate" with the details of the first one. That is a success.
    const o = (result.InfCd === "DUPIRN" && result.Desc && typeof result.Desc === "object" ? result.Desc : result) as Json;
    const at = (...k: string[]) => portalTime(text(o, ...k));
    switch (action) {
      case "eway.generate": {
        const a: EwayAnswer = { number: text(o, "ewayBillNo", "EwbNo"), generatedAt: at("ewayBillDate", "EwbDt") as Date, validUntil: at("validUpto", "EwbValidTill") };
        return /^\d{12}$/.test(a.number) && a.generatedAt ? a : null;
      }
      case "irn.generate": {
        const a: IrnAnswer = { irn: text(o, "Irn").toLowerCase(), ackNumber: text(o, "AckNo"), ackAt: at("AckDt") as Date, signedQr: text(o, "SignedQRCode") };
        return a.irn && a.ackNumber && a.ackAt && a.signedQr ? a : null;
      }
      case "eway.vehicle": return { at: at("vehUpdDate") ?? now(), validUntil: at("validUpto") };
      case "eway.extend": { const v = at("validUpto"); return v && { at: at("updatedDate") ?? now(), validUntil: v }; }
      case "eway.cancel": return { at: at("cancelDate") ?? now() };
      case "irn.cancel": return { at: at("CancelDate") ?? now() };
    }
  }

  return {
    name: "gsp",
    async send<R extends GovRequest>(request: R, requestId: string): Promise<GovResult<R["action"]>> {
      const body = "bill" in request ? sendable(request.bill) : "invoice" in request ? request.invoice : request.body;
      const trace: Trace = { http: null, attempts: 0, response: null };
      const bad = (error: string) => ({ by: "provider" as const, ok: false as const, error, trace });
      for (let n = 1; ; n++) {
        trace.attempts = n;
        try {
          const access = await signIn();
          const r = await post(PATH[request.action], { authorization: `Bearer ${access}`, gstin: request.gstin, username: s.username, user_name: s.username, password: s.password, requestid: requestId }, body);
          trace.http = r.http;
          trace.response = redact(r.body, secrets);
          const message = String(r.body?.message ?? r.body?.error_description ?? "");
          if (r.http === 401 || /invalid (auth )?token/i.test(message)) token = null; // sign in afresh, then repeat
          else if (r.body && r.http! < 500 && r.http !== 429) {
            const answer = r.body.success === false && !/duplicate irn/i.test(message) ? null : read(request.action, r.body);
            if (answer) return { by: "provider", ok: true, answer: answer as GovAnswer[R["action"]], trace };
            return bad(r.body.success === false ? explain(message) : "The provider's answer could not be understood. Look on the portal before trying again.");
          }
          if (n >= 3) return bad(r.http === 401 ? "The provider did not accept the sign-in. Check the account settings." : "The provider is not answering properly. Look on the portal before trying again, because it may have gone through.");
        } catch (e) {
          if ((e as Error).message === "sign-in") { trace.http = (e as { http?: number }).http ?? null; if (n >= 3 || (trace.http && trace.http < 500)) return bad("The provider did not accept the sign-in. Check the account settings."); }
          else if (n >= 3) return bad(late(e) ? "The provider took too long. Look on the portal before trying again, because it may have gone through." : "The provider could not be reached. Look on the portal before trying again, because it may have gone through.");
        }
        await wait(n * 1500);
      }
    },
  };
}
/** The API spells four fields differently from the upload file. */
function sendable(b: Extract<GovRequest, { action: "eway.generate" }>["bill"]): Json {
  const { transType, actualFromStateCode, actualToStateCode, OthValue, TotNonAdvolVal, ...same } = b;
  return { ...same, transactionType: transType, actFromStateCode: actualFromStateCode, actToStateCode: actualToStateCode, otherValue: OthValue, cessNonAdvolValue: TotNonAdvolVal };
}
