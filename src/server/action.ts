import "server-only";
import type { z } from "zod";
import type { Role } from "@/lib/roles";
import { loadSession, type Session } from "./session";

export type ActionResult<T = unknown> =
  | { ok: true; message?: string; data?: T }
  | { ok: false; error: string; fields?: Record<string, string> };

export const fail = (error: string, fields?: Record<string, string>): ActionResult<never> => ({ ok: false, error, fields });

export function parse<S extends z.ZodType>(schema: S, form: FormData) {
  const r = schema.safeParse(Object.fromEntries(form));
  if (r.success) return { data: r.data as z.infer<S> };
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[String(i.path[0])] ??= i.message;
  return { problem: fail("Please correct the highlighted fields.", fields) };
}

/** Wraps a server action: checks session and 2FA, then role, then the input. */
export function protectedAction<S extends z.ZodType, T>(
  roles: readonly Role[],
  schema: S,
  run: (session: Session, input: z.infer<S>) => Promise<ActionResult<T>>,
) {
  return async (_prev: ActionResult<T> | null, form: FormData): Promise<ActionResult<T>> => {
    const session = await loadSession();
    if (!("id" in session) || session.status !== "ready") return fail("You are signed out. Refresh the page and sign in again.");
    if (!roles.includes(session.role)) return fail("Your role does not allow this.");
    const { data, problem } = parse(schema, form);
    if (problem) return problem;
    try {
      return await run(session, data as z.infer<S>);
    } catch (e) {
      const err = e as { code?: string; message: string };
      if (err.code === "P0001") return fail(err.message); // written for people, raised by our own database rules
      if (err.code === "42501") return fail("Your role does not allow this.");
      console.error("Action failed", { code: err.code, name: (e as Error).name });
      return fail("Something went wrong and nothing was saved. Please try again.");
    }
  };
}
