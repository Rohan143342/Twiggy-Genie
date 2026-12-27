"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GET = GET;
const server_1 = require("next/server");
const _lib_1 = require("../../_lib");
async function GET() {
    const response = await fetch(`${_lib_1.API_URL}/api/auth/me`, { headers: await (0, _lib_1.bearerHeaders)(), cache: "no-store" });
    const data = await response.json();
    return server_1.NextResponse.json(data, { status: response.status });
}
