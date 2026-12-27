const parts = (opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", ...opts });
const dateFmt = parts({ day: "2-digit", month: "2-digit", year: "numeric" });
const timeFmt = parts({ hour: "2-digit", minute: "2-digit", hour12: false });

/** DD-MM-YYYY in Indian time. */
export const formatDate = (d: Date) => dateFmt.format(d).replaceAll("/", "-");
/** DD-MM-YYYY HH:MM in Indian time. */
export const formatDateTime = (d: Date) => `${formatDate(d)} ${timeFmt.format(d)}`;
