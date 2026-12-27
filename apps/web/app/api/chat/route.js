"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.POST = POST;
const server_1 = require("next/server");
const _lib_1 = require("../_lib");
async function POST(request) {
    const rejected = (0, _lib_1.requireSession)(request);
    if (rejected)
        return rejected;
    const body = await request.json();
    const upstream = await fetch(`${_lib_1.API_URL}/api/agent/chat/stream`, {
        method: "POST",
        headers: await (0, _lib_1.bearerHeaders)(),
        body: JSON.stringify(body),
        cache: "no-store"
    });
    if (!upstream.ok) {
        const data = await upstream.json().catch(() => ({ code: "NETWORK_ERROR", reason: "The agent is unavailable.", safeAlternatives: ["Retry"] }));
        return server_1.NextResponse.json(data, { status: upstream.status });
    }
    return new server_1.NextResponse(upstream.body, {
        status: 200,
        headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-transform",
            "x-content-type-options": "nosniff"
        }
    });
}
