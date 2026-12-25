import type { NextConfig } from "next";

try {
  // Local secrets are in the project root, one folder up. A host sets them itself.
  process.loadEnvFile("../.env");
} catch {
  // No file there.
}

const nextConfig: NextConfig = {
  // It loads its own files from disk, which bundling would break.
  serverExternalPackages: ["@electric-sql/pglite"],
  // No other site may show this app inside its own page, where it could trick people into clicking.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
