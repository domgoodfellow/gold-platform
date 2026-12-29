import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A separate local acceptance server must not share another server's build files/lock.
  distDir: process.env.GOLD_NEXT_DIST_DIR ?? '.next',
  // A file attached to an Agent question arrives as a server action's body. Files are capped at 1 MB
  // (`ATTACHMENT_MAX_BYTES`); the default 1 MB body limit would refuse one at the cap, so this leaves
  // room for the request around it.
  // An email's files also arrive as a server action's body, up to 25 MB across all of them (`MAX_ATTACHMENT_TOTAL_BYTES`);
  // the limit leaves room for the form around that. Each surface still enforces its own, smaller cap.
  experimental: { serverActions: { bodySizeLimit: "30mb" } },
  // `next dev` would otherwise write AGENTS.md and CLAUDE.md into this folder whenever it sees an agent.
  // The repository's agent contract lives in the root CLAUDE.md.
  agentRules: false,
  // Product Help is Markdown read from `content/help/` at request time (ADR-069); the help routes
  // must carry those files into the deployed server, since no import names them.
  outputFileTracingIncludes: {
    "/organizations/[organizationId]/help": ["./content/help/**/*"],
    "/organizations/[organizationId]/help/[slug]": ["./content/help/**/*"],
  },
  // Addresses that moved out of Settings (ADR-081), so a saved link still arrives.
  async redirects() {
    const settings = "/organizations/:organizationId/settings";
    const studio = "/organizations/:organizationId/studio/app";
    return [
      { source: `${settings}/branding`, destination: studio, permanent: false },
      { source: `${settings}/terminology`, destination: `${studio}/words`, permanent: false },
      { source: `${settings}/public-profile`, destination: `${studio}/profile`, permanent: false },
      { source: "/settings/account/appearance", destination: "/settings/account/display", permanent: false },
    ];
  },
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
