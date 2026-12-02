import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Keeps the Next.js dev badge out of the way when the local admin preview is shown to people.
  devIndicators: false,
  // Node-only mail libraries (sockets, charset tables loaded at runtime): required from node_modules, not bundled.
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer"],
  // Project photos are uploaded through an admin server action (several photos per save, up to 10 MB each).
  experimental: {
    serverActions: { bodySizeLimit: "40mb" },
    middlewareClientMaxBodySize: "40mb",
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Photos in public/img change only with a deploy; a week in the browser keeps repeat visits and Core Web
      // Vitals fast (they were served with max-age=0).
      {
        source: "/img/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      },
      {
        source: "/admin/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
    ];
  },
};

export default nextConfig;
