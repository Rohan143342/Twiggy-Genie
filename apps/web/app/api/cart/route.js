"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = GET;
exports.POST = POST;
exports.DELETE = DELETE;
const server_1 = require("next/server");
const _lib_1 = require("../_lib");
async function GET() {
    const response = await fetch(`${_lib_1.API_URL}/api/cart`, { headers: await (0, _lib_1.bearerHeaders)(), cache: "no-store" });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
async function POST(request) {
    const response = await fetch(`${_lib_1.API_URL}/api/cart/items`, {
        method: "POST",
        headers: await (0, _lib_1.bearerHeaders)(),
        body: await request.text()
    });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
async function DELETE() {
    const response = await fetch(`${_lib_1.API_URL}/api/cart`, { method: "DELETE", headers: await (0, _lib_1.bearerHeaders)() });
    return server_1.NextResponse.json(await response.json(), { status: response.status });
}
