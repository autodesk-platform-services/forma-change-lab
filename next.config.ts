import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // node:sqlite is a Node builtin; keep it out of the bundler's dependency graph.
  serverExternalPackages: ["node:sqlite"],
  // Local data and credentials are runtime inputs, never deployment artifacts.
  outputFileTracingExcludes: {
    "/*": ["./.data/**/*", "./.env*", "./**/*.sqlite*", "./work/**/*"],
  },
  // Next 16.3.8 does not add this transitive runtime file to per-route traces.
  // Force Vercel to package it with every Node server function.
  outputFileTracingIncludes: {
    "/*": ["./node_modules/next/dist/lib/framework/boundary-constants.js"],
  },
  // The OAuth callback registered on the APS app is the bare origin
  // (http://localhost:8080/), so "/" must never gain or lose a trailing slash.
  skipTrailingSlashRedirect: true,
};

export default nextConfig;
