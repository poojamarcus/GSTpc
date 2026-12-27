export const sessionCookie = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.VERCEL === "1",
  path: "/",
};
