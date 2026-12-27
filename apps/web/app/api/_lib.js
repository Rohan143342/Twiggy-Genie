"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.API_URL = void 0;
exports.bearerHeaders = bearerHeaders;
exports.requireSession = requireSession;
exports.sessionCookie = sessionCookie;
const headers_1 = require("next/headers");
const server_1 = require("next/server");
exports.API_URL = process.env.API_URL ?? "http://localhost:3001";
async function bearerHeaders() {
    const store = await (0, headers_1.cookies)();
    const token = store.get("twiggy_session")?.value;
    return token
        ? { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "content-type": "application/json" }
        : { "content-type": "application/json" };
}
function requireSession(request) {
    const origin = request.headers.get("origin");
    if (!origin)
        return null;
    const allowed = (process.env.UI_ORIGIN ?? "http://localhost:3000").split(",").map((v) => v.trim());
    if (!allowed.includes(origin))
        return server_1.NextResponse.json({ code: "FORBIDDEN", reason: "Cross-origin request rejected" }, { status: 403 });
    return null;
}
function sessionCookie(token) {
    const secure = process.env.COOKIE_SECURE === "true";
    return {
        name: "twiggy_session",
        value: token,
        httpOnly: true,
        secure,
        sameSite: "strict",
        path: "/",
        maxAge: 24 * 60 * 60
    };
}
