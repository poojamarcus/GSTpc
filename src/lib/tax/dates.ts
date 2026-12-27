/** Calendar dates are plain "YYYY-MM-DD" text, so no time zone can shift them. */
const ist = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

export const todayInIndia = (now = new Date()) => ist.format(now);

/** 1 April to 31 March: "2026-27". */
export function financialYear(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Date must be YYYY-MM-DD");
  const year = Number(date.slice(0, 4)) - (date.slice(5) < "04-01" ? 1 : 0);
  return `${year}-${String(year + 1).slice(-2)}`;
}
