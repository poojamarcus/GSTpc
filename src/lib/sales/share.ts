/** UPI payment link for the QR. Not the government's e-invoice QR. */
export function upiLink(p: { upiId: string; payee: string; amount: string; invoiceNumber: string }) {
  const q = (s: string) => encodeURIComponent(s);
  return `upi://pay?pa=${q(p.upiId).replaceAll("%40", "@")}&pn=${q(p.payee)}&am=${p.amount}&cu=INR&tn=${q(`Invoice ${p.invoiceNumber}`)}`;
}
/** Indian mobile numbers get 91; anything unclear gives a link where the person picks the contact. */
export function whatsappLink(phone: string, message: string) {
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  const to = /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : digits.length > 10 ? digits : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(message)}`;
}
export const mailLink = (email: string, subject: string, body: string) => `mailto:${encodeURIComponent(email).replaceAll("%40", "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
