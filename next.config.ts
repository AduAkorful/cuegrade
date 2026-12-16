import type { NextConfig } from "next";
const dev = process.env.NODE_ENV !== "production";
// The page may reach this site and OBS on the same computer, and nothing else.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self' blob: ws://127.0.0.1:* ws://localhost:*",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
export default {
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  agentRules: false,
  outputFileTracingExcludes: {
    "/*": [".obs-sandbox/**", ".cuegrade-data/**", "plans/**", "fixtures/cues/**", "tests/**"],
  },
  poweredByHeader: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    },
  ],
} satisfies NextConfig;
