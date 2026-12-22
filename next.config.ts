import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // PGlite loads its WASM and data files from its own package folder, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Migrations are read from disk at first use, so they have to ship with the server output.
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"] },
  experimental: {
    // Uploads are up to 4 MB, and are sent base64-encoded.
    serverActions: { bodySizeLimit: "7mb" },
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
