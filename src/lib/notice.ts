/** Titles only. Names, amounts and documents stay inside the app. */
export const noticeText = (name: string, titles: string[], url: string) =>
  `Hello ${name},\n\n${titles.slice(0, 30).map((t) => `- ${t.replace(/\s+/g, " ")}`).join("\n")}${titles.length > 30 ? `\n- and ${titles.length - 30} more` : ""}\n\nOpen the app for the details: ${url}\n\nThis app never asks for your password or a code by email.\n`;
