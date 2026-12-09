import type { NextConfig } from "next";

// Baseline browser protections for a back-office app that shows money data.
// A Content-Security-Policy is deliberately left out: Next.js needs per-request
// nonces for it, which is a separate piece of work (see docs/HANDOVER.md).
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  // Next.js 16.5 wants an explicit choice. `false` keeps the prefetch behaviour this app
  // was built and tested with. `true` makes dev/build reject any page that reads the clock
  // during render (dashboard, finance, reports, menu-insights, cost-analysis do), and this
  // is an all-logged-in back office with no static page content to prefetch anyway.
  // To move to `true` later: call `await io()` / `use(io())` from "next/cache" before those reads.
  partialPrefetching: false,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
