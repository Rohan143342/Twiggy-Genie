"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = GET;
const server_1 = require("next/server");
const _lib_1 = require("../_lib");
async function GET(request) {
    const response = await fetch(`${_lib_1.API_URL}/api/restaurants${request.nextUrl.search}`, {
        headers: await (0, _lib_1.bearerHeaders)(),
        cache: "no-store"
    });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
