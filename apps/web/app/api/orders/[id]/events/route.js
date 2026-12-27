"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = GET;
const server_1 = require("next/server");
const _lib_1 = require("../../../_lib");
async function GET(_request, context) {
    const { id } = await context.params;
    const upstream = await fetch(`${_lib_1.API_URL}/api/orders/${encodeURIComponent(id)}/events`, {
        headers: await (0, _lib_1.bearerHeaders)(),
        cache: "no-store"
    });
    if (!upstream.ok)
        return server_1.NextResponse.json(await upstream.json(), { status: upstream.status });
    return new server_1.NextResponse(upstream.body, {
        headers: { "content-type": "text/event-stream", "cache-control": "no-cache,no-transform" }
    });
}
