"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.POST = POST;
const server_1 = require("next/server");
const _lib_1 = require("../../_lib");
async function POST(request) {
    const rejected = (0, _lib_1.requireSession)(request);
    if (rejected)
        return rejected;
    const body = await request.json();
    const response = await fetch(`${_lib_1.API_URL}/api/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok)
        return server_1.NextResponse.json(data, { status: response.status });
    const next = server_1.NextResponse.json({ authenticated: true });
    next.cookies.set((0, _lib_1.sessionCookie)(data.token));
    return next;
}
