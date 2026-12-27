"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = GET;
exports.POST = POST;
const server_1 = require("next/server");
const _lib_1 = require("../../_lib");
async function GET(request, context) {
    const { id } = await context.params;
    const response = await fetch(`${_lib_1.API_URL}/api/orders/${encodeURIComponent(id)}`, { headers: await (0, _lib_1.bearerHeaders)(), cache: "no-store" });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
async function POST(request, context) {
    const { id } = await context.params;
    if (request.nextUrl.pathname.endsWith("/cancel")) {
        const response = await fetch(`${_lib_1.API_URL}/api/orders/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: await (0, _lib_1.bearerHeaders)() });
        return server_1.NextResponse.json(await response.json(), { status: response.status });
    }
    return server_1.NextResponse.json({ code: "INVALID_REQUEST", reason: "Unknown order action", safeAlternatives: [] }, { status: 400 });
}
