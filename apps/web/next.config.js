"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const nextConfig = {
    outputFileTracingRoot: process.cwd(),
    async headers() {
        const scriptSrc = process.env.NODE_ENV === "production"
            ? "script-src 'self'"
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
};
module.exports = nextConfig;
