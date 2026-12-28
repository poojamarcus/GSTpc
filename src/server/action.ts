import "server-only";
import type { z } from "zod";
import { after } from "next/server";
import type { Role } from "@/lib/roles";
import { reportError } from "./report-error";
import { loadSession, type Session } from "./session";

export type ActionResult<T = unknown> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; error: string; fields?: Record<string, string> };

export const fail = (error: string, fields?: Record<string, string>): ActionResult<never> => ({ ok: false, error, fields });
export const failField = (name: string, message: string) => fail("Please correct the highlighted fields.", { [name]: message });

export function check<S extends z.ZodType>(schema: S, input: unknown) {
  const r = schema.safeParse(input);
  if (r.success) return { data: r.data as z.infer<S> };
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[i.path.join(".")] ??= i.message;
  return { problem: fail("Please correct the highlighted fields.", fields) };
}
export const parse = <S extends z.ZodType>(schema: S, form: FormData) => check(schema, Object.fromEntries(form));

/** Database rules, in words for people. Keyed by constraint name. */
const CONSTRAINTS: Record<string, [string, string]> = {
  customers_gstin: ["gstin", "Another customer already has this GSTIN."],
  vendors_gstin: ["gstin", "Another vendor already has this GSTIN."],
  items_code_key: ["code", "Another item already has this code."],
  gstin_registrations_gstin_key: ["gstin", "This GSTIN has already been added."],
  number_series_prefix: ["prefix", "Another document type already uses this prefix. Each needs its own."],
  one_invoice_per_challan: ["", "An invoice, or a draft of one, already exists for this challan."],
  eway_number: ["number", "This e-way bill number is already recorded on another document."],
  einvoice_irn: ["irn", "This IRN is already recorded on another document."],
  no_overlap: ["effectiveFrom", "A rate already covers this date."],
};

/** After the answer has gone out. Outside a request (tests, jobs) it runs straight away. */
function later(run: () => Promise<void>) { try { after(run); } catch { void run(); } }

export function explain(e: unknown): ActionResult<never> {
  const err = e as { code?: string; message: string; constraint_name?: string };
  if (err.code === "P0001") return fail(err.message); // written for people, raised by our own database rules
  if (err.code === "42501") return fail("Your role does not allow this.");
  const known = CONSTRAINTS[err.constraint_name ?? ""];
  if (known) return known[0] ? failField(...known) : fail(known[1]);
  later(() => reportError(e, "action", err.constraint_name));
  return fail("Something went wrong and nothing was saved. Please try again.");
}

type Run<S extends z.ZodType, T> = (session: Session, input: z.infer<S>) => Promise<ActionResult<T>>;

/** For structured input. Checks session and 2FA, then role, then the input. */
export function protectedCall<S extends z.ZodType, T>(roles: readonly Role[], schema: S, run: Run<S, T>) {
  return async (input: unknown): Promise<ActionResult<T>> => {
    const session = await loadSession();
    if (!("id" in session) || session.status !== "ready") return fail("You are signed out. Refresh the page and sign in again.");
    if (!roles.includes(session.role)) return fail("Your role does not allow this.");
    const { data, problem } = check(schema, input);
    if (problem) return problem;
    try {
      return await run(session, data as z.infer<S>);
    } catch (e) {
      return explain(e);
    }
  };
}

/** The same, for a plain form. */
export function protectedAction<S extends z.ZodType, T>(roles: readonly Role[], schema: S, run: Run<S, T>) {
  const call = protectedCall(roles, schema, run);
  return (_prev: ActionResult<T> | null, form: FormData) => call(Object.fromEntries(form));
}

export const STALE = "Someone else changed this record while you had it open. Refresh the page to see the latest, then make your change again.";
