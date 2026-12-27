import "server-only";
import { createHash } from "node:crypto";
import { env } from "@/lib/env";

/** Returns a problem to show the person, or null if the password is acceptable.
 *  Only the first 5 characters of the hash leave the server (k-anonymity). */
export async function passwordProblem(password: string, email: string): Promise<string | null> {
  if (password.length < 12) return "Use at least 12 characters.";
  if (password.length > 72) return "Use at most 72 characters.";
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password))
    return "Include a small letter, a capital letter and a number.";
  if (password.toLowerCase().includes(email.split("@")[0].toLowerCase())) return "Do not use your email name in the password.";

  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  try {
    const res = await fetch(`${env().PWNED_PASSWORDS_URL}/range/${hash.slice(0, 5)}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(String(res.status));
    const hit = (await res.text()).split(/\r?\n/).some((l) => {
      const [suffix, count] = l.split(":");
      return suffix === hash.slice(5) && Number(count) > 0;
    });
    return hit ? "This password has appeared in a data leak. Choose a different one." : null;
  } catch {
    return "The leaked-password check is not responding. Please try again in a minute.";
  }
}
