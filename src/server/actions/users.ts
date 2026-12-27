"use server";
import { refresh } from "next/cache";
import { z } from "zod";
import { env } from "@/lib/env";
import { ROLES } from "@/lib/roles";
import { fail, protectedAction, type ActionResult } from "../action";
import { adminClient } from "../supabase";

type Result = ActionResult<{ link: string }>;
type Prev = Result | null;
const userId = z.object({ id: z.uuid() });
const link = (token: string, type: "invite" | "recovery") => `${env().APP_URL}/invite?type=${type}&token=${encodeURIComponent(token)}`;

const invite = protectedAction(["founder"], z.object({
  fullName: z.string().trim().min(1, "Enter the person's name.").max(120),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  role: z.enum(ROLES, "Choose a role."),
}), async (s, input): Promise<Result> => {
  const taken = await s.db((sql) => sql`select 1 from profiles where email = ${input.email}`);
  if (taken.length) return fail("Please correct the highlighted fields.", { email: "This person is already a user." });
  const { auth } = adminClient();
  const { data, error } = await auth.admin.generateLink({ type: "invite", email: input.email });
  if (error) return fail("The user could not be created. Please try again.");
  try {
    await s.db((sql) => sql`insert into profiles (id, email, full_name, role_code)
      values (${data.user.id}, ${input.email}, ${input.fullName}, ${input.role})`);
  } catch (e) {
    await auth.admin.deleteUser(data.user.id); // do not leave a sign-in without a profile
    throw e;
  }
  refresh();
  return { ok: true, message: `${input.fullName} was added.`, data: { link: link(data.properties.hashed_token, "invite") } };
});

const newLink = protectedAction(["founder"], userId, async (s, { id }): Promise<Result> => {
  if (id === s.id) return fail("Change your own password under My account.");
  const [p] = await s.db((sql) => sql`update profiles set password_set_at = null where id = ${id} and is_active returning email, full_name`);
  if (!p) return fail("This user is not active.");
  const { data, error } = await adminClient().auth.admin.generateLink({ type: "recovery", email: p.email });
  if (error) return fail("The link could not be created. Please try again.");
  refresh();
  return { ok: true, message: `New password link for ${p.full_name}. They are signed out until they use it.`, data: { link: link(data.properties.hashed_token, "recovery") } };
});

const changeRole = protectedAction(["founder"], userId.extend({ role: z.enum(ROLES) }), async (s, { id, role }): Promise<Result> => {
  const [p] = await s.db((sql) => sql`update profiles set role_code = ${role} where id = ${id} returning full_name`);
  if (!p) return fail("User not found.");
  refresh();
  return { ok: true, message: `${p.full_name}'s role was changed.` };
});

const setActive = protectedAction(["founder"], userId.extend({ active: z.enum(["true", "false"]) }), async (s, { id, active }): Promise<Result> => {
  const [p] = await s.db((sql) => sql`update profiles set is_active = ${active === "true"} where id = ${id} returning full_name`);
  if (!p) return fail("User not found.");
  refresh();
  return { ok: true, message: active === "true" ? `${p.full_name} can sign in again.` : `${p.full_name} was signed out and can no longer sign in.` };
});

const resetSecondFactor = protectedAction(["founder"], userId, async (s, { id }): Promise<Result> => {
  if (id === s.id) return fail("You cannot reset your own authenticator app here.");
  const [p] = await s.db((sql) => sql`update profiles set password_set_at = null where id = ${id} and is_active returning email, full_name`);
  if (!p) return fail("This user is not active.");
  const { auth } = adminClient();
  const { data, error } = await auth.admin.mfa.listFactors({ userId: id });
  if (error) return fail("The authenticator app could not be reset. Please try again.");
  for (const f of data.factors) {
    const { error: e } = await auth.admin.mfa.deleteFactor({ id: f.id, userId: id });
    if (e) return fail("The authenticator app could not be reset. Please try again.");
  }
  const l = await auth.admin.generateLink({ type: "recovery", email: p.email });
  if (l.error) return fail("The app was reset, but the link failed. Use New password link.");
  refresh();
  return { ok: true, message: `${p.full_name} must set a password and a new authenticator app with this link.`, data: { link: link(l.data.properties.hashed_token, "recovery") } };
});

export async function inviteUser(p: Prev, f: FormData) { return invite(p, f); }
export async function createPasswordLink(p: Prev, f: FormData) { return newLink(p, f); }
export async function changeUserRole(p: Prev, f: FormData) { return changeRole(p, f); }
export async function setUserActive(p: Prev, f: FormData) { return setActive(p, f); }
export async function resetUser2fa(p: Prev, f: FormData) { return resetSecondFactor(p, f); }
