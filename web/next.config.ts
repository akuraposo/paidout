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
