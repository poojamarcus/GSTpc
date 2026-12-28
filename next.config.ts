import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["exceljs", "@react-pdf/renderer"],
  outputFileTracingIncludes: { "/files/**": ["./assets/fonts/**"] },
  experimental: { serverActions: { bodySizeLimit: "4300kb" } },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
  async headers() {
    // The Content-Security-Policy is set per request in src/proxy.ts.
    return [{
      source: "/:path*",
      headers: [
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
      ],
    }, {
      // Our own page shows a bill beside the form. Other sites still cannot.
      source: "/files/attachments/:id", headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
    }];
  },
};
export default nextConfig;
