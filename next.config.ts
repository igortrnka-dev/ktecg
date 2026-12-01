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
