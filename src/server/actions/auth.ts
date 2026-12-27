"use server";
import { redirect } from "next/navigation";
import QRCode from "qrcode";
import { z } from "zod";
import { fail, parse, type ActionResult } from "../action";
import { pool } from "../db";
import { passwordProblem } from "../passwords";
import { deviceHash, requestInfo } from "../request";
import { loadSession, STAGE_PATH } from "../session";
import { authClient, throwawayClient } from "../supabase";

type Prev = ActionResult | null;
const LOCKED = "Too many wrong attempts. Wait 15 minutes, then try again.";
const code = z.object({ code: z.string().transform((s) => s.replace(/\s/g, "")).pipe(z.string().regex(/^\d{6}$/, "Enter the 6-digit code from your app.")) });

async function blocked(email: string, ip: string | null, kind: "password" | "mfa") {
  const [r] = await pool()`select app.sign_in_blocked(${email}, ${ip}, ${kind}) as b`;
  return r.b as boolean;
}
async function record(email: string, kind: string) {
  const { ip, userAgent } = await requestInfo();
  await pool()`select app.record_sign_in(${email}, ${kind}, ${ip}, ${userAgent})`;
}

/** Send the person to whichever sign-in step is next. */
async function next(): Promise<never> {
  const s = await loadSession();
  if (!("id" in s)) redirect(`/sign-in?reason=${s.status}`);
  if (s.status === "ready") {
    const { ip, userAgent } = await requestInfo();
    const device = await deviceHash();
    await s.db((sql) => sql`select app.register_device(${device}, ${ip}, ${userAgent})`);
  }
  redirect(STAGE_PATH[s.status]);
}

export async function signIn(_: Prev, form: FormData): Promise<ActionResult> {
  const { data, problem } = parse(z.object({
    email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
    password: z.string().min(1, "Enter your password.").max(200),
  }), form);
  if (problem) return problem;
  const { ip } = await requestInfo();
  if (await blocked(data.email, ip, "password")) {
    await record(data.email, "locked");
    return fail(LOCKED);
  }
  const { error } = await (await authClient()).auth.signInWithPassword(data);
  if (error) {
    if (error.status === 429) return fail(LOCKED);
    if (!error.status || error.status >= 500) return fail("Sign-in is not responding. Please try again in a minute.");
    await record(data.email, "password_failed");
    return fail("Email or password is wrong.");
  }
  await record(data.email, "password_ok");
  return next();
}

export async function submitCode(_: Prev, form: FormData): Promise<ActionResult> {
  const s = await loadSession();
  if (!("id" in s)) redirect("/sign-in");
  if (s.status !== "needs_code") redirect(STAGE_PATH[s.status]);
  const { data, problem } = parse(code, form);
  if (problem) return problem;
  if (await blocked(s.email, null, "mfa")) return fail(LOCKED);
  const { auth } = await authClient();
  const factor = (await auth.mfa.listFactors()).data?.totp[0];
  if (!factor) return fail("No authenticator app is set up. Ask the founder to reset it.");
  const { error } = await auth.mfa.challengeAndVerify({ factorId: factor.id, code: data.code });
  if (error) {
    await record(s.email, "mfa_failed");
    return fail("That code is not right. Check the time on your phone is automatic, then use the newest code.");
  }
  await record(s.email, "mfa_ok");
  return next();
}

/** The link only works on a button press, so email or chat previews cannot use it up. */
export async function openInvite(_: Prev, form: FormData): Promise<ActionResult> {
  const { data, problem } = parse(z.object({ token: z.string().min(10).max(200), type: z.enum(["invite", "recovery"]) }), form);
  if (problem) return fail("This link is incomplete. Copy the whole link and try again.");
  const { error } = await (await authClient()).auth.verifyOtp({ token_hash: data.token, type: data.type });
  if (error) return fail("This link has expired or was already used. Ask the founder for a new one.");
  return next();
}

export async function setPassword(_: Prev, form: FormData): Promise<ActionResult> {
  const s = await loadSession();
  if (!("id" in s)) redirect("/sign-in");
  if (s.status !== "needs_password" && s.status !== "ready") redirect(STAGE_PATH[s.status]);
  const { data, problem } = parse(z.object({
    current: z.string().max(200).optional(),
    password: z.string().max(200),
    confirm: z.string().max(200),
  }), form);
  if (problem) return problem;

  if (s.status === "ready") {
    if (await blocked(s.email, null, "password")) return fail(LOCKED);
    const check = throwawayClient();
    const { error } = await check.auth.signInWithPassword({ email: s.email, password: data.current ?? "" });
    if (error) {
      await record(s.email, "password_failed");
      return fail("Please correct the highlighted fields.", { current: "Your current password is wrong." });
    }
    await check.auth.signOut({ scope: "local" });
  }
  const weak = await passwordProblem(data.password, s.email);
  if (weak) return fail("Please correct the highlighted fields.", { password: weak });
  if (data.password !== data.confirm) return fail("Please correct the highlighted fields.", { confirm: "The two passwords are different." });

  const { error } = await (await authClient()).auth.updateUser({ password: data.password });
  if (error) {
    return error.code === "same_password"
      ? fail("Please correct the highlighted fields.", { password: "Choose a password you have not used here before." })
      : fail("The password could not be saved. Please try again.");
  }
  await s.db((sql) => sql`select app.mark_password_set()`);
  return next();
}

export async function startEnrolment(): Promise<ActionResult<{ factorId: string; qr: string; secret: string }>> {
  const s = await loadSession();
  if (!("id" in s) || (s.status !== "needs_enrolment" && s.status !== "ready")) redirect("/sign-in");
  const { auth } = await authClient();
  const existing = (await auth.mfa.listFactors()).data?.all ?? [];
  if (existing.some((f) => f.status === "verified")) return fail("An authenticator app is already set up.");
  for (const f of existing) await auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await auth.mfa.enroll({ factorType: "totp", issuer: "Power Crest GST", friendlyName: "Authenticator app" });
  if (error) return fail("Could not start the set-up. Please try again.");
  return { ok: true, data: { factorId: data.id, qr: await QRCode.toDataURL(data.totp.uri, { width: 220, margin: 1 }), secret: data.totp.secret } };
}

export async function finishEnrolment(_: Prev, form: FormData): Promise<ActionResult> {
  const s = await loadSession();
  if (!("id" in s) || (s.status !== "needs_enrolment" && s.status !== "ready")) redirect("/sign-in");
  const { data, problem } = parse(code.extend({ factorId: z.uuid() }), form);
  if (problem) return problem;
  if (await blocked(s.email, null, "mfa")) return fail(LOCKED);
  const { error } = await (await authClient()).auth.mfa.challengeAndVerify({ factorId: data.factorId, code: data.code });
  if (error) {
    await record(s.email, "mfa_failed");
    return fail("That code is not right. Check the time on your phone is automatic, then use the newest code.");
  }
  await record(s.email, "mfa_ok");
  return next();
}

async function endSession(everywhere: boolean): Promise<never> {
  const s = await loadSession();
  if ("id" in s) {
    await s.db((sql) => sql`select app.end_session(${everywhere})`);
    await record(s.email, everywhere ? "signed_out_all" : "signed_out");
  }
  await (await authClient()).auth.signOut({ scope: everywhere ? "global" : "local" });
  redirect("/sign-in");
}
export async function signOut() { await endSession(false); }
export async function signOutEverywhere() { await endSession(true); }
