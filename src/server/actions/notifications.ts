"use server";
import { refresh } from "next/cache";
import { z } from "zod";
import { ROLES } from "@/lib/roles";
import { protectedAction, type ActionResult } from "../action";

const run = protectedAction(ROLES, z.object({}), async (s) => {
  await s.db((sql) => sql`update notifications set read_at = now() where read_at is null`);
  refresh();
  return { ok: true };
});
export async function markAllRead(prev: ActionResult | null, form: FormData) { return run(prev, form); }
