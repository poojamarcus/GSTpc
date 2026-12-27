import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { canOpen, type Role, type ScreenPath } from "@/lib/roles";
import { withUser, type Claims, type Sql } from "./db";
import { requestInfo } from "./request";
import { authClient } from "./supabase";

type Stage = "ready" | "needs_code" | "needs_password" | "needs_enrolment";
export type Session = {
  status: Stage;
  id: string;
  email: string;
  fullName: string;
  role: Role;
  roleName: string;
  claims: Claims;
  ip: string | null;
  /** Run queries as this person. */
  db: <T>(fn: (sql: Sql) => Promise<T>) => Promise<T>;
};
type Ended = { status: "signed_out" | "ended" | "timed_out" | "inactive" };

export const STAGE_PATH: Record<Stage, string> = {
  ready: "/",
  needs_code: "/sign-in/code",
  needs_password: "/set-password",
  needs_enrolment: "/set-up-2fa",
};

export async function loadSession(): Promise<Session | Ended> {
  const { data } = await (await authClient()).auth.getClaims();
  const c = data?.claims;
  if (!c?.sub || !c.session_id) return { status: "signed_out" };
  const claims: Claims = { sub: c.sub, session_id: c.session_id, aal: c.aal ?? "aal1" };
  const { ip } = await requestInfo();
  const [row] = await withUser(claims, ip, (sql) => sql`select app.touch_session() as s`);
  if (!row.s.id) return { status: row.s.status };
  return { ...row.s, claims, ip, db: (fn) => withUser(claims, ip, fn) };
}

const cachedSession = cache(loadSession);

/** For pages: the signed-in person at one of the given stages, or redirect. */
export async function requireStage(...stages: Stage[]): Promise<Session> {
  const s = await cachedSession();
  if (!("id" in s)) redirect(s.status === "signed_out" ? "/sign-in" : `/sign-in?reason=${s.status}`);
  if (!stages.includes(s.status)) redirect(STAGE_PATH[s.status]);
  return s;
}

/** For pages: fully signed in and allowed to open this screen. */
export async function requireScreen(path: ScreenPath): Promise<Session> {
  const s = await requireStage("ready");
  if (!canOpen(s.role, path)) redirect("/?denied=1");
  return s;
}
