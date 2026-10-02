import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // node:sqlite is a Node builtin; keep it out of the bundler's dependency graph.
  serverExternalPackages: ["node:sqlite"],
  // Local data and credentials are runtime inputs, never deployment artifacts.
  outputFileTracingExcludes: {
    "/*": ["./.data/**/*", "./.env*", "./**/*.sqlite*", "./work/**/*"],
  },
  // The OAuth callback registered on the APS app is the bare origin
  // (http://localhost:8080/), so "/" must never gain or lose a trailing slash.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
