import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A separate local acceptance server must not share another server's build files/lock.
  distDir: process.env.GOLD_NEXT_DIST_DIR ?? '.next',
  // Workspace packages ship as TypeScript source, not a prebuilt dist (the source-package rule: no build
  // orchestrator until a second consumer earns one) -- Next has to run its own compiler over
  // them itself rather than treating them as pre-built node_modules.
  // A file attached to an Agent question arrives as a server action's body. Files are capped at 1 MB
  // (`ATTACHMENT_MAX_BYTES`); the default 1 MB body limit would refuse one at the cap, so this leaves
  // room for the request around it.
  // An email's files also arrive as a server action's body, up to 25 MB across all of them (`MAX_ATTACHMENT_TOTAL_BYTES`);
  // the limit leaves room for the form around that. Each surface still enforces its own, smaller cap.
  experimental: { serverActions: { bodySizeLimit: "30mb" } },
  // `next dev` would otherwise write AGENTS.md and CLAUDE.md into this folder whenever it sees an agent.
  // The repository's agent contract lives in the root CLAUDE.md.
  agentRules: false,
  transpilePackages: ["@gold/ui", "@gold/types", "@gold/schemas", "@gold/config"],
  // The application may not be framed by another site — except the one fragment made to be: a
  // published form at `/embed/forms/{key}`, which shows only what the hosted page already shows.
  async headers() {
    return [
      { source: "/embed/:path*", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }] },
      { source: "/((?!embed/).*)", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'self'" }] },
    ];
  },
};

export default nextConfig;
