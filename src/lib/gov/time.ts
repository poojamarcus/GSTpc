import { todayInIndia } from "../tax/dates";

const pad = (n: string) => n.padStart(2, "0");
/** Portal times are Indian time without saying so: "25/02/2024 11:10:00 AM", "2022-09-16 19:29:00", "2022-09-16T19:29". */
export function portalTime(text: string): Date | null {
  const t = text.trim();
  let y: string, m: string, d: string, rest: string;
  const a = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T]+(.+))?$/.exec(t);
  const b = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]+(.+))?$/.exec(t);
  if (a) [, d, m, y, rest] = a; else if (b) [, y, m, d, rest] = b; else return null;
  const c = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(AM|PM)?$/i.exec(rest ?? "00:00");
  if (!c) return null;
  let hour = Number(c[1]);
  if (c[4]) { if (hour < 1 || hour > 12) return null; hour = (hour % 12) + (c[4].toUpperCase() === "PM" ? 12 : 0); }
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const out = new Date(`${iso}T${pad(String(hour))}:${c[2]}:${c[3] ?? "00"}+05:30`);
  return Number.isNaN(+out) || todayInIndia(out) !== iso ? null : out; // refuses 31 February
}
/** For a date and time box: "2026-12-28T14:05" in Indian time. */
export const forInput = (d: Date) => new Date(+d + 330 * 60_000).toISOString().slice(0, 16);
/** "25/02/2024", as the portals want it. */
export const portalDate = (iso: string) => iso.split("-").reverse().join("/");

export const validDays = (km: number, perDay: number) => Math.ceil(km / perDay);
/** Rule 138(10): each day ends at midnight of the day after, so one day made on the 25th ends at the close of the 26th. */
export const validUntil = (from: Date, km: number, perDay: number) =>
  new Date(Date.parse(`${todayInIndia(from)}T23:59:00+05:30`) + validDays(km, perDay) * 86_400_000);

export function timeLeft(until: Date, now = new Date()): string {
  const min = Math.floor((+until - +now) / 60_000);
  if (min < 0) return "Expired";
  const days = Math.floor(min / 1440), hours = Math.floor((min % 1440) / 60);
  const n = (v: number, w: string) => `${v} ${w}${v === 1 ? "" : "s"}`;
  return `${days ? `${n(days, "day")}${hours ? ` ${n(hours, "hour")}` : ""}` : hours ? n(hours, "hour") : n(min, "minute")} left`;
}
