import "server-only";
import nodemailer from "nodemailer";
import { env } from "@/lib/env";
import { noticeText } from "@/lib/notice";
import { pool } from "./db";

/** Emails each person their unread notices, once. Does nothing until an email account is set up. */
export async function emailNotices(): Promise<number> {
  const { SMTP_URL, EMAIL_FROM, APP_URL } = env();
  if (!SMTP_URL || !EMAIL_FROM) return 0;
  const mail = nodemailer.createTransport(SMTP_URL, { connectionTimeout: 10_000, socketTimeout: 20_000 } as object);
  let people = 0;
  try {
    // Each person in a transaction of their own: if the email fails, the notices stay unsent.
    while (people < 200 && await pool().begin(async (sql) => {
      const [p] = await sql`select * from app.take_notices()`;
      if (!p) return false;
      await mail.sendMail({ from: EMAIL_FROM, to: p.email, subject: p.titles.length === 1 ? "1 notice from your GST app" : `${p.titles.length} notices from your GST app`, text: noticeText(p.name, p.titles, APP_URL) });
      return true;
    })) people++;
  } finally { mail.close(); }
  return people;
}
/** Everything that runs once a day. Safe to run twice. */
export async function daily() {
  const [r] = await pool()`select app.send_filing_reminders() as sent, app.send_stock_alerts() as stock`;
  return { sent: r.sent as number, stock: r.stock as number, emailed: await emailNotices() };
}
