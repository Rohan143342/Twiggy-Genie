const path = require("node:path");

const nextConfig = {
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // The embedded API reads the dataset from disk at runtime, so ship it with the functions.
  outputFileTracingIncludes: { "/**": ["../../twiggy_genie_v1/twiggy_genie_v1/*.json"] },
  serverExternalPackages: ["argon2", "pg", "fastify", "@fastify/cors", "@fastify/rate-limit", "@modelcontextprotocol/sdk"],
  experimental: { cpus: 1, webpackBuildWorker: false, externalDir: true },
  webpack(config: { resolve: { extensionAlias?: Record<string, string[]> } }) {
    // Shared TypeScript sources import each other with ".js" specifiers.
    config.resolve.extensionAlias = { ".js": [".ts", ".js"] };
    return config;
  },
  async headers() {
    // Next.js hydrates through inline scripts, so blocking them leaves the page stuck on the loading screen.
    const scriptSrc = process.env.NODE_ENV === "production"
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
    const apiUrl = process.env.API_URL ?? "http://localhost:3001";
    return [{
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${apiUrl}; frame-ancestors 'none'; base-uri 'self'; form-action 'self'` },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
      ]
    }];
  }
} satisfies import("next").NextConfig;

module.exports = nextConfig;
