/** What an error report may contain: the kind of error, where in our code it happened, and which screen.
 *  Never the message, because messages can hold names, numbers or amounts. */
export type Report = { type: string; code: string; where: string; route: string; digest: string; frames: { function: string; filename: string; lineno: number }[] };

const word = (v: unknown, max = 60) => (typeof v === "string" && /^[\w.$ :<>[\]-]+$/.test(v) ? v.slice(0, max) : "");
/** Our own route pattern, such as /invoices/[id]. Real addresses hold record numbers. */
const pattern = (v: string) => v.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "[id]").replace(/[^\w/()[\].-]/g, "").slice(0, 120);

export function describe(e: unknown, where: string, route = ""): Report {
  const err = (e ?? {}) as { name?: unknown; code?: unknown; digest?: unknown; stack?: unknown };
  const frames = (typeof err.stack === "string" ? err.stack.split("\n") : []).flatMap((l) => {
    const m = /^\s+at (?:(?:async )?([\w.$<> ]+?) \()?(?:file:\/\/)?([^()\s]+?):(\d+):\d+\)?$/.exec(l);
    return m ? [{ function: word(m[1]) || "?", filename: m[2].split("?")[0].replace(/^.*?(?=\/(?:\.next|node_modules|src)\/)/, ""), lineno: Number(m[3]) }] : [];
  }).slice(0, 30).reverse();
  return { type: word(err.name) || "Error", code: word(err.code, 20), where: word(where), route: pattern(route), digest: word(err.digest, 40), frames };
}

/** The address and body Sentry expects. Null when the DSN is not one. */
export function envelope(dsn: string, r: Report, now: Date, id: string, environment: string) {
  const m = /^https:\/\/(\w+)@([\w.-]+(?::\d+)?)\/(\d+)$/.exec(dsn);
  if (!m) return null;
  const event = {
    event_id: id, timestamp: now.toISOString(), platform: "node", level: "error", environment, transaction: r.route || r.where,
    tags: { where: r.where, ...(r.code && { code: r.code }), ...(r.digest && { digest: r.digest }) },
    exception: { values: [{ type: r.type, value: r.code ? `code ${r.code}` : "Details are left out on purpose", stacktrace: { frames: r.frames } }] },
  };
  return { url: `https://${m[2]}/api/${m[3]}/envelope/`, key: m[1], body: [{ event_id: id, sent_at: now.toISOString() }, { type: "event" }, event].map((x) => JSON.stringify(x)).join("\n") };
}
