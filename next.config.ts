import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Scripts and styles need 'unsafe-inline' because Next writes inline tags. A nonce would
// be stricter but needs a proxy on every request. Uploaded images are data: URLs.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// A hosted build never uses the embedded database, so leave its WASM out of the functions.
const hosted = Boolean(process.env.VERCEL || process.env.DATABASE_URL);

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // PGlite loads its WASM and data files from its own package folder, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Migrations are read from disk at first use, so they have to ship with the server output.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  outputFileTracingExcludes: hosted ? { "/**": ["./node_modules/@electric-sql/**/*"] } : {},
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  experimental: {
    // Uploads are up to 4 MB and are sent as binary form data. Vercel refuses request
    // bodies over 4.5 MB, so the same ceiling applies locally.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  turbopack: {
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
